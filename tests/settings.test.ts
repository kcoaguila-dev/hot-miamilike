// Velvet Trigger — settings module: persistence defaults, validation,
// and keybind conflict resolution (swap rule).
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BINDS, DEFAULT_PAD_BINDS, DEFAULT_SETTINGS, loadSettings, rebind,
  rebindPad, resetBinds, saveSettings, SETTINGS_KEY, type StorageLike,
} from "../src/ui/settings.js";

class FakeStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string): string | null { return this.data.get(k) ?? null; }
  setItem(k: string, v: string): void { this.data.set(k, v); }
}

describe("loadSettings", () => {
  it("returns defaults with empty storage", () => {
    const s = loadSettings(new FakeStorage());
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.binds).toEqual(DEFAULT_BINDS);
    expect(s.binds).not.toBe(DEFAULT_BINDS); // a copy, never the shared object
  });

  it("returns defaults on corrupt JSON and on non-object JSON", () => {
    const st = new FakeStorage();
    st.setItem(SETTINGS_KEY, "{not json");
    expect(loadSettings(st)).toEqual(DEFAULT_SETTINGS);
    st.setItem(SETTINGS_KEY, "42");
    expect(loadSettings(st)).toEqual(DEFAULT_SETTINGS);
  });

  it("merges partial data over defaults and clamps numbers to 0..1", () => {
    const st = new FakeStorage();
    st.setItem(SETTINGS_KEY, JSON.stringify({ shake: 7, music: -2, sway: false, binds: { dash: "KeyF" } }));
    const s = loadSettings(st);
    expect(s.shake).toBe(1);
    expect(s.music).toBe(0);
    expect(s.sway).toBe(false);
    expect(s.sfx).toBe(DEFAULT_SETTINGS.sfx);
    expect(s.binds.dash).toBe("KeyF");
    expect(s.binds.up).toBe(DEFAULT_BINDS.up);
  });

  it("never lets two actions share a key after load", () => {
    const st = new FakeStorage();
    st.setItem(SETTINGS_KEY, JSON.stringify({ binds: { dash: "KeyW", up: "KeyW" } }));
    const s = loadSettings(st);
    const codes = Object.values(s.binds);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("works with no storage at all (non-browser)", () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS, null)).not.toThrow();
  });
});

describe("save/load roundtrip", () => {
  it("preserves every field", () => {
    const st = new FakeStorage();
    const custom = {
      ...DEFAULT_SETTINGS,
      sway: false, shake: 0.25, bulletOutline: false, music: 0.1, sfx: 0.9,
      binds: { ...DEFAULT_BINDS, interact: "KeyQ", restart: "KeyT" },
    };
    saveSettings(custom, st);
    expect(loadSettings(st)).toEqual(custom);
  });
});

describe("rebind (conflict = swap)", () => {
  it("binds a free key with no conflict", () => {
    const { binds, conflict } = rebind({ ...DEFAULT_BINDS }, "interact", "KeyQ");
    expect(conflict).toBeNull();
    expect(binds.interact).toBe("KeyQ");
    expect(binds.dash).toBe(DEFAULT_BINDS.dash);
  });

  it("swaps when the target key is taken", () => {
    // Space is Dash by default; give it to Interact.
    const { binds, conflict } = rebind({ ...DEFAULT_BINDS }, "interact", "Space");
    expect(conflict).toBe("dash");
    expect(binds.interact).toBe("Space");
    expect(binds.dash).toBe("KeyE"); // displaced action took Interact's old key
    const codes = Object.values(binds);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("is a no-op when rebinding to the same key", () => {
    const { binds, conflict } = rebind({ ...DEFAULT_BINDS }, "dash", "Space");
    expect(conflict).toBeNull();
    expect(binds).toEqual(DEFAULT_BINDS);
  });

  it("does not mutate the input binds", () => {
    const before = { ...DEFAULT_BINDS };
    rebind(before, "up", "KeyI");
    expect(before).toEqual(DEFAULT_BINDS);
  });
});

describe("resetBinds", () => {
  it("returns a fresh copy of the defaults", () => {
    const b = resetBinds();
    expect(b).toEqual(DEFAULT_BINDS);
    b.up = "KeyZ";
    expect(DEFAULT_BINDS.up).toBe("KeyW");
    expect(resetBinds().up).toBe("KeyW");
  });
});

describe("gamepad bindings", () => {
  it("defaults ride along with the other settings", () => {
    const s = loadSettings(new FakeStorage());
    expect(s.padBinds).toEqual(DEFAULT_PAD_BINDS);
    expect(s.padDeadzone).toBe(0.18);
  });

  it("rebindPad swaps on conflict, like the keyboard", () => {
    const { binds, conflict } = rebindPad({ ...DEFAULT_PAD_BINDS }, "fire", DEFAULT_PAD_BINDS.dash);
    expect(conflict).toBe("dash");
    expect(binds.fire).toBe(DEFAULT_PAD_BINDS.dash);
    expect(binds.dash).toBe(DEFAULT_PAD_BINDS.fire);
  });

  it("load repairs duplicate pad buttons and clamps the deadzone", () => {
    const st = new FakeStorage();
    st.setItem(SETTINGS_KEY, JSON.stringify({ padBinds: { fire: 3, dash: 3 }, padDeadzone: 0.9 }));
    const s = loadSettings(st);
    expect(s.padBinds.fire).toBe(3);
    expect(s.padBinds.dash).toBe(DEFAULT_PAD_BINDS.dash);
    expect(s.padDeadzone).toBe(0.4);
  });
});
