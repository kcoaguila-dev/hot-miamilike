// Velvet Trigger — gamepad slot assignment: TV remotes must never claim
// a player slot; real controllers take slots by score (best pad = P1).
import { describe, expect, it } from "vitest";
import { assignPads, padScore, type PadLike } from "../src/input/gamepad.js";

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
