# Dragon's Reach — module contracts

**Read this fully before writing code. Do not change any signature in this file.**
If you believe a signature is wrong, implement it as specified anyway and note the
objection in your final report. Other agents are compiling against it right now.

## Ground rules

- Three.js `r180`, ES modules, Vite. `import * as THREE from 'three'`.
- Units: **1 unit = 1 metre. Y is up.** The dragon is ~1.15 m at the shoulder,
  2.2 m nose to tail-tip. Gravity is `-26 m/s²` (game-feel, not physical).
- **Determinism is mandatory.** Never call `Math.random()`. Take an `Rng` and use
  `rng.fork('your-tag')` for each independent stream, so adding a rock does not
  shift enemy placement.
- **Own only your files.** Never edit a file outside your assigned list. If you
  need something from another module, call its contract.
- Everything you add to the scene must set `castShadow` / `receiveShadow`
  deliberately, and must be disposed in your `dispose()`.
- No network requests, no external asset URLs, no CDN. Everything is generated in
  code or bundled. The build must work fully offline.
- Prefer `InstancedMesh` for anything appearing more than ~20 times. Budget:
  the whole scene should stay under ~450 draw calls.

## Core services (already written — consume, don't edit)

### `src/core/Rng.js`
```js
new Rng(seed)            // .next() .range(a,b) .int(a,b) .bool(p) .pick(arr)
                         // .weighted(items, weights) .shuffle(arr) .gauss(m,sd)
                         // .disc(r) -> [x,y]  .fork(tag) -> Rng
makeNoise2D(rng) -> (x,y)=>[-1,1]      makeNoise3D(rng) -> (x,y,z)=>[-1,1]
fbm2(noise2, x, y, oct, lac, gain)     ridged2(...)      // same args
clamp(v,a,b)  lerp(a,b,t)  smoothstep(e0,e1,x)  damp(a,b,rate,dt)
```
`damp` is the frame-rate-independent smoothing you should use for **all**
easing. Never write `a += (b-a) * 0.1` in an update loop.

### `src/core/Engine.js`
```js
engine.scene, engine.camera, engine.renderer, engine.composer
engine.sun            // THREE.DirectionalLight, the shadow caster
engine.sunDirection   // THREE.Vector3, normalised, points sun -> origin
engine.quality        // { ssao, shadowMap, bloom, smaa, pixelRatio, softShadow }
engine.qualityName    // 'low' | 'medium' | 'high' | 'ultra'
engine.applyBiomeLighting(biome, immediate)
engine.focusShadows(targetVec3, radius)
```

### `src/core/Input.js`
```js
input.move    // THREE.Vector2, x = strafe, y = forward, length <= 1
input.look    // THREE.Vector2, delta this frame (already scaled)
input.down('jump'|'flame'|'charge'|'pause'|'map'|'restart'|'camReset')
input.pressed(action)   // edge
input.released(action)
input.zoomDelta
```

### `src/world/Biomes.js`
```js
BIOMES, BIOME_IDS, getBiome(id), pickBiomeSequence(rng, n), GEM_TIERS
```
A biome object has `ground{base,mid,peak,cliff,sand}`, `foliage{canopyA,canopyB,
canopyC,trunk,grass,flowerA,flowerB}`, `rock{base,accent}`, `sky{zenith,horizon,
ground,sunTint,cloudLit,cloudShadow}`, `sun{color,intensity,elevation,azimuth}`,
`ambient{sky,ground,intensity}`, `fog{color,density}`, `water{shallow,deep,foam}`,
`accent`, `props{...weights}`, `enemies{...weights}`, `audio{scale,root,tempo,warmth}`.

**Every colour you use must come from the biome palette.** Do not hardcode
colours. That is what makes each run read as one coherent place.

### `src/world/Terrain.js` — the ground query
```js
terrain.sampleGround(x, z) -> null | {
  y,          // world-space ground height
  normal,     // THREE.Vector3, unit
  slope,      // radians from vertical, 0 = flat
  island,     // Island instance
  islandId,
  u,          // 0 at island centre, 1 at the rim
  biome,
}
terrain.islandAt(x, z) -> Island | null
terrain.islands       // Island[]
island.center, island.radius, island.biome, island.biomeId,
island.lake           // null | {x, z, r, depth, y}   (y = water surface)
island.topY, island.bottomY, island.maxOutlineRadius
island.heightAt(x,z), island.normalAt(x,z,out), island.contains(x,z), island.uAt(x,z)
```
`sampleGround` returning `null` means the void. Islands never overlap in XZ.

### `src/world/LevelGraph.js`
```js
graph = { seed, difficulty, name, islands[], links[], eggSites[], enemySites[],
          spawn: Vector3, portal: {island, pos}, eggTotal, bounds, killPlaneY }
island node = { id, center: Vector3, radius, biome, role, pathIndex, plateaus[], hazard }
  role ∈ 'spawn' | 'path' | 'branch' | 'portal'
link = { a, b, type, from: Vector3, to: Vector3, span, rise, updraftAt }
  type ∈ 'bridge' | 'arch' | 'stepstones' | 'updraft'
eggSite = { island, pos: Vector3, guarded, locked, gateId? }
enemySite = { island, pos: Vector3, count, kind, guardsEgg? }
  kind ∈ 'patrol' | 'guard' | 'ambush' | 'nest' | 'gate'
```
`pos.y` is **0 on arrival** — World resolves it against the terrain before
handing the graph to you. By the time your `build()` runs, Y is correct.

## The module interface every subsystem implements

```js
export class Thing {
  constructor(ctx)                 // see GameContext below
  async build(onProgress)          // create geometry; may yield with await frame()
  update(dt, ctx)                  // per frame, dt in seconds, already clamped
  dispose()                        // free ALL gpu resources
  group                            // THREE.Group added to the scene by World
}
```

### GameContext — passed to every constructor and `update`
```js
ctx = {
  engine, input, rng, graph, terrain, world,
  player,        // { position, velocity, forward, state, grounded, ... } — read-only outside Controller
  audio,         // ctx.audio.play(name, {pos, volume, rate})
  fx,            // see Fx below
  hud,           // see Hud below
  events,        // tiny emitter: on(name, fn), off(name, fn), emit(name, payload)
  time,          // seconds since run start
  dt,
}
```

### Events bus — the only cross-module coupling allowed
| event | payload | emitted by |
|---|---|---|
| `gem:collect` | `{value, position, tier}` | Collectibles |
| `egg:collect` | `{index, position}` | Collectibles |
| `egg:unlock`  | `{index}` | Combat |
| `enemy:hit`   | `{enemy, kind, position}` | Combat |
| `enemy:die`   | `{enemy, kind, position}` | Enemies |
| `player:land` | `{position, speed, biome}` | Controller |
| `player:jump` | `{position, double}` | Controller |
| `player:glide`| `{on}` | Controller |
| `player:flame`| `{on, origin, dir}` | Controller |
| `player:charge`|`{on}` | Controller |
| `player:hurt` | `{position, source}` | Controller |
| `player:respawn` | `{position}` | Controller |
| `player:enterIsland` | `{island, biome}` | Controller |
| `portal:ready`| `{position}` | Mission |
| `portal:enter`| `{}` | Mission |
| `mission:complete` | `{stats}` | Mission |

## Per-module contracts

### `src/world/Sky.js` — owner: SKY
```js
new Sky(ctx)
sky.build()
sky.update(dt, ctx)          // must follow the camera
sky.setBiome(biome, immediate)
sky.group
```
Sky dome, sun disc + glow, layered clouds, distant cloud sea below the islands,
stars for the dark biomes. Must sit behind everything (`renderOrder`, `depthWrite:false`).

### `src/world/Props.js` — owner: PROPS
```js
new Props(ctx)
await props.build(onProgress)   // reads terrain.islands + biome.props weights
props.update(dt, ctx)           // wind sway, LOD
props.group
props.blockers                  // Array<{x,z,r,h}> — cylinders the Controller collides against
```
Trees, bushes, rocks, flowers, ruins, crystals, mushrooms, totems. Instanced.
Scatter with Poisson-ish rejection using `terrain.sampleGround`; never place on
slope > 0.6 rad, never below an island's lake surface, never within 6 m of an
eggSite / enemySite / spawn / portal, never at `u > 0.94`.

### `src/world/Water.js` — owner: PROPS
```js
new Water(ctx); water.build(); water.update(dt, ctx); water.group
water.surfaceAt(x, z) -> null | y
```
Lake surfaces for `island.lake`, plus waterfalls off island rims.

### `src/world/Links.js` — owner: PROPS
```js
new Links(ctx); links.build(); links.update(dt, ctx); links.group
links.blockers                 // same shape as props.blockers
links.updrafts                 // Array<{x, z, r, baseY, topY, strength}>
```
Builds the physical crossings for `graph.links`: rope/stone bridges, stone
arches, floating step-stones, and updraft columns (with visible VFX).
**Step-stones and bridges must be walkable**: register them with
`world.addPlatform(...)` (see World below) so the Controller can stand on them.

### `src/actors/Dragon.js` — owner: DRAGON
```js
new Dragon(ctx)
await dragon.build()
dragon.update(dt, ctx)
dragon.group                     // root, positioned by Controller
dragon.setPose(name, weight, opts)   // crossfade toward a clip
dragon.play(name, {loop, fade, speed})
dragon.headLookAt(worldPos | null)
dragon.mouthWorldPosition(out)   // flame origin
dragon.tint(color, amount)       // hurt flashes etc.
```
Required clips, all authored in code as `THREE.AnimationClip`s on a real
`THREE.Skeleton`: `idle`, `idleLook`, `walk`, `run`, `sprint`, `charge`,
`jump`, `fall`, `glide`, `glideTurnL`, `glideTurnR`, `flap`, `land`, `flame`,
`hurt`, `die`, `cheer`, `swim`.
The blend layer must support additive head-look and a breathing layer that
runs under everything.

### `src/actors/Enemies.js` + `src/actors/EnemyAI.js` — owner: ENEMY
```js
new Enemies(ctx)
await enemies.build()
enemies.update(dt, ctx)
enemies.group
enemies.list                     // live enemies
enemies.damageAt(position, radius, kind) -> Enemy[]   // called by Combat
enemy = { kind, position, radius, health, alive, state, group, hitBy(kind) }
```
Archetypes keyed to `biome.enemies`: `gnorc` (melee grunt), `thief` (runs with a
gem, must be charged down), `brute` (armoured — flame only), `flyer` (airborne,
dives), `turret` (stationary projectile). Each needs a rig and clips:
`idle`, `walk`, `alert`, `attack`, `hurt`, `die`, plus archetype extras.

### `src/play/Controller.js` — owner: PLAY
```js
new Controller(ctx)
controller.update(dt, ctx)
controller.player  // {position, velocity, forward, yaw, state, grounded, health, lives}
controller.respawn(pos)
controller.applyKnockback(dirVec3, force)
```
States: `ground`, `air`, `glide`, `hover`, `charge`, `flame`, `hurt`, `swim`,
`dead`. Spyro-accurate feel: run → jump → **second press starts a glide**, glide
loses height slowly and can be cancelled into a dive, charge is a committed
horizontal dash that bounces off walls, flame is a stationary-ish cone.

### `src/play/CameraRig.js` — owner: PLAY
```js
new CameraRig(ctx); cameraRig.update(dt, ctx); cameraRig.snapBehindPlayer()
```
Spring-arm follow camera with terrain/prop collision, speed-based FOV, and a
distinct framing per player state (wider + lower on glide, tight on charge).

### `src/play/Collectibles.js` — owner: PLAY
```js
new Collectibles(ctx); await collectibles.build(); collectibles.update(dt, ctx)
collectibles.group; collectibles.gemsTotal; collectibles.gemsCollected
collectibles.spawnGems(position, value, count)   // enemy death drops
```

### `src/play/Combat.js` — owner: PLAY
```js
new Combat(ctx); combat.update(dt, ctx); combat.group
```
Resolves flame cones and charge hits against `ctx.enemies`, applies damage to
the player, handles i-frames.

### `src/fx/Fx.js` — owner: FX
```js
new Fx(ctx); await fx.build(); fx.update(dt, ctx); fx.group
fx.flameBurst(origin, dir, strength)
fx.impact(position, color, count)
fx.dust(position, normal, amount)
fx.sparkle(position, color)
fx.trail(object3D, color, on)
fx.gemPop(position, color)
fx.updraft(position, radius, height)
fx.screenShake(amount, duration)
```
GPU-instanced particles. One shared pool, no per-emit allocation.

### `src/ui/Hud.js` — owner: UI
```js
new Hud(ctx); hud.build(); hud.update(dt, ctx); hud.dispose()
hud.setGems(n, total); hud.setEggs(n, total); hud.setHealth(n, max); hud.setLives(n)
hud.toast(text, opts); hud.setObjective(text); hud.showScreen(name, data)
  // name ∈ 'none' | 'title' | 'loading' | 'pause' | 'win' | 'lose'
hud.setLoadingProgress(t, label)
hud.compass(targets)   // [{position, icon, color}]
```
DOM-based, `pointer-events: none` except on buttons. Must scale from 1280×720 to
4K. No external fonts.

### `src/audio/Audio.js` — owner: AUDIO
```js
new Audio(ctx); await audio.init(); audio.update(dt, ctx)
audio.play(name, {pos, volume, rate, loop}) -> handle
audio.stop(handle); audio.setBiome(biome); audio.setMusicIntensity(0..1)
audio.unlock()   // call from a user gesture
```
Fully synthesised WebAudio — no sample files. Music follows `biome.audio`.

## World integration (owned by the integrator — call, don't edit)
```js
world.addPlatform({ mesh?, aabb?, y, test(x,z) -> bool })  // extra standable surfaces
world.sampleGround(x, z)   // terrain + platforms, same shape as terrain.sampleGround
world.blockers             // merged prop + link blockers
world.updrafts
```
