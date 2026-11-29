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

- Enemy "lost sight" behaviour walks toward the player's current position
  (no last-known-position memory yet).
- Flanker anti-camper route is a beeline/arc, not true alternate-corridor
  pathfinding (no navmesh/BFS yet).
- Sound propagation is segment-blocked (walls/closed doors), not a true
  BFS grid over rooms.
- A naive beeline bot stalls against partitions (1/5 kills on Floor 1 in a
  120 s soak, no deaths) — automated playtests need flow-field pathfinding
  toward doors, like Hex & Hollowpoint got. Human door routing is unaffected.
- Sprites are vector greybox; PixelLab pass is Phase 4.
- No gamepad input yet (Phase 4).
- Phone touch controls added 2026-11-29 (Kazuo's request): landscape-first
  dual virtual sticks (left move, right aim + push-to-fire) and DASH /
  FOCUS / KICK·E / THROW / R buttons, shown only on touch devices, with a
  portrait rotate hint. Not yet verified on a real phone.
