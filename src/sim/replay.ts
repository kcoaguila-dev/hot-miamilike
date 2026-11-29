// Velvet Trigger — shareable replay strings (Phase 5). A run is captured
// as its seed + mask + start floor (+ endless depth) and the per-tick
// input frames, quantized to bytes: movement to -1/0/1, aim to 1/256 of a
// turn, buttons to a flag byte. The payload is packed binary and encoded
// base64url, so a full run fits in a copy-pasteable string. Replaying the
// decoded record through the deterministic sim reproduces the exact
// final state hash — that property is test-proven, not assumed.
// Pure: no DOM, no Buffer, no Math.random().

import { generateEndlessFloor } from "./endless.js";
import { addPlayer } from "./player.js";
import { createFloorState, createFloorStateFromDef, stepSim } from "./sim.js";
import { EMPTY_INPUT, type GameState, type InputFrame, type MaskId } from "./types.js";

export interface QuantFrame {
  mx: number; // -1 | 0 | 1
  my: number; // -1 | 0 | 1
  aim: number; // 0..255 (angle / 2π × 256)
  flags: number; // bit0 fire, bit1 dash, bit2 throw, bit3 interact, bit4 focus
}

export interface ReplayRecord {
  v: 1;
  seed: number;
  mask: MaskId;
  /** Contract floor index, or endless depth when endless is true. */
  floor: number;
  endless: boolean;
  /** P2's mask when the run is co-op (P2 is spawned before tick 0). */
  p2Mask?: MaskId;
  frames: { p1: QuantFrame; p2?: QuantFrame }[];
}

const FLAG = { fire: 1, dash: 2, throw: 4, interact: 8, focus: 16 } as const;

export function quantizeFrame(f: InputFrame): QuantFrame {
  const q = (v: number) => (v > 0.34 ? 1 : v < -0.34 ? -1 : 0);
  let aim = Math.round(((f.aimAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2) * 256) % 256;
  if (!Number.isFinite(aim)) aim = 0;
  return {
    mx: q(f.moveX),
    my: q(f.moveY),
    aim,
    flags:
      (f.fire ? FLAG.fire : 0) |
      (f.dashPressed ? FLAG.dash : 0) |
      (f.throwPressed ? FLAG.throw : 0) |
      (f.interactPressed ? FLAG.interact : 0) |
      (f.focusHeld ? FLAG.focus : 0),
  };
}

export function dequantizeFrame(q: QuantFrame): InputFrame {
  return {
    ...EMPTY_INPUT,
    moveX: q.mx,
    moveY: q.my,
    aimAngle: (q.aim / 256) * Math.PI * 2,
    fire: (q.flags & FLAG.fire) !== 0,
    dashPressed: (q.flags & FLAG.dash) !== 0,
    throwPressed: (q.flags & FLAG.throw) !== 0,
    interactPressed: (q.flags & FLAG.interact) !== 0,
    focusHeld: (q.flags & FLAG.focus) !== 0,
  };
}

// ---------- base64url over Uint8Array (no Buffer, browser-safe) ----------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function b64encode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    out += B64[a >> 2]! + B64[((a & 3) << 4) | (b >> 4)]!;
    if (i + 1 < bytes.length) out += B64[((b & 15) << 2) | (c >> 6)]!;
    if (i + 2 < bytes.length) out += B64[c & 63]!;
  }
  return out;
}

function b64decode(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9\-_]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]!);
    const b = B64.indexOf(clean[i + 1] ?? "A");
    const c = B64.indexOf(clean[i + 2] ?? "A");
    const d = B64.indexOf(clean[i + 3] ?? "A");
    bytes.push((a << 2) | (b >> 4));
    if (i + 2 < clean.length) bytes.push(((b & 15) << 4) | (c >> 2));
    if (i + 3 < clean.length) bytes.push(((c & 3) << 6) | d);
  }
  return new Uint8Array(bytes);
}

// ---------- record <-> string ----------
// Header (16 bytes): magic "VT", version, mask index, flags (bit0 coop,
// bit1 endless), P2 mask index (255 = none), seed u32 LE, floor u16 LE,
// frame count u32 LE.
// Frames: 4 bytes each (mx+1 | my+1<<2 | aim | flags), P2 frame follows
// its P1 frame when the coop flag is set.
const MASKS: MaskId[] = ["viper", "ram", "ghost", "chronos"];

export function encodeReplay(rec: ReplayRecord): string {
  const coop = rec.frames.some((f) => f.p2 !== undefined);
  const bytes = new Uint8Array(16 + rec.frames.length * (coop ? 8 : 4));
  const dv = new DataView(bytes.buffer);
  bytes[0] = 0x56; // 'V'
  bytes[1] = 0x54; // 'T'
  bytes[2] = 1;
  bytes[3] = Math.max(0, MASKS.indexOf(rec.mask));
  bytes[4] = (coop ? 1 : 0) | (rec.endless ? 2 : 0);
  bytes[5] = rec.p2Mask ? Math.max(0, MASKS.indexOf(rec.p2Mask)) : 255;
  dv.setUint32(6, rec.seed >>> 0, true);
  dv.setUint16(10, rec.floor & 0xffff, true);
  dv.setUint32(12, rec.frames.length, true);
  let o = 16;
  const put = (q: QuantFrame) => {
    bytes[o++] = (q.mx + 1) | ((q.my + 1) << 2);
    bytes[o++] = q.aim & 0xff;
    bytes[o++] = q.flags & 0xff;
    bytes[o++] = 0;
  };
  for (const f of rec.frames) {
    put(f.p1);
    if (coop) put(f.p2 ?? { mx: 0, my: 0, aim: 0, flags: 0 });
  }
  return "VT1." + b64encode(bytes);
}

export function decodeReplay(text: string): ReplayRecord {
  const trimmed = text.trim();
  if (!trimmed.startsWith("VT1.")) throw new Error("not a Velvet Trigger replay string");
  const bytes = b64decode(trimmed.slice(4));
  if (bytes.length < 16 || bytes[0] !== 0x56 || bytes[1] !== 0x54 || bytes[2] !== 1) {
    throw new Error("corrupt replay header");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = bytes[4]!;
  const coop = (flags & 1) !== 0;
  const count = dv.getUint32(12, true);
  const per = coop ? 8 : 4;
  if (bytes.length < 16 + count * per) throw new Error("truncated replay frames");
  const get = (o: number): QuantFrame => ({
    mx: (bytes[o]! & 3) - 1,
    my: ((bytes[o]! >> 2) & 3) - 1,
    aim: bytes[o + 1]!,
    flags: bytes[o + 2]!,
  });
  const frames: ReplayRecord["frames"] = [];
  let o = 16;
  for ( let i = 0; i < count; i++) {
    const p1 = get(o);
    o += 4;
    if (coop) {
      const p2 = get(o);
      o += 4;
      frames.push({ p1, p2 });
    } else frames.push({ p1 });
  }
  return {
    v: 1,
    seed: dv.getUint32(6, true),
    mask: MASKS[bytes[3]!] ?? "viper",
    floor: dv.getUint16(10, true),
    endless: (flags & 2) !== 0,
    ...(bytes[5] !== 255 && MASKS[bytes[5]!] ? { p2Mask: MASKS[bytes[5]!] } : {}),
    frames,
  };
}

/** Replay a record through the deterministic sim and return the final
 *  state. Co-op records spawn P2 (with the recorded mask) before tick 0;
 *  mid-run joins are represented by empty P2 frames before the join. */
export function replayToState(rec: ReplayRecord): GameState {
  const state = rec.endless
    ? createFloorStateFromDef(rec.mask, rec.seed, generateEndlessFloor(rec.seed, rec.floor), rec.floor, 0, 0, true)
    : createFloorState(rec.mask, rec.seed, rec.floor);
  if (rec.p2Mask) addPlayer(state, rec.p2Mask);
  for (const f of rec.frames) {
    stepSim(state, dequantizeFrame(f.p1), f.p2 ? dequantizeFrame(f.p2) : EMPTY_INPUT);
    if (state.phase !== "playing") break;
  }
  return state;
}
