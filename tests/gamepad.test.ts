// Velvet Trigger — gamepad slot assignment: TV remotes must never claim
// a player slot; real controllers take slots by score (best pad = P1).
import { describe, expect, it } from "vitest";
import { assignPads, padButton, padScore, type PadLike } from "../src/input/gamepad.js";

function pad(partial: Partial<PadLike>): PadLike {
  return {
    id: "pad",
    mapping: "standard",
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
    ...partial,
  };
}

const dualShock = pad({ id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c)" });
const xbox = pad({ id: "Xbox 360 Controller (XInput STANDARD GAMEPAD)" });
const tvRemote = pad({
  id: "TV Remote (Vendor: 1234)",
  mapping: "",
  buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0 })),
  axes: [0, 0],
});
const keyboardDeck = pad({
  id: "8BitDo (non-standard mapping)",
  mapping: "",
  buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
  axes: [0, 0, 0, 0, 0, 0],
});

describe("padScore", () => {
  it("disqualifies remote-class devices (few buttons / no axes)", () => {
    expect(padScore(tvRemote)).toBe(-1);
    expect(padScore(pad({ buttons: [], axes: [] }))).toBe(-1);
  });

  it("scores standard-mapping full controllers highest", () => {
    expect(padScore(dualShock)).toBeGreaterThan(padScore(keyboardDeck));
    expect(padScore(keyboardDeck)).toBeGreaterThanOrEqual(0); // still a controller
  });
});

describe("assignPads", () => {
  it("a lone TV remote gets NO slot", () => {
    expect(assignPads([tvRemote])).toEqual({ p1: -1, p2: -1 });
    expect(assignPads([tvRemote, null])).toEqual({ p1: -1, p2: -1 });
  });

  it("the real controller takes P1 even when the remote enumerates first", () => {
    expect(assignPads([tvRemote, dualShock])).toEqual({ p1: 1, p2: -1 });
  });

  it("two real pads fill P1 and P2; the remote is ignored", () => {
    const a = assignPads([tvRemote, xbox, dualShock]);
    expect([a.p1, a.p2].sort()).toEqual([1, 2]);
    expect(a.p1).not.toBe(0);
    expect(a.p2).not.toBe(0);
  });

  it("no pads at all -> no slots", () => {
    expect(assignPads([])).toEqual({ p1: -1, p2: -1 });
    expect(assignPads([null, null])).toEqual({ p1: -1, p2: -1 });
  });
});

describe("raw Sony pad normalization (Kazuo's TV DS4)", () => {
  // His DS4 reports mapping "" with raw Sony order: 0=Square 1=Cross
  // 2=Circle 3=Triangle. Physical Cross must read as standard 0.
  const rawSony = pad({
    id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
    mapping: "",
    buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: i === 1, value: i === 1 ? 1 : 0 })),
    axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  });

  it("physical Cross reads as standard button 0 (interact)", () => {
    expect(padButton(rawSony, 0).pressed).toBe(true);
    expect(padButton(rawSony, 1).pressed).toBe(false); // standard 1 = raw 2 (Circle)
    expect(padButton(rawSony, 2).pressed).toBe(false); // standard 2 = raw 0 (Square)
  });

  it("a standard-mapping pad is untouched", () => {
    const std = pad({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })) });
    expect(padButton(std, 0).pressed).toBe(true);
    expect(padButton(std, 1).pressed).toBe(false);
  });

  it("a non-Sony non-standard pad is not remapped", () => {
    const other = pad({
      id: "Generic USB Pad",
      mapping: "",
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 1, value: i === 1 ? 1 : 0 })),
    });
    expect(padButton(other, 1).pressed).toBe(true);
    expect(padButton(other, 0).pressed).toBe(false);
  });
});
