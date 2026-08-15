<div align="center">

![Dragon's Reach](docs/media/social-preview.png)

# Dragon's Reach

**A fully procedural Spyro-style 3D platformer in Three.js — built from a single prompt.**

[**▶ Play it in your browser**](https://jaydemks.github.io/ImADragon_onepromptcode_game/) · [Read the prompt](PROMPT.md) · [Module contracts](CONTRACTS.md)

[![Deploy](https://github.com/jaydemks/ImADragon_onepromptcode_game/actions/workflows/deploy.yml/badge.svg)](https://github.com/jaydemks/ImADragon_onepromptcode_game/actions/workflows/deploy.yml)
![Three.js](https://img.shields.io/badge/three.js-r180-000?logo=three.js&logoColor=white)
![Vite](https://img.shields.io/badge/vite-7-646CFF?logo=vite&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-green)

</div>

---

## What this is

An experiment: **one prompt, one model, no human code.** A person wrote a single
paragraph asking for a AAA-quality Spyro clone and walked away. Everything in
`src/` — the engine, the procedural world generator, the skinned dragon, the
enemy cast, the particle system, the HUD — was written by Claude Opus 5 running
in Claude Code.

It is **not** AAA. It is also not a toy. It's a real, playable, fully procedural
3D platformer with about 17,000 lines behind it, and it is genuinely fun for the
first few minutes.

The interesting part isn't that an LLM wrote a game. It's *where* it succeeded
and *where* it failed, and both are documented honestly below.

## The numbers

Measured from the Claude Code session transcripts, not estimated.

| | |
|---|---|
| **Model** | Claude Opus 5 (`claude-opus-5`) via Claude Code |
| **Plan** | Claude Pro — **$20/month** |
| **Weekly Opus allowance consumed** | ~30% (reported by the account holder) |
| **Human input** | 1 prompt + 3 short follow-ups |
| **Assistant turns** | 888 |
| **Output tokens** | 2,023,458 |
| **Input tokens** | 129,667 |
| **Cache write / cache read** | 7,142,868 / 147,894,464 |
| **Total tokens** | **157,190,457** |
| **Elapsed wall clock** | ~18.4 h (incl. two waits for usage-limit resets) |
| **Sub-agents spawned** | 13, across two waves |
| **Sub-agents that finished** | **0** — every one was killed by the usage limit |
| **Code produced** | 47 source files, ~15,600 lines + ~1,400 lines of tooling |
| **Transcript volume** | 16.4 MB across 29 files |

The cache-read figure dominates because every turn re-reads the whole
conversation; it's the cheap part. The number that actually reflects work done is
**~2.0M output tokens**.

That this fits inside a $20 plan at all is the headline. That it consumed roughly
a third of a week's Opus budget in one sitting is the asterisk.

## Screenshots

| | |
|---|---|
| ![Sunhaven](docs/media/hero.jpg) | ![Emberfall](docs/media/emberfall.jpg) |
| Sunhaven Fields — the opening biome | Emberfall, under a neighbouring island |
| ![Cloud sea](docs/media/cloudsea.jpg) | ![Glide](docs/media/glide.jpg) |
| Frostspire over the cloud sea | Gliding between islands |
| ![Dragon](docs/media/portrait.jpg) | ![Win](docs/media/win.jpg) |
| The dragon — generated in code, not modelled | Run complete |

## Controls

| Input | Action |
|---|---|
| `W A S D` | Move (camera-relative) |
| `Space` | Jump |
| **`Space` again in mid-air** | **Glide — the signature move** |
| `Space` during a glide | Hover flap |
| `Shift` | Charge / sprint |
| `E` or left mouse | Flame breath |
| Mouse | Look |
| `C` | Recentre camera |
| `Esc` / `P` | Pause |
| `R` | **Generate a brand new realm** |

Gamepad works too (left stick move, right stick look, A jump, X flame, B charge).

**Mission:** find every dragon egg across the floating islands, then reach the
portal. Some eggs are sealed and only open once the enemies guarding them are
dead. Gems are the secondary collectible.

## How the procedural generation works

Everything hangs off one seed. `?seed=1234` reproduces a realm exactly.

`Rng.fork(tag)` derives an independent stream per subsystem, so adding a rock
cannot shift enemy placement — a property worth protecting, because without it
every tweak reshuffles the entire world and nothing is ever reproducible.

1. **`LevelGraph`** lays out islands as discs on the XZ plane: a meandering
   critical path plus optional side branches. Crossing types (bridge / arch /
   step-stones / updraft) are chosen to suit each gap's span and rise. It also
   places mission sites and requests flat "plateaus" wherever something needs to
   stand.
2. **`Terrain`** turns each disc into an island. Ground height is a **pure
   analytic function** of `(x, z)` — noise-warped outline, domed crown, ridged
   peaks, plateau flattening, optional lake basin. The render mesh is that
   function sampled on a polar grid, and physics calls the same function
   directly. They can never drift apart, and there is no collision mesh to build.
3. Everything downstream — vegetation, water, crossings, enemies, gems, eggs,
   the portal — is placed by querying `world.sampleGround(x, z)`.

Islands never overlap in XZ. That single constraint keeps the ground query a
cheap 2D lookup for the entire game.

**Art direction lives in exactly one file.** [`src/world/Biomes.js`](src/world/Biomes.js)
defines seven biomes — ground, foliage, rock, sky, sun, ambient, fog, water,
accent, prop weights, enemy weights, music mood. Every visual subsystem reads its
colours from there. That's what makes an island read as one coherent place
instead of a pile of independently-tuned systems.

### The dragon

Generated in code, not loaded: one `SkinnedMesh` on one `Skeleton`, with all 18
animation clips authored as keyframe data. No off-the-shelf model ships with the
clip set this game needs (glide turns, charge, flame, additive head-look), and
retargeting a downloaded rig costs more than authoring one. Skin weights are
solved per-vertex against the nearest bones *within an allowed group*, so head
vertices can never bind to the tail.

It took four visual iterations to stop looking like a sauropod.

## Architecture

```
src/
  core/     Engine (renderer + post stack), Input, Rng, Events
  world/    Biomes, LevelGraph, Terrain, Sky, Props, Water, Links, World
  actors/   Dragon, Enemies, EnemyAI
  play/     Controller, CameraRig, Collectibles, Combat
  fx/       Instanced particle pools, flame, ambient motes
  ui/       HUD, menus, compass
  audio/    (stub — see below)
```

[`CONTRACTS.md`](CONTRACTS.md) is the module boundary spec: every subsystem's
exported surface, the shared `GameContext`, and the event bus table. It was
written *before* the implementation so that a dozen sub-agents could build
against a fixed interface in parallel without colliding.

## Tooling — and the bugs it caught

Each of these exists because a specific class of bug was invisible without it.

```bash
node tools/shot.mjs --seed=1234 --poses=hero,dragon,wide,glide,edge,detail
node tools/health.mjs --seeds=1234,777 --restarts=4
node tools/controls.mjs
node tools/ui-shot.mjs --screens=live,pause,win
```

- **`shot.mjs`** boots the game headless at a fixed seed, freezes the sim and
  places the camera at named poses so shots are comparable across iterations. It
  reads pixels straight off the WebGL canvas — the compositor path stalls under
  SwiftShader.
- **`health.mjs`** is the one that matters. It verifies that **every gap is
  actually crossable** (walkable surface, updraft, or enough glide range for the
  span), that no mission site is over the void, that enemies are grounded, that
  the player never falls through the floor, and that restarts don't leak GPU
  resources. A seed that generates an uncrossable gap ships a game the player
  literally cannot finish — and no screenshot would ever reveal it.
- **`controls.mjs`** asserts each key moves the player the direction the player
  expects. It exists because of the one bug a human caught by eye.

Three real bugs these found:

1. **GPU texture leak across restarts** (+47 per run). Every `THREE.Skeleton`
   owns a bone `DataTexture`; ~44 of them per realm were never disposed. A long
   session would eventually die.
2. **Spawn point inside a lake.** Lake basins were carved without regard for
   mission plateaus, so on some seeds the player started underwater.
3. **`requestAnimationFrame` suspension** froze world generation if the player
   switched tabs during loading.

Both movement harnesses measure in **simulated** time, not wall clock. Under
software rendering the page runs at a few fps and the loop clamps `dt`, so a
perfectly healthy build looks frozen against a wall-clock assertion — a trap that
cost an hour of chasing a phantom collision bug.

## What went wrong

The prompt asked for a fan-out of sub-agents that would loop with a harsh visual
critic until the result beat classic Spyro in a blind comparison. **That never
happened.**

Thirteen sub-agents were spawned across two waves. Every single one was killed
mid-flight by the account's usage limit — not by any error in their work. What
saved the project is that they died *late*: most had already written their
sub-modules (the particle pools, the enemy rigs, the sky layers, the species
generators, the HUD stylesheet) and only the top-level wiring was missing. Those
integrators were then written by hand by the main agent.

So the architecture is genuinely the product of parallel agents. The
critic-driven quality loop is not — visual iteration was done by the main agent
reading its own screenshots.

## What isn't finished

An honest list:

- **Audio is a stub.** No sound at all. The interface and per-biome mood data
  exist; nothing is synthesised.
- **Water and crossings are placeholder.** Lakes are a translucent disc, bridges
  a grey slab. Walkable and correct, but undressed.
- **Terrain shading is flat vertex colour.** No triplanar detail, no strata, no
  per-biome snow/sand/lava treatment.
- **Combat is coarse** — the flame "cone" is a sphere test at a fixed offset.
- **~800 draw calls / ~1.8M triangles** is higher than it should be. Fine on a
  real GPU; the ~13 ms frame time in the harness is software rasterisation and
  not representative.
- There is no difficulty curve, no boss, no second level type.

## Run it locally

```bash
npm install
npm run dev      # http://localhost:5173
```

`?seed=1234` reproduces a realm. `?quality=low|medium|high|ultra` overrides the
renderer tier.

```bash
npm run build    # production bundle -> dist/  (~309 KB gzipped)
```

## Credits

Built with [Three.js](https://threejs.org/),
[postprocessing](https://github.com/pmndrs/postprocessing),
[simplex-noise](https://github.com/jwagner/simplex-noise.js) and
[Vite](https://vitejs.dev/). No art assets — every mesh, texture and animation in
this repository is generated at runtime in code.

Inspired by the classic *Spyro the Dragon* trilogy. Not affiliated with or
endorsed by Activision or Toys for Bob.

MIT licensed. See [LICENSE](LICENSE).
