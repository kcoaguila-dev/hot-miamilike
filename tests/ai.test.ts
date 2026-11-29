import { describe, it, expect } from "vitest";
import { createGame, step, hasLineOfSight } from "../src/sim/sim.js";
import { EMPTY_INPUT } from "../src/sim/types.js";

const dist = (x1: number, y1: number, x2: number, y2: number) => Math.hypot(x2 - x1, y2 - y1);

describe("spawn safety (playtest regression)", () => {
  it("no enemy on any floor has line of sight to the spawn point in sight range", () => {
    for (let floor = 0; floor < 3; floor++) {
      const s = createGame("viper", 1, floor);
      for (const e of s.enemies) {
        const d = dist(e.x, e.y, s.player.x, s.player.y);
        if (d < 540) {
          expect(hasLineOfSight(s, e.x, e.y, s.player.x, s.player.y),
            `floor ${floor + 1}: ${e.kind} at (${e.x},${e.y}) can see spawn`).toBe(false);
        }
      }
    }
  });
});

describe("spawn safety: idle player (browser playtest regression)", () => {
  it("a stationary player at the Floor 1 spawn is never engaged for 20 seconds", () => {
    const s = createGame("viper", 99, 0);
    for (let i = 0; i < 1200; i++) step(s, EMPTY_INPUT);
    expect(s.player.dead).toBe(false);
    expect(s.enemies.every((e) => e.state === "patrol")).toBe(true);
  });
});

describe("enemy AI quality: flow-field routing + last-seen hunting", () => {
  it("an alert rusher routes through both doors on the Floor 3 zig-zag instead of stalling on a partition", () => {
    const s = createGame("viper", 3, 2); // Floor 3 — Penthouse Vault
    s.player.x = 1150; s.player.y = 130; // top band, far east
    const r = s.enemies.find((e) => e.kind === "rusher" && e.x > 900)!; // bottom band (1040,620)
    r.state = "alert"; r.reactionTicks = 0;
    r.lastSeenX = s.player.x; r.lastSeenY = s.player.y; // it saw the player flee up there
    let arrived = false;
    for (let i = 0; i < 2400 && !arrived; i++) {
      step(s, EMPTY_INPUT);
      if (s.player.dead || dist(r.x, r.y, s.player.x, s.player.y) < 50) arrived = true;
    }
    expect(arrived).toBe(true);
  });

  it("a grunt that loses sight hunts the last-seen point, not the player's live position", () => {
    const s = createGame("viper", 5, 0); // Floor 1
    const g = s.enemies.find((e) => e.kind === "grunt" && e.x === 420)!; // top-left room
    s.player.x = 420; s.player.y = 320; // in plain sight below the grunt
    g.state = "alert"; g.reactionTicks = 0;
    step(s, EMPTY_INPUT); // registers lastSeen = (420,320)
    expect(Math.hypot(g.lastSeenX - 420, g.lastSeenY - 320)).toBeLessThan(2);
    // Player vanishes to the far bottom-right corner (no LOS from the grunt).
    s.player.x = 1100; s.player.y = 700;
    let minToLastSeen = Infinity;
    for (let i = 0; i < 400; i++) {
      step(s, EMPTY_INPUT);
      minToLastSeen = Math.min(minToLastSeen, dist(g.x, g.y, 420, 320));
    }
    // It went to where it last saw the player…
    expect(minToLastSeen).toBeLessThan(60);
    // …and never x-ray tracked the player's new position.
    expect(dist(g.x, g.y, s.player.x, s.player.y)).toBeGreaterThan(300);
  });

  it("a hunting enemy gives up and returns to patrol after scanning", () => {
    const s = createGame("viper", 5, 0);
    const g = s.enemies.find((e) => e.kind === "grunt" && e.x === 420)!;
    // Isolate g: with the full floor alive, the teleported player gets
    // killed by the bottom-room enemies and the world freezes on death.
    for (const e of s.enemies) if (e !== g) e.state = "dead";
    s.player.x = 420; s.player.y = 320;
    g.state = "alert"; g.reactionTicks = 0;
    step(s, EMPTY_INPUT);
    s.player.x = 1100; s.player.y = 700;
    let gaveUp = false;
    for (let i = 0; i < 1200 && !gaveUp; i++) {
      step(s, EMPTY_INPUT);
      if ((g.state as string) === "patrol") gaveUp = true;
    }
    expect(gaveUp).toBe(true);
  });
});
