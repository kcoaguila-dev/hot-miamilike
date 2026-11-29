# PixelLab prompt pack — SILHOUETTE FIRST (WP-13)

**The rule:** Layers 1–2 are desaturated in code (WP-12), so color cannot
carry archetype readability. Every prompt below specifies **shape, mass, and
props**; color words are banned except "monochrome-friendly value contrast".
If two archetypes would look identical as pure black silhouettes, the prompt
is wrong — regenerate, don't recolor.

**Sprite contract (locked):** strictly **unarmed bodies + one socketed
weapon sprite** rendered separately by the engine. Never bake weapons into
character sheets. Top-down orthographic, 8 directions, consistent pixel
density, transparent background, character centered, ~48×48 body footprint
(Bruiser 56×56).

**Shared suffix for every character prompt:**
`top-down orthographic game sprite, 8 directions, readable pure-black
silhouette, strong value contrast, no text, no color dependence, transparent
background, pixel art, consistent scale`

## Player (mask is the silhouette)
`lone contractor in a long coat, animal mask with two pointed ears/horns
cresting above the head silhouette, slim athletic build` — the crest is the
player-only tell; no enemy ever gets head protrusions except the Flanker hood.

## Enemies

| Archetype | Silhouette prompt (shape words only) |
| --- | --- |
| **Rusher** | `slim hoodie figure, narrow shoulders, hunched forward sprint posture, baseball bat held long across the body making a diagonal line` |
| **Grunt** | `average build security guard, flat cap brim protruding forward, upright posture, compact pistol shape at the hand socket` |
| **Shotgunner** | `broad stocky figure, wide stance, thick double-barrel shotgun shape — the widest weapon silhouette of all standard enemies` |
| **Marksman** | `tall thin figure, VERY long rifle barrel extending far past the body, rectangular visor band across the face, still sniper posture` |
| **Flanker** | `hooded figure, pointed hood cone trailing behind the head, low crouched prowl posture, short stubby submachine gun shape` |
| **Armored Bruiser** | `massive figure, extra-wide shoulder pads protruding on both sides, heavy plated torso making the widest body silhouette in the game, slow heavy stance` |

## Weapons (socketed, drawn separately, shape-coded)
`baseball bat (long tapered club)`, `knife (short blade)`, `pistol (compact
L-shape)`, `suppressed pistol (pistol + long cylinder)`, `SMG (boxy body +
magazine)`, `shotgun (long thick twin barrel)`, `laser rifle (longest,
thinnest barrel + scope box)` — each must be identifiable in silhouette at
18×6 px, the size the greybox uses.

## Tiles & props (Layer 1 — will be desaturated + palette-tinted)
Generate in **greyscale values only**; the engine tints per floor palette
(steel / indigo / alabaster): `greyscale top-down floor tile, subtle value
variation only, near-zero internal contrast`, `greyscale wall segment with a
lighter top trim line`, `wooden door, strong rectangular frame silhouette`,
`glass pane, thin bright edge frame`.

## Acceptance test before any asset ships
1. Convert the sheet to pure black silhouettes. A playtester names every
   archetype from silhouette alone, 6/6, at gameplay zoom.
2. Drop the sprites into the build: Layer 3 neon bullets must stay readable
   in peripheral vision against every floor palette (WP-12/WP-13 check).
3. Stunned vs dead check with sprites on: stunned = white/amber rim + stars
   (engine-drawn, Layer 3), dead = dark body under crimson decal. If the
   sprite art fights the rule, the art changes, not the rule.
