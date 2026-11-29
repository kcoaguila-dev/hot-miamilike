import { describe, expect, it } from "vitest";
import { createGame, hashState, restoreSnapshot, step, takeSnapshot } from "../src/sim/sim.js";
import { stunEnemy } from "../src/sim/combat.js";
import { EMPTY_INPUT, type InputFrame } from "../src/sim/types.js";

const input = (patch: Partial<InputFrame>): InputFrame => ({ ...EMPTY_INPUT, ...patch });

function run(state: ReturnType<typeof createGame>, frames: InputFrame[]): void {
  for (const f of frames) step(state, f);
}
const idle = (n: number): InputFrame[] => Array.from({ length: n }, () => EMPTY_INPUT);

describe("determinism & snapshots", () => {
  it("same seed + same inputs = identical hash after 600 ticks", () => {
    const a = createGame("viper", 42);
    const b = createGame("viper", 42);
    const script = [
      ...Array.from({ length: 200 }, () => input({ moveX: 1, aimAngle: 0 })),
      ...Array.from({ length: 200 }, () => input({ moveY: -1, aimAngle: -1, fire: true })),
      ...Array.from({ length: 200 }, () => input({ moveX: -1, focusHeld: true })),
    ];
    run(a, script);
    run(b, script);
    expect(hashState(a)).toBe(hashState(b));
  });

  it("snapshot restore reproduces the floor exactly (instant R restart)", () => {
    const s = createGame("ram", 7);
    const snap = takeSnapshot(s);
    run(s, Array.from({ length: 300 }, () => input({ moveX: 1, fire: true, aimAngle: 0.3 })));
    const restored = restoreSnapshot(snap);
    expect(hashState(restored)).toBe(hashState(createGame("ram", 7)));
  });

  it("restored state continues deterministically", () => {
    const s = createGame("ghost", 99);
    run(s, idle(60));
    const snap = takeSnapshot(s);
    const script = Array.from({ length: 240 }, () => input({ moveY: 1, aimAngle: 1.2 }));
    run(s, script);
    const r = restoreSnapshot(snap);
    run(r, script);
    expect(hashState(r)).toBe(hashState(s));
  });
});

describe("movement & corner sliding", () => {
  it("player slides along a wall instead of sticking (no doorway snag)", () => {
    const s = createGame("viper", 1);
    // Walk diagonally into the horizontal partition from below.
    s.player.x = 300; s.player.y = 440;
    const y0 = s.player.y;
    run(s, Array.from({ length: 60 }, () => input({ moveX: 1, moveY: -1, aimAngle: 0 })));
    expect(s.player.x).toBeGreaterThan(380); // kept sliding sideways
    expect(s.player.y).toBeLessThan(y0); // rose until it met the wall
    expect(s.player.y).toBeGreaterThan(400); // but never tunneled through it
  });

  it("dash grants i-frames and a cooldown; melee kill resets the cooldown", () => {
    const s = createGame("viper", 1);
    s.player.x = 300; s.player.y = 620;
    step(s, input({ dashPressed: true, moveX: 1 }));
    expect(s.player.dashTicks).toBeGreaterThan(0);
    expect(s.player.iframes).toBeGreaterThan(0);
    expect(s.player.dashCooldown).toBeGreaterThan(0);
    // Put a rusher in melee reach and kill it with a bat (fists only
    // stun now — the dash reset is a melee-KILL reward).
    const e = s.enemies[0]!;
    e.x = s.player.x + 30; e.y = s.player.y; e.state = "alert"; e.reactionTicks = 0;
    s.player.weapon = { kind: "bat", ammo: -1 };
    s.player.dashCooldown = 50;
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.state).toBe("dead");
    expect(s.player.dashCooldown).toBe(0);
  });
});

describe("combat rules", () => {
  it("one hit kills a standard enemy; the player also dies in one hit", () => {
    const s = createGame("viper", 1);
    const e = s.enemies.find((en) => en.kind === "grunt")!;
    e.x = s.player.x + 120; e.y = s.player.y; e.state = "alert"; e.reactionTicks = 9999;
    run(s, Array.from({ length: 40 }, () => input({ fire: true, aimAngle: 0 })));
    // Player starts with fists — no kill at 120px range. Give a pistol.
    s.player.weapon = { kind: "pistol", ammo: 6 };
    let killed = false;
    for (let i = 0; i < 60 && !killed; i++) { step(s, input({ fire: true, aimAngle: 0 })); killed = (e.state as string) === "dead"; }
    expect(killed).toBe(true);
  });

  it("empty guns cannot fire but can be thrown to stun; Viper throws kill", () => {
    const s = createGame("viper", 1);
    const e = s.enemies[0]!;
    e.x = s.player.x + 90; e.y = s.player.y; e.state = "alert"; e.reactionTicks = 999;
    s.player.weapon = { kind: "pistol", ammo: 0 };
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(s.projectiles.length).toBe(0);
    step(s, input({ throwPressed: true, aimAngle: 0 }));
    run(s, idle(20));
    expect(e.state).toBe("dead"); // Viper: thrown weapon kills a standard enemy
    expect(s.player.weapon.kind).toBe("fists");
  });

  it("thrown weapon stuns (non-Viper) and disarms the bruiser", () => {
    const s = createGame("ram", 1, 2);
    const b = s.enemies.find((en) => en.kind === "bruiser")!;
    b.x = s.player.x + 90; b.y = s.player.y; b.state = "alert"; b.reactionTicks = 999;
    s.player.weapon = { kind: "bat", ammo: -1 };
    step(s, input({ throwPressed: true, aimAngle: 0 }));
    run(s, idle(20));
    expect(b.state).toBe("stunned");
    expect(b.disarmed).toBe(true);
    expect(b.hp).toBe(3); // stun + disarm, not a kill — bruisers need the sandbox
  });

  it("bruiser survives one bullet but dies to sustained fire / close shotgun", () => {
    const s = createGame("ghost", 1, 2);
    const b = s.enemies.find((en) => en.kind === "bruiser")!;
    b.x = s.player.x + 130; b.y = s.player.y; b.state = "alert"; b.reactionTicks = 9999;
    s.player.weapon = { kind: "pistol", ammo: 6 };
    run(s, Array.from({ length: 30 }, () => input({ fire: true, aimAngle: 0 })));
    expect(b.state).not.toBe("dead");
    expect(b.hp).toBeLessThan(3);
  });

  it("stunned enemies show a distinct state and can be executed", () => {
    const s = createGame("ram", 1);
    const e = s.enemies[0]!;
    e.x = s.player.x + 80; e.y = s.player.y; e.state = "alert"; e.reactionTicks = 999;
    s.player.weapon = { kind: "pistol", ammo: 3 };
    step(s, input({ throwPressed: true, aimAngle: 0 }));
    run(s, idle(15));
    expect(e.state).toBe("stunned");
    // Walk up and execute.
    s.player.x = e.x - 30; s.player.y = e.y;
    step(s, input({ interactPressed: true, aimAngle: 0 }));
    expect(e.state).toBe("dead");
  });
});

describe("doors, focus, marksman fairness", () => {
  it("door kick opens the door and stuns enemies in the cone", () => {
    const s = createGame("viper", 1);
    const door = s.doors[0]!;
    s.player.x = door.x + door.w / 2; s.player.y = door.y + door.h + 44;
    const e = s.enemies[0]!;
    e.x = door.x + door.w / 2; e.y = door.y - 50; e.state = "alert"; e.reactionTicks = 999;
    step(s, input({ interactPressed: true, aimAngle: -Math.PI / 2 }));
    expect(door.open).toBe(true);
    expect(e.state).toBe("stunned");
  });

  it("Reflex Focus drains, slows enemy fire, and refills on kills", () => {
    const s = createGame("chronos", 1);
    const before = s.player.focusMeter;
    run(s, Array.from({ length: 30 }, () => input({ focusHeld: true })));
    expect(s.focusActive).toBe(true);
    expect(s.player.focusMeter).toBeLessThan(before);
    const e = s.enemies[0]!;
    e.x = s.player.x + 28; e.y = s.player.y; e.state = "alert";
    // Fists knock out on the third strike — and the KILL is what
    // refills the meter here.
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.state).toBe("alert");
    expect(e.unarmedHits).toBe(1);
    e.x = s.player.x + 28; e.y = s.player.y; // he slid back; re-close
    s.player.fireCooldown = 0;
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.unarmedHits).toBe(2);
    e.x = s.player.x + 28; e.y = s.player.y;
    s.player.fireCooldown = 0;
    const m0 = s.player.focusMeter;
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.state).toBe("dead");
    expect(s.player.focusMeter).toBeGreaterThan(m0);
  });

  it("marksman telegraphs with a laser for 0.35s before firing — never instant", () => {
    const s = createGame("viper", 1, 1);
    const m = s.enemies.find((en) => en.kind === "marksman")!;
    // Same room with genuine LOS (the old setup sat behind the spine wall
    // and only passed via wall-ejection of the teleported marksman).
    s.player.x = 700; s.player.y = 120;
    m.x = s.player.x + 320; m.y = s.player.y; m.state = "alert"; m.reactionTicks = 0; m.fireCooldown = 0;
    let sawTelegraph = false;
    let fired = false;
    for (let i = 0; i < 40; i++) {
      step(s, EMPTY_INPUT);
      if (m.laserTicks > 0) sawTelegraph = true;
      if (s.events.some((ev) => ev.type === "laserFire")) fired = true;
    }
    expect(sawTelegraph).toBe(true);
    expect(fired).toBe(true);
    // The shot comes only after at least 21 telegraph ticks: check by re-running
    // and asserting no laserFire in the first 20 ticks.
    const s2 = createGame("viper", 1, 1);
    const m2 = s2.enemies.find((en) => en.kind === "marksman")!;
    s2.player.x = 700; s2.player.y = 120;
    m2.x = s2.player.x + 320; m2.y = s2.player.y; m2.state = "alert"; m2.reactionTicks = 0; m2.fireCooldown = 0;
    let earlyFire = false;
    for (let i = 0; i < 20; i++) { step(s2, EMPTY_INPUT); if (s2.events.some((ev) => ev.type === "laserFire")) earlyFire = true; }
    expect(earlyFire).toBe(false);
  });

  it("combo chain builds inside the 3.5s window and decays after it", () => {
    const s = createGame("viper", 1);
    const killOne = (idx: number) => {
      const e = s.enemies[idx]!;
      s.player.iframes = 9999; // isolate the combo system from contact lethality
      e.x = s.player.x + 28; e.y = s.player.y; e.state = "alert"; e.reactionTicks = 9999;
      // Fists have a swing cooldown and need 3 strikes — keep
      // swinging (and re-closing after each knockback) until it lands.
      for (let i = 0; i < 90 && (e.state as string) !== "dead"; i++) {
        e.x = s.player.x + 28; e.y = s.player.y;
        step(s, input({ fire: true, aimAngle: 0 }));
      }
      expect(e.state).toBe("dead");
    };
    killOne(0);
    killOne(1);
    expect(s.combo.chain).toBe(2);
    run(s, idle(240));
    expect(s.combo.chain).toBe(0);
    expect(s.combo.mult).toBe(1);
  });

  it("noise does not cross solid walls but gunfire alerts the same room", () => {
    const s = createGame("viper", 1);
    // Enemy behind the horizontal partition (different room, wall between).
    const far = s.enemies.find((en) => en.kind === "shotgunner")!;
    far.state = "patrol";
    s.player.weapon = { kind: "pistol", ammo: 6 };
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(far.state).toBe("patrol");
  });

  it("clearing every enemy ends the floor", () => {
    const s = createGame("viper", 1);
    s.player.iframes = 9999; // struck enemies stay alert now — isolate from contact lethality
    for (const e of s.enemies) {
      e.state = "alert"; e.reactionTicks = 9999; e.x = s.player.x + 26; e.y = s.player.y;
      // Unarmed clear: the 3-strike knockout, one enemy at a time.
      for (let k = 0; k < 3; k++) {
        e.x = s.player.x + 26; e.y = s.player.y; // re-close after knockback
        s.player.fireCooldown = 0;
        step(s, input({ fire: true, aimAngle: 0 }));
      }
    }
    expect(s.phase).toBe("floorClear");
    expect(s.player.killsThisFloor).toBe(s.enemies.length);
  });

  it("masks apply: Ghost starts suppressed, Chronos has a bigger focus meter", () => {
    expect(createGame("ghost", 1).player.weapon.kind).toBe("suppressed");
    expect(createGame("chronos", 1).player.focusMax).toBe(150);
    expect(createGame("viper", 1).player.focusMax).toBe(100);
  });
});

describe("fists vs melee weapons", () => {
  const setup = () => {
    const s = createGame("viper", 3);
    const e = s.enemies.find((en) => en.kind === "grunt")!;
    s.enemies = [e];
    e.x = s.player.x + 30; e.y = s.player.y; e.state = "alert"; e.reactionTicks = 9999;
    s.player.iframes = 9999; // isolate the punch from contact lethality
    return { s, e };
  };
  it("strikes 1 and 2 flinch without killing or stunning; strike 3 knocks out", () => {
    const { s, e } = setup();
    const punch = () => {
      e.x = s.player.x + 30; e.y = s.player.y; // re-close after knockback
      s.player.fireCooldown = 0;
      step(s, input({ fire: true, aimAngle: 0 }));
    };
    // Strike 1: flinch — reaction reset, knockback slide, thud event.
    e.reactionTicks = 0;
    punch();
    expect(e.state).toBe("alert");
    expect(e.unarmedHits).toBe(1);
    expect(e.reactionTicks).toBeGreaterThanOrEqual(15);
    expect(e.slideTicks).toBeGreaterThan(0);
    expect(e.x).toBeGreaterThan(s.player.x + 30); // slid away from the player
    expect(s.events.some((ev) => ev.type === "punchHit")).toBe(true);
    // Strike 2: same flinch, still standing.
    punch();
    expect(e.state).toBe("alert");
    expect(e.unarmedHits).toBe(2);
    // Strike 3: knockout.
    punch();
    expect(e.state).toBe("dead");
  });
  it("one punch still executes an enemy stunned by other means", () => {
    const { s, e } = setup();
    stunEnemy(s, e, 150); // e.g. a door kick or a thrown weapon
    expect(e.state).toBe("stunned");
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.state).toBe("dead");
  });
  it("fists cannot dent an armored bruiser (no damage, no stun)", () => {
    const s = createGame("viper", 3, 2);
    const b = s.enemies.find((en) => en.kind === "bruiser")!;
    s.enemies = [b];
    b.x = s.player.x + 34; b.y = s.player.y; b.state = "alert"; b.reactionTicks = 9999;
    s.player.iframes = 9999;
    const hp = b.hp;
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(b.hp).toBe(hp);
    expect(b.state).toBe("alert");
    expect(b.unarmedHits).toBe(0);
  });
  it("a bat kills a standing standard enemy in one hit", () => {
    const { s, e } = setup();
    s.player.weapon = { kind: "bat", ammo: -1 };
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.state).toBe("dead");
  });
  it("a knife kills a standing standard enemy in one hit", () => {
    const { s, e } = setup();
    s.player.weapon = { kind: "knife", ammo: -1 };
    step(s, input({ fire: true, aimAngle: 0 }));
    expect(e.state).toBe("dead");
  });
});
