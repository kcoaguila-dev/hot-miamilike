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
  the right playfield edge in several shots.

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
