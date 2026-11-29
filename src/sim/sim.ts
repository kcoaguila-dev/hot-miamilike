// Velvet Trigger — simulation orchestrator. Thin by design: it assembles
// floor state, advances one fixed 60 Hz tick by delegating to the player,
// AI and combat modules, and owns snapshots/determinism hashing. All
// gameplay lives in player.ts / ai.ts / combat.ts. Pure: no DOM, no
// Pixi, no Math.random(), no Date.now().

import { dist } from "./geometry.js";
import { FLOORS } from "./floors.js";
import { createRng } from "./rng.js";
import { ENEMY_WEAPONS, WEAPONS } from "./weapons.js";
import { ENEMY_HP } from "./ai.js";
import { held } from "./combat.js";
import { hurtPlayer, isStanding, makePlayer, stepDowned, stepPlayer } from "./player.js";
import { stepEnemies } from "./ai.js";
import { stepProjectiles, stepThrown } from "./combat.js";
import type { FloorDef, GameState, InputFrame, MaskId, Snapshot } from "./types.js";
import { EMPTY_INPUT } from "./types.js";

// Public surface: the canonical names are createFloorState/stepSim; the
// original createGame/step names remain as aliases so existing imports
// (main, tests, debug bridge) keep working unchanged.
export {
  TICK, BLEED_OUT_TICKS, REVIVE_TICKS, REVIVE_RANGE, MASKS,
  makePlayer, isStanding, addPlayer,
} from "./player.js";
export { hasLineOfSight } from "./ai.js";
export { gradeFor } from "./combat.js";
export type { Door, Wall } from "./types.js";

export function createFloorState(mask: MaskId, seed = 1987, floorIndex = 0, carryScore = 0, deaths = 0): GameState {
  return createFloorStateFromDef(mask, seed, FLOORS[floorIndex]!, floorIndex, carryScore, deaths, false);
}

/** Build a floor from any FloorDef (Endless Remix generates its own). */
export function createFloorStateFromDef(
  mask: MaskId, seed: number, def: FloorDef, floorIndex: number,
  carryScore = 0, deaths = 0, endless = false,
): GameState {
  const rng = createRng(seed + floorIndex * 7919);
  const p1 = makePlayer(1, mask, def.playerStart.x, def.playerStart.y);
  const state: GameState = {
    tick: 0,
    floorIndex,
    endless,
    phase: "playing",
    mask,
    paletteId: def.paletteId,
    seed,
    rng,
    worldW: def.worldW,
    worldH: def.worldH,
    walls: def.walls.map((w) => ({ ...w, glass: w.glass ?? false, broken: false, desk: w.desk ?? false })),
    doors: def.doors.map((d, i) => ({ ...d, id: i, open: false })),
    player: p1,
    players: [p1],
    enemies: def.enemies.map((e, i) => ({
      id: i + 1,
      kind: e.kind,
      x: e.x, y: e.y, r: e.kind === "bruiser" ? 19 : 14,
      aim: 0,
      state: "patrol",
      hp: ENEMY_HP[e.kind],
      weapon: held(ENEMY_WEAPONS[e.kind]!),
      reactionTicks: 0, fireCooldown: 30 + i * 7,
      stunTicks: 0,
      patrol: e.patrol ?? [{ x: e.x, y: e.y }],
      patrolIdx: 0, patrolWait: 0,
      laserTicks: 0, disarmed: false, unarmedHits: 0,
      slideX: 0, slideY: 0, slideTicks: 0,
      alertedByNoise: false,
      lastSeenX: e.x, lastSeenY: e.y,
      scanTicks: 0,
    })),
    projectiles: [],
    thrown: [],
    floorWeapons: def.weapons.map((w, i) => ({ id: 1000 + i, x: w.x, y: w.y, weapon: held(w.kind) })),
    combo: { chain: 0, timerTicks: 0, mult: 1, score: carryScore, bestChain: 0, stylePoints: 0 },
    focusActive: false,
    timeTicks: 0,
    deaths,
    floorStartScore: carryScore,
    nextId: 5000,
    events: [],
  };
  return state;
}

// ---------- snapshots / determinism ----------

/** Backwards-compatible alias for createFloorState. */
export const createGame = createFloorState;

export function takeSnapshot(state: GameState): Snapshot {
  const { events: _events, ...rest } = state;
  return JSON.parse(JSON.stringify(rest)) as Snapshot;
}
export function restoreSnapshot(snap: Snapshot): GameState {
  const copy = JSON.parse(JSON.stringify(snap)) as Snapshot;
  const state = { ...copy, events: [] } as GameState;
  state.player = state.players[0]!; // re-alias after the JSON round-trip
  return state;
}
export function hashState(state: GameState): string {
  const { events: _e, ...rest } = state;
  const s = JSON.stringify(rest);
  let h1 = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h1 ^= s.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0");
}
export function stepSim(state: GameState, input: InputFrame, input2: InputFrame = EMPTY_INPUT): void {
  state.events = [];
  if (state.phase !== "playing") return;
  state.tick += 1;
  state.timeTicks += 1;
  const frames = [input, input2];

  // Reflex Focus: either standing player can hold it; world runs at 35%,
  // players at 90%. Each holder drains their own meter.
  state.focusActive = state.players.some(
    (pl, i) => isStanding(pl) && frames[i]!.focusHeld && pl.focusMeter > 0,
  );
  if (state.focusActive) {
    for (let i = 0; i < state.players.length; i++) {
      const pl = state.players[i]!;
      if (isStanding(pl) && frames[i]!.focusHeld) pl.focusMeter = Math.max(0, pl.focusMeter - 0.55);
    }
  }
  const worldScale = state.focusActive ? 0.35 : 1;
  const playerScale = state.focusActive ? 0.9 : 1;

  // Combo decay.
  if (state.combo.timerTicks > 0) {
    state.combo.timerTicks -= 1;
    if (state.combo.timerTicks === 0) { state.combo.chain = 0; state.combo.mult = 1; }
  }

  stepDowned(state);
  for (let i = 0; i < state.players.length; i++) {
    const pl = state.players[i]!;
    if (isStanding(pl)) stepPlayer(state, pl, frames[i]!, playerScale);
  }
  stepEnemies(state, worldScale);
  stepProjectiles(state, worldScale);
  stepThrown(state, worldScale);

  // Contact: alert melee enemies kill on touch.
  for (const e of state.enemies) {
    if (e.state !== "alert" || e.disarmed) continue;
    if (!WEAPONS[e.weapon.kind].melee) continue;
    for (const pl of state.players) {
      if (isStanding(pl) && dist(e.x, e.y, pl.x, pl.y) < e.r + pl.r + 2) hurtPlayer(state, pl);
    }
  }
}

/** Bleed-out countdown and partner revival for downed players. */

/** Backwards-compatible alias for stepSim. */
export const step = stepSim;
