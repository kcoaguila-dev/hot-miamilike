// Velvet Trigger — AI module: sound propagation, sight, flow-field
// routing, and the enemy FSMs (5 archetypes + Armored Bruiser, Marksman
// 0.35s laser telegraph, Flanker anti-camper). Pure: no DOM, no Pixi,
// no Math.random(), no Date.now().

import { circleHitsBox, clamp, dist, moveCircle, segmentHitsBox, type Aabb } from "./geometry.js";
import { WEAPONS } from "./weapons.js";
import { enemyShoot, stunEnemy } from "./combat.js";
import { hurtPlayer, isStanding, TICK } from "./player.js";
import type { Enemy, EnemyKind, GameState, MaskId, Player } from "./types.js";

export const SIGHT_RANGE = 540; // viewport-bounded: nothing engages from off-screen
const LASER_TELEGRAPH = 21; // 0.35s — the anti-HM2 fairness rule
const ENEMY_SPEED: Record<EnemyKind, number> = {
  rusher: 250, grunt: 140, shotgunner: 120, marksman: 90, flanker: 220, bruiser: 105,
};
export const ENEMY_HP: Record<EnemyKind, number> = {
  rusher: 1, grunt: 1, shotgunner: 1, marksman: 1, flanker: 1, bruiser: 3,
};
const REACTION: Record<EnemyKind, number> = {
  // Fairness window ~0.28-0.33s (17-20 ticks at 60Hz) for ranged kinds:
  // Kazuo's playtest call — lethality comes from damage and density,
  // never from sub-human reaction times.
  rusher: 11, grunt: 17, shotgunner: 18, marksman: 16, flanker: 15, bruiser: 19,
};
export function solidBoxes(state: GameState, forSight: boolean): Aabb[] {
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
export function emitNoise(state: GameState, x: number, y: number, radius: number, sourceMask: MaskId = state.mask): void {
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
const FLOW_CELL = 32;
export interface FlowField { cols: number; rows: number; data: Int32Array }
// ---------------------------------------------------------------------------
// Flow field: BFS over a 32px grid from the player's cell, rebuilt every
// tick from the current walls/doors/glass. Alert enemies without line of
// sight descend this field instead of beelining into partitions — that is
// what routes them through doorways on the zig-zag floors. Derived state
// only: a pure function of GameState, never stored or snapshotted.
// ---------------------------------------------------------------------------
export function buildFlowField(state: GameState): FlowField {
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
export function stepEnemies(state: GameState, scale: number): void {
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
        if (e.disarmed || e.weapon.kind === "fists") {
          // Melee fallback: disarmed, or the gun ran dry and was dropped
          // (enemyShoot) — charge the player like the disarmed bruiser
          // instead of standing idle. Contact hit mirrors the bruiser
          // pattern (the sim contact loop skips disarmed enemies).
          moveToward(state, e, p.x, p.y, ENEMY_SPEED[e.kind] * 1.2 * scale, boxes, flow);
          if (d < e.r + p.r + 4) hurtPlayer(state, p);
          break;
        }
        if (d > 250) moveToward(state, e, p.x, p.y, ENEMY_SPEED.grunt * scale, boxes, flow);
        else if (d < 150) moveToward(state, e, e.x - (p.x - e.x), e.y - (p.y - e.y), ENEMY_SPEED.grunt * 0.7 * scale, boxes, flow);
        if (sees && e.fireCooldown <= 0 && !e.disarmed) enemyShoot(state, e, 24);
        break;
      }
      case "shotgunner": {
        if (e.disarmed || e.weapon.kind === "fists") {
          // Melee fallback: disarmed, or the gun ran dry and was dropped
          // (enemyShoot) — charge the player like the disarmed bruiser
          // instead of standing idle. Contact hit mirrors the bruiser
          // pattern (the sim contact loop skips disarmed enemies).
          moveToward(state, e, p.x, p.y, ENEMY_SPEED[e.kind] * 1.2 * scale, boxes, flow);
          if (d < e.r + p.r + 4) hurtPlayer(state, p);
          break;
        }
        if (d > 175) moveToward(state, e, p.x, p.y, ENEMY_SPEED.shotgunner * scale, boxes, flow);
        if (sees && e.fireCooldown <= 0 && !e.disarmed) enemyShoot(state, e, 46);
        break;
      }
      case "marksman": {
        if (e.disarmed || e.weapon.kind === "fists") {
          // Melee fallback: disarmed, or the gun ran dry and was dropped
          // (enemyShoot) — charge the player like the disarmed bruiser
          // instead of standing idle. Contact hit mirrors the bruiser
          // pattern (the sim contact loop skips disarmed enemies).
          moveToward(state, e, p.x, p.y, ENEMY_SPEED[e.kind] * 1.2 * scale, boxes, flow);
          if (d < e.r + p.r + 4) hurtPlayer(state, p);
          break;
        }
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
        if (e.disarmed || e.weapon.kind === "fists") {
          // Melee fallback: disarmed, or the gun ran dry and was dropped
          // (enemyShoot) — charge the player like the disarmed bruiser
          // instead of standing idle. Contact hit mirrors the bruiser
          // pattern (the sim contact loop skips disarmed enemies).
          moveToward(state, e, p.x, p.y, ENEMY_SPEED[e.kind] * 1.2 * scale, boxes, flow);
          if (d < e.r + p.r + 4) hurtPlayer(state, p);
          break;
        }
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
