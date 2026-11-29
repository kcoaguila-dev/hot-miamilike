// Velvet Trigger — pure simulation types. Nothing in src/sim/ may import
// DOM, PixiJS, or use Math.random()/Date.now(). Fixed 60 Hz tick.

export type MaskId = "viper" | "ram" | "ghost" | "chronos";
/** WP-09: monochrome palette identity per floor (renderer maps id → colors). */
export type PaletteId = "steel" | "indigo" | "alabaster";
export type WeaponKind = "fists" | "bat" | "knife" | "pistol" | "suppressed" | "smg" | "shotgun" | "laser";
export type EnemyKind = "rusher" | "grunt" | "shotgunner" | "marksman" | "flanker" | "bruiser";
export type EnemyState = "patrol" | "alert" | "stunned" | "dead";
export type Phase = "playing" | "floorClear" | "dead" | "contractClear";

export interface WeaponDef {
  kind: WeaponKind;
  melee: boolean;
  /** Rounds in the magazine. -1 = melee / infinite swing. Guns never reload. */
  ammo: number;
  cooldownTicks: number;
  projectileSpeed: number;
  pellets: number;
  spreadRad: number;
  noiseRadius: number;
  range: number;
  /** Melee swing half-angle in radians (melee weapons only). */
  arcRad?: number;
}

export interface HeldWeapon { kind: WeaponKind; ammo: number }

export interface Wall { x: number; y: number; w: number; h: number; glass: boolean; broken: boolean; desk: boolean }
export interface Door { id: number; x: number; y: number; w: number; h: number; open: boolean; vertical: boolean }

export interface Player {
  id: number;
  mask: MaskId;
  x: number; y: number; r: number;
  aim: number;
  weapon: HeldWeapon;
  swingTicks: number;
  fireCooldown: number;
  dashTicks: number;
  dashCooldown: number;
  dashDirX: number; dashDirY: number;
  iframes: number;
  focusMeter: number;
  focusMax: number;
  dead: boolean;
  /** Co-op: knocked down, awaiting revival (solo deaths skip this). */
  downed: boolean;
  /** Ticks until a downed player bleeds out for the floor. */
  downedTicks: number;
  /** Revival progress while a partner stands close. */
  reviveTicks: number;
  /** Bled out: out for the rest of the floor. */
  gone: boolean;
  /** Anti-camper bookkeeping: ticks spent near the same anchor point. */
  campAnchorX: number; campAnchorY: number; campTicks: number;
  killsThisFloor: number;
}

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number; y: number; r: number;
  aim: number;
  state: EnemyState;
  hp: number;
  weapon: HeldWeapon;
  reactionTicks: number;
  fireCooldown: number;
  stunTicks: number;
  patrol: { x: number; y: number }[];
  patrolIdx: number;
  patrolWait: number;
  /** Marksman laser telegraph: >0 while the laser is tracking before the shot. */
  laserTicks: number;
  /** Bruiser disarmed by a thrown weapon. */
  disarmed: boolean;
  /** Unarmed strikes landed on this enemy: fists knock out on the
   *  third strike (strikes 1-2 only flinch). Snapshot-persisted. */
  unarmedHits: number;
  slideX: number; slideY: number; slideTicks: number;
  alertedByNoise: boolean;
  /** Last position this enemy actually saw (or heard) the player. Alert
   *  enemies hunt this point — never the player's live position. */
  lastSeenX: number; lastSeenY: number;
  /** Ticks spent scanning at the last-seen point before giving up. */
  scanTicks: number;
}

export interface Projectile {
  x: number; y: number; vx: number; vy: number;
  friendly: boolean;
  /** Player id that fired it (0 = enemy); kill credit follows the owner. */
  owner: number;
  kind: WeaponKind;
  life: number;
  dead: boolean;
}

export interface ThrownWeapon {
  x: number; y: number; vx: number; vy: number;
  weapon: HeldWeapon;
  /** Who threw it (mask perks and kill credit follow the thrower). */
  owner: number;
  ownerMask: MaskId;
  life: number;
  dead: boolean;
}

export interface FloorWeapon {
  x: number; y: number;
  weapon: HeldWeapon;
  id: number;
}

export interface InputFrame {
  moveX: number; moveY: number;
  aimAngle: number;
  fire: boolean;
  throwPressed: boolean;
  interactPressed: boolean;
  dashPressed: boolean;
  focusHeld: boolean;
}

export const EMPTY_INPUT: InputFrame = {
  moveX: 0, moveY: 0, aimAngle: 0, fire: false,
  throwPressed: false, interactPressed: false, dashPressed: false, focusHeld: false,
};

export type SimEvent =
  | { type: "shot"; x: number; y: number; kind: WeaponKind; friendly: boolean }
  | { type: "meleeSwing"; x: number; y: number; angle: number }
  | { type: "kill"; x: number; y: number; kind: EnemyKind; byMelee: boolean; byThrow: boolean }
  | { type: "stun"; x: number; y: number; kind: EnemyKind }
  | { type: "throw"; x: number; y: number }
  | { type: "pickup"; x: number; y: number; kind: WeaponKind }
  | { type: "doorKick"; x: number; y: number }
  | { type: "doorOpen"; x: number; y: number }
  | { type: "glassBreak"; x: number; y: number }
  | { type: "playerDead"; x: number; y: number }
  | { type: "playerDowned"; x: number; y: number; playerId: number }
  | { type: "playerRevived"; x: number; y: number; playerId: number }
  | { type: "dash"; x: number; y: number }
  | { type: "laserFire"; x: number; y: number; toX: number; toY: number }
  | { type: "execute"; x: number; y: number }
  | { type: "floorClear"; floor: number }
  | { type: "bruiserHit"; x: number; y: number }
  | { type: "punchHit"; x: number; y: number };

export interface ComboState {
  chain: number;
  timerTicks: number;
  mult: number;
  score: number;
  bestChain: number;
  stylePoints: number;
}

export interface GameState {
  tick: number;
  floorIndex: number;
  /** Endless Remix run: floors never end the contract (Phase 5). */
  endless: boolean;
  phase: Phase;
  mask: MaskId;
  paletteId: PaletteId;
  seed: number;
  rng: { s: number };
  worldW: number; worldH: number;
  walls: Wall[];
  doors: Door[];
  player: Player;
  /** All players; players[0] is the same object as `player`. Length 1 = solo. */
  players: Player[];
  enemies: Enemy[];
  projectiles: Projectile[];
  thrown: ThrownWeapon[];
  floorWeapons: FloorWeapon[];
  combo: ComboState;
  focusActive: boolean;
  timeTicks: number;
  deaths: number;
  floorStartScore: number;
  nextId: number;
  events: SimEvent[];
}

/** Serializable snapshot used for the <100ms R restart and determinism tests. */
export type Snapshot = Omit<GameState, "events">;

export interface FloorDef {
  name: string;
  /** WP-09: distinct monochrome tint per floor. */
  paletteId: PaletteId;
  worldW: number; worldH: number;
  playerStart: { x: number; y: number };
  walls: { x: number; y: number; w: number; h: number; glass?: boolean; desk?: boolean }[];
  doors: { x: number; y: number; w: number; h: number; vertical: boolean }[];
  enemies: { kind: EnemyKind; x: number; y: number; patrol?: { x: number; y: number }[] }[];
  weapons: { kind: WeaponKind; x: number; y: number }[];
}
