// Renderer: pure view of sim state, organised in three Pixi containers
// (WP-12). Layer 1 (floors/walls) and Layer 2 (actors/props) pass through
// ColorMatrixFilter desaturation+contrast so every asset — greybox now,
// PixelLab sprites later — inherits one monochrome grade. Layer 3 (blood,
// casings, bullets, lasers, stun stars, reticle) is UNFILTERED: full-chroma
// signal colors are the readability system (WP-07/WP-13).
//
// Floors are tinted per paletteId (WP-09): steel / indigo / alabaster.
// Enemy archetypes read by SILHOUETTE, not jacket color (WP-13): shoulder
// pads on the Bruiser, long barrel + visor on the Marksman, hood on the
// Flanker, slim frame + bat on the Rusher.
import { Application, Assets, ColorMatrixFilter, Container, Graphics, Rectangle, Sprite, Text, Texture, TilingSprite } from "pixi.js";
import type { GameState, Projectile, Wall, WeaponKind } from "../sim/types.js";
import { buildFlowField, SIGHT_RANGE } from "../sim/ai.js";
import { LAYER_FILTERS, mixHex, PALETTES, type Palette } from "./layers.js";

/** WP-15 sprite manifest (public/assets/sprites/). Every entry is
 *  optional at runtime: a missing/failed texture falls back to the
 *  greybox vector drawing for that category. */
export const SPRITE_NAMES = [
  "char_player", "char_rusher", "char_grunt", "char_shotgunner",
  "char_marksman", "char_flanker", "char_bruiser",
  "weapon_bat", "weapon_knife", "weapon_pistol", "weapon_suppressed",
  "weapon_smg", "weapon_shotgun", "weapon_laser",
  "tile_floor", "tile_floor_alt", "tile_door", "tile_glass",
] as const;

/** Keyed sprite pool with a free list. Sprites are created lazily,
 *  reused across frames and floors, and NEVER destroyed per frame —
 *  sweep() parks unused sprites on the free list instead of freeing
 *  them, so 50 R-key resets cannot leak display objects or textures
 *  (textures are preloaded once and shared, never owned by the pool). */
/** One transient Layer-3 effect (muzzle flash or impact spark). */
export interface FxParticle {
  x: number; y: number; angle: number;
  kind: WeaponKind; friendly: boolean;
  ttl: number; max: number; seed: number;
}

/** Capped store for transient effects: oldest entries drop past the
 *  cap, step() ages everything one frame and removes the expired,
 *  clear() empties it (resetFloor) — no display objects are involved,
 *  so nothing can leak across floor resets. */
export class FxSet {
  items: FxParticle[] = [];
  constructor(private cap: number) {}
  add(p: FxParticle): void {
    this.items.push(p);
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
  }
  step(): void {
    for (const p of this.items) p.ttl -= 1;
    this.items = this.items.filter((p) => p.ttl > 0);
  }
  clear(): void {
    this.items = [];
  }
}

export class KeyedPool<T> {
  readonly active = new Map<string, T>();
  private freeList: T[] = [];
  constructor(
    private create: () => T,
    private attach: (o: T) => void,
    private detach: (o: T) => void,
  ) {}
  obtain(key: string): T {
    let o = this.active.get(key);
    if (!o) {
      o = this.freeList.pop() ?? this.create();
      this.attach(o);
      this.active.set(key, o);
    }
    return o;
  }
  sweep(used: ReadonlySet<string>): void {
    for (const [k, o] of this.active) {
      if (!used.has(k)) {
        this.detach(o);
        this.freeList.push(o);
        this.active.delete(k);
      }
    }
  }
  reset(): void {
    for (const [, o] of this.active) { this.detach(o); this.freeList.push(o); }
    this.active.clear();
  }
  get pooledCount(): number { return this.active.size + this.freeList.length; }
}

interface Decal { x: number; y: number; a: number; r: number; kind: "blood" | "casing" }
interface Ghost { x: number; y: number; life: number }

/** Persistent floor decals (blood, shell casings). Leak audit: there is
 *  NO RenderTexture and no per-decal Graphics/Sprite anywhere — decals are
 *  plain data redrawn each frame into the single shared Layer-3 Graphics,
 *  which is clear()ed in place. The store owns ONE backing array for the
 *  app's lifetime: reset() empties it in place (length = 0) instead of
 *  allocating a new one, and adds are FIFO-capped so a long floor cannot
 *  grow it without bound. */
export class DecalStore {
  readonly items: Decal[] = [];
  constructor(readonly cap = 320) {}
  addBlood(x: number, y: number): void {
    for (let i = 0; i < 5; i++) {
      this.items.push({ x: x + Math.sin(i * 37.7) * 16, y: y + Math.cos(i * 29.3) * 13, a: i * 1.7, r: 6 + (i % 3) * 4, kind: "blood" });
    }
    this.trim();
  }
  addCasing(x: number, y: number): void {
    this.items.push({ x: x + 12, y: y + 8, a: x * 0.37, r: 2, kind: "casing" });
    this.trim();
  }
  private trim(): void {
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
  }
  reset(): void {
    this.items.length = 0; // cleared in place — same backing array forever
  }
}

/** Pure 2P-aware camera target. Focus is the centroid of the standing
 *  players; the cursor lead applies in full solo and damped in co-op so
 *  P1's aim never drags P2 out of frame. The target is clamped so the
 *  viewport never leaves the world (with world == viewport it is always
 *  0, which is why both players are structurally always framed). */
export function computeCameraTarget(
  players: { x: number; y: number }[],
  mouseX: number, mouseY: number,
  viewW: number, viewH: number,
  worldW: number, worldH: number,
  swayOn: boolean,
): { x: number; y: number } {
  const focus = players.length > 0
    ? {
        x: players.reduce((a, p) => a + p.x, 0) / players.length,
        y: players.reduce((a, p) => a + p.y, 0) / players.length,
      }
    : { x: worldW / 2, y: worldH / 2 };
  const leadScale = swayOn ? (players.length > 1 ? 0.4 : 1) : 0;
  const leadX = (mouseX - viewW / 2) * 0.16 * leadScale;
  const leadY = (mouseY - viewH / 2) * 0.16 * leadScale;
  const maxX = Math.max(0, worldW - viewW);
  const maxY = Math.max(0, worldH - viewH);
  return {
    x: Math.min(Math.max(focus.x - viewW / 2 + leadX, 0), maxX),
    y: Math.min(Math.max(focus.y - viewH / 2 + leadY, 0), maxY),
  };
}

const ENEMY_COLORS: Record<string, number> = {
  rusher: 0xff7847, grunt: 0xe8e3d8, shotgunner: 0xffc247, marksman: 0xc77dff, flanker: 0x47ffd7, bruiser: 0xff4757,
};

function layerFilter(spec: { saturate: number; contrast: number }): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.saturate(spec.saturate, false);
  f.contrast(spec.contrast, true);
  return f;
}

/** Subtle non-colliding floor dressing per floor (runner rugs, a
 *  dance-floor inset, a vault threshold) — kept very dark so Layer 3
 *  bullets and telegraphs keep full contrast over them. */
const FLOOR_ZONES: Record<number, { x: number; y: number; w: number; h: number; color: number; alpha: number }[]> = {
  0: [
    { x: 96, y: 596, w: 520, h: 120, color: 0x3d1620, alpha: 0.6 },
    { x: 104, y: 624, w: 232, h: 92, color: 0x241016, alpha: 0.55 },
  ],
  1: [{ x: 560, y: 118, w: 430, h: 244, color: 0x141a36, alpha: 0.6 }],
  2: [
    { x: 516, y: 196, w: 248, h: 56, color: 0x1c1a14, alpha: 0.5 },
    { x: 140, y: 596, w: 400, h: 112, color: 0x16130e, alpha: 0.45 },
  ],
};

export class Renderer {
  app = new Application();
  private layer1 = new Container(); // floors / walls / doors / glass — filtered
  private layer2 = new Container(); // actors / props / corpses — filtered
  private layer3 = new Container(); // signal layer — never filtered
  private g1 = new Graphics();
  private g2 = new Graphics();
  private g3 = new Graphics();
  readonly decalStore = new DecalStore();
  /** Backwards-compatible view of the decal store's backing array. */
  get decals(): Decal[] { return this.decalStore.items; }
  /** Playtest overlays, toggled via __GAME_DEBUG__. */
  debug = { hitboxes: false, sightlines: false, soundTiles: false };
  private ghosts: Ghost[] = [];
  private labels: Text[] = [];
  private labelSig = "";
  private prevHp = new Map<number, number>();
  private flashTicks = new Map<number, number>();
  private flashDraws: { x: number; y: number; r: number }[] = [];
  camX = 0; camY = 0;
  shake = 0;
  shakeIntensity = 1;
  sway = true;
  /** High-contrast white outline on projectiles (settings toggle). */
  bulletOutline = true;
  /** Muzzle flashes (from "shot" events) and wall-impact sparks. */
  private flashes = new FxSet(24);
  private sparks = new FxSet(48);
  /** Last frame's projectiles, for impact detection (see draw()). */
  private prevProj = new Map<Projectile, { x: number; y: number; kind: WeaponKind; friendly: boolean }>();
  /** Touch mode: draw the dashed aim guide + enlarged reticle. */
  aimGuide = false;
  // WP-15 sprites: preloaded textures + pooled display objects per layer.
  private tex = new Map<string, Texture>();
  private tileLayer = new Container();
  private propLayer = new Container();
  private charLayer = new Container();
  private weapLayer = new Container();
  private floorTile: TilingSprite | null = null;
  // TilingSprites, not plain Sprites: the wall texture REPEATS at native
  // 48px scale instead of stretching — stretched across a long wall the
  // panel detail squashed into a flat band (live-check finding).
  private tilePool = new KeyedPool<TilingSprite>(() => new TilingSprite({ texture: Texture.EMPTY, width: 48, height: 48 }), (s) => this.tileLayer.addChild(s), (s) => this.tileLayer.removeChild(s));
  private floorTexBase: Texture | null = null;
  private floorTexAlt: Texture | null = null;
  private propPool = new KeyedPool<Sprite>(() => new Sprite(), (s) => this.propLayer.addChild(s), (s) => this.propLayer.removeChild(s));
  private charPool = new KeyedPool<Sprite>(() => { const s = new Sprite(); s.anchor.set(0.5); return s; }, (s) => this.charLayer.addChild(s), (s) => this.charLayer.removeChild(s));
  private weapPool = new KeyedPool<Sprite>(() => { const s = new Sprite(); s.anchor.set(0.12, 0.5); return s; }, (s) => this.weapLayer.addChild(s), (s) => this.weapLayer.removeChild(s));

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ width: 1280, height: 800, background: 0x0d0b14, antialias: true });
    parent.appendChild(this.app.canvas);
    this.layer1.filters = [layerFilter(LAYER_FILTERS.layer1)];
    this.layer2.filters = [layerFilter(LAYER_FILTERS.layer2)];
    this.layer3.filters = []; // WP-12: Layer 3 stays at full chroma, always.
    // tileLayer BELOW g1: the opaque full-world floor tile must never
    // cover the Graphics pass (zones, wall shadows, walls, furniture).
    // Until the architectural-wall pass, walls were sprites inside
    // tileLayer, so the inverted order hid nothing but trim lines.
    this.layer1.addChild(this.tileLayer, this.g1);
    this.layer2.addChild(this.g2, this.propLayer, this.charLayer, this.weapLayer);
    this.layer3.addChild(this.g3);
    this.app.stage.addChild(this.layer1, this.layer2, this.layer3);
    await this.loadSprites();
  }

  /** Preload the WP-15 pack with nearest-neighbour sampling (crisp
   *  pixels at any scale). Any failure leaves that name absent, and the
   *  draw code falls back to greybox vectors for the category. */
  private async loadSprites(): Promise<void> {
    await Promise.all(SPRITE_NAMES.map(async (name) => {
      try {
        const t = await Assets.load<Texture>(`assets/sprites/${name}.png`);
        t.source.scaleMode = "nearest";
        this.tex.set(name, t);
      } catch {
        // Asset missing (e.g. the single-file build): greybox fallback.
      }
    }));
    // Trim the frame 3px inward on every side: the source tile's dark
    // edge pixels tiled into a harsh black waffle grid (readability
    // pass) — the trimmed frame keeps the worn centre, drops the grid.
    const mkTrimmed = (tex: Texture) => new Texture({
      source: tex.source,
      frame: new Rectangle(3, 3, Math.max(1, tex.source.width - 6), Math.max(1, tex.source.height - 6)),
    });
    const floor = this.tex.get("tile_floor");
    if (floor) {
      this.floorTexBase = mkTrimmed(floor);
      const alt = this.tex.get("tile_floor_alt");
      if (alt) this.floorTexAlt = mkTrimmed(alt);
      this.floorTile = new TilingSprite({ texture: this.floorTexBase, width: 1280, height: 800 });
      this.tileLayer.addChild(this.floorTile);
    }
  }

  /** Continuous architectural wall: solid palette fill, hashed
   *  concrete noise (stable per cell, never flickers), one clean 2px
   *  trim along the top edge. Replaces the tiled wall texture, whose
   *  repeated cap notches read as seams every 48px. */
  private drawWall(g: Graphics, w: Wall, pal: Palette, ox: number, oy: number): void {
    const X = ox + w.x;
    const Y = oy + w.y;
    g.rect(X, Y, w.w, w.h).fill(pal.wall);
    for (let cx = 0; cx < w.w; cx += 12) {
      for (let cy = 0; cy < w.h; cy += 12) {
        const h = Math.sin((w.x + cx) * 127.1 + (w.y + cy) * 311.7) * 43758.5453;
        const f = h - Math.floor(h);
        if (f < 0.14) g.rect(X + cx + 3, Y + cy + 4, 3, 2).fill({ color: 0xffffff, alpha: 0.05 });
        else if (f > 0.93) g.rect(X + cx + 6, Y + cy + 7, 4, 2).fill({ color: 0x000000, alpha: 0.16 });
      }
    }
    g.rect(X, Y, w.w, 2).fill(pal.wallTrim);
    g.rect(X, Y + w.h - 2, w.w, 2).fill({ color: 0x000000, alpha: 0.25 });
  }

  /** Interior cover as strictly-overhead architectural furniture,
   *  drawn in layered monochrome from the floor palette. The furniture
   *  type cycles per block (idx % 3) within each floor's set — lobby:
   *  reception counter / leather bench / planter; club: bar counter /
   *  booth / speaker stacks; penthouse: conference table / server
   *  rack / pedestal — so no two neighbouring blocks read identically.
   *  Shapes are authored in (u = long axis, v = short axis) space and
   *  mapped onto the rect, so vertical blocks get the same furniture
   *  drawn along their length, never a rotated 3/4-view sprite. */
  private drawFurniture(g: Graphics, w: Wall, floorIndex: number, idx: number, pal: Palette, ox: number, oy: number): void {
    const X = ox + w.x;
    const Y = oy + w.y;
    const horiz = w.w >= w.h;
    const L = horiz ? w.w : w.h;
    const S = horiz ? w.h : w.w;
    const base = mixHex(pal.wall, 0x000000, 0.12);
    const top = mixHex(pal.wall, 0xffffff, 0.3);
    const dark = mixHex(pal.wall, 0x000000, 0.42);
    const lite = mixHex(pal.wall, 0xffffff, 0.48);
    const R = (u: number, v: number, lu: number, lv: number, color: number, alpha = 1) => {
      if (horiz) g.rect(X + u, Y + v, lu, lv).fill({ color, alpha });
      else g.rect(X + v, Y + u, lv, lu).fill({ color, alpha });
    };
    const C = (u: number, v: number, rad: number, color: number, alpha = 1) => {
      g.circle(horiz ? X + u : X + v, horiz ? Y + v : Y + u, rad).fill({ color, alpha });
    };
    R(0, 0, L, S, dark);
    R(1, 1, L - 2, S - 2, base);
    R(4, 4, L - 8, S - 8, top);
    const type = idx % 3;
    if (floorIndex === 0) {
      if (type === 0) {
        R(10, S / 2 - 1, L - 20, 2, dark, 0.7);
        R(L - 26, 5, 18, S - 10, base);
        R(L - 26, 5, 18, 2, lite, 0.8);
        C(L * 0.3, S / 2, 2, lite, 0.9);
        C(L * 0.55, S / 2, 2, lite, 0.9);
      } else if (type === 1) {
        for (let k = 1; k < 4; k++) R((L / 4) * k - 1, 5, 2, S - 10, dark, 0.65);
        R(6, S / 2 - 1, L - 12, 2, lite, 0.25);
      } else {
        R(8, 6, L - 16, S - 12, dark, 0.85);
        for (let k = 0; k < 6; k++) C(14 + ((L - 28) / 5) * k, S / 2 + ((k % 2) * 4 - 2), 3.4, mixHex(pal.wall, 0x88aa66, 0.35), 0.8);
      }
    } else if (floorIndex === 1) {
      if (type === 0) {
        R(6, 4, L - 12, 3, lite, 0.7);
        for (let k = 0; k < Math.floor(L / 14); k++) C(12 + k * 14, S - 8, 1.8, lite, 0.85);
        R(6, S / 2 + 2, L - 12, 2, dark, 0.6);
      } else if (type === 1) {
        R(4, 3, L - 8, 6, dark, 0.8);
        R(4, S - 9, L - 8, 6, dark, 0.8);
        R(L / 2 - 16, S / 2 - 7, 32, 14, lite, 0.9);
        R(L / 2 - 16, S / 2 - 7, 32, 2, 0xffffff, 0.35);
      } else {
        C(L * 0.3, S / 2, Math.min(9, S / 2 - 3), dark, 0.9);
        C(L * 0.3, S / 2, 3, lite, 0.8);
        C(L * 0.7, S / 2, Math.min(9, S / 2 - 3), dark, 0.9);
        C(L * 0.7, S / 2, 3, lite, 0.8);
      }
    } else {
      if (type === 0) {
        R(10, 7, L - 20, S - 14, lite, 0.55);
        for (let k = 0; k < Math.floor(L / 22); k++) {
          const u = 12 + k * 22;
          R(u, 0, 8, 3, dark, 0.8);
          R(u, S - 3, 8, 3, dark, 0.8);
        }
      } else if (type === 1) {
        for (let v = 6; v < S - 4; v += 6) R(6, v, L - 12, 2, dark, 0.75);
        C(L - 10, 8, 1.8, 0x7dff9a, 0.9);
        C(L - 10, S - 8, 1.8, lite, 0.9);
      } else {
        R(L / 2 - 11, S / 2 - 11, 22, 22, dark, 0.85);
        R(L / 2 - 8, S / 2 - 8, 16, 16, lite, 0.8);
        C(L / 2, S / 2, 2.4, dark, 0.9);
      }
    }
  }

  /** Weapon-specific Layer-3 projectile, oriented along its velocity.
   *  Friendly fire is neon cyan, enemy fire hot amber, the marksman's
   *  laser crimson-magenta on either side; the bulletOutline toggle
   *  rings every head in white. */
  private drawProjectile(fx: Graphics, pr: Projectile, ox: number, oy: number, tick: number): void {
    const hx = ox + pr.x;
    const hy = oy + pr.y;
    const sp = Math.hypot(pr.vx, pr.vy) || 1;
    const ux = pr.vx / sp;
    const uy = pr.vy / sp;
    const px = -uy;
    const py = ux;
    const col = pr.kind === "laser" ? 0xff2d78 : pr.friendly ? 0x00e5ff : 0xffb020;
    const outline = (rad: number) => {
      if (this.bulletOutline) fx.circle(hx, hy, rad).stroke({ width: 1, color: 0xffffff, alpha: 0.85 });
    };
    switch (pr.kind) {
      case "laser": {
        const tl = sp * 0.045;
        fx.moveTo(hx - ux * tl, hy - uy * tl).lineTo(hx, hy).stroke({ width: 4, color: col, alpha: 0.5 });
        fx.moveTo(hx - ux * tl * 0.9, hy - uy * tl * 0.9).lineTo(hx, hy).stroke({ width: 1.5, color: 0xffffff, alpha: 0.95 });
        fx.circle(hx, hy, 3).fill(0xffffff);
        outline(3.4);
        break;
      }
      case "shotgun": {
        fx.moveTo(hx - ux * 9, hy - uy * 9).lineTo(hx, hy).stroke({ width: 2, color: col, alpha: 0.55 });
        fx.circle(hx, hy, 6).fill({ color: col, alpha: 0.3 });
        fx.circle(hx, hy, 2.8).fill(col);
        fx.circle(hx, hy, 1.6).fill(0xffffff);
        outline(2.8);
        break;
      }
      case "suppressed": {
        const pale = mixHex(col, 0xffffff, 0.45);
        fx.circle(hx, hy, 5).fill({ color: pale, alpha: 0.1 });
        fx.moveTo(hx - ux * 26, hy - uy * 26).lineTo(hx + ux * 4, hy + uy * 4).stroke({ width: 1.4, color: pale, alpha: 0.9 });
        fx.circle(hx, hy, 1.2).fill(0xffffff);
        outline(1.8);
        break;
      }
      case "smg": {
        const tl = sp * 0.018;
        const flick = (tick + Math.floor(pr.x + pr.y)) % 2 === 0 ? 0.95 : 0.65;
        fx.moveTo(hx - ux * tl, hy - uy * tl).lineTo(hx, hy).stroke({ width: 2, color: col, alpha: 0.6 * flick });
        fx.poly([hx + ux * 5, hy + uy * 5, hx + px * 2.2, hy + py * 2.2, hx - ux * 3, hy - uy * 3, hx - px * 2.2, hy - py * 2.2]).fill({ color: col, alpha: flick });
        fx.circle(hx, hy, 1.3).fill(0xffffff);
        outline(2.6);
        break;
      }
      default: {
        // Pistol: tapered tracer tail into a pill head, white-hot core.
        const tl = sp * 0.024;
        fx.poly([hx - ux * tl, hy - uy * tl, hx + px * 1.8, hy + py * 1.8, hx - px * 1.8, hy - py * 1.8]).fill({ color: col, alpha: 0.55 });
        fx.circle(hx, hy, 2.6).fill(col);
        fx.circle(hx, hy, 1.3).fill(0xffffff);
        outline(2.6);
      }
    }
  }

  /** Directional muzzle flash, shaped per weapon: wide starburst cone
   *  (shotgun), heavy blast (laser), sharp 3-point spike (pistol/SMG),
   *  tiny and muted (suppressed). */
  private drawFlash(fx: Graphics, f: FxParticle, ox: number, oy: number): void {
    const x = ox + f.x;
    const y = oy + f.y;
    const fade = f.ttl / f.max;
    const col = f.kind === "laser" ? 0xff2d78 : f.friendly ? 0x00e5ff : 0xffb020;
    const spike = (ang: number, len: number, w: number, c: number, a: number) => {
      fx.moveTo(x, y).lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len).stroke({ width: w, color: c, alpha: a });
    };
    if (f.kind === "shotgun") {
      for (let k = -2; k <= 2; k++) spike(f.angle + k * 0.22, 15 + (2 - Math.abs(k)) * 5, 2.4, k === 0 ? 0xffffff : col, 0.85 * fade);
      fx.circle(x, y, 4).fill({ color: 0xffffff, alpha: 0.8 * fade });
    } else if (f.kind === "laser") {
      for (let k = 0; k < 4; k++) spike(f.angle + (k - 1.5) * 0.3, 20 - Math.abs(k - 1.5) * 4, 2.6, k === 1 || k === 2 ? 0xffffff : col, 0.9 * fade);
      fx.circle(x, y, 5).fill({ color: col, alpha: 0.55 * fade });
      fx.circle(x, y, 2.4).fill({ color: 0xffffff, alpha: 0.9 * fade });
    } else if (f.kind === "suppressed") {
      spike(f.angle, 7, 1.6, mixHex(col, 0xffffff, 0.4), 0.4 * fade);
      fx.circle(x, y, 1.8).fill({ color: 0xffffff, alpha: 0.35 * fade });
    } else {
      spike(f.angle, 19, 2.6, 0xffffff, 0.95 * fade);
      spike(f.angle - 0.38, 9, 1.8, col, 0.8 * fade);
      spike(f.angle + 0.38, 9, 1.8, col, 0.8 * fade);
      fx.circle(x, y, 2.6).fill({ color: col, alpha: 0.7 * fade });
    }
  }

  /** Impact sparks: 3-4 streaks fanning back off the surface (5 plus a
   *  flare for the laser), shrinking over their 4 frames. Streak
   *  variation is hashed from the impact point — no RNG state. */
  private drawSpark(fx: Graphics, s: FxParticle, ox: number, oy: number): void {
    const x = ox + s.x;
    const y = oy + s.y;
    const fade = s.ttl / s.max;
    const col = s.kind === "laser" ? 0xff2d78 : s.friendly ? 0x00e5ff : 0xffb020;
    const big = s.kind === "laser";
    const n = big ? 5 : 4;
    for (let k = 0; k < n; k++) {
      const h = Math.sin(s.seed * (k + 3) * 12.9898) * 43758.5453;
      const frac = h - Math.floor(h);
      const ang = s.angle + Math.PI + (frac - 0.5) * 1.7;
      const len = (big ? 13 : 9) * (0.5 + frac * 0.7) * fade + 2;
      fx.moveTo(x, y).lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len)
        .stroke({ width: k === 0 ? 1.8 : 1.2, color: k === 0 ? 0xffffff : col, alpha: 0.9 * fade });
    }
    if (big) fx.circle(x, y, 5 * fade + 1).fill({ color: col, alpha: 0.5 * fade });
    fx.circle(x, y, 1.4).fill({ color: 0xffffff, alpha: 0.9 * fade });
  }

  /** Full per-floor renderer reset (R restart / floor change): clears the
   *  decal store in place, drops ghosts and hit-flash bookkeeping (stale
   *  enemy-id entries would otherwise flash on the new floor), and destroys
   *  pooled label Texts. Safe to call 50+ times: nothing here allocates a
   *  texture that outlives the call. */
  resetFloor(): void {
    this.tilePool.reset();
    this.propPool.reset();
    this.charPool.reset();
    this.weapPool.reset();
    this.decalStore.reset();
    this.flashes.clear();
    this.sparks.clear();
    this.prevProj.clear();
    this.ghosts = [];
    this.prevHp.clear();
    this.flashTicks.clear();
    this.flashDraws = [];
    for (const t of this.labels) { this.layer3.removeChild(t); t.destroy(); }
    this.labels = [];
    this.labelSig = "";
    this.shake = 0;
  }

  /** Pickup name labels, pooled Pixi Text in the unfiltered signal layer.
   *  Rebuilt only when the floor-weapon set changes. */
  private syncLabels(state: GameState, ox: number, oy: number): void {
    const sig = state.floorWeapons.map((fw) => `${fw.id}:${fw.weapon.kind}`).join(",");
    if (sig !== this.labelSig) {
      this.labelSig = sig;
      for (const t of this.labels) { this.layer3.removeChild(t); t.destroy(); }
      this.labels = state.floorWeapons.map((fw) => {
        const t = new Text({
          text: fw.weapon.kind.toUpperCase(),
          style: { fontFamily: "system-ui, sans-serif", fontSize: 11, fontWeight: "bold", fill: 0xffd166, stroke: { color: 0x0d0b14, width: 3 } },
        });
        t.anchor.set(0.5, 1);
        this.layer3.addChild(t);
        return t;
      });
    }
    state.floorWeapons.forEach((fw, i) => {
      const t = this.labels[i];
      if (t) { t.x = ox + fw.x; t.y = oy + fw.y - 18; }
    });
  }

  /** WP-15: the equipped weapon sprite at the right-hand socket —
   *  forward along aim, offset to the bearer's right, rotated to aim.
   *  Melee swings add a fixed arc offset. Fists draw nothing. */
  private drawHeldWeapon(
    key: string, x: number, y: number, r: number, aim: number,
    kind: WeaponKind, swing: number, used: Set<string>,
  ): void {
    if (kind === "fists") return;
    const wt = this.tex.get(`weapon_${kind}`);
    if (!wt) return;
    const s = this.weapPool.obtain(key);
    used.add(key);
    s.texture = wt;
    const ax = Math.cos(aim);
    const ay = Math.sin(aim);
    s.x = x + ax * (r * 0.55) - ay * (r * 0.38);
    s.y = y + ay * (r * 0.55) + ax * (r * 0.38);
    s.rotation = aim + swing;
    const w = kind === "shotgun" || kind === "laser" ? 48 : 42;
    s.width = w;
    s.height = w / 2;
    s.tint = 0xffffff;
    s.alpha = 1;
  }

  private shotAngle(state: GameState, ev: { x: number; y: number; kind: WeaponKind; friendly: boolean }): number {
    let best: Projectile | null = null;
    let bd = 2500;
    for (const pr of state.projectiles) {
      if (pr.kind !== ev.kind || pr.friendly !== ev.friendly) continue;
      const d = (pr.x - ev.x) ** 2 + (pr.y - ev.y) ** 2;
      if (d < bd) { bd = d; best = pr; }
    }
    if (best) return Math.atan2(best.vy, best.vx);
    let ang = 0;
    let nd = Infinity;
    for (const pl of state.players) {
      const d = (pl.x - ev.x) ** 2 + (pl.y - ev.y) ** 2;
      if (d < nd) { nd = d; ang = pl.aim; }
    }
    for (const e of state.enemies) {
      if (e.state === "dead") continue;
      const d = (e.x - ev.x) ** 2 + (e.y - ev.y) ** 2;
      if (d < nd) { nd = d; ang = e.aim; }
    }
    return ang;
  }

  onEvents(state: GameState): void {
    for (const ev of state.events) {
      if (ev.type === "kill" || ev.type === "execute") {
        this.decalStore.addBlood(ev.x, ev.y);
        this.shake = Math.min(9, this.shake + 4);
      }
      if (ev.type === "shot") {
        this.decalStore.addCasing(ev.x, ev.y);
        if (ev.kind === "shotgun") this.shake = Math.min(10, this.shake + 5);
        // Directional muzzle flash at the gun tip: direction comes from
        // the fresh projectile's velocity (exact, spread included),
        // falling back to the nearest shooter's aim.
        const a = this.shotAngle(state, ev);
        const big = ev.kind === "shotgun" || ev.kind === "laser";
        this.flashes.add({
          x: ev.x + Math.cos(a) * 20, y: ev.y + Math.sin(a) * 20,
          angle: a, kind: ev.kind, friendly: ev.friendly,
          ttl: big ? 3 : 2, max: big ? 3 : 2, seed: ev.x * 7 + ev.y * 13,
        });
      }
      if (ev.type === "punchHit") {
        // Hit flash on the punched enemy (its hp does not move, so the
        // hp-drop flash never fires for strikes 1-2).
        let nd = 24 * 24;
        for (const e of state.enemies) {
          const d = (e.x - ev.x) ** 2 + (e.y - ev.y) ** 2;
          if (d < nd) { nd = d; this.flashTicks.set(e.id, 3); }
        }
      }
      if (ev.type === "doorKick" || ev.type === "glassBreak") this.shake = Math.min(10, this.shake + 4);
      if (ev.type === "playerDead") this.shake = 12;
    }
  }

  draw(state: GameState, mouseX: number, mouseY: number): void {
    const p = state.player;
    const pal = PALETTES[state.paletteId];
    // 2P-aware camera: centroid focus, cursor lead damped in co-op,
    // clamped so the viewport never leaves the world.
    const standing = state.players.filter((pl) => !pl.dead && !pl.gone);
    const target = computeCameraTarget(
      standing.length > 0 ? standing : [p],
      mouseX, mouseY, 1280, 800, state.worldW, state.worldH, this.sway,
    );
    this.camX += (target.x - this.camX) * 0.12;
    this.camY += (target.y - this.camY) * 0.12;
    const maxX = Math.max(0, state.worldW - 1280);
    const maxY = Math.max(0, state.worldH - 800);
    this.camX = Math.min(Math.max(this.camX, 0), maxX);
    this.camY = Math.min(Math.max(this.camY, 0), maxY);
    // Shake is a LOCAL render offset only: camX/camY stay clean, so
    // screen shake can never shift mouse-to-world aim or break the
    // world clamp (bug patch — shake used to accumulate into the camera).
    let shakeX = 0;
    let shakeY = 0;
    if (this.shake > 0.2) {
      shakeX = Math.sin(state.tick * 39.7) * this.shake * this.shakeIntensity * 0.5;
      shakeY = Math.cos(state.tick * 47.3) * this.shake * this.shakeIntensity * 0.5;
      this.shake *= 0.82;
    } else this.shake = 0;
    const ox = -this.camX + shakeX;
    const oy = -this.camY + shakeY;

    // ---------- Layer 1: floor, walls, doors, glass (palette-tinted) ----------
    // WP-15: greyscale tile sprites tinted by the floor palette; every
    // category falls back to the vector version if its texture is absent.
    const g = this.g1;
    g.clear();
    // Void backdrop only when there is no floor tile to cover the world
    // (g1 now renders ABOVE the tile layer; an opaque backdrop here
    // would blanket the floor texture).
    if (!this.floorTile) g.rect(0, 0, 1280, 800).fill(0x0d0b14);
    const usedTiles = new Set<string>();
    if (this.floorTile) {
      this.floorTile.x = ox;
      this.floorTile.y = oy;
      this.floorTile.width = state.worldW;
      this.floorTile.height = state.worldH;
      const wantFloor = state.floorIndex === 1 && this.floorTexAlt ? this.floorTexAlt : this.floorTexBase;
      if (wantFloor && this.floorTile.texture !== wantFloor) this.floorTile.texture = wantFloor;
      this.floorTile.tint = mixHex(pal.floor, 0xffffff, 0.38);
    } else {
      g.rect(ox, oy, state.worldW, state.worldH).fill(pal.floor);
      g.setStrokeStyle({ width: 1, color: pal.grid, alpha: 0.55 });
      for (let x = 0; x <= state.worldW; x += 80) g.moveTo(ox + x, oy).lineTo(ox + x, oy + state.worldH).stroke();
      for (let y = 0; y <= state.worldH; y += 80) g.moveTo(ox, oy + y).lineTo(ox + state.worldW, oy + y).stroke();
    }
    const glassTex = this.tex.get("tile_glass");
    // Floor dressing zones (rugs / insets / thresholds): purely visual,
    // very dark, drawn under everything so bullets keep full contrast.
    for (const z of FLOOR_ZONES[state.floorIndex] ?? []) {
      g.rect(ox + z.x, oy + z.y, z.w, z.h).fill({ color: z.color, alpha: z.alpha });
      g.rect(ox + z.x + 6, oy + z.y + 6, z.w - 12, z.h - 12).stroke({ width: 1, color: 0xffffff, alpha: 0.05 });
    }
    // AO drop-shadow strips under/beside every solid wall.
    for (const w of state.walls) {
      if (w.glass) continue;
      g.rect(ox + w.x + 3, oy + w.y + w.h, w.w, 6).fill({ color: 0x000000, alpha: 0.3 });
      g.rect(ox + w.x + w.w, oy + w.y + 3, 6, w.h).fill({ color: 0x000000, alpha: 0.2 });
    }
    state.walls.forEach((w, i) => {
      if (w.glass) {
        if (glassTex) {
          const s = this.tilePool.obtain(`w${i}`);
          usedTiles.add(`w${i}`);
          s.texture = glassTex;
          s.x = ox + w.x; s.y = oy + w.y; s.width = w.w; s.height = w.h;
          s.tint = mixHex(pal.glass, 0xffffff, 0.25);
          s.alpha = w.broken ? 0.13 : 0.55;
        } else if (w.broken) {
          g.rect(ox + w.x, oy + w.y, w.w, w.h).fill({ color: pal.glass, alpha: 0.1 });
        } else {
          g.rect(ox + w.x, oy + w.y, w.w, w.h).fill({ color: pal.glass, alpha: 0.28 });
          g.rect(ox + w.x, oy + w.y, w.w, w.h).stroke({ width: 1, color: pal.glassEdge, alpha: 0.7 });
        }
      } else if (w.desk) {
        this.drawFurniture(g, w, state.floorIndex, i, pal, ox, oy);
      } else {
        this.drawWall(g, w, pal, ox, oy);
      }
    });
    const doorTex = this.tex.get("tile_door");
    for (const d of state.doors) {
      let dx = d.x; let dy = d.y; let dw = d.w; let dh = d.h;
      if (d.open) {
        if (d.vertical) { dy = d.y - d.h + 6; dh = 6; } else { dx = d.x - d.w + 6; dw = 6; }
      }
      if (doorTex) {
        const s = this.tilePool.obtain(`d${d.id}`);
        usedTiles.add(`d${d.id}`);
        s.texture = doorTex;
        s.x = ox + dx; s.y = oy + dy; s.width = dw; s.height = dh;
        s.tint = mixHex(pal.door, 0xffffff, 0.25);
        s.alpha = 1;
      } else if (d.open) {
        g.rect(ox + dx, oy + dy, dw, dh).fill(pal.door);
      } else {
        g.rect(ox + d.x, oy + d.y, d.w, d.h).fill(pal.door);
        g.rect(ox + d.x + 2, oy + d.y + 2, Math.max(1, d.w - 4), Math.max(1, d.h - 4)).stroke({ width: 1, color: pal.doorTrim });
      }
    }
    this.tilePool.sweep(usedTiles);

    // ---------- Layer 2: corpses, props, actors (desaturated) ----------
    const g2 = this.g2;
    g2.clear();
    this.flashDraws = [];
    const usedChars = new Set<string>();
    const usedWeaps = new Set<string>();
    const usedProps = new Set<string>();
    // Subtle drop shadow under every living actor (WP-15 brief).
    for (const e of state.enemies) {
      if (e.state !== "dead") g2.ellipse(ox + e.x, oy + e.y + e.r * 0.55, e.r * 1.05, e.r * 0.5).fill({ color: 0x000000, alpha: 0.3 });
    }
    for (const pl of state.players) {
      if (!pl.dead) g2.ellipse(ox + pl.x, oy + pl.y + pl.r * 0.55, pl.r * 1.05, pl.r * 0.5).fill({ color: 0x000000, alpha: 0.3 });
    }
    // WP-07: the dead drop IMMEDIATELY into low-contrast dark greyscale —
    // and they live in Layer 2, so the crimson blood decal (Layer 3) always
    // renders on top of the body, never under it.
    for (const e of state.enemies) {
      if (e.state !== "dead") continue;
      const ct = this.tex.get(`char_${e.kind}`);
      if (ct) {
        const s = this.charPool.obtain(`e${e.id}`);
        usedChars.add(`e${e.id}`);
        s.texture = ct;
        s.x = ox + e.x; s.y = oy + e.y; s.rotation = e.aim;
        s.scale.set((e.r * 3.2) / ct.width);
        s.tint = 0x3f3b47; // WP-07: the dead read dark against the floor
        s.alpha = 0.92;
      } else {
        g2.circle(ox + e.x, oy + e.y, e.r).fill({ color: 0x232028, alpha: 0.92 });
        g2.circle(ox + e.x, oy + e.y, e.r * 0.55).fill({ color: 0x333039, alpha: 0.6 });
      }
    }
    // Floor weapons / thrown weapons (props). Pickups must READ as pickups
    // (playtest finding: they looked like decoration) — a pulsing gold ring
    // in the signal layer plus a name label, synced below.
    for (const fw of state.floorWeapons) {
      const wt = fw.weapon.kind !== "fists" ? this.tex.get(`weapon_${fw.weapon.kind}`) : undefined;
      if (wt) {
        const s = this.propPool.obtain(`fw${fw.id}`);
        usedProps.add(`fw${fw.id}`);
        s.texture = wt;
        s.anchor.set(0.5);
        s.x = ox + fw.x; s.y = oy + fw.y;
        s.rotation = (fw.id * 1.37) % Math.PI;
        s.width = 44; s.height = 22;
        s.tint = 0xffffff; s.alpha = 1;
      } else {
        const melee = fw.weapon.kind === "bat" || fw.weapon.kind === "knife" || fw.weapon.kind === "fists";
        g2.rect(ox + fw.x - 9, oy + fw.y - 3, 18, 6).fill(melee ? 0xb08968 : 0x9aa3b2);
      }
      // (The pulsing ring is drawn in the Layer 3 section — anything drawn
      // into g3 before fx.clear() there is wiped. Learned the hard way:
      // the first version drew it here and it never reached the screen.)
    }
    this.syncLabels(state, ox, oy);
    state.thrown.forEach((t, i) => {
      const wt = this.tex.get(`weapon_${t.weapon.kind}`);
      if (wt) {
        const s = this.propPool.obtain(`th${i}`);
        usedProps.add(`th${i}`);
        s.texture = wt;
        s.anchor.set(0.5);
        s.x = ox + t.x; s.y = oy + t.y;
        s.rotation = Math.atan2(t.vy, t.vx);
        s.width = 40; s.height = 20;
        s.tint = 0xffffff; s.alpha = 1;
      } else {
        g2.rect(ox + t.x - 8, oy + t.y - 3, 16, 6).fill(0xd8cfc0);
      }
    });

    // Enemies — silhouette-first (WP-13).
    for (const e of state.enemies) {
      if (e.state === "dead") continue;
      const ex = ox + e.x;
      const ey = oy + e.y;
      const col = ENEMY_COLORS[e.kind] ?? 0xffffff;
      // Hit-flash bookkeeping (shared by the sprite and vector paths).
      const prevHp = this.prevHp.get(e.id);
      if (prevHp !== undefined && e.hp < prevHp) this.flashTicks.set(e.id, 3);
      this.prevHp.set(e.id, e.hp);
      const fl = this.flashTicks.get(e.id) ?? 0;
      if (fl > 0) {
        this.flashDraws.push({ x: ex, y: ey, r: e.r }); // drawn in Layer 3 section
        this.flashTicks.set(e.id, fl - 1);
      }
      // WP-15 sprite path: greyscale char art tinted by archetype color
      // (stunned stays grey; the bright rim + stars remain Layer 3).
      const ect = this.tex.get(`char_${e.kind}`);
      if (ect) {
        const s = this.charPool.obtain(`e${e.id}`);
        usedChars.add(`e${e.id}`);
        s.texture = ect;
        s.x = ex; s.y = ey; s.rotation = e.aim;
        s.scale.set((e.r * 3.2) / ect.width);
        s.tint = e.state === "stunned" ? 0x8f8896 : mixHex(col, 0xffffff, 0.35);
        s.alpha = 1;
        if (e.kind === "bruiser") {
          for (let i = 0; i < e.hp; i++) g2.rect(ex - 12 + i * 9, ey - e.r - 16, 7, 4).fill(0xd8d3c8);
        }
        if (e.state !== "stunned") this.drawHeldWeapon(`e${e.id}`, ex, ey, e.r, e.aim, e.weapon.kind, 0, usedWeaps);
        continue;
      }
      if (e.state === "stunned") {
        // Crawling grey body in Layer 2; the bright rim + stars are Layer 3.
        g2.circle(ex, ey, e.r).fill(0x6b6472);
        g2.circle(ex + 3, ey + 2, e.r * 0.5).fill(0x8f8896);
        continue;
      }
      const aimX = Math.cos(e.aim);
      const aimY = Math.sin(e.aim);
      // Per-archetype silhouette accents.
      if (e.kind === "bruiser") {
        // Wide shoulder pads perpendicular to aim + armor ring.
        const px = -aimY; const py = aimX;
        g2.rect(ex + px * 15 - 7, ey + py * 15 - 7, 14, 14).fill(0xb8c0cc);
        g2.rect(ex - px * 15 - 7, ey - py * 15 - 7, 14, 14).fill(0xb8c0cc);
        g2.circle(ex, ey, e.r + 4).stroke({ width: 3, color: 0xb8c0cc, alpha: 0.9 });
      }
      if (e.kind === "flanker") {
        // Hood: a cone trailing behind the head.
        g2.poly([ex - aimX * 6 - (-aimY) * 10, ey - aimY * 6 - aimX * 10, ex - aimX * 20, ey - aimY * 20, ex - aimX * 6 + (-aimY) * 10, ey - aimY * 6 + aimX * 10]).fill(col);
      }
      if (e.kind === "rusher") {
        // Slim frame: inner darker core makes the outline read thinner.
        g2.circle(ex, ey, e.r).fill(col);
        g2.circle(ex, ey, e.r - 5).fill({ color: 0x1c1a24, alpha: 0.35 });
      } else {
        g2.circle(ex, ey, e.r).fill(col);
      }
      g2.circle(ex, ey, e.r).stroke({ width: 2, color: 0x0d0b14, alpha: 0.6 });
      // Weapon silhouette: length/thickness IS the archetype tell.
      const gunLen = e.kind === "marksman" ? e.r + 26 : e.kind === "shotgunner" ? e.r + 14 : e.kind === "rusher" ? e.r + 12 : e.r + 10;
      const gunW = e.kind === "shotgunner" || e.kind === "bruiser" ? 6 : e.kind === "rusher" ? 5 : 4;
      g2.moveTo(ex, ey).lineTo(ex + aimX * gunLen, ey + aimY * gunLen).stroke({ width: gunW, color: 0x22202a });
      if (e.kind === "marksman") {
        // Visor: bright slit across the face, perpendicular to aim.
        g2.moveTo(ex + aimX * 6 - (-aimY) * 6, ey + aimY * 6 - aimX * 6)
          .lineTo(ex + aimX * 6 + (-aimY) * 6, ey + aimY * 6 + aimX * 6)
          .stroke({ width: 3, color: 0xe8f6ff });
      }
      if (e.kind === "bruiser") {
        for (let i = 0; i < e.hp; i++) g2.rect(ex - 12 + i * 9, ey - e.r - 14, 7, 4).fill(0xd8d3c8);
      }
    }

    // Players (Layer 2) + dash ghosts. P1 is white, P2 teal with a tag —
    // two silhouettes a couch pair can never confuse.
    for (const gh of this.ghosts) g2.circle(ox + gh.x, oy + gh.y, 14).fill({ color: 0x9aa3b2, alpha: gh.life / 30 });
    this.ghosts = this.ghosts.filter((gh) => (gh.life -= 1) > 0);
    for (const pl of state.players) {
      if (pl.dead) continue;
      const px = ox + pl.x;
      const py = oy + pl.y;
      const isP2 = pl.id === 2;
      const bodyCol = pl.downed ? 0x8a8f9c : isP2 ? 0xa8ecdf : 0xf2f4f8;
      if (pl.dashTicks > 0 && !pl.downed) this.ghosts.push({ x: pl.x, y: pl.y, life: 10 });
      const pct = this.tex.get("char_player");
      if (pct) {
        const s = this.charPool.obtain(`p${pl.id}`);
        usedChars.add(`p${pl.id}`);
        s.texture = pct;
        s.x = px; s.y = py; s.rotation = pl.aim;
        s.scale.set((pl.r * 3.2) / pct.width);
        s.tint = mixHex(bodyCol, 0xffffff, 0.35);
        s.alpha = 1;
        if (isP2) g2.poly([px - 5, py - 30, px + 5, py - 30, px, py - 23]).fill(0x2ee6a8);
        if (!pl.downed) {
          if (pl.swingTicks > 0) {
            g2.moveTo(px, py).arc(px, py, 52, pl.aim - 0.9, pl.aim + 0.9).stroke({ width: 5, color: 0xd8d3c8, alpha: 0.9 });
          }
          this.drawHeldWeapon(`p${pl.id}`, px, py, pl.r, pl.aim, pl.weapon.kind, pl.swingTicks > 0 ? 0.8 : 0, usedWeaps);
        }
        continue;
      }
      g2.circle(px, py, pl.r).fill(bodyCol);
      g2.circle(px, py, pl.r).stroke({ width: 2, color: 0x0d0b14 });
      // Mask crest: two small horns — a player silhouette is never an enemy's.
      g2.poly([px - 9, py - 9, px - 13, py - 17, px - 4, py - 12]).fill(bodyCol);
      g2.poly([px + 9, py - 9, px + 13, py - 17, px + 4, py - 12]).fill(bodyCol);
      if (isP2) {
        g2.poly([px - 5, py - 30, px + 5, py - 30, px, py - 23]).fill(0x2ee6a8);
      }
      if (!pl.downed) {
        const wx = px + Math.cos(pl.aim) * (pl.r + 12);
        const wy = py + Math.sin(pl.aim) * (pl.r + 12);
        if (pl.swingTicks > 0) {
          g2.moveTo(px, py).arc(px, py, 52, pl.aim - 0.9, pl.aim + 0.9).stroke({ width: 5, color: 0xd8d3c8, alpha: 0.9 });
        } else {
          g2.moveTo(px, py).lineTo(wx, wy).stroke({ width: 5, color: 0x1c1a24 });
        }
      }
    }

    // Park every pooled sprite that no entity claimed this frame.
    this.charPool.sweep(usedChars);
    this.weapPool.sweep(usedWeaps);
    this.propPool.sweep(usedProps);

    // ---------- Layer 3: signal (UNFILTERED, full chroma) ----------
    const fx = this.g3;
    fx.clear();
    // Blood + brass decals ABOVE corpses (WP-07 ordering guarantee).
    for (const d of this.decals) {
      if (d.kind === "blood") fx.circle(ox + d.x, oy + d.y, d.r).fill({ color: 0xd90429, alpha: 0.6 });
      else fx.rect(ox + d.x, oy + d.y, 4, 2).fill({ color: 0xffc300, alpha: 0.9 });
    }
    // Pickup pulse rings + enemy hit flashes (collected during Layer 2;
    // drawn here because fx.clear() above wipes anything drawn earlier).
    for (const fw of state.floorWeapons) {
      const pulse = 13 + Math.sin(state.tick * 0.09) * 2.5;
      fx.circle(ox + fw.x, oy + fw.y, pulse).stroke({ width: 2, color: 0xffd166, alpha: 0.85 });
    }
    for (const f of this.flashDraws) fx.circle(f.x, f.y, f.r).fill({ color: 0xffffff, alpha: 0.55 });
    // Marksman laser telegraph: thin tracking line thickening as it locks.
    for (const e of state.enemies) {
      if (e.kind === "marksman" && e.laserTicks > 0 && e.state === "alert") {
        const lock = 1 - e.laserTicks / 21;
        fx.moveTo(ox + e.x, oy + e.y).lineTo(ox + e.lastSeenX, oy + e.lastSeenY)
          .stroke({ width: 1 + lock * 2, color: 0xff2d78, alpha: 0.35 + lock * 0.6 });
        fx.circle(ox + e.lastSeenX, oy + e.lastSeenY, 5 + lock * 3).stroke({ width: 1, color: 0xff2d78, alpha: 0.85 });
      }
    }
    // WP-07: stunned = bright white/amber rim + rotating stars, full chroma,
    // so a stunned enemy can never be lost on a dark floor or read as dead.
    for (const e of state.enemies) {
      if (e.state !== "stunned") continue;
      const ex = ox + e.x;
      const ey = oy + e.y;
      fx.circle(ex, ey, e.r + 3).stroke({ width: 3, color: 0xffffff, alpha: 0.95 });
      fx.circle(ex, ey, e.r + 6).stroke({ width: 2, color: 0xffb020, alpha: 0.8 });
      for (let i = 0; i < 3; i++) {
        const a = state.tick * 0.09 + (i * Math.PI * 2) / 3;
        fx.star(ex + Math.cos(a) * 13, ey - e.r - 9 + Math.sin(a) * 3, 4, 5.5, 2.2).fill(0xffe74c);
      }
    }
    // Focus ring + dash i-frame ring (signal, not decoration).
    for (const pl of state.players) {
      if (pl.dead || pl.downed) continue;
      if (state.focusActive) fx.circle(ox + pl.x, oy + pl.y, pl.r + 9).stroke({ width: 1.5, color: 0x00e5ff, alpha: 0.6 });
      if (pl.iframes > 0 && pl.dashTicks <= 0) fx.circle(ox + pl.x, oy + pl.y, pl.r + 5).stroke({ width: 1.5, color: 0x00e5ff, alpha: 0.5 });
    }
    // Downed players: bleed-out ring (white draining to red) + gold revive
    // progress — the co-op rescue must read at a glance across the room.
    for (const pl of state.players) {
      if (!pl.downed) continue;
      const frac = Math.max(0, pl.downedTicks / 600);
      const col = frac > 0.35 ? 0xffffff : 0xff3355;
      fx.moveTo(ox + pl.x + 22, oy + pl.y)
        .arc(ox + pl.x, oy + pl.y, 22, 0, Math.max(0.01, frac * Math.PI * 2))
        .stroke({ width: 3, color: col, alpha: 0.95 });
      if (pl.reviveTicks > 0) {
        fx.moveTo(ox + pl.x + 16, oy + pl.y)
          .arc(ox + pl.x, oy + pl.y, 16, 0, (pl.reviveTicks / 90) * Math.PI * 2)
          .stroke({ width: 3, color: 0xffd166, alpha: 0.95 });
      }
    }
    // Wall/glass impact sparks: a projectile present last frame and
    // gone now died during the last step; if its last position sits at
    // a wall or a closed door it died on impact. Entity hits already
    // read through blood, and range expiry happens in open space, so
    // neither produces a spark.
    const nowSet = new Set(state.projectiles);
    for (const [pr, last] of this.prevProj) {
      if (nowSet.has(pr)) continue;
      const atWall = state.walls.some((w) => last.x >= w.x - 12 && last.x <= w.x + w.w + 12 && last.y >= w.y - 12 && last.y <= w.y + w.h + 12)
        || state.doors.some((d) => !d.open && last.x >= d.x - 12 && last.x <= d.x + d.w + 12 && last.y >= d.y - 12 && last.y <= d.y + d.h + 12);
      if (atWall) {
        this.sparks.add({
          x: last.x, y: last.y, angle: Math.atan2(pr.vy, pr.vx),
          kind: last.kind, friendly: last.friendly,
          ttl: 4, max: 4, seed: last.x * 0.37 + last.y * 0.73,
        });
      }
    }
    this.prevProj.clear();
    for (const pr of state.projectiles) this.prevProj.set(pr, { x: pr.x, y: pr.y, kind: pr.kind, friendly: pr.friendly });
    // Muzzle flashes under the projectiles, then sparks, then the
    // per-weapon projectiles themselves; effects age after drawing so
    // each lives exactly its ttl in frames.
    for (const f of this.flashes.items) this.drawFlash(fx, f, ox, oy);
    for (const s of this.sparks.items) this.drawSpark(fx, s, ox, oy);
    for (const pr of state.projectiles) this.drawProjectile(fx, pr, ox, oy, state.tick);
    this.flashes.step();
    this.sparks.step();
    // ---- Playtest debug overlays (__GAME_DEBUG__ toggles) ----
    if (this.debug.soundTiles) {
      // BFS flow-field tiles: distance-to-nearest-player as a heat grid.
      const flow = buildFlowField(state);
      const CELL = 32;
      for (let cy = 0; cy < flow.rows; cy++) {
        for (let cx = 0; cx < flow.cols; cx++) {
          const d = flow.data[cx + cy * flow.cols]!;
          if (d < 0) continue;
          const heat = Math.max(0, 0.20 - d * 0.012);
          if (heat > 0.02) fx.rect(ox + cx * CELL + 1, oy + cy * CELL + 1, CELL - 2, CELL - 2).fill({ color: 0x00e5ff, alpha: heat });
        }
      }
    }
    if (this.debug.sightlines) {
      for (const e of state.enemies) {
        if (e.state === "dead") continue;
        fx.circle(ox + e.x, oy + e.y, SIGHT_RANGE).stroke({ width: 1, color: 0xc77dff, alpha: 0.13 });
        fx.moveTo(ox + e.x, oy + e.y).lineTo(ox + e.lastSeenX, oy + e.lastSeenY)
          .stroke({ width: 1, color: 0xc77dff, alpha: 0.5 });
      }
    }
    if (this.debug.hitboxes) {
      for (const w of state.walls) fx.rect(ox + w.x, oy + w.y, w.w, w.h).stroke({ width: 1.5, color: 0xff2d78, alpha: 0.8 });
      for (const d of state.doors) fx.rect(ox + d.x, oy + d.y, d.w, d.h).stroke({ width: 1.5, color: 0xffb020, alpha: 0.9 });
      for (const e of state.enemies) if (e.state !== "dead") fx.circle(ox + e.x, oy + e.y, e.r).stroke({ width: 1.5, color: 0xff2d78, alpha: 0.8 });
      for (const pl of state.players) if (!pl.dead) fx.circle(ox + pl.x, oy + pl.y, pl.r).stroke({ width: 1.5, color: 0x00e5ff, alpha: 0.9 });
    }
    // Aim guide + reticle. On touch there is no cursor, so the aim
    // direction gets a dashed guide line from the player to the reticle
    // and a larger reticle — without it, aiming is unreadable.
    if (this.aimGuide && state.phase === "playing" && !state.player.dead && !state.player.downed) {
      const px = ox + state.player.x;
      const py = oy + state.player.y;
      const dx = mouseX - px;
      const dy = mouseY - py;
      const len = Math.hypot(dx, dy);
      if (len > 24) {
        const ux = dx / len;
        const uy = dy / len;
        for (let d = 18; d < len - 12; d += 14) {
          const d2 = Math.min(d + 7, len - 12);
          fx.moveTo(px + ux * d, py + uy * d).lineTo(px + ux * d2, py + uy * d2)
            .stroke({ width: 2, color: 0x00e5ff, alpha: 0.35 });
        }
      }
      fx.circle(mouseX, mouseY, 11).stroke({ width: 2, color: 0x00e5ff, alpha: 0.5 });
    }
    fx.circle(mouseX, mouseY, 7).stroke({ width: 2, color: 0x00e5ff });
    fx.circle(mouseX, mouseY, 1.5).fill(0x00e5ff);
  }
}
