// Renderer: pure view of sim state. Greybox vector art in the 3-layer
// readability scheme — muted synth-noir floors (L1), high-contrast
// silhouettes + crimson decals (L2), neon bullets/lasers/stun stars (L3).
import { Application, Graphics } from "pixi.js";
import type { GameState } from "../sim/types.js";

interface Decal { x: number; y: number; a: number; r: number; kind: "blood" | "casing" }
interface Ghost { x: number; y: number; a: number; life: number }

const ENEMY_COLORS: Record<string, number> = {
  rusher: 0xff7847, grunt: 0xe8e3d8, shotgunner: 0xffc247, marksman: 0xc77dff, flanker: 0x47ffd7, bruiser: 0xff4757,
};

export class Renderer {
  app = new Application();
  private world = new Graphics();
  private decalG = new Graphics();
  private fx = new Graphics();
  decals: Decal[] = [];
  private ghosts: Ghost[] = [];
  camX = 0; camY = 0;
  shake = 0;
  shakeIntensity = 1;
  sway = true;
  private flashTicks = 0;
  private flashX = 0; private flashY = 0; private flashA = 0;

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ width: 1280, height: 800, background: 0x0d0b14, antialias: true });
    parent.appendChild(this.app.canvas);
    this.app.stage.addChild(this.decalG, this.world, this.fx);
  }

  onEvents(state: GameState): void {
    for (const ev of state.events) {
      if (ev.type === "kill" || ev.type === "execute") {
        for (let i = 0; i < 5; i++) {
          this.decals.push({ x: ev.x + (Math.sin(i * 37.7) * 16), y: ev.y + (Math.cos(i * 29.3) * 13), a: i * 1.7, r: 6 + (i % 3) * 4, kind: "blood" });
        }
        this.shake = Math.min(9, this.shake + 4);
      }
      if (ev.type === "shot") {
        this.decals.push({ x: ev.x + 12, y: ev.y + 8, a: ev.x * 0.37, r: 2, kind: "casing" });
        if (ev.kind === "shotgun") this.shake = Math.min(10, this.shake + 5);
      }
      if (ev.type === "doorKick" || ev.type === "glassBreak") this.shake = Math.min(10, this.shake + 4);
      if (ev.type === "playerDead") this.shake = 12;
    }
    if (this.decals.length > 320) this.decals.splice(0, this.decals.length - 320);
  }

  draw(state: GameState, mouseX: number, mouseY: number): void {
    const p = state.player;
    // Cursor-lead camera, capped so the player never loses their own flank.
    const leadX = (mouseX - 640) * 0.16;
    const leadY = (mouseY - 400) * 0.16;
    const targetX = p.x - 640 + leadX;
    const targetY = p.y - 400 + leadY;
    this.camX += (targetX - this.camX) * 0.12;
    this.camY += (targetY - this.camY) * 0.12;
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
    const swayA = this.sway && state.focusActive ? Math.sin(state.tick * 0.05) * 1.5 : 0;

    const g = this.world;
    g.clear();
    // L1: floor.
    g.rect(0, 0, 1280, 800).fill(0x17141f);
    g.rect(ox, oy, state.worldW, state.worldH).fill(0x201c2c);
    // Floor tile grid, subtle.
    g.setStrokeStyle({ width: 1, color: 0x2a2438, alpha: 0.5 });
    for (let x = 0; x <= state.worldW; x += 80) g.moveTo(ox + x, oy).lineTo(ox + x, oy + state.worldH).stroke();
    for (let y = 0; y <= state.worldH; y += 80) g.moveTo(ox, oy + y).lineTo(ox + state.worldW, oy + y).stroke();

    // Walls & glass.
    for (const w of state.walls) {
      if (w.glass) {
        if (w.broken) {
          g.rect(ox + w.x, oy + w.y, w.w, w.h).fill({ color: 0x67e8f9, alpha: 0.12 });
        } else {
          g.rect(ox + w.x, oy + w.y, w.w, w.h).fill({ color: 0x67e8f9, alpha: 0.35 });
          g.rect(ox + w.x, oy + w.y, w.w, w.h).stroke({ width: 1, color: 0xa5f3fc, alpha: 0.8 });
        }
      } else {
        g.rect(ox + w.x, oy + w.y, w.w, w.h).fill(0x3a3348);
        g.rect(ox + w.x, oy + w.y, w.w, 3).fill(0x554a6e);
      }
    }
    // Doors.
    for (const d of state.doors) {
      if (d.open) {
        // Swung open: draw flat against the wall line.
        if (d.vertical) g.rect(ox + d.x, oy + d.y - d.h + 6, d.w, 6).fill(0x8a6d3b);
        else g.rect(ox + d.x - d.w + 6, oy + d.y, 6, d.h).fill(0x8a6d3b);
      } else {
        g.rect(ox + d.x, oy + d.y, d.w, d.h).fill(0xa67c3f);
        g.rect(ox + d.x + 2, oy + d.y + 2, Math.max(1, d.w - 4), Math.max(1, d.h - 4)).stroke({ width: 1, color: 0xd9a45b });
      }
    }

    // Decals (L2, baked under actors).
    const dg = this.decalG;
    dg.clear();
    for (const d of this.decals) {
      if (d.kind === "blood") dg.circle(ox + d.x, oy + d.y, d.r).fill({ color: 0x8f1020, alpha: 0.55 });
      else dg.rect(ox + d.x, oy + d.y, 4, 2).fill({ color: 0xd9a45b, alpha: 0.8 });
    }
    // Corpses: low-contrast floor silhouettes (dead reads differently from stunned).
    for (const e of state.enemies) {
      if (e.state !== "dead") continue;
      dg.circle(ox + e.x, oy + e.y, e.r).fill({ color: 0x241d2e, alpha: 0.9 });
      dg.circle(ox + e.x, oy + e.y, e.r * 0.6).fill({ color: 0x5c1220, alpha: 0.5 });
    }

    // Floor weapons.
    for (const fw of state.floorWeapons) {
      const melee = fw.weapon.kind === "bat" || fw.weapon.kind === "knife" || fw.weapon.kind === "fists";
      g.rect(ox + fw.x - 9, oy + fw.y - 3, 18, 6).fill(melee ? 0xb08968 : 0x9aa3b2);
      g.circle(ox + fw.x, oy + fw.y, 13).stroke({ width: 1, color: 0xffffff, alpha: 0.25 });
    }
    // Thrown weapons in flight.
    for (const t of state.thrown) {
      g.rect(ox + t.x - 8, oy + t.y - 3, 16, 6).fill(0xffd166);
    }

    // Marksman laser telegraph (L3): thin tracking line that thickens as it locks.
    for (const e of state.enemies) {
      if (e.kind === "marksman" && e.laserTicks > 0 && e.state === "alert") {
        const lock = 1 - e.laserTicks / 21;
        g.moveTo(ox + e.x, oy + e.y).lineTo(ox + p.x, oy + p.y)
          .stroke({ width: 1 + lock * 2, color: 0xff2d78, alpha: 0.35 + lock * 0.6 });
        g.circle(ox + p.x, oy + p.y, 5 + lock * 3).stroke({ width: 1, color: 0xff2d78, alpha: 0.8 });
      }
    }

    // Enemies (L2 silhouettes + direction gun line).
    for (const e of state.enemies) {
      if (e.state === "dead") continue;
      const ex = ox + e.x + swayA * 0;
      const ey = oy + e.y;
      const col = ENEMY_COLORS[e.kind] ?? 0xffffff;
      if (e.state === "stunned") {
        g.circle(ex, ey, e.r).fill(0x6b6472);
        // Bright stun stars overhead — stunned must never read as dead.
        for (let i = 0; i < 3; i++) {
          const a = state.tick * 0.09 + (i * Math.PI * 2) / 3;
          const sx = ex + Math.cos(a) * 12;
          const sy = ey - e.r - 8 + Math.sin(a) * 3;
          g.star(sx, sy, 4, 5, 2).fill(0xffe74c);
        }
        // Crawl: stunned enemies drag slightly toward cover — visual only wobble.
        g.circle(ex, ey, e.r * 0.5).fill(0x8f8896);
      } else {
        g.circle(ex, ey, e.r).fill(col);
        g.circle(ex, ey, e.r).stroke({ width: 2, color: 0x0d0b14, alpha: 0.6 });
        if (e.kind === "bruiser") {
          g.circle(ex, ey, e.r + 4).stroke({ width: 3, color: 0xb8c0cc, alpha: 0.9 });
          // HP pips for the armored bruiser.
          for (let i = 0; i < e.hp; i++) g.rect(ex - 12 + i * 9, ey - e.r - 12, 7, 4).fill(0xff4757);
        }
        const gx = ex + Math.cos(e.aim) * (e.r + 10);
        const gy = ey + Math.sin(e.aim) * (e.r + 10);
        g.moveTo(ex, ey).lineTo(gx, gy).stroke({ width: 4, color: 0x22202a });
      }
    }

    // Player.
    if (!p.dead) {
      if (p.dashTicks > 0) this.ghosts.push({ x: p.x, y: p.y, a: p.aim, life: 10 });
      for (const gh of this.ghosts) g.circle(ox + gh.x, oy + gh.y, p.r).fill({ color: 0x22d3ee, alpha: gh.life / 28 });
      this.ghosts = this.ghosts.filter((gh) => (gh.life -= 1) > 0);
      const px = ox + p.x;
      const py = oy + p.y;
      if (p.iframes > 0 && p.dashTicks <= 0) g.circle(px, py, p.r + 5).stroke({ width: 1, color: 0x22d3ee, alpha: 0.5 });
      g.circle(px, py, p.r).fill(0xf43f5e);
      g.circle(px, py, p.r).stroke({ width: 2, color: 0xfff1f2 });
      // Weapon / swing arc.
      const wx = px + Math.cos(p.aim) * (p.r + 12);
      const wy = py + Math.sin(p.aim) * (p.r + 12);
      if (p.swingTicks > 0) {
        g.moveTo(px, py).arc(px, py, 52, p.aim - 0.9, p.aim + 0.9).stroke({ width: 5, color: 0xfff7cc, alpha: 0.85 });
      } else {
        g.moveTo(px, py).lineTo(wx, wy).stroke({ width: 5, color: 0x1c1a24 });
      }
      if (state.focusActive) g.circle(px, py, p.r + 9).stroke({ width: 1, color: 0x22d3ee, alpha: 0.35 });
    }

    // Projectiles (L3 neon).
    const fx = this.fx;
    fx.clear();
    for (const pr of state.projectiles) {
      const col = pr.kind === "laser" ? 0xff2d78 : pr.friendly ? 0x67e8f9 : 0xffb020;
      fx.circle(ox + pr.x, oy + pr.y, pr.kind === "laser" ? 4 : 3).fill(col);
      fx.circle(ox + pr.x, oy + pr.y, 7).fill({ color: col, alpha: 0.25 });
    }
    // Aim reticle.
    fx.circle(mouseX, mouseY, 7).stroke({ width: 2, color: 0x67e8f9 });
    fx.circle(mouseX, mouseY, 1.5).fill(0x67e8f9);
    if (this.flashTicks > 0) { this.flashTicks -= 1; void this.flashX; void this.flashY; void this.flashA; }
  }
}
