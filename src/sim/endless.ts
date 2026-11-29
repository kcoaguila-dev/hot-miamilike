// Velvet Trigger — Endless Remix floor generator (Phase 5). Pure and
// deterministic: a run seed + depth produce the same room every time, on
// every machine. Rooms are remixes of the handcrafted templates:
//   - room order is a seeded shuffle of the templates, cycling;
//   - the room may be mirrored (an isometry, so every sightline length —
//     including the Marksman's — is preserved exactly);
//   - escalation adds cloned hostiles and better rack weapons with depth,
//     but NEVER creates or converts a Marksman: marksman count and
//     placement come only from the audited templates (tests/sightlines).
// Every added spawn is validated: not inside a wall, not within 90px of
// the player start, and no line of sight to the player start (the same
// spawn-safety rule the handcrafted floors are regression-tested for).

import { segmentHitsBox } from "./geometry.js";
import { FLOORS } from "./floors.js";
import { createRng, nextFloat, nextInt, type RngState } from "./rng.js";
import type { EnemyKind, FloorDef, PaletteId, WeaponKind } from "./types.js";
import { SIGHT_RANGE } from "./ai.js";

const PALETTE_CYCLE: PaletteId[] = ["steel", "indigo", "alabaster"];
const WEAPON_TIERS: WeaponKind[] = ["bat", "pistol", "smg", "shotgun"];
const CONVERTIBLE: EnemyKind[] = ["shotgunner", "flanker", "bruiser"];

/** Seeded room order: a Fisher-Yates shuffle of template indexes. */
export function endlessRoomOrder(seed: number): number[] {
  const rng = createRng(seed ^ 0x51ab);
  const order = FLOORS.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = nextInt(rng, 0, i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

function losBlocked(def: FloorDef, x1: number, y1: number, x2: number, y2: number): boolean {
  for (const w of def.walls) {
    if (!w.glass && segmentHitsBox(x1, y1, x2, y2, w)) return true;
  }
  for (const d of def.doors) {
    if (segmentHitsBox(x1, y1, x2, y2, d)) return true;
  }
  return false;
}

function pointInWall(def: FloorDef, x: number, y: number, pad: number): boolean {
  return def.walls.some((w) => x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad);
}

function spawnSafe(def: FloorDef, x: number, y: number): boolean {
  if (pointInWall(def, x, y, 16)) return false;
  const ps = def.playerStart;
  if (Math.hypot(x - ps.x, y - ps.y) < 90) return false;
  if (Math.hypot(x - ps.x, y - ps.y) < SIGHT_RANGE && !losBlocked(def, x, y, ps.x, ps.y)) return false;
  return true;
}

/** The remixed FloorDef for (seed, depth). Depth 0 is the plain template
 *  (possibly mirrored); escalation grows with depth and is capped. */
export function generateEndlessFloor(seed: number, depth: number): FloorDef {
  const rng: RngState = createRng((seed ^ (depth * 0x9e3779b9)) >>> 0);
  const order = endlessRoomOrder(seed);
  const template = FLOORS[order[depth % order.length]!]!;
  const W = template.worldW;
  const H = template.worldH;
  const mirrorX = nextFloat(rng) < 0.5;
  const mirrorY = nextFloat(rng) < 0.5;
  const mx = (x: number) => (mirrorX ? W - x : x);
  const my = (y: number) => (mirrorY ? H - y : y);
  const mrect = (r: { x: number; y: number; w: number; h: number }) => ({
    x: mirrorX ? W - (r.x + r.w) : r.x,
    y: mirrorY ? H - (r.y + r.h) : r.y,
    w: r.w,
    h: r.h,
  });

  const def: FloorDef = {
    name: `REMIX ${depth + 1} — ${template.name}`,
    paletteId: PALETTE_CYCLE[depth % PALETTE_CYCLE.length]!,
    worldW: W,
    worldH: H,
    playerStart: { x: mx(template.playerStart.x), y: my(template.playerStart.y) },
    walls: template.walls.map((w) => ({ ...mrect(w), ...(w.glass ? { glass: true } : {}) })),
    doors: template.doors.map((d) => ({ ...mrect(d), vertical: d.vertical })),
    enemies: template.enemies.map((e) => ({
      kind: e.kind,
      x: mx(e.x),
      y: my(e.y),
      ...(e.patrol
        ? { patrol: e.patrol.map((p) => ({ x: mx(p.x), y: my(p.y) })) }
        : {}),
    })),
    weapons: template.weapons.map((w) => ({ kind: w.kind, x: mx(w.x), y: my(w.y) })),
  };

  // --- Escalation 1: archetype conversions (never into Marksman) ---
  const conversions = Math.min(2, Math.max(0, depth - 1));
  const gruntIdx = def.enemies.map((e, i) => (e.kind === "grunt" ? i : -1)).filter((i) => i >= 0);
  for (let k = 0; k < conversions && gruntIdx.length > 0; k++) {
    const pick = gruntIdx.splice(nextInt(rng, 0, gruntIdx.length), 1)[0]!;
    def.enemies[pick]!.kind = CONVERTIBLE[nextInt(rng, 0, CONVERTIBLE.length)]!;
  }

  // --- Escalation 2: cloned hostiles at validated offsets ---
  const extra = Math.min(4, Math.floor(depth / 2) + (depth > 0 ? 1 : 0));
  const donors = def.enemies.filter((e) => e.kind !== "marksman");
  for (let k = 0; k < extra && donors.length > 0; k++) {
    const donor = donors[nextInt(rng, 0, donors.length)]!;
    let placed: { x: number; y: number } | null = null;
    for (let attempt = 0; attempt < 8 && !placed; attempt++) {
      const dx = (nextInt(rng, 0, 2) === 0 ? -1 : 1) * (48 + nextInt(rng, 0, 49));
      const dy = (nextInt(rng, 0, 2) === 0 ? -1 : 1) * (nextInt(rng, 0, 65));
      const cx = Math.min(W - 24, Math.max(24, donor.x + dx));
      const cy = Math.min(H - 24, Math.max(24, donor.y + dy));
      if (spawnSafe(def, cx, cy)) placed = { x: cx, y: cy };
    }
    if (placed) def.enemies.push({ kind: donor.kind, x: placed.x, y: placed.y });
  }

  // --- Escalation 3: weapon racks improve and multiply ---
  if (depth >= 1 && def.weapons.length > 0) {
    const idx = nextInt(rng, 0, def.weapons.length);
    const cur = WEAPON_TIERS.indexOf(def.weapons[idx]!.kind as WeaponKind);
    if (cur >= 0 && cur < WEAPON_TIERS.length - 1) {
      def.weapons[idx] = { ...def.weapons[idx]!, kind: WEAPON_TIERS[cur + 1]! };
    }
  }
  if (depth >= 2 && def.weapons.length > 0) {
    const donor = def.weapons[nextInt(rng, 0, def.weapons.length)]!;
    const cx = Math.min(W - 24, Math.max(24, donor.x + 56));
    if (!pointInWall(def, cx, donor.y, 10)) {
      def.weapons.push({ kind: WEAPON_TIERS[Math.min(WEAPON_TIERS.length - 1, depth - 1)]!, x: cx, y: donor.y });
    }
  }

  return def;
}
