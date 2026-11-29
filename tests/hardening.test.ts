// Velvet Trigger — renderer/sim hardening regressions:
//  - decal store stays bounded and resets IN PLACE across 50 floor resets
//  - FloorSnapshot restore is mutation-clean across 50 restores
//  - 2P camera target math keeps both players framed and inside the world
import { describe, expect, it } from "vitest";
import { computeCameraTarget, DecalStore } from "../src/render/renderer.js";
import {
  addPlayer, createGame, hashState, restoreSnapshot, step, takeSnapshot,
} from "../src/sim/sim.js";
import { EMPTY_INPUT, type InputFrame } from "../src/sim/types.js";

function frame(p: Partial<InputFrame>): InputFrame {
  return { ...EMPTY_INPUT, ...p };
}

describe("DecalStore (blood/casing persistence)", () => {
  it("is FIFO-capped and resets in place across 50 reset cycles", () => {
    const store = new DecalStore(320);
    const backing = store.items;
    for (let cycle = 0; cycle < 50; cycle++) {
      for (let i = 0; i < 90; i++) store.addBlood(i * 3, i * 2); // 450 decals
      for (let i = 0; i < 40; i++) store.addCasing(i, i);
      expect(store.items.length).toBeLessThanOrEqual(320);
      store.reset();
      expect(store.items.length).toBe(0);
      // Cleared in place: the backing array is never reallocated, so no
      // per-reset allocation can leak across R restarts.
      expect(store.items).toBe(backing);
    }
  });

  it("keeps the newest decals when trimming", () => {
    const store = new DecalStore(10);
    for (let i = 0; i < 12; i++) store.addCasing(i * 100, 0);
    expect(store.items).toHaveLength(10);
    expect(store.items[0]!.x).toBe(2 * 100 + 12);
    expect(store.items[9]!.x).toBe(11 * 100 + 12);
  });
});

describe("FloorSnapshot resets", () => {
  it("restoring the same snapshot 50 times replays identically every time", () => {
    const s = createGame("ram", 42, 0);
    addPlayer(s, "viper");
    for (let i = 0; i < 120; i++) {
      step(s, frame({ moveX: Math.sin(i / 10), aimAngle: i / 5, fire: i % 20 < 5 }),
        frame({ moveX: -0.4, aimAngle: -i / 7 }));
    }
    const snap = takeSnapshot(s);
    const play = (): string => {
      const r = restoreSnapshot(snap);
      for (let i = 0; i < 240; i++) {
        step(r, frame({ moveX: Math.cos(i / 9), moveY: 0.2, aimAngle: i / 3, fire: i % 15 < 4, dashPressed: i % 100 === 0 }),
          frame({ moveY: Math.sin(i / 11), aimAngle: -i / 4 }));
      }
      return hashState(r);
    };
    const expected = play();
    for (let k = 0; k < 50; k++) expect(play()).toBe(expected);
    // The snapshot itself was never mutated by any restore.
    expect(hashState(restoreSnapshot(snap))).toBe(hashState(s));
  });
});

describe("computeCameraTarget (2P framing)", () => {
  const VIEW_W = 1280;
  const VIEW_H = 800;

  it("is always 0 when the world equals the viewport (current floors)", () => {
    const t = computeCameraTarget([{ x: 100, y: 100 }, { x: 1180, y: 700 }], 1280, 800, VIEW_W, VIEW_H, 1280, 800, true);
    expect(t).toEqual({ x: 0, y: 0 });
  });

  it("frames the centroid of two players in a larger world", () => {
    // World 2560x1600: P1 top-left area, P2 bottom-right area.
    const t = computeCameraTarget([{ x: 700, y: 450 }, { x: 900, y: 550 }], 640, 400, VIEW_W, VIEW_H, 2560, 1600, false);
    expect(t.x).toBe(800 - 640);
    expect(t.y).toBe(500 - 400);
    // Both players inside the framed view.
    expect(700 - t.x).toBeGreaterThanOrEqual(0);
    expect(900 - t.x).toBeLessThanOrEqual(VIEW_W);
    expect(450 - t.y).toBeGreaterThanOrEqual(0);
    expect(550 - t.y).toBeLessThanOrEqual(VIEW_H);
  });

  it("clamps at world corners so the viewport never shows off-world", () => {
    const tl = computeCameraTarget([{ x: 30, y: 20 }], 640, 400, VIEW_W, VIEW_H, 2560, 1600, false);
    expect(tl).toEqual({ x: 0, y: 0 });
    const br = computeCameraTarget([{ x: 2530, y: 1580 }], 640, 400, VIEW_W, VIEW_H, 2560, 1600, false);
    expect(br).toEqual({ x: 2560 - VIEW_W, y: 1600 - VIEW_H });
  });

  it("cursor lead applies solo, is damped in co-op, and dies with sway off", () => {
    const solo = computeCameraTarget([{ x: 1280, y: 800 }], 1280, 400, VIEW_W, VIEW_H, 2560, 1600, true);
    const coop = computeCameraTarget([{ x: 1280, y: 800 }, { x: 1280, y: 800 }], 1280, 400, VIEW_W, VIEW_H, 2560, 1600, true);
    const noSway = computeCameraTarget([{ x: 1280, y: 800 }], 1280, 400, VIEW_W, VIEW_H, 2560, 1600, false);
    const soloLead = solo.x - (1280 - 640);
    const coopLead = coop.x - (1280 - 640);
    expect(soloLead).toBeGreaterThan(0);
    expect(coopLead).toBeGreaterThan(0);
    expect(coopLead).toBeLessThan(soloLead);
    expect(noSway.x).toBe(1280 - 640);
  });
});
