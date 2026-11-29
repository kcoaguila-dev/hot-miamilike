import { describe, it, expect } from "vitest";
import { createGame, step } from "../src/sim/sim.js";
import type { InputFrame } from "../src/sim/types.js";

const idle: InputFrame = {
  moveX: 0, moveY: 0, aimAngle: 0, fire: false,
  throwPressed: false, interactPressed: false, dashPressed: false, focusHeld: false,
};

describe("door kick repro (playtest finding)", () => {
  it("opens door 0 when the player stands 60px below its centre and presses E", () => {
    const s = createGame("ram");
    const d = s.doors[0]!; // (500,388,48x24) centre (524,400)
    s.player.x = d.x + d.w / 2;
    s.player.y = d.y + d.h / 2 + 60;
    step(s, { ...idle, interactPressed: true });
    expect(d.open).toBe(true);
  });

  it("opens door 0 when the player stands right against the wall under it (36px)", () => {
    const s = createGame("viper");
    const d = s.doors[0]!;
    s.player.x = d.x + d.w / 2;
    s.player.y = d.y + d.h + 24; // just below the 24px wall slab
    step(s, { ...idle, interactPressed: true });
    expect(d.open).toBe(true);
  });

  it("opens when hugging the wall beside the door slab (rect-distance rule)", () => {
    const s = createGame("viper");
    const d = s.doors[0]!;
    // Beside the slab, against the wall: centre-distance is ~74px (the old
    // centre rule refused this), rect distance is ~48px.
    s.player.x = d.x + d.w + 22;
    s.player.y = d.y + d.h + 12;
    step(s, { ...idle, interactPressed: true });
    expect(d.open).toBe(true);
  });

  it("does NOT open from 90px away (out of reach)", () => {
    const s = createGame("viper");
    const d = s.doors[0]!;
    s.player.x = d.x + d.w / 2;
    s.player.y = d.y + d.h / 2 + 90;
    step(s, { ...idle, interactPressed: true });
    expect(d.open).toBe(false);
  });

  it("kick stuns the shotgunner through the top vertical door (door 2)", () => {
    const s = createGame("viper");
    const d = s.doors[2]!; // vertical door (628,170) centre (640,194)
    s.player.x = d.x + d.w / 2 - 50;
    s.player.y = d.y + d.h / 2;
    // Shotgunner at (760,120) is ~134px from the door centre — outside the
    // 95px cone; move him into the cone to prove the stun path itself.
    const sg = s.enemies.find((e) => e.kind === "shotgunner")!;
    sg.x = d.x + d.w / 2 + 70; sg.y = d.y + d.h / 2;
    step(s, { ...idle, interactPressed: true });
    expect(d.open).toBe(true);
    expect(sg.state).toBe("stunned");
  });
});
