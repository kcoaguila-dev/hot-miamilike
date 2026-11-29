// Velvet Trigger — sightline safety net (Phase 5). Two bounds per
// Marksman spawn, in every handcrafted floor AND every generated Endless
// room:
//   1. GEOMETRIC: the longest unobstructed sightline never exceeds the
//      viewport width (1280px) — no sniper lane longer than the screen.
//      (Measured reality: F3's penthouse diagonal is 1014px — long, but
//      on-screen; F1/F2 are tighter.)
//   2. EFFECTIVE: engagement is min(geometric, SIGHT_RANGE) and
//      SIGHT_RANGE itself must stay under the viewport height (800px),
//      so a marksman can only ever engage targets well inside one
//      screen, with the 0.35s telegraph always fully visible.
import { describe, expect, it } from "vitest";
import { segmentHitsBox } from "../src/sim/geometry.js";
import { generateEndlessFloor } from "../src/sim/endless.js";
import { FLOORS } from "../src/sim/floors.js";
import { SIGHT_RANGE } from "../src/sim/ai.js";
import type { FloorDef } from "../src/sim/types.js";

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;

function maxSightline(def: FloorDef, x: number, y: number): number {
  const blockers = [
    ...def.walls.filter((w) => !w.glass),
    ...def.doors,
  ];
  let max = 0;
  for (let deg = 0; deg < 360; deg += 0.5) {
    const a = (deg * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    // Binary-search the free distance along this ray (blockers are boxes,
    // so free space along a ray is a prefix — monotonic).
    let lo = 0;
    let hi = 1600;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      const px = x + dx * mid;
      const py = y + dy * mid;
      const outside = px < 0 || py < 0 || px > def.worldW || py > def.worldH;
      const blocked = outside || blockers.some((b) => segmentHitsBox(x, y, px, py, b));
      if (blocked) hi = mid;
      else lo = mid;
    }
    if (lo > max) max = lo;
  }
  return max;
}

function auditFloor(def: FloorDef, label: string): void {
  for (const e of def.enemies) {
    if (e.kind !== "marksman") continue;
    const los = maxSightline(def, e.x, e.y);
    expect(los, `${label}: marksman at (${e.x},${e.y}) has ${los.toFixed(0)}px geometric sightline`).toBeLessThanOrEqual(VIEWPORT_WIDTH);
    const effective = Math.min(los, SIGHT_RANGE);
    expect(effective, `${label}: marksman effective sightline`).toBeLessThanOrEqual(VIEWPORT_HEIGHT);
  }
}

describe("marksman sightline audit", () => {
  it("the engagement cap itself stays under the viewport height", () => {
    expect(SIGHT_RANGE).toBeLessThan(VIEWPORT_HEIGHT);
  });

  it("handcrafted floors: no marksman spawn sees past the viewport bound", () => {
    for (const def of FLOORS) auditFloor(def, def.name);
  });

  it("endless rooms: generated marksmen (template-only, mirrored) stay bounded", () => {
    for (const seed of [1987, 42, 7, 123456]) {
      for (let depth = 0; depth < 8; depth++) {
        auditFloor(generateEndlessFloor(seed, depth), `endless seed=${seed} depth=${depth}`);
      }
    }
  });

  it("endless generation never creates a marksman the templates did not have", () => {
    const templateCount = Math.max(...FLOORS.map((f) => f.enemies.filter((e) => e.kind === "marksman").length));
    for (const seed of [1987, 42, 7]) {
      for (let depth = 0; depth < 8; depth++) {
        const n = generateEndlessFloor(seed, depth).enemies.filter((e) => e.kind === "marksman").length;
        expect(n).toBeLessThanOrEqual(templateCount);
      }
    }
  });
});
