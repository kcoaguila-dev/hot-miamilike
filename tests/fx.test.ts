// Transient Layer-3 effects (muzzle flashes / impact sparks): the
// FxSet store must cap, expire, and clear with zero growth across
// repeated floor resets — the leak gate for the effect pass.
import { describe, expect, it } from "vitest";
import { FxSet, type FxParticle } from "../src/render/renderer.js";

function p(ttl = 2): FxParticle {
  return { x: 10, y: 10, angle: 0, kind: "pistol", friendly: true, ttl, max: ttl, seed: 1 };
}

describe("FxSet (transient effects)", () => {
  it("caps at the limit, dropping the oldest", () => {
    const s = new FxSet(24);
    for (let i = 0; i < 100; i++) s.add(p());
    expect(s.items).toHaveLength(24);
  });

  it("step() ages particles out after their ttl", () => {
    const s = new FxSet(48);
    s.add(p(2));
    s.add(p(4));
    s.step();
    expect(s.items).toHaveLength(2);
    s.step();
    expect(s.items).toHaveLength(1);
    s.step();
    s.step();
    expect(s.items).toHaveLength(0);
  });

  it("50 add/step/clear cycles (R-key resets) leave zero residue", () => {
    const s = new FxSet(48);
    for (let cycle = 0; cycle < 50; cycle++) {
      for (let i = 0; i < 30; i++) s.add(p(4));
      s.step();
      s.clear();
      expect(s.items).toHaveLength(0);
    }
    // Still fully functional after the cycles.
    s.add(p(2));
    expect(s.items).toHaveLength(1);
    s.step();
    s.step();
    expect(s.items).toHaveLength(0);
  });
});
