// Gamepad support for BOTH players (standard mapping, twin-stick).
//
// TV lesson (2026-11-29): many TVs enumerate their REMOTE as a gamepad —
// few buttons, no real axes. A pad only qualifies for a player slot if it
// looks like a controller (>= 10 buttons, >= 2 axes); among qualifying
// pads the best-scoring (standard mapping, most buttons/axes) takes P1,
// the next takes P2. A remote can therefore never hijack a slot, and a
// real pad plugged in later takes its place by score.

import { EMPTY_INPUT, type InputFrame } from "../sim/types.js";
import { DEFAULT_PAD_BINDS, type PadBinds } from "../ui/settings.js";

/** Live gamepad configuration, owned by main (fed from Settings). Both
 *  pads share one layout — the standard for local co-op. */
export const padConfig: { binds: PadBinds; deadzone: number } = {
  binds: { ...DEFAULT_PAD_BINDS },
  deadzone: 0.18,
};

/** For the settings capture flow: poll every connected pad and return
 *  the index of a button that was JUST pressed (edge vs the previous
 *  call), or null. The Gamepad API has no button events, so the rebind
 *  UI polls this from a rAF loop. */
let capturePrev: boolean[] = [];
export function pollAnyPadButton(): number | null {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
  const now: boolean[] = [];
  let hit: number | null = null;
  for (const gp of navigator.getGamepads()) {
    if (!gp) continue;
    gp.buttons.forEach((btn, i) => {
      now[i] = btn.pressed;
      if (btn.pressed && !(capturePrev[i] ?? false) && hit === null) hit = i;
    });
  }
  capturePrev = now;
  return hit;
}

export interface PadLike {
  id: string;
  mapping: string;
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
}

/** -1 = not a controller (remote-class device). Higher = better pad. */
export function padScore(p: PadLike): number {
  if (p.buttons.length < 10 || p.axes.length < 2) return -1;
  return (p.mapping === "standard" ? 100 : 0) + p.buttons.length * 2 + p.axes.length;
}

/** Assign qualifying pads to slots by score (ties: lower index wins). */
export function assignPads(pads: readonly (PadLike | null)[]): { p1: number; p2: number } {
  const scored: { index: number; score: number }[] = [];
  pads.forEach((p, i) => {
    if (!p) return;
    const s = padScore(p);
    if (s >= 0) scored.push({ index: i, score: s });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return { p1: scored[0]?.index ?? -1, p2: scored[1]?.index ?? -1 };
}

/** Tracks slot assignment across frames; reassigns only when the set of
 *  connected pads changes, so slots never flap mid-game. */
export class PadManager {
  p1Index = -1;
  p2Index = -1;
  private signature = "";

  refresh(): void {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    const sig = pads.map((p) => (p ? p.id : "")).join("|");
    if (sig === this.signature) return;
    this.signature = sig;
    const { p1, p2 } = assignPads(pads as (PadLike | null)[]);
    this.p1Index = p1;
    this.p2Index = p2;
  }

  /** The browser-reported id of the pad in a slot (settings readout). */
  padId(slot: "p1" | "p2"): string | null {
    return this.pad(slot)?.id ?? null;
  }

  pad(slot: "p1" | "p2"): Gamepad | null {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
    const idx = slot === "p1" ? this.p1Index : this.p2Index;
    if (idx < 0) return null;
    return navigator.getGamepads()[idx] ?? null;
  }
}

abstract class TwinStickPad {
  protected prev: boolean[] = [];
  protected aimAngle = 0;
  aimActive = false;
  anyPressed = false;

  protected constructor(
    protected manager: PadManager,
    protected slot: "p1" | "p2",
  ) {}

  get connected(): boolean {
    return this.manager.pad(this.slot) !== null;
  }

  /** Full twin-stick frame. Aim follows the right stick and holds its
   *  last direction when the stick is neutral. */
  frame(): InputFrame {
    const gp = this.manager.pad(this.slot);
    if (!gp) { this.anyPressed = false; return EMPTY_INPUT; }
    const b = (i: number) => gp.buttons[i]?.pressed ?? false;
    const edge = (i: number) => b(i) && !(this.prev[i] ?? false);
    const B = padConfig.binds;
    const DEAD = padConfig.deadzone;
    const lx = gp.axes[0] ?? 0;
    const ly = gp.axes[1] ?? 0;
    const rx = gp.axes[2] ?? 0;
    const ry = gp.axes[3] ?? 0;
    this.aimActive = Math.hypot(rx, ry) > 0.35;
    if (this.aimActive) this.aimAngle = Math.atan2(ry, rx);
    this.anyPressed = gp.buttons.some((x) => x.pressed);
    const frame: InputFrame = {
      ...EMPTY_INPUT,
      moveX: Math.abs(lx) > DEAD ? lx : 0,
      moveY: Math.abs(ly) > DEAD ? ly : 0,
      aimAngle: this.aimAngle,
      // Bound buttons rule; R1 also fires and L1 also dashes as fixed
      // shoulder mirrors (shown in the settings panel).
      fire: b(B.fire) || b(5),
      dashPressed: edge(B.dash) || edge(4),
      throwPressed: edge(B.throw),
      interactPressed: edge(B.interact),
      focusHeld: b(B.focus),
    };
    this.prev = gp.buttons.map((x) => x.pressed);
    return frame;
  }

  consumeRestart(): boolean {
    const gp = this.manager.pad(this.slot);
    if (!gp) return false;
    const now = gp.buttons[padConfig.binds.start]?.pressed ?? false;
    const was = this.prev[padConfig.binds.start] ?? false;
    return now && !was;
  }
}

/** Player 1's pad: full twin-stick control alongside keyboard+mouse. */
export class GamepadP1 extends TwinStickPad {
  private prevStart = false;
  constructor(manager: PadManager) { super(manager, "p1"); }

  /** Start/Options (button 9) edge, routed by main: pause in play,
   *  restart on the death screen. */
  consumeStart(): boolean {
    const gp = this.manager.pad(this.slot);
    if (!gp) return false;
    const now = gp.buttons[padConfig.binds.start]?.pressed ?? false;
    const hit = now && !this.prevStart;
    this.prevStart = now;
    return hit;
  }
}

/** Player 2's pad (drop-in join + play). */
export class GamepadP2 extends TwinStickPad {
  constructor(manager: PadManager) { super(manager, "p2"); }
}
