import type { FloorDef } from "./types.js";

// Handcrafted architectural floors (HM1-style puzzle rooms), stitched into
// 3-floor contracts. Sightlines are viewport-bounded by construction:
// no straight corridor runs longer than ~560px without a partition or door.

const W = 1280;
const H = 800;
const border = [
  { x: 0, y: 0, w: W, h: 24 },
  { x: 0, y: H - 24, w: W, h: 24 },
  { x: 0, y: 0, w: 24, h: H },
  { x: W - 24, y: 0, w: 24, h: H },
];

export const FLOORS: FloorDef[] = [
  {
    name: "Floor 1 — Entry Lobby",
    paletteId: "steel",
    worldW: W, worldH: H,
    playerStart: { x: 140, y: 660 },
    walls: [
      ...border,
      // Horizontal partition with two doors.
      { x: 24, y: 388, w: 476, h: 24 },
      { x: 548, y: 388, w: 272, h: 24 },
      { x: 868, y: 388, w: 388, h: 24 },
      // Vertical partition splitting the top floor, one door.
      { x: 628, y: 24, w: 24, h: 146 },
      { x: 628, y: 218, w: 24, h: 170 },
      // Cover blocks.
      { x: 220, y: 520, w: 90, h: 28, desk: true },
      { x: 900, y: 540, w: 90, h: 28, desk: true },
      { x: 300, y: 180, w: 28, h: 110, desk: true },
      { x: 950, y: 160, w: 110, h: 28, desk: true },
      // Glass office front (see-through, bullet-breakable, blocks movement until broken).
      { x: 380, y: 100, w: 8, h: 180, glass: true },
    ],
    doors: [
      { x: 500, y: 388, w: 48, h: 24, vertical: false },
      { x: 820, y: 388, w: 48, h: 24, vertical: false },
      { x: 628, y: 170, w: 24, h: 48, vertical: true },
    ],
    enemies: [
      { kind: "rusher", x: 1050, y: 620, patrol: [{ x: 1050, y: 620 }, { x: 760, y: 620 }] },
      { kind: "grunt", x: 420, y: 250, patrol: [{ x: 420, y: 250 }, { x: 200, y: 120 }] },
      { kind: "grunt", x: 1000, y: 200 },
      { kind: "shotgunner", x: 760, y: 120 },
      { kind: "rusher", x: 520, y: 90 },
      // Onboarding roster (2026-11-29 pacing pass): exactly 5 hostiles —
      // Room 1 teaches bat + Rusher, Room 2 teaches Door Kick + Pistol,
      // Room 3 introduces the Shotgunner. The difficulty-pass crossfire
      // grunt (800,700) and second-angle flanker (180,300) were removed;
      // Floors 2 and 3 keep the full pressure.
    ],
    weapons: [
      { kind: "bat", x: 210, y: 700 },
      { kind: "pistol", x: 340, y: 300 },
      { kind: "shotgun", x: 1080, y: 300 },
    ],
  },
  {
    name: "Floor 2 — Velvet Club",
    paletteId: "indigo",
    worldW: W, worldH: H,
    playerStart: { x: 120, y: 120 },
    walls: [
      ...border,
      // Vertical spine with two doors.
      { x: 428, y: 24, w: 24, h: 252 },
      { x: 428, y: 324, w: 24, h: 180 },
      { x: 428, y: 552, w: 24, h: 224 },
      // Horizontal partition on the right side.
      { x: 452, y: 388, w: 300, h: 24 },
      { x: 800, y: 388, w: 456, h: 24 },
      // Club booths / cover.
      { x: 140, y: 330, w: 120, h: 28, desk: true },
      { x: 140, y: 560, w: 28, h: 120, desk: true },
      { x: 620, y: 160, w: 130, h: 28, desk: true },
      { x: 980, y: 560, w: 130, h: 28, desk: true },
      { x: 980, y: 140, w: 28, h: 120, desk: true },
      // Glass DJ booth.
      { x: 560, y: 620, w: 180, h: 8, glass: true },
    ],
    doors: [
      { x: 428, y: 276, w: 24, h: 48, vertical: true },
      { x: 428, y: 504, w: 24, h: 48, vertical: true },
      { x: 752, y: 388, w: 48, h: 24, vertical: false },
    ],
    enemies: [
      { kind: "grunt", x: 300, y: 640, patrol: [{ x: 300, y: 640 }, { x: 120, y: 430 }] },
      { kind: "rusher", x: 700, y: 300 },
      { kind: "shotgunner", x: 860, y: 470 },
      { kind: "marksman", x: 1150, y: 110 },
      { kind: "flanker", x: 1150, y: 680 },
      { kind: "grunt", x: 620, y: 90 },
      { kind: "rusher", x: 1080, y: 300, patrol: [{ x: 1080, y: 300 }, { x: 900, y: 180 }] },
      { kind: "grunt", x: 520, y: 700 },
      // Difficulty pass additions: guard the lower spine door from the
      // east side (the first placement shared the spawn column with LOS),
      // crossfire the bottom-right room, second angle in the top-middle room.
      { kind: "shotgunner", x: 600, y: 560 },
      { kind: "grunt", x: 1100, y: 470 },
      { kind: "flanker", x: 560, y: 300 },
    ],
    weapons: [
      { kind: "knife", x: 180, y: 180 },
      { kind: "smg", x: 330, y: 420 },
      { kind: "pistol", x: 900, y: 640 },
      { kind: "shotgun", x: 660, y: 240 },
    ],
  },
  {
    name: "Floor 3 — Penthouse Vault",
    paletteId: "alabaster",
    worldW: W, worldH: H,
    playerStart: { x: 640, y: 700 },
    walls: [
      ...border,
      // Two horizontal partitions making a zig-zag approach.
      { x: 24, y: 520, w: 500, h: 24 },
      { x: 572, y: 520, w: 684, h: 24 },
      { x: 24, y: 264, w: 684, h: 24 },
      { x: 756, y: 264, w: 500, h: 24 },
      // Vault core.
      { x: 540, y: 90, w: 200, h: 20 },
      { x: 540, y: 90, w: 20, h: 110 },
      { x: 720, y: 90, w: 20, h: 110 },
      // Cover.
      { x: 200, y: 390, w: 110, h: 28, desk: true },
      { x: 970, y: 390, w: 110, h: 28, desk: true },
      { x: 330, y: 640, w: 28, h: 90, desk: true },
      { x: 920, y: 640, w: 28, h: 90, desk: true },
      // Glass vault window.
      { x: 560, y: 200, w: 160, h: 8, glass: true },
    ],
    doors: [
      { x: 524, y: 520, w: 48, h: 24, vertical: false },
      { x: 708, y: 264, w: 48, h: 24, vertical: false },
    ],
    enemies: [
      { kind: "grunt", x: 240, y: 620 },
      { kind: "rusher", x: 1040, y: 620 },
      { kind: "shotgunner", x: 640, y: 430 },
      { kind: "flanker", x: 180, y: 390, patrol: [{ x: 180, y: 390 }, { x: 1080, y: 390 }] },
      { kind: "marksman", x: 1150, y: 130 },
      { kind: "grunt", x: 130, y: 130 },
      { kind: "rusher", x: 420, y: 160 },
      { kind: "bruiser", x: 640, y: 150 },
      { kind: "shotgunner", x: 880, y: 450 },
      { kind: "grunt", x: 380, y: 450, patrol: [{ x: 380, y: 450 }, { x: 860, y: 580 }] },
      // Difficulty pass additions: crossfire the bottom band, cover the
      // first door's exit from the west, second angle on the top band.
      { kind: "grunt", x: 1100, y: 700 },
      { kind: "shotgunner", x: 180, y: 470 },
      { kind: "flanker", x: 900, y: 160 },
    ],
    weapons: [
      { kind: "bat", x: 560, y: 720 },
      { kind: "smg", x: 240, y: 470 },
      { kind: "shotgun", x: 1040, y: 470 },
      { kind: "pistol", x: 640, y: 330 },
    ],
  },
];
