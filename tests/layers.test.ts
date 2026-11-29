import { describe, expect, it } from "vitest";
import { FLOORS } from "../src/sim/floors.js";
import { createGame } from "../src/sim/sim.js";
import { LAYER_FILTERS, PALETTES } from "../src/render/layers.js";

describe("WP-12 layer desaturation filter", () => {
  it("Layer 3 is deliberately unfiltered (full-chroma signal layer)", () => {
    expect(LAYER_FILTERS.layer3).toBeNull();
  });
  it("Layer 1 is more desaturated than Layer 2, both below identity", () => {
    expect(LAYER_FILTERS.layer1.saturate).toBeLessThan(LAYER_FILTERS.layer2.saturate);
    expect(LAYER_FILTERS.layer2.saturate).toBeLessThan(0);
    expect(LAYER_FILTERS.layer1.contrast).toBeGreaterThan(0);
  });
});

describe("WP-09 paletteId room schema", () => {
  it("every floor carries a paletteId and all three floors differ", () => {
    const ids = FLOORS.map((f) => f.paletteId);
    expect(new Set(ids).size).toBe(3);
    expect(ids).toEqual(["steel", "indigo", "alabaster"]);
  });
  it("every paletteId resolves to a palette and reaches the sim state", () => {
    for (let i = 0; i < FLOORS.length; i++) {
      const s = createGame("viper", 1, i);
      expect(s.paletteId).toBe(FLOORS[i]!.paletteId);
      expect(PALETTES[s.paletteId]).toBeDefined();
    }
  });
  it("floor luminance stays dark (<18% cap) so Layer 3 neon pops on every palette", () => {
    for (const pal of Object.values(PALETTES)) {
      const r = (pal.floor >> 16) & 255;
      const g = (pal.floor >> 8) & 255;
      const b = pal.floor & 255;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      expect(lum).toBeLessThan(0.18);
    }
  });
});
