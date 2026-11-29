// Keyboard + mouse input. Edge-triggered presses are latched until the sim
// consumes them, so a tap between frames is never lost.
import type { InputFrame } from "../sim/types.js";
import { DEFAULT_BINDS, type Keybinds } from "../ui/settings.js";

export class Input {
  /** P1 key bindings (src/ui/settings.ts); main keeps this in sync with
   *  the persisted settings. P2 keys and mouse buttons are fixed. */
  binds: Keybinds = { ...DEFAULT_BINDS };
  keys = new Set<string>();
  mouseX = 640; mouseY = 400;
  mouseDown = false;
  // Touch controls (phone landscape): left stick moves, right stick aims
  // and fires past a deadzone push. Buttons latch into the same edge
  // triggers the keyboard uses.
  touchMove = { x: 0, y: 0 };
  touchAim = { active: false, angle: 0, firing: false };
  touchFocus = false;
  usingTouch = false;
  private throwLatch = false;
  private interactLatch = false;
  private dashLatch = false;
  // Player 2 on keyboard: arrows move, aim follows movement facing.
  /** Set by main when co-op is active: arrows belong to P2, not P1. */
  coopMode = false;
  joinPressed = false;
  private p2Aim = -Math.PI / 2;
  private p2ThrowLatch = false;
  private p2InteractLatch = false;
  private p2DashLatch = false;
  restartPressed = false;
  runRestartPressed = false; // Enter: full-run restart (Endless death screen)
  pausePressed = false;
  confirmPressed = false;

  attach(el: HTMLElement): void {
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === this.binds.interact) this.interactLatch = true;
      if (e.code === this.binds.dash) { this.dashLatch = true; if (e.code === "Space") e.preventDefault(); }
      if (e.code === this.binds.restart) this.restartPressed = true;
      if (e.code === "KeyJ") this.joinPressed = true;
      if (e.code === "Enter") this.runRestartPressed = true;
      if (e.code === "Period") this.p2DashLatch = true;
      if (e.code === "Slash") this.p2ThrowLatch = true;
      if (e.code === "KeyM") this.p2InteractLatch = true;
      if (e.code === "Escape" || e.code === "KeyP") this.pausePressed = true;
      if (e.code === "Enter") this.confirmPressed = true;
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => { this.keys.clear(); this.mouseDown = false; });
    el.addEventListener("mousemove", (e) => {
      const rect = el.getBoundingClientRect();
      this.mouseX = ((e.clientX - rect.left) / rect.width) * 1280;
      this.mouseY = ((e.clientY - rect.top) / rect.height) * 800;
    });
    el.addEventListener("mousedown", (e) => {
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.throwLatch = true;
    });
    window.addEventListener("mouseup", (e) => { if (e.button === 0) this.mouseDown = false; });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** Wire the on-screen touch controls (phone landscape layout). */
  attachTouch(root: HTMLElement): void {
    const stick = (id: string, onVec: (x: number, y: number, mag: number) => void) => {
      const el = root.querySelector<HTMLElement>(id);
      if (!el) return;
      let pid: number | null = null;
      const update = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        let dx = (e.clientX - cx) / (r.width / 2);
        let dy = (e.clientY - cy) / (r.height / 2);
        const mag = Math.hypot(dx, dy);
        if (mag > 1) { dx /= mag; dy /= mag; }
        onVec(dx, dy, Math.min(1, mag));
        const knob = el.firstElementChild as HTMLElement | null;
        if (knob) knob.style.transform = `translate(${dx * 26}px, ${dy * 26}px)`;
      };
      el.addEventListener("pointerdown", (e) => { pid = e.pointerId; el.setPointerCapture(pid); this.usingTouch = true; update(e); e.preventDefault(); });
      el.addEventListener("pointermove", (e) => { if (e.pointerId === pid) update(e); });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== pid) return;
        pid = null;
        onVec(0, 0, 0);
        const knob = el.firstElementChild as HTMLElement | null;
        if (knob) knob.style.transform = "";
      };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
    };
    stick("#stick-move", (x, y) => { this.touchMove.x = x; this.touchMove.y = y; });
    stick("#stick-aim", (x, y, mag) => {
      if (mag < 0.3) { this.touchAim.active = false; this.touchAim.firing = false; return; }
      this.touchAim.active = true;
      this.touchAim.angle = Math.atan2(y, x); // screen axes == world axes (camera never rotates)
      this.touchAim.firing = mag > 0.62;
    });
    const hold = (id: string, down: () => void, up?: () => void) => {
      const el = root.querySelector<HTMLElement>(id);
      if (!el) return;
      el.addEventListener("pointerdown", (e) => { this.usingTouch = true; down(); e.preventDefault(); });
      if (up) { el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); }
    };
    hold("#btn-dash", () => { this.dashLatch = true; });
    hold("#btn-interact", () => { this.interactLatch = true; });
    hold("#btn-throw", () => { this.throwLatch = true; });
    hold("#btn-restart", () => { this.restartPressed = true; });
    hold("#btn-focus", () => { this.touchFocus = true; }, () => { this.touchFocus = false; });
  }

  /** Build the sim input for this tick. Aim is resolved in main (needs camera). */
  frame(aimAngle: number): InputFrame {
    let mx = 0; let my = 0;
    if (this.keys.has(this.binds.left) || (!this.coopMode && this.keys.has("ArrowLeft"))) mx -= 1;
    if (this.keys.has(this.binds.right) || (!this.coopMode && this.keys.has("ArrowRight"))) mx += 1;
    if (this.keys.has(this.binds.up) || (!this.coopMode && this.keys.has("ArrowUp"))) my -= 1;
    if (this.keys.has(this.binds.down) || (!this.coopMode && this.keys.has("ArrowDown"))) my += 1;
    if (mx === 0 && my === 0 && (this.touchMove.x !== 0 || this.touchMove.y !== 0)) {
      mx = this.touchMove.x; my = this.touchMove.y;
    }
    const f: InputFrame = {
      moveX: mx, moveY: my,
      aimAngle,
      fire: this.mouseDown || this.touchAim.firing,
      throwPressed: this.throwLatch,
      interactPressed: this.interactLatch,
      dashPressed: this.dashLatch,
      focusHeld: this.keys.has(this.binds.focus) || this.touchFocus,
    };
    this.throwLatch = false;
    this.interactLatch = false;
    this.dashLatch = false;
    return f;
  }

  /** Player 2 keyboard frame: arrows + , . / M N. Aim = movement facing. */
  frame2(): InputFrame {
    let mx = 0; let my = 0;
    if (this.keys.has("ArrowLeft")) mx -= 1;
    if (this.keys.has("ArrowRight")) mx += 1;
    if (this.keys.has("ArrowUp")) my -= 1;
    if (this.keys.has("ArrowDown")) my += 1;
    if (mx !== 0 || my !== 0) this.p2Aim = Math.atan2(my, mx);
    const f: InputFrame = {
      moveX: mx, moveY: my,
      aimAngle: this.p2Aim,
      fire: this.keys.has("Comma"),
      throwPressed: this.p2ThrowLatch,
      interactPressed: this.p2InteractLatch,
      dashPressed: this.p2DashLatch,
      focusHeld: this.keys.has("KeyN"),
    };
    this.p2ThrowLatch = false;
    this.p2InteractLatch = false;
    this.p2DashLatch = false;
    return f;
  }

  consumeJoin(): boolean { const r = this.joinPressed; this.joinPressed = false; return r; }
  consumeRestart(): boolean { const r = this.restartPressed; this.restartPressed = false; return r; }
  consumeRunRestart(): boolean { const r = this.runRestartPressed; this.runRestartPressed = false; return r; }
  consumePause(): boolean { const r = this.pausePressed; this.pausePressed = false; return r; }
  consumeConfirm(): boolean { const r = this.confirmPressed; this.confirmPressed = false; return r; }
}
