// Geometry for the sim: circle-vs-AABB movement with corner sliding, and
// segment-vs-AABB tests for line of sight / bullet blocking.

export interface Aabb { x: number; y: number; w: number; h: number }

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function dist(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Move a circle by (dx,dy) against AABBs, axis-separated so tangential
 * motion is preserved — this is what kills Hotline Miami's doorway snag:
 * pushing diagonally into a door frame slides along it instead of sticking.
 * Returns the resolved position.
 */
export function moveCircle(
  x: number, y: number, r: number, dx: number, dy: number, boxes: Aabb[],
): { x: number; y: number; hitX: boolean; hitY: boolean } {
  let hitX = false;
  let hitY = false;
  let nx = x + dx;
  for (const b of boxes) {
    const cx = clamp(nx, b.x, b.x + b.w);
    const cy = clamp(y, b.y, b.y + b.h);
    const ddx = nx - cx;
    const ddy = y - cy;
    if (ddx * ddx + ddy * ddy < r * r) {
      // Push out along X only (axis-separated pass).
      if (nx < b.x + b.w / 2) nx = b.x - r; else nx = b.x + b.w + r;
      hitX = true;
    }
  }
  let ny = y + dy;
  for (const b of boxes) {
    const cx = clamp(nx, b.x, b.x + b.w);
    const cy = clamp(ny, b.y, b.y + b.h);
    const ddx = nx - cx;
    const ddy = ny - cy;
    if (ddx * ddx + ddy * ddy < r * r) {
      if (ny < b.y + b.h / 2) ny = b.y - r; else ny = b.y + b.h + r;
      hitY = true;
    }
  }
  return { x: nx, y: ny, hitX, hitY };
}

export function circleHitsBox(x: number, y: number, r: number, b: Aabb): boolean {
  const cx = clamp(x, b.x, b.x + b.w);
  const cy = clamp(y, b.y, b.y + b.h);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy < r * r;
}

/** Segment vs AABB (slab method). True if the segment touches the box. */
export function segmentHitsBox(x1: number, y1: number, x2: number, y2: number, b: Aabb): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tmin = 0;
  let tmax = 1;
  if (Math.abs(dx) < 1e-9) {
    if (x1 < b.x || x1 > b.x + b.w) return false;
  } else {
    let t1 = (b.x - x1) / dx;
    let t2 = (b.x + b.w - x1) / dx;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }
  if (Math.abs(dy) < 1e-9) {
    if (y1 < b.y || y1 > b.y + b.h) return false;
  } else {
    let t1 = (b.y - y1) / dy;
    let t2 = (b.y + b.h - y1) / dy;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }
  return true;
}

/** First blocking distance along a segment, or Infinity if clear. */
export function segmentBlockDistance(
  x1: number, y1: number, x2: number, y2: number, boxes: Aabb[],
): number {
  const total = Math.hypot(x2 - x1, y2 - y1);
  if (total < 1e-9) return Infinity;
  let best = Infinity;
  // Sample-free approach: binary refine per box using segmentHitsBox on sub-segments.
  for (const b of boxes) {
    if (!segmentHitsBox(x1, y1, x2, y2, b)) continue;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      const mx = x1 + (x2 - x1) * mid;
      const my = y1 + (y2 - y1) * mid;
      if (segmentHitsBox(x1, y1, mx, my, b)) hi = mid; else lo = mid;
    }
    best = Math.min(best, hi * total);
  }
  return best;
}
