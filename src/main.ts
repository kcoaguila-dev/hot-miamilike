// Velvet Trigger — shell: fixed-timestep loop, HUD, menus, hitstop.
// The sim is stepped at exactly 60 Hz; death restarts restore the floor
// snapshot (<100ms, music untouched because audio lives outside the sim).
import { AudioEngine } from "./audio/audio.js";
import { Input } from "./input/input.js";
import { GamepadP2 } from "./input/gamepad.js";
import { Renderer } from "./render/renderer.js";
import { addPlayer, createGame, gradeFor, hashState, isStanding, MASKS, restoreSnapshot, REVIVE_RANGE, takeSnapshot, step } from "./sim/sim.js";
import { FLOORS } from "./sim/floors.js";
import type { GameState, MaskId, Snapshot } from "./sim/types.js";

const $ = (id: string) => document.getElementById(id)!;

const renderer = new Renderer();
const audio = new AudioEngine();
const input = new Input();
const pad2 = new GamepadP2();
const MASK_ORDER: MaskId[] = ["viper", "ram", "ghost", "chronos"];

/** Drop-in co-op: J key or any gamepad press spawns P2 with the next mask. */
function tryJoin(): void {
  if (state.players.length >= 2 || state.phase !== "playing") return;
  const padJoin = pad2.connected && pad2.anyPressed;
  if (!input.consumeJoin() && !padJoin) return;
  const next = MASK_ORDER[(MASK_ORDER.indexOf(state.mask) + 1) % MASK_ORDER.length]!;
  const p2 = addPlayer(state, next);
  if (p2) {
    input.coopMode = true;
    showBanner(`P2 JOINED — ${MASKS[p2.mask].name.toUpperCase()}`);
  }
}

let mask: MaskId = "viper";
let state: GameState = createGame(mask);
let floorSnap: Snapshot = takeSnapshot(state);
let started = false;
let paused = false;
let hitstop = 0;
let lastFocus = false;

// Mask select cards.
const masksEl = $("masks");
for (const [id, m] of Object.entries(MASKS)) {
  const div = document.createElement("div");
  div.className = "mask" + (id === mask ? " sel" : "");
  div.innerHTML = `<b>${m.name}</b><span>${m.desc}</span>`;
  div.onclick = () => {
    mask = id as MaskId;
    for (const c of masksEl.children) c.classList.remove("sel");
    div.classList.add("sel");
  };
  masksEl.appendChild(div);
}

function applySettings(): void {
  renderer.shakeIntensity = Number(($("set-shake") as HTMLInputElement).value) / 100 * 1.25;
  renderer.sway = ($("set-sway") as HTMLInputElement).checked;
  audio.setVolumes(
    Number(($("set-music") as HTMLInputElement).value) / 100,
    Number(($("set-sfx") as HTMLInputElement).value) / 100,
  );
}
for (const id of ["set-shake", "set-sway", "set-music", "set-sfx"]) $(id).addEventListener("input", applySettings);

function startFloor(floorIndex: number, carryScore: number, deaths: number): void {
  state = createGame(mask, 1987, floorIndex, carryScore, deaths);
  floorSnap = takeSnapshot(state);
  renderer.resetFloor();
  $("hud").classList.remove("hidden");
  $("clear").classList.add("hidden");
  $("dead").classList.add("hidden");
  showBanner(FLOORS[floorIndex]!.name.toUpperCase());
}

let bannerTimer = 0;
function showBanner(text: string): void {
  $("banner").textContent = text;
  bannerTimer = 150;
}

$("start").onclick = () => {
  audio.init();
  applySettings();
  audio.startMusic();
  started = true;
  $("title").classList.add("hidden");
  startFloor(0, 0, 0);
};
$("resume").onclick = () => { paused = false; $("pause").classList.add("hidden"); };
$("next").onclick = () => advance();

function advance(): void {
  if (state.phase === "floorClear") startFloor(state.floorIndex + 1, state.combo.score, state.deaths);
  else if (state.phase === "contractClear") {
    $("clear").classList.add("hidden");
    $("title").classList.remove("hidden");
    started = false;
  }
}

function restartFloor(): void {
  const deaths = state.deaths;
  state = restoreSnapshot(floorSnap);
  state.deaths = deaths;
  renderer.resetFloor();
  $("dead").classList.add("hidden");
}

function handleEvents(): void {
  renderer.onEvents(state);
  for (const ev of state.events) {
    switch (ev.type) {
      case "shot": audio.shot(ev.kind); break;
      case "meleeSwing": audio.melee(); break;
      case "throw": audio.throwWhoosh(); break;
      case "doorKick": audio.doorKick(); break;
      case "glassBreak": audio.glass(); break;
      case "stun": audio.stun(); break;
      case "kill": audio.kill(); hitstop = Math.max(hitstop, 3); break;
      case "execute": audio.kill(); hitstop = Math.max(hitstop, 4); break;
      case "playerDead": audio.death(); $("dead").classList.remove("hidden"); break;
      case "playerDowned": audio.stun(); hitstop = Math.max(hitstop, 2); showBanner(`P${ev.playerId} DOWN — REACH THEM!`); break;
      case "playerRevived": audio.pickup(); showBanner(`P${ev.playerId} IS BACK UP`); break;
      case "pickup": audio.pickup(); break;
      case "dash": audio.dash(); break;
      case "floorClear": showClear(); break;
      default: break;
    }
  }
}

function showClear(): void {
  const final = state.phase === "contractClear";
  $("clear-title").textContent = final ? "CONTRACT COMPLETE" : "FLOOR CLEAR";
  const grade = gradeFor(state.combo.score, state.deaths, state.timeTicks);
  $("clear-body").innerHTML =
    `SCORE <b>${state.combo.score}</b> · BEST CHAIN <b>${state.combo.bestChain}</b> · STYLE <b>${state.combo.stylePoints}</b><br/>` +
    `DEATHS <b>${state.deaths}</b> · TIME <b>${(state.timeTicks / 60).toFixed(1)}s</b> · GRADE <b style="font-size:26px">${grade}</b>`;
  ($("next") as HTMLButtonElement).textContent = final ? "BACK TO TITLE" : "NEXT FLOOR ↓";
  $("clear").classList.remove("hidden");
}

function updateHud(): void {
  const left = state.enemies.filter((e) => e.state !== "dead").length;
  $("hud-floor").textContent = `FLOOR ${state.floorIndex + 1}/3 — ${state.mask.toUpperCase()}`;
  $("hud-left").textContent = `${left} HOSTILE${left === 1 ? "" : "S"}`;
  $("hud-score").textContent = String(state.combo.score);
  $("hud-mult").textContent = `×${state.combo.mult} CHAIN ${state.combo.chain}`;
  ($("hud-combo") as HTMLElement).style.width = `${(state.combo.timerTicks / 210) * 100}%`;
  const w = state.player.weapon;
  $("hud-weapon").textContent = w.kind === "fists" ? "FISTS" : `${w.kind.toUpperCase()} · ${w.ammo < 0 ? "∞" : w.ammo}`;
  ($("hud-focus") as HTMLElement).style.width = `${(state.player.focusMeter / state.player.focusMax) * 100}%`;
  const hud2 = $("hud-p2");
  const p2 = state.players[1];
  if (p2) {
    hud2.classList.remove("hidden");
    hud2.textContent = p2.gone
      ? `P2 ${p2.mask.toUpperCase()} — OUT FOR THIS FLOOR`
      : p2.downed
        ? `P2 ${p2.mask.toUpperCase()} — DOWN! ${(p2.downedTicks / 60).toFixed(0)}s`
        : `P2 ${p2.mask.toUpperCase()} · ${p2.weapon.kind === "fists" ? "FISTS" : `${p2.weapon.kind.toUpperCase()} ${p2.weapon.ammo < 0 ? "∞" : p2.weapon.ammo}`}`;
  } else hud2.classList.add("hidden");
  updatePrompt();
}

/** Context prompt mirroring the sim's interact priority (door kick >
 *  execute > pickup) so the E key — and the touch KICK·E button — is
 *  discoverable. Pure read of state; the sim stays the only decider. */
function updatePrompt(): void {
  const el = $("prompt");
  if (!started || paused || state.phase !== "playing" || state.player.dead) { el.classList.add("hidden"); return; }
  const p = state.player;
  const key = document.body.classList.contains("touch") ? "[KICK·E]" : "[E]";
  let text: string | null = null;
  for (const d of state.doors) {
    if (d.open) continue;
    const nx = Math.max(d.x, Math.min(p.x, d.x + d.w));
    const ny = Math.max(d.y, Math.min(p.y, d.y + d.h));
    if (Math.hypot(p.x - nx, p.y - ny) < 56) { text = `${key} KICK DOOR`; break; }
  }
  if (!text) {
    for (const e of state.enemies) {
      if (e.state === "stunned" && Math.hypot(p.x - e.x, p.y - e.y) < 52) { text = `${key} EXECUTE`; break; }
    }
  }
  // Co-op rescue outranks everything: a downed partner is the loudest fact.
  for (const pl of state.players) {
    if (!pl.downed) continue;
    const partner = state.players.find((o) => o.id !== pl.id);
    if (partner && isStanding(partner)) {
      text = Math.hypot(partner.x - pl.x, partner.y - pl.y) < REVIVE_RANGE
        ? `REVIVING P${pl.id}… HOLD POSITION`
        : `P${pl.id} IS DOWN — ${(pl.downedTicks / 60).toFixed(0)}s TO REACH THEM`;
    }
  }
  if (!text) {
    for (const fw of state.floorWeapons) {
      if (Math.hypot(p.x - fw.x, p.y - fw.y) < 46) { text = `${key} TAKE ${fw.weapon.kind.toUpperCase()}`; break; }
    }
  }
  if (text) { el.textContent = text; el.classList.remove("hidden"); }
  else el.classList.add("hidden");
}

async function boot(): Promise<void> {
  await renderer.init($("app"));
  input.attach(renderer.app.canvas as unknown as HTMLElement);
  input.attachTouch(document.body);
  if (window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window) {
    document.body.classList.add("touch");
  }
  applySettings();

  let acc = 0;
  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25;
    if (bannerTimer > 0 && --bannerTimer === 0) $("banner").textContent = "";

    if (started && !paused) {
      if (input.consumePause()) { paused = true; $("pause").classList.remove("hidden"); }
      if (state.phase === "dead" && (input.consumeRestart() || pad2.consumeRestart())) restartFloor();
      else if (state.phase === "playing" && input.keys.has("KeyR") && input.consumeRestart()) restartFloor();
      if ((state.phase === "floorClear" || state.phase === "contractClear") && input.consumeConfirm()) advance();

      if (hitstop > 0) {
        hitstop -= 1;
      } else {
        acc += dt;
        const stepMs = 1 / 60;
        let n = 0;
        while (acc >= stepMs && n < 5) {
          acc -= stepMs;
          n += 1;
          const aimWorldX = input.mouseX + renderer.camX;
          const aimWorldY = input.mouseY + renderer.camY;
          const aim = input.touchAim.active
            ? input.touchAim.angle
            : Math.atan2(aimWorldY - state.player.y, aimWorldX - state.player.x);
          tryJoin();
          const f2 = pad2.connected ? pad2.frame() : input.frame2();
          step(state, input.frame(aim), f2);
          handleEvents();
        }
        if (n === 5) acc = 0;
      }
      if (state.focusActive !== lastFocus) { audio.setFocus(state.focusActive); lastFocus = state.focusActive; }
      updateHud();
    }
    // On touch there is no cursor: park the reticle ahead of the player
    // along the aim stick instead.
    let rx = input.mouseX;
    let ry = input.mouseY;
    if (input.usingTouch && state) {
      const aimNow = input.touchAim.active
        ? input.touchAim.angle
        : Math.atan2(input.mouseY + renderer.camY - state.player.y, input.mouseX + renderer.camX - state.player.x);
      rx = state.player.x - renderer.camX + Math.cos(aimNow) * 110;
      ry = state.player.y - renderer.camY + Math.sin(aimNow) * 110;
    }
    renderer.draw(state, rx, ry);
  };
  requestAnimationFrame(loop);
}

void boot();

// Debug bridge for automated playtests (same convention as Hex & Hollowpoint).
(window as unknown as { __GAME_DEBUG__: unknown }).__GAME_DEBUG__ = {
  get state() { return state; },
  startFloor,
  restartFloor,
  setMask(m: MaskId) { mask = m; },
  /** Live renderer overlay flags: { hitboxes, sightlines, soundTiles }. */
  debug: renderer.debug,
  setDebug(patch: Partial<typeof renderer.debug>) { Object.assign(renderer.debug, patch); },
  hash() { return hashState(state); },
  /** Advance the sim n ticks with the current live inputs (playtesting). */
  stepTicks(n: number) {
    for (let i = 0; i < n; i++) {
      const aim = Math.atan2(input.mouseY + renderer.camY - state.player.y, input.mouseX + renderer.camX - state.player.x);
      const f2 = pad2.connected ? pad2.frame() : input.frame2();
      step(state, input.frame(aim), f2);
      handleEvents();
    }
    updateHud();
  },
};
