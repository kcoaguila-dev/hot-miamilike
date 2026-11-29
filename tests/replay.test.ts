// Velvet Trigger — Phase 5: Endless determinism/escalation and the
// replay-string proof: a recorded run replays to the exact same final
// FloorSnapshot hash.
import { describe, expect, it } from "vitest";
import { generateEndlessFloor } from "../src/sim/endless.js";
import {
  decodeReplay, dequantizeFrame, encodeReplay, quantizeFrame,
  replayToState, type ReplayRecord,
} from "../src/sim/replay.js";
import { createFloorStateFromDef, hashState, step } from "../src/sim/sim.js";
import { EMPTY_INPUT, type InputFrame } from "../src/sim/types.js";

function frame(p: Partial<InputFrame>): InputFrame {
  return { ...EMPTY_INPUT, ...p };
}

function scripted(i: number): InputFrame {
  return frame({
    moveX: Math.sin(i / 17) > 0 ? 1 : -1,
    moveY: Math.cos(i / 23) > 0 ? 1 : 0,
    aimAngle: (i % 256) / 256 * Math.PI * 2,
    fire: i % 14 < 5,
    dashPressed: i % 130 === 0,
    interactPressed: i % 85 === 0,
    throwPressed: i % 300 === 0,
    focusHeld: i % 240 < 60,
  });
}

describe("endless generation", () => {
  it("is deterministic per (seed, depth) and varies by depth", () => {
    expect(generateEndlessFloor(42, 3)).toEqual(generateEndlessFloor(42, 3));
    expect(generateEndlessFloor(42, 0)).not.toEqual(generateEndlessFloor(42, 1));
    expect(generateEndlessFloor(42, 0)).not.toEqual(generateEndlessFloor(7, 0));
  });

  it("escalates hostile count with depth and keeps every spawn safe", () => {
    const d0 = generateEndlessFloor(1987, 0);
    const d6 = generateEndlessFloor(1987, 6);
    expect(d6.enemies.length).toBeGreaterThan(d0.enemies.length);
    for (let depth = 0; depth < 8; depth++) {
      const def = generateEndlessFloor(1987, depth);
      for (const e of def.enemies) {
        // Never strictly inside a wall (template spawns may graze a wall
        // face — the sim's circle depenetration resolves those; generator
        // clones are held to a stricter 16px pad inside spawnSafe).
        expect(def.walls.some((w) => e.x > w.x && e.x < w.x + w.w && e.y > w.y && e.y < w.y + w.h)).toBe(false);
        // Never on top of the player start.
        expect(Math.hypot(e.x - def.playerStart.x, e.y - def.playerStart.y)).toBeGreaterThan(90);
      }
    }
  });
});

describe("replay strings", () => {
  it("a recorded contract run replays to the exact same final hash", () => {
    const rec: ReplayRecord = { v: 1, seed: 777, mask: "ram", floor: 0, endless: false, frames: [] };
    // Live run on quantized frames — exactly what the in-game recorder does.
    const state = replayStart(rec);
    for (let i = 0; i < 700; i++) {
      const q = quantizeFrame(scripted(i));
      rec.frames.push({ p1: q });
      step(state, dequantizeFrame(q));
      if (state.phase !== "playing") break;
    }
    const expected = hashState(state);
    const text = encodeReplay(rec);
    expect(text.startsWith("VT1.")).toBe(true);
    const decoded = decodeReplay(text);
    expect(decoded).toEqual(rec);
    expect(hashState(replayToState(decoded))).toBe(expected);
  });

  it("a recorded endless co-op run replays to the exact same final hash", () => {
    const rec: ReplayRecord = {
      v: 1, seed: 42, mask: "viper", floor: 2, endless: true, p2Mask: "ram", frames: [],
    };
    const state = replayStart(rec);
    for (let i = 0; i < 700; i++) {
      const q1 = quantizeFrame(scripted(i));
      const q2 = quantizeFrame(frame({
        moveX: Math.cos(i / 13) > 0 ? 1 : -1,
        aimAngle: ((i * 3) % 256) / 256 * Math.PI * 2,
        fire: i % 19 < 4,
        interactPressed: i % 95 === 0,
      }));
      rec.frames.push({ p1: q1, p2: q2 });
      step(state, dequantizeFrame(q1), dequantizeFrame(q2));
      if (state.phase !== "playing") break;
    }
    const expected = hashState(state);
    const decoded = decodeReplay(encodeReplay(rec));
    expect(decoded).toEqual(rec);
    expect(hashState(replayToState(decoded))).toBe(expected);
  });

  it("rejects foreign and truncated strings", () => {
    expect(() => decodeReplay("hello world")).toThrow();
    const rec: ReplayRecord = { v: 1, seed: 1, mask: "ghost", floor: 1, endless: false, frames: [{ p1: quantizeFrame(scripted(0)) }] };
    const text = encodeReplay(rec);
    expect(() => decodeReplay(text.slice(0, text.length - 6))).toThrow();
  });
});

import { createFloorState } from "../src/sim/sim.js";
import { addPlayer } from "../src/sim/player.js";
import type { GameState } from "../src/sim/types.js";

function replayStart(rec: ReplayRecord): GameState {
  const state = rec.endless
    ? createFloorStateFromDef(rec.mask, rec.seed, generateEndlessFloor(rec.seed, rec.floor), rec.floor, 0, 0, true)
    : createFloorState(rec.mask, rec.seed, rec.floor);
  if (rec.p2Mask) addPlayer(state, rec.p2Mask);
  return state;
}
