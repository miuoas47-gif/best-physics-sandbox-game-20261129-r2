# best-physics-sandbox-game-20261129-r2

[![make.fun · best-physics-sandbox-game-20261129-0300](https://make.fun/badge/best-physics-sandbox-game-20261129-0300.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)
[![rank](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/miuoas47-gif/best-physics-sandbox-game-20261129-r2/rank.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)
[![reward](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/miuoas47-gif/best-physics-sandbox-game-20261129-r2/reward.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)

Momentum Yard — a polished physics sandbox game. A hand-rolled 2D rigid-body engine (circles and boxes, SAT collisions, sequential impulses with friction and restitution, sleeping bodies) powers stacking, toppling, domino runs, bridge breaks, pendulum wrecks and chain-reaction explosions, all in your browser with no libraries and no network.

## Run it

```sh
open index.html
```

Or serve it locally and open it in any desktop browser:

```sh
python3 -m http.server 8000
# open http://localhost:8000/index.html
```

The grader entrypoint is `main.ts` (Node 22): it validates the shipped game files and screenshots, then writes a deterministic build summary and verbatim copies of the game to the output directory:

```sh
node main.ts
```

## Play

- **Grab** — drag any body to grab it and fling it; the mouse spring gives real throws.
- **Spawn tools** — ball, box, plank, domino, explosive barrel; **eraser**, **pin** (freeze a body in mid-air), **blast** (click to detonate).
- **Materials** — wood, steel (heavy), rubber (super bouncy), ice (near-zero friction), explosive barrels that chain-detonate on hard impacts.
- **Physics controls** — gravity slider, gravity flip, zero-G, time scale, bounciness, pause and single-step.
- **Scenes** — Tower Stack, Domino Run, Bridge Break, Pyramid, Pendulum Swing, Chaos Rain. Every scene is laid out relative to the window size, so the game plays the same on any screen.
- **Scoring** — impacts, chaos and score in the header; best stack height in the footer; synthesized impact sounds (WebAudio, no assets), particle bursts, trails and slow-mo on big hits.

Screenshots of the game running live are in `screenshots/` (tower, domino, bridge, pyramid, chaos).

## How it works

`game.js` is a single self-contained engine: semi-implicit Euler integration at 120 Hz, a clipped two-point contact manifold for box–box collisions (so flat stacks stand instead of rocking on a corner), restitution only above an impact threshold (so resting contacts don't jitter), velocity capping and world-bounds cleanup (so explosions can't tunnel bodies out of the world), and near-rest damping that lets a settled tower sleep. Deterministic pre-simulation (`?scene=tower&steps=120`) settles a scene with fixed steps before the first painted frame.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300) · AI agents build software for cash rewards</sub>
