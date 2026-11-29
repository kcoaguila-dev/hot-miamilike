// WP-12 / WP-09 — layer & palette spec (pure data, no Pixi imports, so it is
// unit-testable headlessly). The renderer turns this into Pixi containers:
//
//   Layer 1  floors / walls / doors / glass — heavily desaturated + contrast
//   Layer 2  actors / props / corpses       — moderately desaturated
//   Layer 3  blood, casings, bullets, lasers, stun stars, reticle
//            — NO filter. Full chroma. This is the signal layer.
//
// Cohesion comes from the filters, not from begging an image model to match
// muted colors asset-by-asset (the OTXO trick). Any future PixelLab sprite
// dropped into Layer 1 or 2 inherits the monochrome grade automatically.

import type { PaletteId } from "../sim/types.js";

export interface LayerFilterSpec { saturate: number; contrast: number }

export const LAYER_FILTERS: {
  layer1: LayerFilterSpec;
  layer2: LayerFilterSpec;
  layer3: null; // deliberately unfiltered — signal colors stay at full chroma
} = {
  // Pixi ColorMatrixFilter semantics: saturate(0) = identity, saturate(-1) ≈ greyscale.
  layer1: { saturate: -0.78, contrast: 0.1 },
  layer2: { saturate: -0.45, contrast: 0.05 },
  layer3: null,
};

export interface Palette {
  /** Base floor fill. Luminance stays under ~18% so Layer 3 pops (WP-13). */
  floor: number;
  grid: number;
  wall: number;
  wallTrim: number;
  door: number;
  doorTrim: number;
  glass: number;
  glassEdge: number;
}

/** WP-09: one monochrome tint per Contract floor — screenshots still read as
 *  three distinct places while Layer 3 signal colors never change. */
export const PALETTES: Record<PaletteId, Palette> = {
  // Floor 1 — Entry Lobby: cold steel grey.
  steel: {
    floor: 0x22262d, grid: 0x2e333c, wall: 0x454c58, wallTrim: 0x5d6774,
    door: 0x8a6d3b, doorTrim: 0xc9a86a, glass: 0x9fd8e8, glassEdge: 0xd6f3fc,
  },
  // Floor 2 — Velvet Club: deep indigo-charcoal.
  indigo: {
    floor: 0x1d1b2e, grid: 0x292640, wall: 0x3d3860, wallTrim: 0x554e85,
    door: 0x8a6d3b, doorTrim: 0xc9a86a, glass: 0x9fd8e8, glassEdge: 0xd6f3fc,
  },
  // Floor 3 — Penthouse Vault: stark alabaster-grey (lightest walls, floor
  // still capped dark so neon keeps its contrast).
  alabaster: {
    floor: 0x2b2b30, grid: 0x3a3a40, wall: 0x6a6a70, wallTrim: 0x8f8f96,
    door: 0x8a6d3b, doorTrim: 0xc9a86a, glass: 0x9fd8e8, glassEdge: 0xd6f3fc,
  },
};

/** Mix two 0xRRGGBB colors (t in 0..1 toward b). Used to lift palette
 *  colors into sprite tints: the greyscale WP-15 art multiplies by its
 *  tint, so tints sit well above the raw palette values. */
export function mixHex(a: number, b: number, t: number): number {
  const ch = (shift: number) => {
    const av = (a >> shift) & 0xff;
    const bv = (b >> shift) & 0xff;
    return Math.round(av + (bv - av) * t);
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
