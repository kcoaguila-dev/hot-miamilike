// Velvet Trigger — settings model: persistence, validation, and P1 key
// rebinding with swap-on-conflict. Pure logic with an injectable storage
// backend so it is fully unit-testable; the DOM overlay lives in main.ts
// and styles in styles.css (.vt-* classes). Never imported by src/sim/.

export interface Keybinds {
  up: string;
  down: string;
  left: string;
  right: string;
  dash: string;
  focus: string;
  interact: string; // Door Kick / Execute / Pick up
  restart: string;
}

export type BindAction = keyof Keybinds;

export const BIND_LABELS: Record<BindAction, string> = {
  up: "Move up",
  down: "Move down",
  left: "Move left",
  right: "Move right",
  dash: "Phase Dash",
  focus: "Reflex Focus",
  interact: "Door Kick / Execute",
  restart: "Restart floor",
};

export interface Settings {
  sway: boolean;
  /** Screen-shake intensity, 0..1 (renderer scales to its internal range). */
  shake: number;
  /** High-contrast white outline around projectiles. */
  bulletOutline: boolean;
  /** Music volume, 0..1. */
  music: number;
  /** SFX volume, 0..1. */
  sfx: number;
  binds: Keybinds;
}

export const DEFAULT_BINDS: Keybinds = {
  up: "KeyW",
  down: "KeyS",
  left: "KeyA",
  right: "KeyD",
  dash: "Space",
  focus: "ShiftLeft",
  interact: "KeyE",
  restart: "KeyR",
};

export const DEFAULT_SETTINGS: Settings = {
  sway: true,
  shake: 0.8,
  bulletOutline: true,
  music: 0.5,
  sfx: 0.8,
  binds: { ...DEFAULT_BINDS },
};

export const SETTINGS_KEY = "vt-settings-v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null; // privacy mode / non-browser: settings simply don't persist
  }
}

const clamp01 = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;

const asBool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

const asCode = (v: unknown, fallback: string): string =>
  typeof v === "string" && v.length > 0 && v.length <= 32 ? v : fallback;

/** Load settings, merging stored values over defaults field by field.
 *  Corrupt or partial data can never produce an invalid Settings. */
export function loadSettings(storage: StorageLike | null = defaultStorage()): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, binds: { ...DEFAULT_BINDS } };
  if (!storage) return out;
  let raw: unknown;
  try {
    const text = storage.getItem(SETTINGS_KEY);
    if (!text) return out;
    raw = JSON.parse(text);
  } catch {
    return out;
  }
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as Record<string, unknown>;
  out.sway = asBool(r.sway, out.sway);
  out.shake = clamp01(r.shake, out.shake);
  out.bulletOutline = asBool(r.bulletOutline, out.bulletOutline);
  out.music = clamp01(r.music, out.music);
  out.sfx = clamp01(r.sfx, out.sfx);
  if (typeof r.binds === "object" && r.binds !== null) {
    const b = r.binds as Record<string, unknown>;
    for (const action of Object.keys(DEFAULT_BINDS) as BindAction[]) {
      out.binds[action] = asCode(b[action], DEFAULT_BINDS[action]);
    }
    // A hand-edited store could duplicate a code; later actions win their
    // default back so two actions never share one key after load.
    const seen = new Set<string>();
    for (const action of Object.keys(DEFAULT_BINDS) as BindAction[]) {
      if (seen.has(out.binds[action])) out.binds[action] = DEFAULT_BINDS[action];
      seen.add(out.binds[action]);
    }
  }
  return out;
}

export function saveSettings(settings: Settings, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full/blocked: settings keep working for the session.
  }
}

/** Rebind one action. If the code already belongs to another action the
 *  two bindings SWAP (the displaced action takes the old code), so a
 *  conflict never leaves an action unbound or two actions on one key.
 *  Returns the new binds and the action that was displaced, if any. */
export function rebind(
  binds: Keybinds,
  action: BindAction,
  code: string,
): { binds: Keybinds; conflict: BindAction | null } {
  const next: Keybinds = { ...binds };
  const old = next[action];
  if (old === code) return { binds: next, conflict: null };
  let conflict: BindAction | null = null;
  for (const other of Object.keys(next) as BindAction[]) {
    if (other !== action && next[other] === code) {
      next[other] = old;
      conflict = other;
    }
  }
  next[action] = code;
  return { binds: next, conflict };
}

export function resetBinds(): Keybinds {
  return { ...DEFAULT_BINDS };
}

/** Human-readable label for a KeyboardEvent.code. */
export function codeLabel(code: string): string {
  if (code === "Space") return "SPACE";
  if (code === "ShiftLeft") return "SHIFT (L)";
  if (code === "ShiftRight") return "SHIFT (R)";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Arrow")) return code.slice(5).toUpperCase();
  return code.toUpperCase();
}
