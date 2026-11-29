// Keyboard + mouse input. Edge-triggered presses are latched until the sim
// consumes them, so a tap between frames is never lost.
import type { InputFrame } from "../sim/types.js";

export class Input {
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
  restartPressed = false;
  pausePressed = false;
  confirmPressed = false;

  attach(el: HTMLElement): void {
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === "KeyE") this.interactLatch = true;
      if (e.code === "Space") { this.dashLatch = true; e.preventDefault(); }
      if (e.code === "KeyR") this.restartPressed = true;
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
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) mx -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) mx += 1;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) my -= 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) my += 1;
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
      focusHeld: this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.touchFocus,
    };
    this.throwLatch = false;
    this.interactLatch = false;
    this.dashLatch = false;
    return f;
  }

  consumeRestart(): boolean { const r = this.restartPressed; this.restartPressed = false; return r; }
  consumePause(): boolean { const r = this.pausePressed; this.pausePressed = false; return r; }
  consumeConfirm(): boolean { const r = this.confirmPressed; this.confirmPressed = false; return r; }
}
