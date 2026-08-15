/**
 * Bootstrap, run lifecycle and the frame loop.
 *
 * A "run" is one fully generated realm. Restarting throws the entire world away
 * and builds a new one from a fresh seed — terrain, biomes, layout, props,
 * enemies, collectibles and mission are all downstream of that single number.
 */
import * as THREE from 'three';
import { Engine } from './core/Engine.js';
import { Input } from './core/Input.js';
import { Events } from './core/Events.js';
import { Rng } from './core/Rng.js';
import { World, frame } from './world/World.js';
import { Dragon } from './actors/Dragon.js';
import { Enemies } from './actors/Enemies.js';
import { Controller } from './play/Controller.js';
import { CameraRig } from './play/CameraRig.js';
import { Collectibles } from './play/Collectibles.js';
import { Combat } from './play/Combat.js';
import { Fx } from './fx/Fx.js';
import { Hud } from './ui/Hud.js';
import { Audio } from './audio/Audio.js';
import { clamp, damp } from './core/Rng.js';

const MAX_DT = 1 / 20;

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.engine = new Engine(canvas, pickQuality(), {
      preserveDrawingBuffer: new URLSearchParams(location.search).has('capture'),
    });
    this.input = new Input(canvas);
    this.events = new Events();
    // Hud and Audio are rebuilt per run. They subscribe to the event bus, and
    // the bus is cleared on restart — a long-lived instance would go deaf after
    // the first new realm.
    this.hud = null;
    this.audio = null;
    this.running = false;
    this.time = 0;
    this.paused = false;
    this._raf = null;
    this._lastT = 0;

    window.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('click', () => {
      this.audio?.unlock();
      if (this.running && !this.paused) this.input.requestPointerLock();
    });
    this.input.onPointerLockChange = (locked) => {
      if (!locked && this.running) this.setPaused(true);
    };
  }

  /** Build the shared context every subsystem receives. */
  _makeContext(seed) {
    const ctx = {
      engine: this.engine,
      input: this.input,
      events: this.events,
      audio: null, // assigned by startRun once the per-run instance exists
      hud: null,
      rng: new Rng(seed),
      seed,
      difficulty: 1,
      time: 0,
      dt: 0,
      game: this,
    };
    return ctx;
  }

  async startRun(seed = (Math.random() * 0xffffffff) >>> 0) {
    this.running = false;
    this.disposeRun();

    const ctx = this._makeContext(seed);
    this.ctx = ctx;
    this.seed = seed;

    this.hud = new Hud(ctx);
    ctx.hud = this.hud;
    this.hud.build();
    this.audio = new Audio(ctx);
    ctx.audio = this.audio;

    this.hud.showScreen('loading', { title: 'Dragon’s Reach', sub: 'Generating realm…' });
    this.hud.setLoadingProgress(0, 'Waking the seed');
    await frame();

    // --- world ---
    ctx.world = new World(ctx);
    this.world = ctx.world;
    await ctx.world.build(seed, (t, label) => this.hud.setLoadingProgress(t * 0.75, label));
    this.engine.scene.add(ctx.world.group);

    // --- fx ---
    ctx.fx = new Fx(ctx);
    this.fx = ctx.fx;
    await ctx.fx.build();
    this.engine.scene.add(ctx.fx.group);

    // --- player ---
    this.hud.setLoadingProgress(0.8, 'Hatching the dragon');
    await frame();
    ctx.dragon = new Dragon(ctx);
    this.dragon = ctx.dragon;
    await ctx.dragon.build();
    this.engine.scene.add(ctx.dragon.group);

    this.controller = new Controller(ctx);
    ctx.player = this.controller.player;
    ctx.controller = this.controller;
    this.controller.spawn(ctx.graph.spawn);

    this.cameraRig = new CameraRig(ctx);
    ctx.cameraRig = this.cameraRig;

    // --- actors and pickups ---
    this.hud.setLoadingProgress(0.86, 'Waking the enemies');
    await frame();
    ctx.enemies = new Enemies(ctx);
    this.enemies = ctx.enemies;
    await ctx.enemies.build();
    this.engine.scene.add(ctx.enemies.group);

    this.hud.setLoadingProgress(0.93, 'Scattering treasure');
    await frame();
    ctx.collectibles = new Collectibles(ctx);
    this.collectibles = ctx.collectibles;
    await ctx.collectibles.build();
    this.engine.scene.add(ctx.collectibles.group);

    this.combat = new Combat(ctx);
    ctx.combat = this.combat;
    this.engine.scene.add(this.combat.group);

    this.mission = new Mission(ctx);
    ctx.mission = this.mission;
    this.mission.build();
    this.engine.scene.add(this.mission.group);

    await this.audio.init();
    this.audio.setBiome(ctx.world.terrain.islands[0].biome);

    // --- first frame setup ---
    const startBiome = ctx.world.terrain.islands[0].biome;
    this.engine.applyBiomeLighting(startBiome, true);
    ctx.world.sky.setBiome(startBiome, true);
    this.cameraRig.snapBehindPlayer();
    this.cameraRig.update(1 / 60, ctx);

    this._wireEvents();

    this.hud.setLoadingProgress(1, 'Ready');
    await frame();
    this.hud.showScreen('none');
    this.hud.setEggs(0, ctx.graph.eggTotal);
    this.hud.setGems(0);
    this.hud.setHealth(this.controller.player.health);
    this.hud.setObjective(`${ctx.graph.name} — find ${ctx.graph.eggTotal} dragon eggs`);

    this.time = 0;
    this.running = true;
    this.paused = false;
    this._lastT = performance.now();
    if (!this._raf) this._raf = requestAnimationFrame(this._tick);

    console.info(
      `[run] seed=${seed} realm="${ctx.graph.name}" islands=${ctx.graph.islands.length} eggs=${ctx.graph.eggTotal}`
    );
  }

  _wireEvents() {
    const ctx = this.ctx;
    this.events.on('gem:collect', () => this.hud.setGems(this.collectibles.gemsCollected));
    this.events.on('egg:collect', () => {
      this.hud.setEggs(this.collectibles.eggsCollected, ctx.graph.eggTotal);
    });
    this.events.on('player:hurt', () => this.hud.setHealth(Math.max(0, this.controller.player.health)));
    this.events.on('player:respawn', () => this.hud.setHealth(Math.max(0, this.controller.player.health)));
    this.events.on('player:enterIsland', ({ biome }) => {
      this.engine.applyBiomeLighting(biome);
      ctx.world.sky.setBiome(biome);
      this.audio.setBiome(biome);
      this.hud.toast(biome.name);
    });
    this.events.on('enemy:die', ({ position }) => {
      this.collectibles.spawnGems(position, 1, 3);
    });
    this.events.on('mission:complete', () => {
      this.running = false;
      this.hud.showScreen('win', {
        title: 'Realm Restored',
        sub: `${this.collectibles.eggsCollected} eggs · ${this.collectibles.gemsCollected} gems · press R for a new realm`,
      });
      this.input.exitPointerLock();
    });
  }

  setPaused(v) {
    if (!this.running) return;
    this.paused = v;
    this.hud?.showScreen(v ? 'pause' : 'none', {
      title: 'Paused',
      sub: 'click to resume · R for a new realm',
    });
    if (!v) this.input.requestPointerLock();
  }

  _tick = (now) => {
    this._raf = requestAnimationFrame(this._tick);
    const rawDt = (now - this._lastT) / 1000;
    this._lastT = now;
    const dt = clamp(rawDt, 0.0001, MAX_DT);

    this.input.update(dt);

    if (this.input.pressed('restart')) {
      this.input.endFrame();
      this.startRun();
      return;
    }
    if (this.input.pressed('pause')) this.setPaused(!this.paused);

    if (this.running && !this.paused) {
      this.time += dt;
      const ctx = this.ctx;
      ctx.time = this.time;
      ctx.dt = dt;

      this.controller.update(dt, ctx);
      this.world.update(dt, ctx);
      this.enemies.update(dt, ctx);
      this.combat.update(dt, ctx);
      this.collectibles.update(dt, ctx);
      this.mission.update(dt, ctx);
      this.fx.update(dt, ctx);
      this._driveDragon(dt, ctx);
      this.cameraRig.update(dt, ctx);
      this.audio.update(dt, ctx);
      this.hud.update(dt, ctx);

      this.engine.focusShadows(this.controller.player.position, 58);
    }

    this.engine.render(dt);
    this.input.endFrame();
  };

  /** Map the player state machine onto the dragon's clips. */
  _driveDragon(dt, ctx) {
    const p = ctx.player;
    const d = this.dragon;

    d.group.position.copy(p.position);
    // Smooth the visual yaw toward the physics yaw across the shortest arc, so
    // the model never spins the long way round when yaw wraps at ±π.
    let dy = p.yaw - d.group.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    d.group.rotation.y += dy * (1 - Math.exp(-18 * dt));

    // Bank into glide turns. The model faces +Z, so its right side is -X, and a
    // right-hand turn must drop that wing — which is a POSITIVE roll about Z.
    const targetRoll = p.state === 'glide' ? this.controller.turnInput * 0.55 : 0;
    const targetPitch = p.state === 'glide' ? clamp(-p.velocity.y * 0.03, -0.3, 0.3) : 0;
    d.group.rotation.z = damp(d.group.rotation.z, targetRoll, 5, dt);
    d.group.rotation.x = damp(d.group.rotation.x, targetPitch, 5, dt);

    let clip = 'idle';
    let speed = 1;
    switch (p.state) {
      case 'ground': {
        if (p.speed > 9.5) { clip = 'sprint'; speed = clamp(p.speed / 11.5, 0.8, 1.4); }
        else if (p.speed > 3.2) { clip = 'run'; speed = clamp(p.speed / 8.4, 0.7, 1.35); }
        else if (p.speed > 0.4) { clip = 'walk'; speed = clamp(p.speed / 3.2, 0.6, 1.3); }
        else clip = 'idle';
        break;
      }
      case 'charge': clip = 'charge'; speed = 1.15; break;
      case 'air': clip = p.velocity.y > 1.5 ? 'jump' : 'fall'; break;
      case 'glide': {
        const t = this.controller.turnInput;
        clip = t > 0.35 ? 'glideTurnL' : t < -0.35 ? 'glideTurnR' : 'glide';
        if (this.controller.hoverTime > 0) clip = 'flap';
        break;
      }
      case 'flame': clip = 'flame'; break;
      case 'hurt': clip = 'hurt'; break;
      case 'dead': clip = 'die'; break;
      default: clip = 'idle';
    }
    d.play(clip, { fade: clip === this.dragon.currentName ? 0 : 0.18, speed });

    // Look at the nearest live enemy while grounded — cheap, huge charm win.
    let look = null;
    if (p.state === 'ground' || p.state === 'idle') {
      let best = Infinity;
      for (const e of this.enemies.list) {
        if (!e.alive) continue;
        const dd = e.position.distanceToSquared(p.position);
        if (dd < best && dd < 220) { best = dd; look = e.position; }
      }
    }
    d.headLookAt(look);
    d.update(dt);
  }

  disposeRun() {
    if (!this.ctx) return;
    const s = this.engine.scene;
    for (const obj of [this.world?.group, this.fx?.group, this.dragon?.group, this.enemies?.group, this.collectibles?.group, this.combat?.group, this.mission?.group]) {
      if (obj) s.remove(obj);
    }
    this.mission?.dispose();
    this.collectibles?.dispose();
    this.enemies?.dispose();
    this.dragon?.dispose();
    this.fx?.dispose();
    this.world?.dispose();
    this.audio?.dispose();
    this.hud?.dispose();
    this.audio = null;
    this.hud = null;
    this.events.clear();
    this.ctx = null;
  }
}

/**
 * Mission state: collect the eggs, then the portal opens.
 * Owned by the integrator — subsystems talk to it only through events.
 */
class Mission {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'mission';
    this.complete = false;
    this.portalOpen = false;
  }

  build() {
    const ctx = this.ctx;
    const pos = ctx.graph.portal.pos;
    const biome = ctx.world.terrain.getIsland(ctx.graph.portal.island).biome;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.6, 0.34, 20, 64),
      new THREE.MeshStandardMaterial({
        color: biome.accent,
        emissive: biome.accent,
        emissiveIntensity: 0.5,
        roughness: 0.3,
        metalness: 0.2,
      })
    );
    ring.position.set(pos.x, pos.y + 3.0, pos.z);
    ring.castShadow = true;
    this.ring = ring;
    this.group.add(ring);

    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(2.35, 48),
      new THREE.MeshBasicMaterial({
        color: biome.accent,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    disc.position.copy(ring.position);
    this.disc = disc;
    this.group.add(disc);

    this.light = new THREE.PointLight(biome.accent, 0, 26, 2);
    this.light.position.copy(ring.position);
    this.group.add(this.light);

    ctx.events.on('egg:collect', () => this._check());
    this._check();
  }

  _check() {
    const ctx = this.ctx;
    const have = ctx.collectibles?.eggsCollected ?? 0;
    const need = ctx.graph.eggTotal;
    if (!this.portalOpen && have >= need) {
      this.portalOpen = true;
      ctx.events.emit('portal:ready', { position: this.ring.position.clone() });
      ctx.hud.setObjective('The portal is open — reach it!');
    } else if (!this.portalOpen) {
      ctx.hud.setObjective(`${ctx.graph.name} — ${have}/${need} dragon eggs`);
    }
  }

  update(dt, ctx) {
    const t = ctx.time;
    this.ring.rotation.z = t * 0.5;
    this.ring.rotation.x = Math.PI / 2 + Math.sin(t * 0.4) * 0.08;
    this.disc.quaternion.copy(ctx.engine.camera.quaternion);

    const target = this.portalOpen ? 3.4 : 0.35;
    this.ring.material.emissiveIntensity = damp(this.ring.material.emissiveIntensity, target, 2, dt);
    this.disc.material.opacity = damp(this.disc.material.opacity, this.portalOpen ? 0.42 : 0.1, 2, dt);
    this.light.intensity = damp(this.light.intensity, this.portalOpen ? 22 : 2, 2, dt);

    if (this.portalOpen && !this.complete) {
      if (ctx.player.position.distanceTo(this.ring.position) < 3.2) {
        this.complete = true;
        ctx.events.emit('portal:enter', {});
        ctx.events.emit('mission:complete', {
          stats: {
            eggs: ctx.collectibles.eggsCollected,
            gems: ctx.collectibles.gemsCollected,
            time: ctx.time,
          },
        });
      }
    }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
  }
}

function pickQuality() {
  const params = new URLSearchParams(location.search);
  const q = params.get('quality');
  if (q) return q;
  const px = window.devicePixelRatio || 1;
  const wide = window.innerWidth * px;
  if (wide > 2600) return 'high';
  return 'high';
}

// ------------------------------------------------------------------ boot ----
const canvas = document.getElementById('game');
const game = new Game(canvas);
window.game = game;

const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
game.startRun(seedParam ? Number(seedParam) >>> 0 : undefined).catch((err) => {
  console.error('[boot] failed', err);
  document.body.insertAdjacentHTML(
    'beforeend',
    `<pre style="position:fixed;inset:20px;z-index:99;color:#f88;background:#111;padding:20px;overflow:auto;font:12px monospace">${String(err && err.stack || err)}</pre>`
  );
});
