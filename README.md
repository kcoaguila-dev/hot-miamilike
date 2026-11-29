# VELVET TRIGGER

## ▶ [Play Velvet Trigger in your browser](https://kcoaguila-dev.github.io/hot-miamilike/)

A top-down, one-hit-kill lethal-action shooter for the browser. Breach a room,
chain melee, gunfire and weapon throws, bend time with Reflex Focus, and clear
a 3-floor contract — then do it faster. Death restarts the floor in under
100 ms and the music never stops.

**Working repo name:** `hot-miamilike` · **Game name:** *Velvet Trigger*
(name checked 2026-11-29: no game on Steam, itch.io, or the web uses it —
only unrelated romance novels and songs. Runner-up checked and also free:
*Brass Nocturne*. Rejected: *Hollowpoint Hotel* / anything with "Hollowpoint"
— that's Ruffian/Paradox's shooter; "Redline" and "Hotline" are taken/crowded.)

## Play

**▶ Play in your browser: https://kcoaguila-dev.github.io/hot-miamilike/**

No install needed — the live build auto-deploys from `main` on every push.
Solo, 2P local co-op (press **J** or any gamepad button to drop in), and
Endless Remix with shareable replay strings.

Run it locally instead:

```bash
npm install
npm run dev    # http://127.0.0.1:5174
```

| Input | Action |
| --- | --- |
| WASD | Move (rounded corner-sliding — no doorway snag) |
| Mouse | Aim (cursor-lead camera, capped so you always see your flank) |
| LMB | Fire / swing melee |
| RMB | Throw weapon — stuns standards, disarms bruisers |
| Space | Phase Dash — 140 ms i-frames, bursts through glass; resets on melee kill |
| Shift | Reflex Focus — world at 35% speed; meter refills only from aggression |
| E | Door Kick / Execute stunned / Pick up weapon |
| R | Instant floor restart (snapshot restore, music keeps playing) |
| Gamepad (P1 or P2) | Twin-stick: left move, right aim, RT/RB fire, A interact/kick, B dash, X throw, LT focus, Start pause/restart |

Gamepad buttons are fully remappable in the pause menu (Esc/P) — click a
slot, press the button you want — alongside a stick deadzone slider.
Any standard controller works (PS4/PS5/Xbox/8BitDo...). Pads are assigned
by capability — best pad becomes P1 — and TV remotes that enumerate as
gamepads are ignored. The whole game auto-scales to fit any screen,
phone to TV.
| Esc | Pause |

## Design: fixing Hotline Miami

- **No off-screen sniping.** Sightlines are viewport-bounded (540 px) and the
  Marksman projects a tracking laser for a full 0.35 s before firing.
- **No doorway camping.** Focus and Dash refill only on forward kills;
  the Flanker speeds up and beelines anyone who camps one anchor.
- **No door snag, no pixel-blocked bullets.** Axis-separated circle-vs-AABB
  sliding collision, destructible glass, and a Door Kick with a stun cone.
- **Readable states.** Stunned enemies crawl under bright rotating stars;
  the dead drop instantly into low-contrast floor decals.
- **Scarcity forces movement.** Guns hold 4–16 rounds and never reload.
  An empty gun is a thrown stun projectile, not trash.
- **Systemic bruisers.** The armored mini-boss falls to a close shotgun
  volley, a throw-stun + execute, or repeated melee — your choice.

## Masks (playstyle modifiers)

- **Viper** — thrown weapons kill standard enemies outright.
- **Ram** — door kicks launch enemies into each other.
- **Ghost** — start with a suppressed pistol; all your noise is halved.
- **Chronos** — bigger Focus meter, faster melee refill, shorter dash cooldown.

## Architecture

TypeScript + Vite + PixiJS v8, the same split that shipped *Hex & Hollowpoint*:

- `src/sim/` — pure, deterministic, headless simulation at a fixed 60 Hz.
  Zero DOM/Pixi imports, seeded PRNG inside the state, serializable
  snapshots (`takeSnapshot` / `restoreSnapshot` / `hashState`).
- `src/render/` — Pixi view: 3-layer readability (muted floors → silhouettes
  and crimson decals → neon bullets, lasers, stun stars), cursor-lead camera,
  screen shake, hitstop lives in the shell.
- `src/audio/` — procedural WebAudio SFX + a synthwave loop scheduled
  outside the sim, so restarts never reset it; Focus drops a low-pass filter.
- `tests/` — Vitest: determinism, snapshot byte-identity, corner sliding,
  one-hit rules, throw stun/disarm, door-kick cone, Marksman telegraph
  timing, combo window, noise-vs-walls, mask effects.

```bash
npm run typecheck && npm test && npm run build
```

## Status

Phases 0–3 of the plan are in as a playable greybox: bootstrap + sim harness,
core feel slice (movement/dash/focus/throw/pickup/door kick), combat & AI
(5 archetypes + bruiser, sound propagation, laser telegraph, anti-camper
flanker), and the loop (3 floors, 4 masks, combo/style scoring C–S+, instant
restart, floor summaries). Phase 4 (PixelLab sprite pass, richer juice,
full accessibility/rebinding menu) is next — see PLAN.md.
