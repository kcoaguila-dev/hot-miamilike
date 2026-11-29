// Player 2 gamepad: standard-mapping twin-stick. Left stick moves, right
// stick aims, RT/RB fire, A interact, B/LB dash, X throw, LT focus.
// Also reports "any input" so main can offer drop-in join on any press.
import { EMPTY_INPUT, type InputFrame } from "../sim/types.js";

const DEAD = 0.18;

export class GamepadP2 {
  private prevButtons: boolean[] = [];
  private aim = -Math.PI / 2;
  anyPressed = false;
  restartPressed = false;

  get connected(): boolean {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return true;
    return false;
  }

  /** Poll the first connected pad. Returns an idle frame when absent. */
  frame(): InputFrame {
    this.anyPressed = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const p of pads) if (p && p.connected) { pad = p; break; }
    if (!pad) { this.prevButtons = []; return { ...EMPTY_INPUT, aimAngle: this.aim }; }

    const axis = (i: number): number => {
      const v = pad!.axes[i] ?? 0;
      return Math.abs(v) < DEAD ? 0 : v;
    };
    const moveX = axis(0);
    const moveY = axis(1);
    const aimX = axis(2);
    const aimY = axis(3);
    if (Math.hypot(aimX, aimY) > 0.25) this.aim = Math.atan2(aimY, aimX);
    else if (moveX !== 0 || moveY !== 0) this.aim = Math.atan2(moveY, moveX);

    const btn = (i: number): boolean => !!pad!.buttons[i]?.pressed;
    const edge = (i: number): boolean => btn(i) && !this.prevButtons[i];
    if (pad.buttons.some((b) => b.pressed) || Math.hypot(moveX, moveY) > 0.4) this.anyPressed = true;
    if (edge(9)) this.restartPressed = true;

    const f: InputFrame = {
      moveX, moveY,
      aimAngle: this.aim,
      fire: btn(7) || btn(5),
      throwPressed: edge(2),
      interactPressed: edge(0),
      dashPressed: edge(1) || edge(4),
      focusHeld: btn(6),
    };
    this.prevButtons = pad.buttons.map((b) => b.pressed);
    return f;
  }

  consumeRestart(): boolean {
    const r = this.restartPressed;
    this.restartPressed = false;
    return r;
  }
}
