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
- [~] **Phase 4 — Juice, art & polish.** Done in code: WP-12 layer
  desaturation filters (L1/L2 filtered, L3 full chroma), WP-09 paletteId
  per floor (steel/indigo/alabaster), WP-07 stunned-vs-dead contrast rule
  (dark corpse under crimson decal; white/amber rim + stars on stunned),
  WP-13 silhouette-first greybox archetypes + PixelLab prompt pack
  (docs/pixellab-silhouette-prompts.md). Still open: actual PixelLab sprite
  generation (needs a token / go-ahead), richer hitstop tuning, full
  accessibility/rebinding menu, gamepad support, Endless Remix mode,
  browser playtest verification. DONE 2026-11-29 via a cloud-browser agent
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
- Sprites are vector greybox; PixelLab pass is Phase 4.
- Gamepad input exists for Player 2 (twin-stick); P1 gamepad not wired.
- Phone touch controls added 2026-11-29 (Kazuo's request): landscape-first
  dual virtual sticks (left move, right aim + push-to-fire) and DASH /
  FOCUS / KICK·E / THROW / R buttons, shown only on touch devices, with a
  portrait rotate hint. Not yet verified on a real phone.

## 2P local co-op (2026-11-29, Kazuo's call after the web survey)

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
