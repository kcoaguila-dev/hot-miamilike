// Velvet Trigger — HUD module: all in-game DOM readouts (floor/score/
// weapon/focus, P2 status, and the context prompt). Pure reads of sim
// state; the sim stays the only decider. Styling for HUD elements added
// by the settings system lives in styles.css (.vt-*).
import { isStanding, REVIVE_RANGE } from "../sim/sim.js";
import type { GameState } from "../sim/types.js";
import { codeLabel } from "./settings.js";

type El = HTMLElement;

export class Hud {
  private floor: El;
  private left: El;
  private score: El;
  private mult: El;
  private combo: El;
  private weapon: El;
  private wicon: HTMLImageElement;
  private chain: El;
  private focusSegs: HTMLElement[] = [];
  private prevChain = 0;
  private lastWeaponKind = "";
  private p2: El;
  private prompt: El;

  constructor(get: (id: string) => El) {
    this.floor = get("hud-floor");
    this.left = get("hud-left");
    this.score = get("hud-score");
    this.mult = get("hud-mult");
    this.combo = get("hud-combo");
    this.weapon = get("hud-weapon");
    this.wicon = get("hud-weapon-icon") as HTMLImageElement;
    this.chain = get("hud-chain");
    const focusBox = get("hud-focus");
    this.focusSegs = Array.from({ length: 5 }, () => {
      const seg = document.createElement("i");
      focusBox.appendChild(seg);
      return seg;
    });
    this.p2 = get("hud-p2");
    this.prompt = get("prompt");
  }

  update(state: GameState, ctx: { started: boolean; paused: boolean; interactCode: string }): void {
    const left = state.enemies.filter((e) => e.state !== "dead").length;
    this.floor.textContent = state.endless
      ? `ENDLESS ${state.floorIndex + 1} — ${state.mask.toUpperCase()}`
      : `FLOOR ${state.floorIndex + 1}/3 — ${state.mask.toUpperCase()}`;
    this.left.textContent = `${left} HOSTILE${left === 1 ? "" : "S"}`;
    this.score.textContent = state.combo.score.toLocaleString("en-US");
    this.mult.textContent = `×${state.combo.mult}`;
    this.chain.textContent = `CHAIN ${state.combo.chain}`;
    if (state.combo.chain > this.prevChain) {
      // Multiplier pop: a small scale pulse the moment the chain grows.
      this.mult.classList.remove("pop");
      void this.mult.offsetWidth;
      this.mult.classList.add("pop");
    }
    this.prevChain = state.combo.chain;
    this.combo.style.width = `${(state.combo.timerTicks / 210) * 100}%`;
    const w = state.player.weapon;
    if (w.kind === "fists") {
      // Unarmed is a utility state (stun -> execute), not a weapon:
      // muted grey, no icon, honest label.
      this.weapon.textContent = "UNARMED · 3-HIT";
      this.weapon.style.color = "#9d94b0";
    } else if (w.kind === "bat" || w.kind === "knife") {
      this.weapon.textContent = `${w.kind.toUpperCase()} · LETHAL`;
      this.weapon.style.color = "#f2ead8";
    } else {
      this.weapon.textContent = `${w.kind.toUpperCase()} ${w.ammo < 0 ? "∞" : w.ammo}`;
      this.weapon.style.color = "";
    }
    if (w.kind !== this.lastWeaponKind) {
      this.lastWeaponKind = w.kind;
      if (w.kind === "fists") this.wicon.style.display = "none";
      else {
        this.wicon.src = `assets/sprites/weapon_${w.kind}.png`;
        this.wicon.style.display = "";
      }
    }
    const lit = Math.round((state.player.focusMeter / state.player.focusMax) * 5);
    this.focusSegs.forEach((seg, i) => seg.classList.toggle("on", i < lit));
    const p2 = state.players[1];
    if (p2) {
      this.p2.classList.remove("hidden");
      this.p2.textContent = p2.gone
        ? `P2 ${p2.mask.toUpperCase()} — OUT FOR THIS FLOOR`
        : p2.downed
          ? `P2 ${p2.mask.toUpperCase()} — DOWN! ${(p2.downedTicks / 60).toFixed(0)}s`
          : `P2 ${p2.mask.toUpperCase()} · ${p2.weapon.kind === "fists" ? "FISTS" : `${p2.weapon.kind.toUpperCase()} ${p2.weapon.ammo < 0 ? "∞" : p2.weapon.ammo}`}`;
    } else this.p2.classList.add("hidden");
    this.updatePrompt(state, ctx);
  }

  /** Context prompt mirroring the sim's interact priority (door kick >
   *  execute > pickup), with the co-op rescue outranking everything. */
  private updatePrompt(state: GameState, ctx: { started: boolean; paused: boolean; interactCode: string }): void {
    const el = this.prompt;
    if (!ctx.started || ctx.paused || state.phase !== "playing" || state.player.dead) {
      el.classList.add("hidden");
      return;
    }
    const p = state.player;
    // On touch there are no keys: the prompt names the ACTION only (the
    // KICK button is on screen); on keyboard it names the bound key.
    const key = document.body.classList.contains("touch") ? "" : `[${codeLabel(ctx.interactCode)}] `;
    let text: string | null = null;
    for (const d of state.doors) {
      if (d.open) continue;
      const nx = Math.max(d.x, Math.min(p.x, d.x + d.w));
      const ny = Math.max(d.y, Math.min(p.y, d.y + d.h));
      if (Math.hypot(p.x - nx, p.y - ny) < 56) { text = `${key}KICK DOOR`; break; }
    }
    if (!text) {
      for (const e of state.enemies) {
        if (e.state === "stunned" && Math.hypot(p.x - e.x, p.y - e.y) < 52) { text = `${key}EXECUTE`; break; }
      }
    }
    // Co-op rescue outranks everything: a downed partner is the loudest fact.
    for (const pl of state.players) {
      if (!pl.downed) continue;
      const partner = state.players.find((o) => o.id !== pl.id);
      if (partner && isStanding(partner)) {
        text = Math.hypot(partner.x - pl.x, partner.y - pl.y) < REVIVE_RANGE
          ? `REVIVING P${pl.id}… HOLD POSITION`
          : `P${pl.id} IS DOWN — ${(pl.downedTicks / 60).toFixed(0)}s TO REACH THEM`;
      }
    }
    if (!text) {
      for (const fw of state.floorWeapons) {
        if (Math.hypot(p.x - fw.x, p.y - fw.y) < 46) { text = `${key}TAKE ${fw.weapon.kind.toUpperCase()}`; break; }
      }
    }
    if (text) { el.textContent = text; el.classList.remove("hidden"); }
    else el.classList.add("hidden");
  }
}
