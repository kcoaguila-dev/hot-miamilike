import type { WeaponDef, WeaponKind } from "./types.js";

// Scarcity is the design: tight magazines, no reload. An empty gun is a
// thrown stun projectile, not trash.
export const WEAPONS: Record<WeaponKind, WeaponDef> = {
  fists:   { kind: "fists",   melee: true,  ammo: -1, cooldownTicks: 19, projectileSpeed: 0,    pellets: 0, spreadRad: 0,    noiseRadius: 60,  range: 54 },
  bat:     { kind: "bat",     melee: true,  ammo: -1, cooldownTicks: 26, projectileSpeed: 0,    pellets: 0, spreadRad: 0,    noiseRadius: 70,  range: 66, arcRad: 1.45 },
  knife:   { kind: "knife",   melee: true,  ammo: -1, cooldownTicks: 15, projectileSpeed: 0,    pellets: 0, spreadRad: 0,    noiseRadius: 40,  range: 48, arcRad: 1.0 },
  pistol:  { kind: "pistol",  melee: false, ammo: 6,  cooldownTicks: 15, projectileSpeed: 900,  pellets: 1, spreadRad: 0.02, noiseRadius: 340, range: 900 },
  suppressed: { kind: "suppressed", melee: false, ammo: 8, cooldownTicks: 14, projectileSpeed: 880, pellets: 1, spreadRad: 0.02, noiseRadius: 130, range: 900 },
  smg:     { kind: "smg",     melee: false, ammo: 16, cooldownTicks: 6,  projectileSpeed: 920,  pellets: 1, spreadRad: 0.07, noiseRadius: 380, range: 900 },
  shotgun: { kind: "shotgun", melee: false, ammo: 5,  cooldownTicks: 42, projectileSpeed: 820,  pellets: 6, spreadRad: 0.16, noiseRadius: 460, range: 420 },
  laser:   { kind: "laser",   melee: false, ammo: 99, cooldownTicks: 90, projectileSpeed: 1400, pellets: 1, spreadRad: 0,    noiseRadius: 300, range: 1200 },
};

export const ENEMY_WEAPONS: Record<string, WeaponKind> = {
  rusher: "bat",
  grunt: "pistol",
  shotgunner: "shotgun",
  marksman: "laser",
  flanker: "smg",
  bruiser: "shotgun",
};
