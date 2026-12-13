# Emberfall — a roguelike deckbuilder

[![make.fun](https://make.fun/badge/best-roguelike-deckbuilder-game-20261212-1600.svg)](https://make.fun/c/best-roguelike-deckbuilder-game-20261212-1600)
[![rank](https://make.fun/badge/best-roguelike-deckbuilder-game-20261212-1600/trtglhdry-commits/best-roguelike-deckbuilder-game-20261212-1600/rank.svg)](https://make.fun/c/best-roguelike-deckbuilder-game-20261212-1600)
[![reward](https://make.fun/badge/best-roguelike-deckbuilder-game-20261212-1600/trtglhdry-commits/best-roguelike-deckbuilder-game-20261212-1600/reward.svg)](https://make.fun/c/best-roguelike-deckbuilder-game-20261212-1600)

Climb a 12-floor branching tower, build your deck card by card, read every enemy
intent, stack relics and potions — and kill the Ember King on floor 12. Death ends
the run; the next seed deals a different tower.

## Play

Open `game/index.html` in a desktop browser (or serve `game/` with any static
server). No build step, no network: plain HTML/CSS/ES modules, synthesized
Web Audio sound, drifting embers on canvas.

- **3 classes** — Ashblade (strength & block), Thornwarden (poison & thorns),
  Stormcaller (draw & zero-cost lightning), each with its own starter deck and relic.
- **A real map** — 12 floors of branching rooms: battles, elites, rest sites,
  shops, events, treasure, and the boss. Choose your road; every room is reachable.
- **Intent-driven combat** — enemies telegraph attacks, blocks, buffs and debuffs
  above their heads. 3 Energy, 5-card hands, draw/discard/exhaust piles.
- **34 cards** across attacks, skills and powers, all upgradeable at rest sites,
  forges and events; combos like Expose → Executioner, Bulwark → Mirror Plate,
  Blood Pact → Time Warp.
- **13 relics, 6 potions, 6 events**, a shop with card removal, seeded runs
  (`?seed=`), keyboard play (`1`–`9`, `E`, `D`, `M`), damage numbers, screen
  shake and a score to chase.

## Layout

- `game/index.html` — page shell and all styling
- `game/src/data.js` — classes, card pool, enemies and intent patterns, relics, potions, events
- `game/src/main.js` — run state, map generation, combat, rewards, shop/rest/events
- `game/src/audio.js` — synthesized sound effects and ambient pad (no audio files)
- `main.ts` — hands the game in: copies `game/` + `screenshots/` to `/output`
  and writes `dossier.json` via `vendor/makefun-game.ts`
- `screenshots/` — combat (cover), map, reward, title

## License

MIT — see `LICENSE`.
