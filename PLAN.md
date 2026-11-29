# VELVET TRIGGER — implementation plan & status

Final name decided 2026-11-29 (see README for the collision check).
Working title was "Project Redline" — rejected: Redline is heavily used.

## Phases

- [x] **Phase 0 — Bootstrap.** Vite + TS strict + PixiJS v8 + Vitest scaffold,
  fixed 60 Hz sim loop, `FloorSnapshot` save/restore + hash, greybox floor.
- [x] **Phase 1 — Core feel slice.** Corner-sliding movement, cursor-lead
  camera, Phase Dash (i-frames, glass burst), Reflex Focus slow-mo,
  melee + gun, throw/pickup, destructible glass, Door Kick stun cone.
- [x] **Phase 2 — Combat & AI.** Sound propagation blocked by walls/closed
  doors, 5 archetypes (Rusher, Grunt, Shotgunner, Marksman with 0.35 s laser
  telegraph, anti-camper Flanker) + armored Bruiser mini-boss, state machines
  Patrol → Alert → Stunned → Dead, headless tests for every rule.
- [x] **Phase 3 — Rooms, masks & loop.** 3 handcrafted floors (Lobby → Velvet
  Club → Penthouse Vault), 4 masks, combo/style scoring with C–S+ grades,
  instant R restart without music reset, floor-clear summaries.
- [x] **Phase 4 — Juice, art & polish.** (UX/accessibility completed
  2026-11-29: src/ui/ module — persisted settings with swap-on-conflict
  P1 key rebinding, pause/settings overlay in .vt-* Redline Noir styles,
  HUD extracted to src/ui/hud.ts; renderer hardening — DecalStore +
  resetFloor, pure 2P camera math, __GAME_DEBUG__ overlay toggles +
  stepTicks. Remaining Phase 4 item is art only: PixelLab sprite
  generation, which needs a token / go-ahead.) Done in code: WP-12 layer
  desaturation filters (L1/L2 filtered, L3 full chroma), WP-09 paletteId
  per floor (steel/indigo/alabaster), WP-07 stunned-vs-dead contrast rule
  (dark corpse under crimson decal; white/amber rim + stars on stunned),
  WP-13 silhouette-first greybox archetypes + PixelLab prompt pack
  (docs/pixellab-silhouette-prompts.md). Still open: actual PixelLab sprite
  generation (needs a token / go-ahead), richer hitstop tuning.
  Accessibility/rebinding menu: DONE (see above). Gamepad support: DONE
  for P2 (twin-stick drop-in, live-verified on Pages 2026-11-29); P1
  gamepad still not wired. Endless Remix mode: DONE as Phase 5 below.
  Browser playtest verification. DONE 2026-11-29 via a cloud-browser agent
  on the single-file build (githack mirror of velvet-trigger.html): clean
  boot, title/masks/start verified, movement/dash/melee/FLATLINED+R restart
  verified live, 1 kill scored. NOT verified there: door kick (agent
  couldn't confirm the door opening), focus, throw, floor clear. Agent
  findings worth a human check: the F1 Rusher kills on contact before fists
  connect in most approaches (tiny melee window), weapon pickups (tan
  circles) are not discoverable as pickups, and a stray cyan glyph clips at
  the right playfield edge in several shots. Follow-up same day: door kick
  VERIFIED in sim (5 regression tests, tests/doorkick.test.ts) — the agent
  was likely out of reach or its press missed; reach was still improved
  from door-centre <64px to door-rect <56px so hugging the wall anywhere
  along the slab kicks. The cyan glyph is the aim reticle (cyan ring at the
  agent's parked cursor) — not a bug. DIFFICULTY PASS shipped same day per
  Kazuo's "hard like Hotline Miami": floors 5/8/10 → 7/11/13 hostiles with
  crossfire placements; reaction ticks down (grunt 17→11 etc.); fire
  cooldowns down (grunt 34→24, shotgunner 58→46, flanker 40→30, bruiser
  64→52); bullet speeds up (pistol 780→900, smg 800→920, shotgun 720→820);
  rusher 235→250 and flanker 205→220 speed; Focus starts at 30% of max
  (was 50%); dash cooldown 72→84 (Chronos 60). Fairness kept: Marksman
  0.35s telegraph untouched, no off-screen threats added. Player-side
  compensation for the playtest's melee-window finding: fists range 46→54
  and cooldown 22→19, bat range 58→64 — a timed swing should beat a charge.

- [x] **Phase 5 — Endless Remix + replay strings.** (2026-11-29)
  src/sim/endless.ts generates seeded remixes of the templates: seeded
  room order, mirror transforms (isometry — sightlines preserved),
  depth escalation (archetype conversions, validated cloned hostiles,
  better weapon racks; never creates/converts a Marksman). Score and
  deaths persist across floors; R retries the floor from its snapshot,
  Enter on the death screen restarts the whole run. src/sim/replay.ts:
  VT1. base64url replay strings (seed, mask, floor/endless depth,
  quantized input frames); a recorded run replays to the exact same
  final state hash (tests/replay.test.ts). Sightline safety net
  (tests/sightlines.test.ts): every marksman spawn in every floor and
  generated room — geometric LOS ≤ 1280 (viewport width; F3 penthouse
  diagonal measures 1014px) and effective engagement ≤ SIGHT_RANGE 540
  < 800 (viewport height). In-game recorder shows the string on the
  death screen for solo floors; mid-floor P2 joins mark it inexact.

## Known greybox simplifications (honest list)

- Enemy "lost sight" behaviour hunts the last-seen position via the flow
  field, scans ~1.2s, then returns to patrol (quality pass, ef501eb).
- Alert routing uses a BFS flow field (multi-source in co-op); the flanker
  still arcs rather than taking a true alternate corridor.
- Sound propagation is segment-blocked (walls/closed doors), not a true
  BFS grid over rooms.
- A naive beeline bot stalls against partitions (1/5 kills on Floor 1 in a
  120 s soak, no deaths) — automated playtests need flow-field pathfinding
  toward doors, like Hex & Hollowpoint got. Human door routing is unaffected.
- WP-15 DONE (2026-11-29): Kazuo's hand-made greyscale sprite pack
  (18 PNGs in public/assets/sprites/) is integrated — tiles tinted by
  the floor palette in Layer 1, characters + socketed weapons in
  Layer 2 via leak-proof keyed sprite pools (tests/sprites.test.ts
  gates pool reuse across 50 resets), greybox vectors remain as the
  per-category fallback when a texture is absent (e.g. the
  single-file build). The pack replaces the planned PixelLab pass.
- Gamepad: BOTH players (twin-stick). Pads are capability-scored — a TV
  remote enumerating as a gamepad can never claim a slot (Kazuo's TV
  report, 2026-11-29); the best real pad becomes P1. The whole game
  renders in a fixed 1280x800 stage scaled to fit any screen, and the
  touch HUD only appears on phone/tablet-sized screens, never on a TV.
- Phone touch controls added 2026-11-29 (Kazuo's request): landscape-first
  dual virtual sticks (left move, right aim + push-to-fire) and DASH /
  FOCUS / KICK·E / THROW / R buttons, shown only on touch devices, with a
  portrait rotate hint. Not yet verified on a real phone.

## 2P local co-op — COMPLETED (2026-11-29, Kazuo's call after the web survey)

Hotline Miami never shipped co-op (fans modded it in, revive + per-player
masks first); God's Trigger is the genre's co-op template. Velvet Trigger's
floors are single-screen, so the shared-camera problem does not exist here.

- Drop-in: J key or any gamepad press during play spawns P2 beside P1 with
  the next mask in the cycle (per-player masks = per-player perks: dash
  cooldown, Ghost noise, Ram door launches, Viper throws all follow the
  acting player's mask; kill credit/focus/dash-reset follow the actor too,
  including projectile owner).
- P2 controls: keyboard Arrows + , (fire) . (dash) / (throw) M (interact)
  N (focus) — aim follows movement facing; or gamepad twin-stick (RT/RB
  fire, A interact, B/LB dash, X throw, LT focus, Start restart on the
  death screen). When co-op is active the arrows stop driving P1.
- Downed, not dead: a lethal hit downs a player while a partner stands.
  10s bleed-out (ring UI drains white→red); standing within 48px for 1.5s
  revives with 1.5s i-frames. Bleed-out = out for the floor; the run ends
  only when nobody is left standing. Solo is unchanged: one hit, dead.
- Enemies target the nearest SEEN standing player; downed players are
  never targeted; the flow field is multi-source (nearest player wins);
  the marksman telegraph tracks its actual target.
- Score/combo are shared team values. Deaths count team wipes.
- Tests: tests/coop.test.ts (12) — join, aliasing, determinism, targeting,
  downed/revive/decay/bleed-out/wipe rules. 44 tests total, all green.
- NOT done: 3–4 players, online co-op, P2 mask picker on the title screen
  (P2 gets the next mask in the cycle), P1 gamepad, enemy count scaling
  for 2P (same rooms for now — evaluate after a real couch session).
