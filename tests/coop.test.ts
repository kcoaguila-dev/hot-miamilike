// Velvet Trigger — 2P local co-op: drop-in, targeting, downed/revive, bleed-out.
import { describe, expect, it } from "vitest";
import {
  addPlayer, createGame, hashState, isStanding, restoreSnapshot, step, takeSnapshot,
  BLEED_OUT_TICKS, REVIVE_TICKS,
} from "../src/sim/sim.js";
import { EMPTY_INPUT, type InputFrame } from "../src/sim/types.js";

const idle: InputFrame = { ...EMPTY_INPUT };
function frame(p: Partial<InputFrame>): InputFrame {
  return { ...EMPTY_INPUT, ...p };
}

describe("co-op join and movement", () => {
  it("addPlayer spawns a distinct P2 next to P1, once", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper");
    expect(p2).not.toBeNull();
    expect(s.players).toHaveLength(2);
    expect(s.players[0]).toBe(s.player); // aliasing invariant
    expect(p2!.mask).toBe("viper");
    expect(p2!.id).toBe(2);
    expect(addPlayer(s, "ghost")).toBeNull();
  });

  it("P2 moves only on the second input frame; P1 is unaffected", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    const x1 = s.player.x;
    const x2 = p2.x;
    step(s, idle, frame({ moveX: 1, aimAngle: 0 }));
    expect(p2.x).toBeGreaterThan(x2);
    expect(s.player.x).toBe(x1);
  });

  it("snapshot/restore keeps the players[0] alias and both players", () => {
    const s = createGame("ram", 42, 0);
    addPlayer(s, "chronos");
    const restored = restoreSnapshot(takeSnapshot(s));
    expect(restored.players).toHaveLength(2);
    expect(restored.players[0]).toBe(restored.player);
    expect(restored.players[1]!.mask).toBe("chronos");
  });

  it("two-player runs are deterministic", () => {
    const run = (): string => {
      const s = createGame("ram", 7, 0);
      addPlayer(s, "viper");
      for (let i = 0; i < 240; i++) {
        step(
          s,
          frame({ moveX: Math.sin(i / 20), moveY: 0.4, aimAngle: i / 10, fire: i % 30 === 0 }),
          frame({ moveX: -0.5, moveY: Math.cos(i / 15), aimAngle: -i / 12 }),
        );
      }
      return hashState(s);
    };
    expect(run()).toBe(run());
  });
});

describe("co-op targeting", () => {
  it("an alert rusher chases the NEAREST standing player", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    // P1 far away (out of sight range), P2 close east of the rusher in the
    // open entry room, where line of sight is guaranteed.
    s.player.x = 1100; s.player.y = 120;
    p2.x = 360; p2.y = 640;
    const r = s.enemies.find((e) => e.kind === "rusher")!;
    r.x = 300; r.y = 640; r.state = "alert"; r.reactionTicks = 0;
    const startX = r.x;
    // A few ticks only: at contact range the rusher downs P2 and retargets.
    for (let i = 0; i < 6; i++) step(s, idle, idle);
    expect(r.x).toBeGreaterThan(startX + 10); // moved toward P2 (east), not P1
  });

  it("enemies never target a downed player", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    s.player.x = 640; s.player.y = 400;
    p2.x = 1100; p2.y = 120;
    s.player.downed = true; s.player.downedTicks = BLEED_OUT_TICKS;
    const r = s.enemies.find((e) => e.kind === "rusher")!;
    r.x = 660; r.y = 400; r.state = "alert"; r.reactionTicks = 0;
    for (let i = 0; i < 20; i++) step(s, idle, idle);
    // Rusher sits next to the downed P1 but cannot finish them and does
    // not treat them as a target; P1 stays downed (not dead) while P2 stands.
    expect(s.player.downed).toBe(true);
    expect(s.phase).toBe("playing");
  });
});

describe("downed, revive, bleed-out", () => {
  function downP1(s: ReturnType<typeof createGame>): void {
    // Teleport an alert rusher onto P1: contact is lethal.
    const r = s.enemies.find((e) => e.kind === "rusher")!;
    r.x = s.player.x; r.y = s.player.y; r.state = "alert"; r.reactionTicks = 0;
    step(s, idle, idle);
  }

  it("in co-op a lethal hit DOWNS P1 instead of ending the run", () => {
    const s = createGame("ram", 42, 0);
    addPlayer(s, "viper");
    downP1(s);
    expect(s.player.downed).toBe(true);
    expect(s.player.dead).toBe(false);
    expect(s.phase).toBe("playing");
    expect(s.deaths).toBe(0);
  });

  it("solo, the same hit is still instant death", () => {
    const s = createGame("ram", 42, 0);
    downP1(s);
    expect(s.phase).toBe("dead");
    expect(s.deaths).toBe(1);
  });

  it("a partner standing close revives the downed player", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    downP1(s);
    expect(s.player.downed).toBe(true);
    p2.x = s.player.x + 20; p2.y = s.player.y;
    // Keep enemies away from the rescue.
    for (const e of s.enemies) { e.x = 60; e.y = 60; e.state = "patrol"; }
    for (let i = 0; i < REVIVE_TICKS + 5; i++) step(s, idle, idle);
    expect(s.player.downed).toBe(false);
    expect(isStanding(s.player)).toBe(true);
    expect(s.player.iframes).toBeGreaterThan(0);
  });

  it("revive progress decays when the partner walks away", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    downP1(s);
    for (const e of s.enemies) { e.x = 60; e.y = 60; e.state = "patrol"; }
    p2.x = s.player.x + 20; p2.y = s.player.y;
    for (let i = 0; i < 40; i++) step(s, idle, idle);
    const progress = s.player.reviveTicks;
    expect(progress).toBeGreaterThan(0);
    p2.x = 1100; p2.y = 700;
    for (let i = 0; i < 40; i++) step(s, idle, idle);
    expect(s.player.reviveTicks).toBeLessThan(progress);
    expect(s.player.downed).toBe(true);
  });

  it("bleed-out removes the player for the floor; partner plays on", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    downP1(s);
    for (const e of s.enemies) { e.x = 60; e.y = 60; e.state = "patrol"; }
    p2.x = 1100; p2.y = 700;
    for (let i = 0; i < BLEED_OUT_TICKS + 5; i++) step(s, idle, idle);
    expect(s.player.gone).toBe(true);
    expect(s.phase).toBe("playing"); // P2 still standing
    // Now P2 takes a lethal hit with nobody able to revive: run ends.
    const r = s.enemies.find((e) => e.kind === "rusher")!;
    r.x = p2.x; r.y = p2.y; r.state = "alert"; r.reactionTicks = 0;
    step(s, idle, idle);
    expect(s.phase).toBe("dead");
    expect(s.deaths).toBe(1);
  });

  it("when the second player falls while the first is downed, the run ends", () => {
    const s = createGame("ram", 42, 0);
    const p2 = addPlayer(s, "viper")!;
    downP1(s);
    expect(s.player.downed).toBe(true);
    const r = s.enemies.find((e) => e.kind === "rusher")!;
    r.x = p2.x; r.y = p2.y; r.state = "alert"; r.reactionTicks = 0;
    step(s, idle, idle);
    expect(s.phase).toBe("dead");
    expect(s.deaths).toBe(1);
  });
});
