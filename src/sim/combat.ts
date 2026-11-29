// Velvet Trigger — combat module: weapons, projectiles, throws, pickups,
// Door Kick, executions, and combo/scoring. Pure: no DOM, no Pixi,
// no Math.random(), no Date.now().

import { circleHitsBox, dist } from "./geometry.js";
import { FLOORS } from "./floors.js";
import { nextFloat, nextRange } from "./rng.js";
import { WEAPONS } from "./weapons.js";
import { emitNoise, solidBoxes } from "./ai.js";
import { hurtPlayer, isStanding, TICK } from "./player.js";
import type {
  Enemy, GameState, HeldWeapon, Player,
} from "./types.js";

const COMBO_WINDOW = 210; // 3.5s chain window
export function held(kind: HeldWeapon["kind"]): HeldWeapon {
  return { kind, ammo: WEAPONS[kind].ammo };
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
export function killEnemy(state: GameState, e: Enemy, opts: { byMelee?: boolean; byThrow?: boolean; style?: number; by?: Player }): void {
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
    state.phase = !state.endless && state.floorIndex + 1 >= FLOORS.length ? "contractClear" : "floorClear";
    state.events.push({ type: "floorClear", floor: state.floorIndex });
  }
}
export function stunEnemy(state: GameState, e: Enemy, ticks: number, by?: Player): void {
  if (e.state === "dead") return;
  e.state = "stunned";
  e.stunTicks = ticks;
  e.laserTicks = 0;
  refillFocus(by ?? state.player, 6);
  state.events.push({ type: "stun", x: e.x, y: e.y, kind: e.kind });
}
export function damageEnemy(state: GameState, e: Enemy, opts: { byMelee?: boolean; byThrow?: boolean; shotgunClose?: boolean; by?: Player }): void {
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
export function handleInteract(state: GameState, p: Player): void {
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
export function enemyShoot(state: GameState, e: Enemy, cooldown: number): void {
  const def = WEAPONS[e.weapon.kind];
  if (e.weapon.ammo === 0) {
    // Empty gun: drop it and go fists — a ranged enemy must NEVER
    // softlock at 0 ammo (playtest bug: a grunt stood idle forever
    // after its 6 shots). The AI charges in melee from here (ai.ts).
    // The dropped gun is EMPTY, so player scarcity is untouched:
    // picked up, it is a throwing weapon, per the no-reload design.
    state.floorWeapons.push({ id: state.nextId++, x: e.x + 10, y: e.y + 6, weapon: { ...e.weapon } });
    e.weapon = held("fists");
    e.fireCooldown = 30;
    return;
  }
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
export function stepProjectiles(state: GameState, scale: number): void {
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
export function stepThrown(state: GameState, scale: number): void {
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
