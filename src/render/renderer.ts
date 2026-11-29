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
import { Application, ColorMatrixFilter, Container, Graphics, Text } from "pixi.js";
import type { GameState } from "../sim/types.js";
import { buildFlowField, SIGHT_RANGE } from "../sim/ai.js";
import { LAYER_FILTERS, PALETTES } from "./layers.js";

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
  /** Touch mode: draw the dashed aim guide + enlarged reticle. */
  aimGuide = false;

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ width: 1280, height: 800, background: 0x0d0b14, antialias: true });
    parent.appendChild(this.app.canvas);
    this.layer1.filters = [layerFilter(LAYER_FILTERS.layer1)];
    this.layer2.filters = [layerFilter(LAYER_FILTERS.layer2)];
    this.layer3.filters = []; // WP-12: Layer 3 stays at full chroma, always.
    this.layer1.addChild(this.g1);
    this.layer2.addChild(this.g2);
    this.layer3.addChild(this.g3);
    this.app.stage.addChild(this.layer1, this.layer2, this.layer3);
  }

  /** Full per-floor renderer reset (R restart / floor change): clears the
   *  decal store in place, drops ghosts and hit-flash bookkeeping (stale
   *  enemy-id entries would otherwise flash on the new floor), and destroys
   *  pooled label Texts. Safe to call 50+ times: nothing here allocates a
   *  texture that outlives the call. */
  resetFloor(): void {
    this.decalStore.reset();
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

  onEvents(state: GameState): void {
    for (const ev of state.events) {
      if (ev.type === "kill" || ev.type === "execute") {
        this.decalStore.addBlood(ev.x, ev.y);
        this.shake = Math.min(9, this.shake + 4);
      }
      if (ev.type === "shot") {
        this.decalStore.addCasing(ev.x, ev.y);
        if (ev.kind === "shotgun") this.shake = Math.min(10, this.shake + 5);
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
    if (this.shake > 0.2) {
      this.camX += Math.sin(state.tick * 39.7) * this.shake * this.shakeIntensity * 0.5;
      this.camY += Math.cos(state.tick * 47.3) * this.shake * this.shakeIntensity * 0.5;
      this.shake *= 0.82;
    } else this.shake = 0;
    const ox = -this.camX;
    const oy = -this.camY;

    // ---------- Layer 1: floor, walls, doors, glass (palette-tinted) ----------
    const g = this.g1;
    g.clear();
    g.rect(0, 0, 1280, 800).fill(0x0d0b14);
    g.rect(ox, oy, state.worldW, state.worldH).fill(pal.floor);
    g.setStrokeStyle({ width: 1, color: pal.grid, alpha: 0.55 });
    for (let x = 0; x <= state.worldW; x += 80) g.moveTo(ox + x, oy).lineTo(ox + x, oy + state.worldH).stroke();
    for (let y = 0; y <= state.worldH; y += 80) g.moveTo(ox, oy + y).lineTo(ox + state.worldW, oy + y).stroke();
    for (const w of state.walls) {
      if (w.glass) {
        if (w.broken) {
          g.rect(ox + w.x, oy + w.y, w.w, w.h).fill({ color: pal.glass, alpha: 0.1 });
        } else {
          g.rect(ox + w.x, oy + w.y, w.w, w.h).fill({ color: pal.glass, alpha: 0.28 });
          g.rect(ox + w.x, oy + w.y, w.w, w.h).stroke({ width: 1, color: pal.glassEdge, alpha: 0.7 });
        }
      } else {
        g.rect(ox + w.x, oy + w.y, w.w, w.h).fill(pal.wall);
        g.rect(ox + w.x, oy + w.y, w.w, 3).fill(pal.wallTrim);
      }
    }
    for (const d of state.doors) {
      if (d.open) {
        if (d.vertical) g.rect(ox + d.x, oy + d.y - d.h + 6, d.w, 6).fill(pal.door);
        else g.rect(ox + d.x - d.w + 6, oy + d.y, 6, d.h).fill(pal.door);
      } else {
        g.rect(ox + d.x, oy + d.y, d.w, d.h).fill(pal.door);
        g.rect(ox + d.x + 2, oy + d.y + 2, Math.max(1, d.w - 4), Math.max(1, d.h - 4)).stroke({ width: 1, color: pal.doorTrim });
      }
    }

    // ---------- Layer 2: corpses, props, actors (desaturated) ----------
    const g2 = this.g2;
    g2.clear();
    this.flashDraws = [];
    // WP-07: the dead drop IMMEDIATELY into low-contrast dark greyscale —
    // and they live in Layer 2, so the crimson blood decal (Layer 3) always
    // renders on top of the body, never under it.
    for (const e of state.enemies) {
      if (e.state !== "dead") continue;
      g2.circle(ox + e.x, oy + e.y, e.r).fill({ color: 0x232028, alpha: 0.92 });
      g2.circle(ox + e.x, oy + e.y, e.r * 0.55).fill({ color: 0x333039, alpha: 0.6 });
    }
    // Floor weapons / thrown weapons (props). Pickups must READ as pickups
    // (playtest finding: they looked like decoration) — a pulsing gold ring
    // in the signal layer plus a name label, synced below.
    for (const fw of state.floorWeapons) {
      const melee = fw.weapon.kind === "bat" || fw.weapon.kind === "knife" || fw.weapon.kind === "fists";
      g2.rect(ox + fw.x - 9, oy + fw.y - 3, 18, 6).fill(melee ? 0xb08968 : 0x9aa3b2);
      // (The pulsing ring is drawn in the Layer 3 section — anything drawn
      // into g3 before fx.clear() there is wiped. Learned the hard way:
      // the first version drew it here and it never reached the screen.)
    }
    this.syncLabels(state, ox, oy);
    for (const t of state.thrown) g2.rect(ox + t.x - 8, oy + t.y - 3, 16, 6).fill(0xd8cfc0);

    // Enemies — silhouette-first (WP-13).
    for (const e of state.enemies) {
      if (e.state === "dead") continue;
      const ex = ox + e.x;
      const ey = oy + e.y;
      const col = ENEMY_COLORS[e.kind] ?? 0xffffff;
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
      // Hit flash: a white blink the tick an enemy loses HP (Bruiser chips
      // were previously invisible in the greybox).
      const prevHp = this.prevHp.get(e.id);
      if (prevHp !== undefined && e.hp < prevHp) this.flashTicks.set(e.id, 3);
      this.prevHp.set(e.id, e.hp);
      const fl = this.flashTicks.get(e.id) ?? 0;
      if (fl > 0) {
        this.flashDraws.push({ x: ex, y: ey, r: e.r }); // drawn in Layer 3 section
        this.flashTicks.set(e.id, fl - 1);
      }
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
    // Projectiles: tracer streak + neon head with halo (playtest finding:
    // bare 3.5px dots were unreadable at speed — enemy fire must be seen).
    for (const pr of state.projectiles) {
      const col = pr.kind === "laser" ? 0xff2d78 : pr.friendly ? 0x00e5ff : 0xffb020;
      const r = pr.kind === "laser" ? 4.5 : pr.friendly ? 3.5 : 4.3;
      fx.moveTo(ox + pr.x - pr.vx * 0.016, oy + pr.y - pr.vy * 0.016)
        .lineTo(ox + pr.x, oy + pr.y)
        .stroke({ width: 2.5, color: col, alpha: 0.7 });
      fx.circle(ox + pr.x, oy + pr.y, r).fill(col);
      if (this.bulletOutline) fx.circle(ox + pr.x, oy + pr.y, r).stroke({ width: 1, color: 0xffffff, alpha: 0.85 });
      fx.circle(ox + pr.x, oy + pr.y, 8).fill({ color: col, alpha: 0.22 });
    }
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
