// Keyboard + mouse input. Edge-triggered presses are latched until the sim
// consumes them, so a tap between frames is never lost.
import type { InputFrame } from "../sim/types.js";

export class Input {
  keys = new Set<string>();
  mouseX = 640; mouseY = 400;
  mouseDown = false;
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

  /** Build the sim input for this tick. Aim is resolved in main (needs camera). */
  frame(aimAngle: number): InputFrame {
    let mx = 0; let my = 0;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) mx -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) mx += 1;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) my -= 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) my += 1;
    const f: InputFrame = {
      moveX: mx, moveY: my,
      aimAngle,
      fire: this.mouseDown,
      throwPressed: this.throwLatch,
      interactPressed: this.interactLatch,
      dashPressed: this.dashLatch,
      focusHeld: this.keys.has("ShiftLeft") || this.keys.has("ShiftRight"),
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
