// Velvet Trigger — player module: construction, movement with corner
// sliding, Phase Dash, Reflex Focus bookkeeping, and 2P downed/revive.
// Pure: no DOM, no Pixi, no Math.random(), no Date.now().

import { circleHitsBox, clamp, dist, moveCircle } from "./geometry.js";
import { WEAPONS } from "./weapons.js";
import { emitNoise, solidBoxes } from "./ai.js";
import { damageEnemy, handleInteract, held, killEnemy } from "./combat.js";
import { nextFloat } from "./rng.js";
import type { GameState, InputFrame, MaskId, Player } from "./types.js";

export const TICK = 1 / 60;
const PLAYER_SPEED = 265;
const DASH_TICKS = 8; // ~140ms of i-frames
const DASH_SPEED = 920;
export const BLEED_OUT_TICKS = 600; // 10s for a partner to reach a downed player
export const REVIVE_TICKS = 90; // 1.5s standing close to revive
export const REVIVE_RANGE = 48;
export const MASKS: Record<MaskId, { name: string; desc: string }> = {
  viper: { name: "Viper", desc: "Thrown weapons kill standard enemies instead of stunning." },
  ram: { name: "Ram", desc: "Door kicks shatter doors and launch enemies into each other." },
  ghost: { name: "Ghost", desc: "Start with a suppressed pistol. All your noise is halved." },
  chronos: { name: "Chronos", desc: "Bigger Reflex Focus meter, faster melee refill, shorter dash cooldown." },
};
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
export function hurtPlayer(state: GameState, p: Player): void {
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
export function stepDowned(state: GameState): void {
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
export function stepPlayer(state: GameState, p: Player, input: InputFrame, scale: number): void {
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
        if (diff < (def.arcRad ?? 1.15) || d < 26) {
          if (e.state === "stunned") killEnemy(state, e, { byMelee: true, style: 50, by: p });
          else if (p.weapon.kind === "fists") {
            // Unarmed fists are a 3-strike knockout. Strikes 1-2 flinch:
            // reaction window reset, laser charge wiped, and a short
            // knockback slide — no stun, no damage. Strike 3 kills. An
            // already-stunned enemy (door kick / throw) still dies to a
            // single punch (handled above), and an armored bruiser
            // shrugs punches off entirely until he is disarmed.
            if (e.kind === "bruiser" && !e.disarmed) {
              state.events.push({ type: "bruiserHit", x: e.x, y: e.y });
            } else {
              e.unarmedHits += 1;
              if (e.unarmedHits >= 3) {
                killEnemy(state, e, { byMelee: true, by: p });
              } else {
                e.reactionTicks = Math.max(e.reactionTicks, 20);
                e.laserTicks = 0;
                const kb = Math.atan2(e.y - p.y, e.x - p.x);
                e.slideX = Math.cos(kb) * 190;
                e.slideY = Math.sin(kb) * 190;
                e.slideTicks = 5;
                state.events.push({ type: "punchHit", x: e.x, y: e.y });
              }
            }
          }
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
