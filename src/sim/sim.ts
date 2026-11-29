// Velvet Trigger — core deterministic simulation. 60 Hz fixed tick.
// Pure: no DOM, no Pixi, no Math.random(), no Date.now().

import { circleHitsBox, clamp, dist, moveCircle, segmentHitsBox, type Aabb } from "./geometry.js";
import { FLOORS } from "./floors.js";
import { createRng, nextFloat, nextRange } from "./rng.js";
import { ENEMY_WEAPONS, WEAPONS } from "./weapons.js";
import type {
  Door, Enemy, EnemyKind, GameState, HeldWeapon, InputFrame, MaskId, Player, Snapshot, Wall,
} from "./types.js";
import { EMPTY_INPUT } from "./types.js";

export const TICK = 1 / 60;
const PLAYER_SPEED = 265;
const SIGHT_RANGE = 540; // viewport-bounded: nothing engages from off-screen
const COMBO_WINDOW = 210; // 3.5s chain window
const DASH_TICKS = 8; // ~140ms of i-frames
const DASH_SPEED = 920;
const LASER_TELEGRAPH = 21; // 0.35s — the anti-HM2 fairness rule
export const BLEED_OUT_TICKS = 600; // 10s for a partner to reach a downed player
export const REVIVE_TICKS = 90; // 1.5s standing close to revive
export const REVIVE_RANGE = 48;

const ENEMY_SPEED: Record<EnemyKind, number> = {
  rusher: 250, grunt: 140, shotgunner: 120, marksman: 90, flanker: 220, bruiser: 105,
};
const ENEMY_HP: Record<EnemyKind, number> = {
  rusher: 1, grunt: 1, shotgunner: 1, marksman: 1, flanker: 1, bruiser: 3,
};
const REACTION: Record<EnemyKind, number> = {
  rusher: 7, grunt: 11, shotgunner: 11, marksman: 10, flanker: 9, bruiser: 13,
};

export const MASKS: Record<MaskId, { name: string; desc: string }> = {
  viper: { name: "Viper", desc: "Thrown weapons kill standard enemies instead of stunning." },
  ram: { name: "Ram", desc: "Door kicks shatter doors and launch enemies into each other." },
  ghost: { name: "Ghost", desc: "Start with a suppressed pistol. All your noise is halved." },
  chronos: { name: "Chronos", desc: "Bigger Reflex Focus meter, faster melee refill, shorter dash cooldown." },
};

function held(kind: HeldWeapon["kind"]): HeldWeapon {
  return { kind, ammo: WEAPONS[kind].ammo };
}

export function makePlayer(id: number, mask: MaskId, x: number, y: number): Player {
  const focusMax = mask === "chronos" ? 150 : 100;
  return {
    id, mask,
    x, y, r: 14,
    aim: -Math.PI / 2,
    weapon: mask === "ghost" ? held("suppressed") : held("fists"),
    swingTicks: 0, fireCooldown: 0,
    dashTicks: 0, dashCooldown: 0, dashDirX: 1, dashDirY: 0,
    iframes: 0,
    focusMeter: focusMax * 0.3, focusMax,
    dead: false, downed: false, downedTicks: 0, reviveTicks: 0, gone: false,
    campAnchorX: x, campAnchorY: y, campTicks: 0,
    killsThisFloor: 0,
  };
}

/** A player who can still act: alive, standing, not bled out. */
export function isStanding(p: Player): boolean {
  return !p.dead && !p.downed && !p.gone;
}

/** Drop-in local co-op: add player 2 next to player 1. Returns the new
 *  player, or null when co-op is already active. */
export function addPlayer(state: GameState, mask: MaskId): Player | null {
  if (state.players.length >= 2) return null;
  const p1 = state.player;
  const p2 = makePlayer(2, mask, p1.x + 42, p1.y + 26);
  // Keep the spawn inside the world; wall overlap resolves via movement.
  p2.x = clamp(p2.x, p2.r, state.worldW - p2.r);
  p2.y = clamp(p2.y, p2.r, state.worldH - p2.r);
  state.players.push(p2);
  return p2;
}

export function createGame(mask: MaskId, seed = 1987, floorIndex = 0, carryScore = 0, deaths = 0): GameState {
  const def = FLOORS[floorIndex]!;
  const rng = createRng(seed + floorIndex * 7919);
  const p1 = makePlayer(1, mask, def.playerStart.x, def.playerStart.y);
  const state: GameState = {
    tick: 0,
    floorIndex,
    phase: "playing",
    mask,
    paletteId: def.paletteId,
    seed,
    rng,
    worldW: def.worldW,
    worldH: def.worldH,
    walls: def.walls.map((w) => ({ ...w, glass: w.glass ?? false, broken: false })),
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
      laserTicks: 0, disarmed: false,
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

export function gradeFor(score: number, deaths: number, timeTicks: number): string {
  const timeBonus = Math.max(0, 9000 - timeTicks) ;
  const eff = score + timeBonus - deaths * 1500;
  if (eff >= 16000) return "S+";
  if (eff >= 12000) return "S";
  if (eff >= 9000) return "A";
  if (eff >= 6500) return "B";
  if (eff >= 4000) return "C";
  return "D";
}

// ---------- helpers ----------

function solidBoxes(state: GameState, forSight: boolean): Aabb[] {
  const boxes: Aabb[] = [];
  for (const w of state.walls) {
    if (w.glass && w.broken) continue;
    if (forSight && w.glass) continue; // glass is see-through
    boxes.push(w);
  }
  for (const d of state.doors) if (!d.open) boxes.push(d);
  return boxes;
}

function sightBlockers(state: GameState): Aabb[] {
  const boxes: Aabb[] = [];
  for (const w of state.walls) if (!w.glass) boxes.push(w);
  for (const d of state.doors) if (!d.open) boxes.push(d);
  return boxes;
}

function noiseBlockers(state: GameState): Aabb[] {
  // Sound travels through open doorways and broken glass, never through
  // solid walls or closed doors.
  const boxes: Aabb[] = [];
  for (const w of state.walls) if (!w.glass) boxes.push(w);
  for (const d of state.doors) if (!d.open) boxes.push(d);
  return boxes;
}

export function hasLineOfSight(state: GameState, x1: number, y1: number, x2: number, y2: number): boolean {
  const boxes = sightBlockers(state);
  for (const b of boxes) if (segmentHitsBox(x1, y1, x2, y2, b)) return false;
  return true;
}

function emitNoise(state: GameState, x: number, y: number, radius: number, sourceMask: MaskId = state.mask): void {
  const r = sourceMask === "ghost" ? radius * 0.5 : radius;
  const blockers = noiseBlockers(state);
  for (const e of state.enemies) {
    if (e.state === "dead" || e.state === "stunned") continue;
    if (dist(x, y, e.x, e.y) > r) continue;
    let blocked = false;
    for (const b of blockers) if (segmentHitsBox(x, y, e.x, e.y, b)) { blocked = true; break; }
    if (!blocked && e.state === "patrol") {
      e.state = "alert";
      e.reactionTicks = Math.max(e.reactionTicks, 8);
      e.alertedByNoise = true;
      e.lastSeenX = x; e.lastSeenY = y; // hunt the noise origin, not the player
    }
  }
}

function addComboKill(state: GameState, styleBonus: number): void {
  const c = state.combo;
  c.chain += 1;
  c.timerTicks = COMBO_WINDOW;
  c.bestChain = Math.max(c.bestChain, c.chain);
  c.mult = Math.min(10, 1 + Math.floor(c.chain / 3));
  c.score += Math.round(100 * c.mult) + styleBonus;
  c.stylePoints += styleBonus;
}

function refillFocus(player: Player, amount: number): void {
  player.focusMeter = Math.min(player.focusMax, player.focusMeter + amount);
}

function killEnemy(state: GameState, e: Enemy, opts: { byMelee?: boolean; byThrow?: boolean; style?: number; by?: Player }): void {
  if (e.state === "dead") return;
  e.state = "dead";
  e.hp = 0;
  const by = opts.by ?? state.player;
  by.killsThisFloor += 1;
  addComboKill(state, opts.style ?? 0);
  refillFocus(by, opts.byMelee ? (by.mask === "chronos" ? 22 : 16) : 12);
  if (opts.byMelee) by.dashCooldown = 0; // melee kill resets dash
  state.events.push({ type: "kill", x: e.x, y: e.y, kind: e.kind, byMelee: !!opts.byMelee, byThrow: !!opts.byThrow });
  // Dead enemies drop their weapon (bruisers drop only when disarmed first is false — they keep it simple: always drop).
  if (e.weapon.kind !== "fists") {
    state.floorWeapons.push({ id: state.nextId++, x: e.x + 10, y: e.y + 6, weapon: { ...e.weapon } });
  }
  if (state.enemies.every((en) => en.state === "dead")) {
    state.phase = state.floorIndex + 1 >= FLOORS.length ? "contractClear" : "floorClear";
    state.events.push({ type: "floorClear", floor: state.floorIndex });
  }
}

function stunEnemy(state: GameState, e: Enemy, ticks: number, by?: Player): void {
  if (e.state === "dead") return;
  e.state = "stunned";
  e.stunTicks = ticks;
  e.laserTicks = 0;
  refillFocus(by ?? state.player, 6);
  state.events.push({ type: "stun", x: e.x, y: e.y, kind: e.kind });
}

function damageEnemy(state: GameState, e: Enemy, opts: { byMelee?: boolean; byThrow?: boolean; shotgunClose?: boolean; by?: Player }): void {
  if (e.state === "dead") return;
  if (e.kind === "bruiser") {
    // Armored bruiser: shotgun at close range counts double; everything else chips 1.
    e.hp -= opts.shotgunClose ? 2 : 1;
    state.events.push({ type: "bruiserHit", x: e.x, y: e.y });
    if (e.hp <= 0) killEnemy(state, e, opts);
    else { e.state = "alert"; e.reactionTicks = Math.min(e.reactionTicks, 6); }
    return;
  }
  killEnemy(state, e, opts);
}

function hurtPlayer(state: GameState, p: Player): void {
  if (p.dead || p.downed || p.gone || p.iframes > 0 || p.dashTicks > 0) return;
  const partnerStanding = state.players.some((o) => o.id !== p.id && isStanding(o));
  if (state.players.length > 1 && partnerStanding) {
    // Co-op: downed, not dead — a partner can still pull you back up.
    p.downed = true;
    p.downedTicks = BLEED_OUT_TICKS;
    p.reviveTicks = 0;
    p.dashTicks = 0;
    state.events.push({ type: "playerDowned", x: p.x, y: p.y, playerId: p.id });
    return;
  }
  p.dead = true;
  state.events.push({ type: "playerDead", x: p.x, y: p.y });
  // The run ends when nobody is left standing to revive anyone.
  if (!state.players.some((o) => isStanding(o))) {
    state.phase = "dead";
    state.deaths += 1;
  }
}

// ---------- main step ----------

export function step(state: GameState, input: InputFrame, input2: InputFrame = EMPTY_INPUT): void {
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
function stepDowned(state: GameState): void {
  for (const p of state.players) {
    if (!p.downed || p.gone) continue;
    p.downedTicks -= 1;
    const partner = state.players.find((o) => o.id !== p.id && isStanding(o));
    if (partner && dist(partner.x, partner.y, p.x, p.y) < REVIVE_RANGE) {
      p.reviveTicks += 1;
      if (p.reviveTicks >= REVIVE_TICKS) {
        p.downed = false;
        p.reviveTicks = 0;
        p.iframes = 90; // 1.5s to get clear
        p.focusMeter = Math.max(p.focusMeter, 30);
        state.events.push({ type: "playerRevived", x: p.x, y: p.y, playerId: p.id });
        continue;
      }
    } else {
      p.reviveTicks = Math.max(0, p.reviveTicks - 2);
    }
    if (p.downedTicks <= 0) {
      p.downed = false;
      p.gone = true;
      p.dead = true;
      state.events.push({ type: "playerDead", x: p.x, y: p.y });
      if (!state.players.some((o) => isStanding(o))) {
        state.phase = "dead";
        state.deaths += 1;
      }
    }
  }
}

function stepPlayer(state: GameState, p: Player, input: InputFrame, scale: number): void {
  const boxes = solidBoxes(state, false);

  p.aim = input.aimAngle;
  if (p.fireCooldown > 0) p.fireCooldown -= 1;
  if (p.swingTicks > 0) p.swingTicks -= 1;
  if (p.dashCooldown > 0) p.dashCooldown -= 1;
  if (p.iframes > 0) p.iframes -= 1;
  // Anti-camper tracking: standing near one anchor while alerted enemies live.
  if (dist(p.x, p.y, p.campAnchorX, p.campAnchorY) > 90) {
    p.campAnchorX = p.x; p.campAnchorY = p.y; p.campTicks = 0;
  } else p.campTicks += 1;

  // Dash.
  if (input.dashPressed && p.dashCooldown <= 0 && p.dashTicks <= 0) {
    let dx = input.moveX;
    let dy = input.moveY;
    if (dx === 0 && dy === 0) { dx = Math.cos(p.aim); dy = Math.sin(p.aim); }
    const len = Math.hypot(dx, dy) || 1;
    p.dashDirX = dx / len; p.dashDirY = dy / len;
    p.dashTicks = DASH_TICKS;
    p.iframes = Math.max(p.iframes, DASH_TICKS);
    p.dashCooldown = p.mask === "chronos" ? 60 : 84;
    state.events.push({ type: "dash", x: p.x, y: p.y });
    emitNoise(state, p.x, p.y, 90, p.mask);
  }

  if (p.dashTicks > 0) {
    p.dashTicks -= 1;
    const stepLen = DASH_SPEED * TICK * scale;
    const fromX = p.x; const fromY = p.y;
    const res = moveCircle(p.x, p.y, p.r, p.dashDirX * stepLen, p.dashDirY * stepLen, boxes);
    p.x = clamp(res.x, p.r, state.worldW - p.r);
    p.y = clamp(res.y, p.r, state.worldH - p.r);
    // Dash bursts through glass and stunned enemies.
    for (const w of state.walls) {
      if (w.glass && !w.broken && circleHitsBox(p.x, p.y, p.r + 4, w)) {
        w.broken = true;
        state.events.push({ type: "glassBreak", x: (w.x + w.w / 2), y: (w.y + w.h / 2) });
        emitNoise(state, p.x, p.y, 200, p.mask);
      }
    }
    void fromX; void fromY;
  } else {
    const len = Math.hypot(input.moveX, input.moveY);
    if (len > 0.01) {
      const nx = (input.moveX / Math.max(1, len)) * Math.min(1, len);
      const ny = (input.moveY / Math.max(1, len)) * Math.min(1, len);
      const res = moveCircle(p.x, p.y, p.r, nx * PLAYER_SPEED * TICK * scale, ny * PLAYER_SPEED * TICK * scale, boxes);
      p.x = clamp(res.x, p.r, state.worldW - p.r);
      p.y = clamp(res.y, p.r, state.worldH - p.r);
    }
  }

  // Interact: door kick > execute > pickup (context priority).
  if (input.interactPressed) handleInteract(state, p);

  // Throw weapon (RMB): stuns, disarms bruisers; Viper mask kills standards.
  if (input.throwPressed && p.weapon.kind !== "fists") {
    const w = p.weapon;
    state.thrown.push({
      x: p.x + Math.cos(p.aim) * 18, y: p.y + Math.sin(p.aim) * 18,
      vx: Math.cos(p.aim) * 640, vy: Math.sin(p.aim) * 640,
      weapon: { ...w }, life: 90, dead: false, owner: p.id, ownerMask: p.mask,
    });
    p.weapon = held("fists");
    state.events.push({ type: "throw", x: p.x, y: p.y });
    emitNoise(state, p.x, p.y, 80, p.mask);
  }

  // Fire / swing.
  if (input.fire && p.fireCooldown <= 0) {
    const def = WEAPONS[p.weapon.kind];
    if (def.melee) {
      p.fireCooldown = def.cooldownTicks;
      p.swingTicks = 8;
      state.events.push({ type: "meleeSwing", x: p.x, y: p.y, angle: p.aim });
      emitNoise(state, p.x, p.y, def.noiseRadius, p.mask);
      // Melee arc: range + 65-degree cone.
      for (const e of state.enemies) {
        if (e.state === "dead") continue;
        const d = dist(p.x, p.y, e.x, e.y);
        if (d > def.range + e.r) continue;
        const ang = Math.atan2(e.y - p.y, e.x - p.x);
        let diff = Math.abs(ang - p.aim);
        if (diff > Math.PI) diff = 2 * Math.PI - diff;
        if (diff < 1.15 || d < 26) {
          if (e.state === "stunned") killEnemy(state, e, { byMelee: true, style: 50, by: p });
          else damageEnemy(state, e, { byMelee: true, by: p });
        }
      }
      // Melee also smashes glass in reach.
      for (const w of state.walls) {
        if (w.glass && !w.broken && circleHitsBox(p.x + Math.cos(p.aim) * 30, p.y + Math.sin(p.aim) * 30, 18, w)) {
          w.broken = true;
          state.events.push({ type: "glassBreak", x: w.x + w.w / 2, y: w.y + w.h / 2 });
        }
      }
    } else if (p.weapon.ammo > 0) {
      p.weapon.ammo -= 1;
      p.fireCooldown = def.cooldownTicks;
      for (let i = 0; i < def.pellets; i++) {
        const spread = (nextFloat(state.rng) - 0.5) * 2 * def.spreadRad;
        const a = p.aim + spread;
        state.projectiles.push({
          x: p.x + Math.cos(p.aim) * 20, y: p.y + Math.sin(p.aim) * 20,
          vx: Math.cos(a) * def.projectileSpeed, vy: Math.sin(a) * def.projectileSpeed,
          friendly: true, owner: p.id, kind: p.weapon.kind, life: Math.ceil(def.range / def.projectileSpeed * 60), dead: false,
        });
      }
      state.events.push({ type: "shot", x: p.x, y: p.y, kind: p.weapon.kind, friendly: true });
      emitNoise(state, p.x, p.y, def.noiseRadius, p.mask);
    }
  }
}

function handleInteract(state: GameState, p: Player): void {
  // 1) Door kick: a closed door whose slab is within reach. Distance is
  // measured to the door rectangle (closest point), not its centre, so
  // standing against the wall anywhere along the door triggers the kick.
  for (const d of state.doors) {
    if (d.open) continue;
    const cx = d.x + d.w / 2;
    const cy = d.y + d.h / 2;
    const nearX = Math.max(d.x, Math.min(p.x, d.x + d.w));
    const nearY = Math.max(d.y, Math.min(p.y, d.y + d.h));
    if (dist(p.x, p.y, nearX, nearY) < 56) {
      d.open = true;
      state.events.push({ type: "doorKick", x: cx, y: cy });
      emitNoise(state, p.x, p.y, 170, p.mask);
      // Stun cone through the doorway.
      const coneR = p.mask === "ram" ? 130 : 95;
      for (const e of state.enemies) {
        if (e.state === "dead") continue;
        if (dist(cx, cy, e.x, e.y) < coneR + e.r) {
          if (p.mask === "ram") {
            // Launch: slide away from the door; hitting another enemy stuns both.
            e.slideX = (e.x - cx); e.slideY = (e.y - cy);
            const l = Math.hypot(e.slideX, e.slideY) || 1;
            e.slideX = (e.slideX / l) * 260; e.slideY = (e.slideY / l) * 260;
            e.slideTicks = 14;
          }
          stunEnemy(state, e, 150, p);
          state.combo.score += 25;
          state.combo.stylePoints += 25;
        }
      }
      return;
    }
  }
  // 2) Execute a stunned enemy.
  for (const e of state.enemies) {
    if (e.state === "stunned" && dist(p.x, p.y, e.x, e.y) < 52) {
      state.events.push({ type: "execute", x: e.x, y: e.y });
      refillFocus(p, 8);
      if (e.kind === "bruiser" && !e.disarmed) {
        e.hp -= 2;
        if (e.hp <= 0) killEnemy(state, e, { style: 75, by: p });
        else { e.state = "alert"; e.stunTicks = 0; }
      } else killEnemy(state, e, { style: 75, by: p });
      return;
    }
  }
  // 3) Pick up nearest floor weapon (drops current gun as a floor weapon).
  let best: (typeof state.floorWeapons)[number] | undefined;
  let bestD = 46;
  for (const fw of state.floorWeapons) {
    const d = dist(p.x, p.y, fw.x, fw.y);
    if (d < bestD) { bestD = d; best = fw; }
  }
  if (best) {
    const old = p.weapon;
    p.weapon = { ...best.weapon };
    state.floorWeapons = state.floorWeapons.filter((f) => f.id !== best!.id);
    if (old.kind !== "fists") {
      state.floorWeapons.push({ id: state.nextId++, x: p.x + 14, y: p.y + 10, weapon: old });
    }
    state.events.push({ type: "pickup", x: p.x, y: p.y, kind: p.weapon.kind });
  }
}

// ---------------------------------------------------------------------------
// Flow field: BFS over a 32px grid from the player's cell, rebuilt every
// tick from the current walls/doors/glass. Alert enemies without line of
// sight descend this field instead of beelining into partitions — that is
// what routes them through doorways on the zig-zag floors. Derived state
// only: a pure function of GameState, never stored or snapshotted.
// ---------------------------------------------------------------------------
const FLOW_CELL = 32;
interface FlowField { cols: number; rows: number; data: Int32Array }

function buildFlowField(state: GameState): FlowField {
  const cols = Math.ceil(state.worldW / FLOW_CELL);
  const rows = Math.ceil(state.worldH / FLOW_CELL);
  const data = new Int32Array(cols * rows).fill(-1);
  const boxes = solidBoxes(state, false);
  const passable = (cx: number, cy: number): boolean => {
    const x = cx * FLOW_CELL + FLOW_CELL / 2;
    const y = cy * FLOW_CELL + FLOW_CELL / 2;
    for (const b of boxes) {
      if (x > b.x - 13 && x < b.x + b.w + 13 && y > b.y - 13 && y < b.y + b.h + 13) return false;
    }
    return true;
  };
  const sources: { x: number; y: number }[] = [];
  const sourcePlayers = state.players.filter(isStanding);
  for (const sp of sourcePlayers.length > 0 ? sourcePlayers : [state.player]) {
    let sx = Math.floor(sp.x / FLOW_CELL);
    let sy = Math.floor(sp.y / FLOW_CELL);
    if (!passable(sx, sy)) {
      // Player hugging a wall: take the nearest passable cell as a source.
      let found = false;
      for (let r = 1; r <= 3 && !found; r++) {
        for (let dx = -r; dx <= r && !found; dx++) {
          for (let dy = -r; dy <= r && !found; dy++) {
            const nx = sx + dx; const ny = sy + dy;
            if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && passable(nx, ny)) { sx = nx; sy = ny; found = true; }
          }
        }
      }
      if (!found) continue;
    }
    sources.push({ x: sx, y: sy });
  }
  if (sources.length === 0) return { cols, rows, data };
  const queue: number[] = [];
  for (const src of sources) {
    const idx = src.x + src.y * cols;
    if (data[idx] !== 0) { data[idx] = 0; queue.push(idx); }
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    const cx = cur % cols;
    const cy = Math.floor(cur / cols);
    const dv = data[cur]! + 1;
    const neighbours = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
    for (const [nx, ny] of neighbours) {
      if (nx! < 0 || ny! < 0 || nx! >= cols || ny! >= rows) continue;
      const ni = nx! + ny! * cols;
      if (data[ni] !== -1 || !passable(nx!, ny!)) continue;
      data[ni] = dv;
      queue.push(ni);
    }
  }
  return { cols, rows, data };
}

function stepEnemies(state: GameState, scale: number): void {
  const boxes = solidBoxes(state, false);
  const flow = buildFlowField(state);
  const standing = state.players.filter(isStanding);
  for (const e of state.enemies) {
    if (e.state === "dead") continue;
    if (e.fireCooldown > 0) e.fireCooldown -= 1;

    if (e.slideTicks > 0) {
      e.slideTicks -= 1;
      const res = moveCircle(e.x, e.y, e.r, e.slideX * TICK, e.slideY * TICK, boxes);
      e.x = res.x; e.y = res.y;
      // Ram launch: sliding into another enemy stuns that enemy too.
      for (const other of state.enemies) {
        if (other.id !== e.id && other.state !== "dead" && other.state !== "stunned" && dist(e.x, e.y, other.x, other.y) < e.r + other.r + 2) {
          stunEnemy(state, other, 150);
        }
      }
    }

    if (e.state === "stunned") {
      e.stunTicks -= 1;
      if (e.stunTicks <= 0) { e.state = "alert"; e.reactionTicks = 10; }
      continue;
    }

    // Targeting: the nearest SEEN standing player is the live target; the
    // nearest standing player overall is the fallback for movement. Downed
    // players are never targeted.
    let seenP: Player | null = null;
    let seenD = Infinity;
    let nearP: Player | null = null;
    let nearD = Infinity;
    for (const pl of standing) {
      const dd = dist(e.x, e.y, pl.x, pl.y);
      if (dd < nearD) { nearD = dd; nearP = pl; }
      if (dd < SIGHT_RANGE && dd < seenD && hasLineOfSight(state, e.x, e.y, pl.x, pl.y)) { seenD = dd; seenP = pl; }
    }
    const sees = seenP !== null;
    const tp = seenP ?? nearP;
    if (sees) { e.lastSeenX = seenP!.x; e.lastSeenY = seenP!.y; e.scanTicks = 0; }

    if (e.state === "patrol") {
      if (sees) { e.state = "alert"; e.reactionTicks = REACTION[e.kind]; continue; }
      // Patrol between waypoints.
      const target = e.patrol[e.patrolIdx];
      if (target) {
        if (dist(e.x, e.y, target.x, target.y) < 8) {
          if (e.patrolWait > 0) { e.patrolWait -= 1; continue; }
          e.patrolIdx = (e.patrolIdx + 1) % e.patrol.length;
          e.patrolWait = 40;
        } else {
          const a = Math.atan2(target.y - e.y, target.x - e.x);
          e.aim = a;
          const res = moveCircle(e.x, e.y, e.r, Math.cos(a) * 62 * TICK * scale, Math.sin(a) * 62 * TICK * scale, boxes);
          e.x = res.x; e.y = res.y;
        }
      }
      continue;
    }

    // Alert.
    if (!tp) continue; // nobody standing (all downed): hold position
    const p = tp;
    const d = dist(e.x, e.y, p.x, p.y);
    if (e.reactionTicks > 0) { e.reactionTicks -= 1; if (sees) e.aim = Math.atan2(p.y - e.y, p.x - e.x); continue; }
    if (!sees) {
      e.laserTicks = 0; // a telegraph never survives losing sight
      // No live sight: hunt the last-seen (or noise) position via the flow
      // field, scan there briefly, then give up back to patrol. Enemies
      // never path toward the player's live position without seeing it.
      const huntSpeed = ENEMY_SPEED[e.kind] * (e.kind === "flanker" ? 0.85 : 0.65) * scale;
      if (dist(e.x, e.y, e.lastSeenX, e.lastSeenY) > 16) {
        e.aim = Math.atan2(e.lastSeenY - e.y, e.lastSeenX - e.x);
        moveToward(state, e, e.lastSeenX, e.lastSeenY, huntSpeed, boxes, flow);
      } else if (e.scanTicks < 70) {
        e.scanTicks += 1;
        e.aim += 0.045; // slow scan sweep
      } else {
        e.state = "patrol";
        e.alertedByNoise = false;
        e.scanTicks = 0;
      }
      continue;
    }
    e.aim = Math.atan2(p.y - e.y, p.x - e.x);

    // Enemies open doors on contact instead of getting stuck on them.
    for (const door of state.doors) {
      if (!door.open && circleHitsBox(e.x, e.y, e.r + 6, door)) {
        door.open = true;
        state.events.push({ type: "doorOpen", x: door.x + door.w / 2, y: door.y + door.h / 2 });
      }
    }

    switch (e.kind) {
      case "rusher": {
        moveToward(state, e, p.x, p.y, ENEMY_SPEED.rusher * scale, boxes, flow);
        break;
      }
      case "grunt": {
        if (d > 250) moveToward(state, e, p.x, p.y, ENEMY_SPEED.grunt * scale, boxes, flow);
        else if (d < 150) moveToward(state, e, e.x - (p.x - e.x), e.y - (p.y - e.y), ENEMY_SPEED.grunt * 0.7 * scale, boxes, flow);
        if (sees && e.fireCooldown <= 0 && !e.disarmed) enemyShoot(state, e, 24);
        break;
      }
      case "shotgunner": {
        if (d > 175) moveToward(state, e, p.x, p.y, ENEMY_SPEED.shotgunner * scale, boxes, flow);
        if (sees && e.fireCooldown <= 0 && !e.disarmed) enemyShoot(state, e, 46);
        break;
      }
      case "marksman": {
        if (sees && !e.disarmed) {
          if (e.laserTicks === 0 && e.fireCooldown <= 0) e.laserTicks = LASER_TELEGRAPH;
          if (e.laserTicks > 0) {
            e.laserTicks -= 1;
            if (e.laserTicks === 0) {
              // Fire only if LOS held through the whole telegraph.
              if (hasLineOfSight(state, e.x, e.y, p.x, p.y)) {
                const a = Math.atan2(p.y - e.y, p.x - e.x);
                state.projectiles.push({
                  x: e.x + Math.cos(a) * 20, y: e.y + Math.sin(a) * 20,
                  vx: Math.cos(a) * 1400, vy: Math.sin(a) * 1400,
                  friendly: false, owner: 0, kind: "laser", life: 60, dead: false,
                });
                state.events.push({ type: "laserFire", x: e.x, y: e.y, toX: p.x, toY: p.y });
                state.events.push({ type: "shot", x: e.x, y: e.y, kind: "laser", friendly: false });
              }
              e.fireCooldown = 95;
            }
          }
        } else e.laserTicks = 0;
        break;
      }
      case "flanker": {
        // Anti-camper: if the player camps one anchor, the flanker speeds up
        // and beelines; otherwise it arcs in from the side.
        const camping = p.campTicks > 180;
        const speed = ENEMY_SPEED.flanker * (camping ? 1.35 : 1) * scale;
        const sideX = camping ? p.x : p.x + Math.cos(e.aim + Math.PI / 2) * 120;
        const sideY = camping ? p.y : p.y + Math.sin(e.aim + Math.PI / 2) * 120;
        moveToward(state, e, sideX, sideY, speed, boxes, flow);
        if (sees && d < 300 && e.fireCooldown <= 0 && !e.disarmed) enemyShoot(state, e, 30);
        break;
      }
      case "bruiser": {
        if (d > 190) moveToward(state, e, p.x, p.y, ENEMY_SPEED.bruiser * scale, boxes, flow);
        if (e.disarmed) {
          // Disarmed bruiser charges for melee.
          moveToward(state, e, p.x, p.y, ENEMY_SPEED.bruiser * 1.5 * scale, boxes, flow);
          if (d < e.r + p.r + 4) hurtPlayer(state, p);
        } else if (sees && e.fireCooldown <= 0) enemyShoot(state, e, 52);
        break;
      }
    }
  }
}

function moveToward(state: GameState, e: Enemy, tx: number, ty: number, speed: number, boxes: Aabb[], flow?: FlowField): void {
  const d = dist(e.x, e.y, tx, ty);
  if (d < 4) return;
  let gx = tx;
  let gy = ty;
  // No line of sight to the target: descend the flow field toward the
  // player's cell instead of sliding along the blocking wall.
  if (flow && !hasLineOfSight(state, e.x, e.y, tx, ty)) {
    const cx = Math.floor(e.x / FLOW_CELL);
    const cy = Math.floor(e.y / FLOW_CELL);
    const own = flow.data[cx + cy * flow.cols] ?? -1;
    if (own > 0) {
      let best = own;
      let bx = -1;
      let by = -1;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx; const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= flow.cols || ny >= flow.rows) continue;
          const v = flow.data[nx + ny * flow.cols]!;
          if (v >= 0 && v < best) { best = v; bx = nx; by = ny; }
        }
      }
      if (bx >= 0) { gx = bx * FLOW_CELL + FLOW_CELL / 2; gy = by * FLOW_CELL + FLOW_CELL / 2; }
    }
  }
  const a = Math.atan2(gy - e.y, gx - e.x);
  const res = moveCircle(e.x, e.y, e.r, Math.cos(a) * speed * TICK, Math.sin(a) * speed * TICK, boxes);
  e.x = clamp(res.x, e.r, state.worldW - e.r);
  e.y = clamp(res.y, e.r, state.worldH - e.r);
}

function enemyShoot(state: GameState, e: Enemy, cooldown: number): void {
  const def = WEAPONS[e.weapon.kind];
  if (e.weapon.ammo === 0) { e.fireCooldown = 30; return; }
  if (e.weapon.ammo > 0) e.weapon.ammo -= 1;
  e.fireCooldown = cooldown + Math.floor(nextRange(state.rng, 0, 14));
  for (let i = 0; i < Math.max(1, def.pellets); i++) {
    const spread = (nextFloat(state.rng) - 0.5) * 2 * def.spreadRad + (nextFloat(state.rng) - 0.5) * 0.05;
    const a = e.aim + spread;
    state.projectiles.push({
      x: e.x + Math.cos(e.aim) * 20, y: e.y + Math.sin(e.aim) * 20,
      vx: Math.cos(a) * def.projectileSpeed, vy: Math.sin(a) * def.projectileSpeed,
      friendly: false, owner: 0, kind: e.weapon.kind, life: Math.ceil(def.range / def.projectileSpeed * 60), dead: false,
    });
  }
  state.events.push({ type: "shot", x: e.x, y: e.y, kind: e.weapon.kind, friendly: false });
}

function stepProjectiles(state: GameState, scale: number): void {
  const boxes = solidBoxes(state, false);
  for (const pr of state.projectiles) {
    if (pr.dead) continue;
    pr.life -= 1;
    if (pr.life <= 0) { pr.dead = true; continue; }
    const steps = 3;
    for (let s = 0; s < steps && !pr.dead; s++) {
      pr.x += (pr.vx * TICK * scale) / steps;
      pr.y += (pr.vy * TICK * scale) / steps;
      // Walls / glass.
      for (const w of state.walls) {
        if (w.glass && w.broken) continue;
        if (pr.x >= w.x && pr.x <= w.x + w.w && pr.y >= w.y && pr.y <= w.y + w.h) {
          if (w.glass) {
            w.broken = true;
            state.events.push({ type: "glassBreak", x: w.x + w.w / 2, y: w.y + w.h / 2 });
          }
          pr.dead = true;
          break;
        }
      }
      if (pr.dead) break;
      for (const d of state.doors) {
        if (!d.open && pr.x >= d.x && pr.x <= d.x + d.w && pr.y >= d.y && pr.y <= d.y + d.h) { pr.dead = true; break; }
      }
      if (pr.dead) break;
      void boxes;
      if (pr.friendly) {
        for (const e of state.enemies) {
          if (e.state === "dead") continue;
          if (dist(pr.x, pr.y, e.x, e.y) < e.r + 3) {
            pr.dead = true;
            const close = pr.kind === "shotgun" && dist(pr.x, pr.y, e.x, e.y) < 200;
            const by = state.players.find((o) => o.id === pr.owner) ?? state.player;
            if (e.state === "stunned") killEnemy(state, e, { by });
            else damageEnemy(state, e, { shotgunClose: close, by });
            break;
          }
        }
      } else {
        for (const pl of state.players) {
          if (!isStanding(pl)) continue;
          if (dist(pr.x, pr.y, pl.x, pl.y) < pl.r + 3) {
            pr.dead = true;
            hurtPlayer(state, pl);
            break;
          }
        }
      }
    }
  }
  state.projectiles = state.projectiles.filter((pr) => !pr.dead);
}

function stepThrown(state: GameState, scale: number): void {
  const boxes = solidBoxes(state, false);
  for (const t of state.thrown) {
    if (t.dead) continue;
    t.life -= 1;
    t.x += t.vx * TICK * scale;
    t.y += t.vy * TICK * scale;
    let landed = t.life <= 0;
    for (const b of boxes) {
      if (t.x >= b.x && t.x <= b.x + b.w && t.y >= b.y && t.y <= b.y + b.h) { landed = true; break; }
    }
    if (!landed) {
      for (const e of state.enemies) {
        if (e.state === "dead") continue;
        if (dist(t.x, t.y, e.x, e.y) < e.r + 6) {
          landed = true;
          const by = state.players.find((o) => o.id === t.owner) ?? state.player;
          if (t.ownerMask === "viper" && e.kind !== "bruiser") {
            killEnemy(state, e, { byThrow: true, style: 60, by });
          } else if (e.kind === "bruiser") {
            e.disarmed = true;
            e.weapon = held("fists");
            stunEnemy(state, e, 170, by);
            state.combo.score += 40;
          } else {
            stunEnemy(state, e, 170, by);
            state.combo.score += 30;
            state.combo.stylePoints += 30;
          }
          break;
        }
      }
    }
    if (landed) {
      t.dead = true;
      state.floorWeapons.push({ id: state.nextId++, x: t.x, y: t.y, weapon: { ...t.weapon } });
    }
  }
  state.thrown = state.thrown.filter((t) => !t.dead);
}

export type { Door, Wall };
