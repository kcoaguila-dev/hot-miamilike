// Velvet Trigger — shell: fixed-timestep loop, HUD, menus, hitstop.
// The sim is stepped at exactly 60 Hz; death restarts restore the floor
// snapshot (<100ms, music untouched because audio lives outside the sim).
import { AudioEngine } from "./audio/audio.js";
import { Input } from "./input/input.js";
import { GamepadP1, GamepadP2, PadManager, padConfig, pollAnyPadButton } from "./input/gamepad.js";
import { Renderer } from "./render/renderer.js";
import { addPlayer, createFloorStateFromDef, createGame, gradeFor, hashState, isStanding, MASKS, restoreSnapshot, REVIVE_RANGE, takeSnapshot, step } from "./sim/sim.js";
import { generateEndlessFloor } from "./sim/endless.js";
import { dequantizeFrame, encodeReplay, quantizeFrame, type ReplayRecord } from "./sim/replay.js";
import { FLOORS } from "./sim/floors.js";
import type { GameState, MaskId, Snapshot } from "./sim/types.js";
import { Hud } from "./ui/hud.js";
import {
  BIND_LABELS, buttonLabel, codeLabel, DEFAULT_SETTINGS, loadSettings, PAD_LABELS,
  rebind, rebindPad, resetBinds, resetPadBinds, saveSettings,
  type BindAction, type PadAction, type Settings,
} from "./ui/settings.js";
import "./ui/styles.css";

const $ = (id: string) => document.getElementById(id)!;

const renderer = new Renderer();
const audio = new AudioEngine();
const input = new Input();
const padManager = new PadManager();
const pad1 = new GamepadP1(padManager);
const pad2 = new GamepadP2(padManager);
const settings: Settings = loadSettings();
const hud = new Hud($);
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
    recExact = false; // replay strings are exact for solo floors only
    showBanner(`P2 JOINED — ${MASKS[p2.mask].name.toUpperCase()}`);
  }
}

/** Merge keyboard+mouse and P1 gamepad frames: the pad wins movement
 *  and aim only while its sticks are actually deflected; buttons OR. */
function mergeP1(kb: import("./sim/types.js").InputFrame, pf: import("./sim/types.js").InputFrame | null): import("./sim/types.js").InputFrame {
  if (!pf) return kb;
  return {
    moveX: pf.moveX !== 0 ? pf.moveX : kb.moveX,
    moveY: pf.moveY !== 0 ? pf.moveY : kb.moveY,
    aimAngle: pad1.aimActive ? pf.aimAngle : kb.aimAngle,
    fire: kb.fire || pf.fire,
    dashPressed: kb.dashPressed || pf.dashPressed,
    throwPressed: kb.throwPressed || pf.throwPressed,
    interactPressed: kb.interactPressed || pf.interactPressed,
    focusHeld: kb.focusHeld || pf.focusHeld,
  };
}

let mask: MaskId = "viper";
let state: GameState = createGame(mask);
let floorSnap: Snapshot = takeSnapshot(state);
/** Endless Remix run context (null during a contract run). */
let endlessRun: { seed: number } | null = null;
/** Per-floor replay recording. Exact (hash-reproducible) only while no
 *  P2 joined mid-floor and the floor ran under the recording cap. */
let rec: ReplayRecord | null = null;
let recExact = true;
const REC_CAP = 3600; // 60 seconds of ticks per floor
let started = false;
let paused = false;
let hitstop = 0;
let lastFocus = false;

// Mask select cards (emblem + name + perk), click or keyboard.
const masksEl = $("masks");
function selectMask(id: MaskId): void {
  mask = id;
  [...masksEl.children].forEach((c, i) => c.classList.toggle("sel", MASK_ORDER[i] === id));
}
for (const [id, m] of Object.entries(MASKS)) {
  const div = document.createElement("div");
  div.className = "mask" + (id === mask ? " sel" : "");
  div.innerHTML = `<b>${m.name.toUpperCase()}</b><img class="mask-emblem" src="assets/sprites/mask_${id}.png" alt=""><i class="mask-rule"></i><span>${m.desc}</span>`;
  div.onclick = () => selectMask(id as MaskId);
  masksEl.appendChild(div);
}
// Title keyboard flow, as the footer promises: A/D or arrows pick a
// mask, Enter starts the contract. Inert while typing a seed, while
// the settings modal is up, or once the title is gone.
document.addEventListener("keydown", (e) => {
  if ($("title").classList.contains("hidden")) return;
  if (!$("settings-modal").classList.contains("hidden")) return;
  if (document.activeElement instanceof HTMLInputElement) return;
  const idx = MASK_ORDER.indexOf(mask);
  if (e.code === "ArrowLeft" || e.code === "KeyA") selectMask(MASK_ORDER[(idx + MASK_ORDER.length - 1) % MASK_ORDER.length]!);
  else if (e.code === "ArrowRight" || e.code === "KeyD") selectMask(MASK_ORDER[(idx + 1) % MASK_ORDER.length]!);
  else if (e.code === "Enter") ($("start") as HTMLButtonElement).click();
});

/** Push the central Settings into renderer/audio/input, persist them,
 *  and reflect them into every settings control (title + pause panel). */
function applySettings(): void {
  renderer.shakeIntensity = settings.shake * 1.25;
  renderer.sway = settings.sway;
  renderer.bulletOutline = settings.bulletOutline;
  audio.setVolumes(settings.music, settings.sfx);
  input.binds = { ...settings.binds };
  padConfig.binds = { ...settings.padBinds };
  padConfig.deadzone = settings.padDeadzone;
  saveSettings(settings);
  syncSettingsUi();
}

function syncSettingsUi(): void {
  const setVal = (id: string, v: string) => { const el = $(id) as HTMLInputElement | null; if (el) el.value = v; };
  const setChk = (id: string, v: boolean) => { const el = $(id) as HTMLInputElement | null; if (el) el.checked = v; };
  setChk("vt-sway", settings.sway);
  setVal("vt-shake", String(Math.round(settings.shake * 100)));
  setChk("vt-outline", settings.bulletOutline);
  setVal("vt-music", String(Math.round(settings.music * 100)));
  setVal("vt-sfx", String(Math.round(settings.sfx * 100)));
  const sv = $("vt-shake-val"); if (sv) sv.textContent = `${Math.round(settings.shake * 100)}%`;
  const mv = $("vt-music-val"); if (mv) mv.textContent = `${Math.round(settings.music * 100)}%`;
  const xv = $("vt-sfx-val"); if (xv) xv.textContent = `${Math.round(settings.sfx * 100)}%`;
  for (const action of Object.keys(BIND_LABELS) as BindAction[]) {
    const btn = document.querySelector<HTMLButtonElement>(`[data-bind="${action}"]`);
    if (btn) btn.textContent = codeLabel(settings.binds[action]);
  }
  for (const action of Object.keys(PAD_LABELS) as PadAction[]) {
    const btn = document.querySelector<HTMLButtonElement>(`[data-padbind="${action}"]`);
    if (btn) btn.textContent = buttonLabel(settings.padBinds[action]);
  }
  setVal("vt-deadzone", String(Math.round(settings.padDeadzone * 100)));
  const dzv = $("vt-deadzone-val"); if (dzv) dzv.textContent = `${Math.round(settings.padDeadzone * 100)}%`;
  const dh = $("dead-hint");
  if (dh) dh.innerHTML = `<b>${codeLabel(settings.binds.restart)}</b> — restart the floor. The track keeps playing.`;
  for (const id of ["vt-shake", "vt-music", "vt-sfx", "vt-deadzone"]) {
    const el = $(id) as HTMLInputElement | null;
    if (!el) continue;
    const p = ((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100;
    el.style.background = `linear-gradient(90deg, #e0455a ${p}%, #2a2438 ${p}%)`;
  }
}


/** Pause-panel settings + key rebinding (click a key, press the new one;
 *  conflicts swap, Escape cancels). */
let pauseWired = false;
function wirePauseSettings(): void {
  if (pauseWired) return;
  pauseWired = true;
  const on = (id: string, fn: (el: HTMLInputElement) => void) => {
    const el = $(id) as HTMLInputElement | null;
    if (el) el.addEventListener("input", () => { fn(el); applySettings(); });
  };
  on("vt-sway", (el) => { settings.sway = el.checked; });
  on("vt-shake", (el) => { settings.shake = Number(el.value) / 100; });
  on("vt-outline", (el) => { settings.bulletOutline = el.checked; });
  on("vt-music", (el) => { settings.music = Number(el.value) / 100; });
  on("vt-sfx", (el) => { settings.sfx = Number(el.value) / 100; });

  const bindsEl = $("vt-binds");
  if (bindsEl) {
    bindsEl.innerHTML = "";
    for (const action of Object.keys(BIND_LABELS) as BindAction[]) {
      const row = document.createElement("div");
      row.className = "vt-row";
      const lab = document.createElement("label");
      lab.textContent = BIND_LABELS[action];
      const btn = document.createElement("button");
      btn.className = "vt-bind-btn";
      btn.dataset.bind = action;
      btn.textContent = codeLabel(settings.binds[action]);
      btn.onclick = () => listenForBind(action, btn);
      row.append(lab, btn);
      bindsEl.appendChild(row);
    }
  }
  on("vt-deadzone", (el) => { settings.padDeadzone = Number(el.value) / 100; });
  document.querySelectorAll<HTMLButtonElement>(".vt-tab").forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll(".vt-tab").forEach((t) => t.classList.toggle("active", t === tab));
      for (const name of ["av", "keys", "pad"]) {
        $("tab-" + name).classList.toggle("hidden", name !== tab.dataset.tab);
      }
    };
  });
  const padBindsEl = $("vt-pad-binds");
  if (padBindsEl) {
    padBindsEl.innerHTML = "";
    for (const action of Object.keys(PAD_LABELS) as PadAction[]) {
      const row = document.createElement("div");
      row.className = "vt-row";
      const lab = document.createElement("label");
      lab.textContent = PAD_LABELS[action];
      const btn = document.createElement("button");
      btn.className = "vt-bind-btn";
      btn.dataset.padbind = action;
      btn.textContent = buttonLabel(settings.padBinds[action]);
      btn.onclick = () => listenForPadBind(action, btn);
      row.append(lab, btn);
      padBindsEl.appendChild(row);
    }
  }
  const rb = $("vt-reset-binds");
  if (rb) rb.onclick = () => { settings.binds = resetBinds(); settings.padBinds = resetPadBinds(); noteBinds("Keys and gamepad buttons reset to defaults."); applySettings(); };
  const ra = $("vt-reset-all");
  if (ra) ra.onclick = () => {
    Object.assign(settings, structuredClone(DEFAULT_SETTINGS));
    noteBinds("All settings reset to defaults.");
  wirePauseSettings();
  applySettings();
  };
}

/** Gamepad capture: the Gamepad API has no button events, so while a
 *  slot is listening we poll every frame for a fresh press. Escape (on
 *  the keyboard) cancels. Conflicts swap, same rule as the keyboard. */
let padListeningBtn: HTMLButtonElement | null = null;
function listenForPadBind(action: PadAction, btn: HTMLButtonElement): void {
  if (padListeningBtn) { padListeningBtn.classList.remove("vt-listening"); syncSettingsUi(); }
  padListeningBtn = btn;
  btn.classList.add("vt-listening");
  btn.textContent = "PRESS A BUTTON…";
  noteBinds(`Binding ${PAD_LABELS[action]} — press a gamepad button, Escape cancels.`);
  let done = false;
  const finish = () => {
    done = true;
    window.removeEventListener("keydown", onKey, true);
    btn.classList.remove("vt-listening");
    padListeningBtn = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish();
    noteBinds("Pad binding cancelled.");
    syncSettingsUi();
  };
  window.addEventListener("keydown", onKey, true);
  const poll = () => {
    if (done) return;
    const hit = pollAnyPadButton();
    if (hit !== null) {
      finish();
      const { binds, conflict } = rebindPad(settings.padBinds, action, hit);
      settings.padBinds = binds;
      noteBinds(conflict
        ? `${buttonLabel(hit)} was ${PAD_LABELS[conflict]} — bindings swapped.`
        : `${PAD_LABELS[action]} → ${buttonLabel(hit)}.`);
      applySettings();
      return;
    }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
}

function noteBinds(text: string): void {
  const n = $("vt-bind-note");
  if (n) n.textContent = text;
}

let listeningBtn: HTMLButtonElement | null = null;
function listenForBind(action: BindAction, btn: HTMLButtonElement): void {
  if (listeningBtn) { listeningBtn.classList.remove("vt-listening"); listeningBtn.textContent = codeLabel(settings.binds[btn.dataset.bind as BindAction]); }
  listeningBtn = btn;
  btn.classList.add("vt-listening");
  btn.textContent = "PRESS A KEY…";
  noteBinds(`Binding ${BIND_LABELS[action]} — press a key, Escape cancels.`);
  const onKey = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener("keydown", onKey, true);
    btn.classList.remove("vt-listening");
    listeningBtn = null;
    if (e.code === "Escape") { noteBinds("Binding cancelled."); syncSettingsUi(); return; }
    const { binds, conflict } = rebind(settings.binds, action, e.code);
    settings.binds = binds;
    noteBinds(conflict
      ? `${codeLabel(e.code)} was ${BIND_LABELS[conflict]} — bindings swapped.`
      : `${BIND_LABELS[action]} → ${codeLabel(e.code)}.`);
  wirePauseSettings();
  applySettings();
  };
  window.addEventListener("keydown", onKey, true);
}

function startFloor(floorIndex: number, carryScore: number, deaths: number): void {
  state = createGame(mask, 1987, floorIndex, carryScore, deaths);
  beginRecording();
  floorSnap = takeSnapshot(state);
  renderer.resetFloor();
  $("hud").classList.remove("hidden", "faded");
  $("clear").classList.add("hidden");
  $("dead").classList.add("hidden");
  showBanner(FLOORS[floorIndex]!.name.toUpperCase());
}

let bannerTimer = 0;
function showBanner(text: string): void {
  $("banner").textContent = text;
  bannerTimer = 150;
}

/* Pause menu and Settings are separate overlays now: Esc opens the
 * compact pause menu; SETTINGS (title or pause) opens the tabbed modal,
 * whose BACK returns to whichever screen opened it. */
let settingsOpener: "title" | "pause" = "title";
function openPauseMenu(): void {
  wirePauseSettings();
  syncSettingsUi();
  paused = true;
  $("pause-menu").classList.remove("hidden");
  ($("pm-resume") as HTMLButtonElement).focus();
}
function openSettings(opener: "title" | "pause"): void {
  settingsOpener = opener;
  wirePauseSettings();
  syncSettingsUi();
  if (opener === "pause") $("pause-menu").classList.add("hidden");
  $("settings-modal").classList.remove("hidden");
}
function closeSettings(): void {
  $("settings-modal").classList.add("hidden");
  if (settingsOpener === "pause") $("pause-menu").classList.remove("hidden");
}
$("title-settings").onclick = () => openSettings("title");
$("settings-back").onclick = () => closeSettings();
$("pm-resume").onclick = () => { paused = false; $("pause-menu").classList.add("hidden"); };
$("pm-restart").onclick = () => { $("pause-menu").classList.add("hidden"); paused = false; restartFloor(); };
$("pm-settings").onclick = () => openSettings("pause");
$("pm-title").onclick = () => {
  $("pause-menu").classList.add("hidden");
  paused = false;
  started = false;
  $("hud").classList.add("hidden");
  $("dead").classList.add("hidden");
  $("clear").classList.add("hidden");
  $("title").classList.remove("hidden");
};

/** Live gamepad readout in the settings panel: which pad holds which
 *  slot, and the name+index of the last button pressed. This is the
 *  diagnostic for "my button does nothing" reports — it shows exactly
 *  what the browser reports for the physical pad. */
function updatePadStatus(): void {
  const panel = $("settings-modal");
  if (panel.classList.contains("hidden")) return;
  padManager.refresh();
  const short = (id: string | null) => (id ? (id.length > 42 ? id.slice(0, 42) + "…" : id) : "—");
  const status = $("vt-pad-status");
  const p1 = padManager.padId("p1");
  const p2 = padManager.padId("p2");
  const text = `P1 pad: ${short(p1)} · P2 pad: ${short(p2)}`;
  if (status.textContent !== text) status.textContent = text;
  if (!padListeningBtn) {
    const hit = pollAnyPadButton();
    if (hit !== null) {
      $("vt-pad-last").textContent = `Last button pressed: ${buttonLabel(hit)} (button ${hit})`;
    }
  }
}

$("start").onclick = () => {
  endlessRun = null;
  audio.init();
  wirePauseSettings();
  applySettings();
  audio.startMusic();
  started = true;
  $("title").classList.add("hidden");
  startFloor(0, 0, 0);
};
$("endless-start").onclick = () => {
  audio.init();
  wirePauseSettings();
  applySettings();
  audio.startMusic();
  const raw = ($("endless-seed") as HTMLInputElement).value.trim();
  const seed = raw === "" ? Math.floor(Math.random() * 900000) + 1000 : (Number.parseInt(raw, 10) >>> 0);
  startEndless(Number.isFinite(seed) ? seed : 1987);
};
$("replay-copy").onclick = () => {
  const text = currentReplayText();
  const btn = $("replay-copy") as HTMLButtonElement;
  if (!text.startsWith("VT1.")) { btn.textContent = "NO EXACT REPLAY"; }
  else {
    void navigator.clipboard?.writeText(text);
    btn.textContent = "COPIED";
  }
  window.setTimeout(() => { btn.textContent = "COPY REPLAY"; }, 1500);
};
$("next").onclick = () => advance();

function advance(): void {
  if (state.phase === "floorClear" && endlessRun) advanceEndless();
  else if (state.phase === "floorClear") startFloor(state.floorIndex + 1, state.combo.score, state.deaths);
  else if (state.phase === "contractClear") {
    $("clear").classList.add("hidden");
    $("title").classList.remove("hidden");
    started = false;
  }
}

function beginRecording(): void {
  rec = {
    v: 1,
    seed: endlessRun ? endlessRun.seed : 1987,
    mask,
    floor: state.floorIndex,
    endless: endlessRun !== null,
    frames: [],
  };
  recExact = true;
}

function recordTick(f1: Parameters<typeof quantizeFrame>[0], f2: Parameters<typeof quantizeFrame>[0], coop: boolean): void {
  if (!rec) return;
  if (rec.frames.length >= REC_CAP) { recExact = false; return; }
  rec.frames.push(coop
    ? { p1: quantizeFrame(f1), p2: quantizeFrame(f2) }
    : { p1: quantizeFrame(f1) });
}

/** The shareable replay string for the current floor, or a note why not. */
function currentReplayText(): string {
  if (!rec || rec.frames.length === 0) return "";
  if (!recExact) return "REPLAY UNAVAILABLE — P2 JOINED MID-FLOOR OR RUN EXCEEDED 60S";
  return encodeReplay(rec);
}

function startEndless(seed: number): void {
  endlessRun = { seed };
  const def = generateEndlessFloor(seed, 0);
  state = createFloorStateFromDef(mask, seed, def, 0, 0, 0, true);
  floorSnap = takeSnapshot(state);
  beginRecording();
  renderer.resetFloor();
  $("hud").classList.remove("hidden");
  $("clear").classList.add("hidden");
  $("dead").classList.add("hidden");
  $("title").classList.add("hidden");
  started = true;
  showBanner(def.name.toUpperCase());
  updateHud();
}

function advanceEndless(): void {
  const depth = state.floorIndex + 1;
  const def = generateEndlessFloor(endlessRun!.seed, depth);
  state = createFloorStateFromDef(mask, endlessRun!.seed, def, depth, state.combo.score, state.deaths, true);
  floorSnap = takeSnapshot(state);
  beginRecording();
  renderer.resetFloor();
  showBanner(def.name.toUpperCase());
}

function restartFloor(): void {
  const deaths = state.deaths;
  state = restoreSnapshot(floorSnap);
  state.deaths = deaths;
  renderer.resetFloor();
  $("dead").classList.add("hidden");
  $("hud").classList.remove("faded");
}

function handleEvents(): void {
  renderer.onEvents(state);
  for (const ev of state.events) {
    switch (ev.type) {
      case "shot": audio.shot(ev.kind); break;
      case "meleeSwing": audio.melee(); break;
      case "punchHit": audio.punch(); break;
      case "throw": audio.throwWhoosh(); break;
      case "doorKick": audio.doorKick(); break;
      case "glassBreak": audio.glass(); break;
      case "stun": audio.stun(); break;
      case "kill": audio.kill(); hitstop = Math.max(hitstop, 3); break;
      case "execute": audio.kill(); hitstop = Math.max(hitstop, 4); break;
      case "playerDead": {
        audio.death();
        $("dead").classList.remove("hidden");
        $("hud").classList.add("faded");
        const dh = $("dead-hint-run");
        if (dh) dh.style.display = endlessRun ? "" : "none";
        break;
      }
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
  $("hud").classList.add("faded");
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
  hud.update(state, { started, paused, interactCode: settings.binds.interact });
}

async function boot(): Promise<void> {
  // Build the fixed 1280x800 stage and move every UI element into it, so
  // one transform scales the WHOLE game (canvas + HUD + overlays + touch
  // controls) to fit any screen — phone, laptop, or TV.
  const stage = document.createElement("div");
  stage.id = "stage";
  $("app").appendChild(stage);
  await renderer.init(stage);
  for (const id of ["hud", "banner", "prompt", "touch", "rotate", "title", "pause-menu", "settings-modal", "dead", "clear"]) {
    stage.appendChild($(id));
  }
  const fitStage = () => {
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 800) * 0.97;
    stage.style.transform = `scale(${Math.max(0.15, s)})`;
    // Phones downscale the stage hard; compact mode grows HUD type and
    // touch controls in stage units so they stay readable/thumb-sized.
    document.body.classList.toggle("compact", s < 0.8);
  };
  $("fs-btn").onclick = () => {
    const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
    void el.requestFullscreen?.().catch(() => undefined);
    const orient = screen.orientation as unknown as { lock?: (o: string) => Promise<void> };
    void orient.lock?.("landscape").catch(() => undefined);
  };
  window.addEventListener("resize", fitStage);
  fitStage();
  input.attach(renderer.app.canvas as unknown as HTMLElement);
  input.attachTouch(document.body);
  if (window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window) {
    document.body.classList.add("touch");
  }
  wirePauseSettings();
  applySettings();

  let acc = 0;
  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25;
    updatePadStatus();
    if (bannerTimer > 0 && --bannerTimer === 0) $("banner").textContent = "";

    if (paused && input.consumePause()) {
      if (!$("settings-modal").classList.contains("hidden")) closeSettings();
      else { paused = false; $("pause-menu").classList.add("hidden"); }
    }
    if (started && !paused) {
      if (input.consumePause() || (state.phase === "playing" && pad1.consumeStart())) openPauseMenu();
      if (state.phase === "dead" && endlessRun && input.consumeRunRestart()) startEndless(endlessRun.seed);
      else if (state.phase === "dead" && (input.consumeRestart() || pad2.consumeRestart() || pad1.consumeStart())) restartFloor();
      else if (state.phase === "playing" && input.consumeRestart()) restartFloor();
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
          padManager.refresh();
          const f2 = pad2.connected ? pad2.frame() : input.frame2();
          // Quantize+dequantize P1's frame BEFORE stepping: replays store
          // quantized frames, so the live run must execute the dequantized
          // aim too, or live and replay diverge (bug patch).
          const f1 = dequantizeFrame(quantizeFrame(mergeP1(input.frame(aim), pad1.connected ? pad1.frame() : null)));
          step(state, f1, f2);
          if (state.phase === "playing" || rec) recordTick(f1, f2, state.players.length > 1);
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
      // Stick released: keep the reticle where the player actually aims
      // (the sim's stored aim), never toward a stale mouse position.
      const aimNow = input.touchAim.active ? input.touchAim.angle : state.player.aim;
      rx = state.player.x - renderer.camX + Math.cos(aimNow) * 110;
      ry = state.player.y - renderer.camY + Math.sin(aimNow) * 110;
    }
    renderer.aimGuide = input.usingTouch;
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
  startEndless,
  replayString() { return currentReplayText(); },
  /** Advance the sim n ticks with the current live inputs (playtesting). */
  stepTicks(n: number) {
    for (let i = 0; i < n; i++) {
      const aim = Math.atan2(input.mouseY + renderer.camY - state.player.y, input.mouseX + renderer.camX - state.player.x);
      padManager.refresh();
      const f2 = pad2.connected ? pad2.frame() : input.frame2();
      step(state, mergeP1(input.frame(aim), pad1.connected ? pad1.frame() : null), f2);
      handleEvents();
    }
    updateHud();
  },
};
