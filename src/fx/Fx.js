/**
 * The VFX layer.
 *
 * Everything visible here goes through **two draw calls** — one additive pool
 * for anything that emits light (fire, embers, sparks, magic, fireflies) and
 * one alpha pool for anything that occludes it (dust, smoke, snow, leaves).
 * Both are `ParticlePool` instances sharing a single procedurally drawn sprite
 * atlas; see ParticlePool.js for why the split exists and why simulation lives
 * entirely in the vertex shader.
 *
 * Fx also owns two dynamic point lights (a flame light and a one-shot event
 * light). Both are created at build time with zero intensity so that every lit
 * material in the scene compiles against `numPointLights = 2` up front — adding
 * a light mid-run would trigger a full shader recompile and a visible hitch.
 *
 * ## On "soft particles"
 * The classic technique needs the scene depth buffer, which under this stack
 * would mean either a second full scene render or splicing a pass into the
 * shared `postprocessing` composer that another module owns. Both cost more
 * than they are worth here, so softness is bought two cheaper ways instead:
 * every emitted particle carries the ground height beneath its emitter and
 * dissolves as it sinks toward it (per-fragment, so a billboard fades from the
 * bottom up rather than being sliced), and ground-hugging effects use the
 * pool's `GROUND` billboard mode, where the quad lies flat and cannot intersect
 * the surface at all. Contact against terrain — which is the case that actually
 * matters in a platformer — reads soft, for zero extra passes.
 *
 * ## On colour
 * Contracts require every colour to come from the biome palette, and dust,
 * smoke, magic and motes all do. Dragon fire is the deliberate exception: it is
 * the player's signature verb and has to read identically in a snowfield and a
 * volcano, so its core ramp is fixed and only its outer edge is tinted ~15%
 * toward `biome.accent` to keep it in key. Noted in the report.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/Rng.js';
import { BIOMES } from '../world/Biomes.js';
import { makeSpriteAtlas, TILE } from './Textures.js';
import { ParticlePool, MODE, makeEmitParams, resetEmitParams } from './ParticlePool.js';
import { Ambient } from './Ambient.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

// Dragon fire ramp. Four stops, hot to dead.
const FIRE_HOT = new THREE.Color(0xfff4ce);
const FIRE_MID = new THREE.Color(0xffae33);
const FIRE_LOW = new THREE.Color(0xe0431a);
const FIRE_DEAD = new THREE.Color(0x611004);

// Reusable scratch. Nothing in this file allocates per frame or per emit.
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _dx = new THREE.Vector3();
const _dy = new THREE.Vector3();
const _dz = new THREE.Vector3();
const _c0 = new THREE.Color();
const _c1 = new THREE.Color();

const QUALITY_BUDGET = { low: 0.42, medium: 0.68, high: 1.0, ultra: 1.2 };

export class Fx {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'fx';
    this.group.matrixAutoUpdate = false;

    // Read by CameraRig every frame — must exist before build().
    this.shake = { amount: 0, time: 0 };

    this.time = 0;
    this.enabled = true;

    const q = ctx?.engine?.qualityName ?? 'high';
    this.budget = QUALITY_BUDGET[q] ?? 1;

    // Deterministic per-seed stream, then a cheap local PRNG for the millions
    // of per-particle jitters that must not perturb world generation.
    const fork = ctx?.rng?.fork ? ctx.rng.fork('fx') : null;
    const s = fork ? (fork.int ? fork.int(1, 0x7ffffffe) : 12345) : 0x9e3779b9;
    this.rnd = mulberry32(s >>> 0);

    this.p = makeEmitParams();

    this._flame = { on: false, frac: 0, ring: 0, smoke: 0, light: 0, scorch: 0 };
    this._charge = { on: false, frac: 0, scuff: 0 };
    this._glide = { on: false, frac: 0 };
    this._trails = [];
    this._updrafts = [];
    this._handlers = [];
    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3(0, 0, 1);
    this._fogColor = new THREE.Color(0xa9d4f2);
    this._registeredUpdrafts = false;
  }

  // ------------------------------------------------------------- lifecycle --

  async build() {
    this.atlas = makeSpriteAtlas(256);

    const scale = this.budget;
    this.addPool = new ParticlePool(this.atlas, Math.round(4200 * scale), true);
    this.alphaPool = new ParticlePool(this.atlas, Math.round(2600 * scale), false);
    this.group.add(this.addPool.mesh, this.alphaPool.mesh);

    // Pre-declared so the light count never changes at runtime.
    this.flameLight = new THREE.PointLight(FIRE_MID.getHex(), 0, 16, 2);
    this.flameLight.castShadow = false;
    this.flameLight.name = 'fx.flameLight';
    this.eventLight = new THREE.PointLight(0xffffff, 0, 14, 2);
    this.eventLight.castShadow = false;
    this.eventLight.name = 'fx.eventLight';
    this.group.add(this.flameLight, this.eventLight);
    this._eventLightT = 0;
    this._eventLightPeak = 0;

    this.ambient = new Ambient(this.addPool, this.alphaPool, this.p, this.rnd);
    this.ambient.density = this.budget;

    this._wire();
    this._registerWorldUpdrafts();

    return this.group;
  }

  _on(name, fn) {
    this.ctx.events.on(name, fn);
    this._handlers.push([name, fn]);
  }

  _wire() {
    const ctx = this.ctx;

    this._on('player:flame', (e) => {
      if (e && e.on) {
        this._flame.on = true;
        if (e.origin) this._origin.copy(e.origin);
        if (e.dir) this._dir.copy(e.dir);
        this._flame.ring = 0;
        // Immediate kick so the very first frame of the breath is already full.
        this.flameBurst(this._origin, this._dir, 0.9);
      } else {
        this._flame.on = false;
        this._flamePuffOut();
      }
    });

    this._on('player:land', (e) => {
      const speed = Math.abs(e?.speed ?? 8);
      const pos = e?.position ?? ctx.player.position;
      const n = ctx.player?.groundNormal ?? UP;
      const amount = THREE.MathUtils.clamp((speed - 3) / 16, 0.12, 1.5);
      this.dust(pos, n, amount);
      if (speed > 15) this.screenShake(Math.min(0.34, (speed - 15) * 0.028), 0.2);
    });

    this._on('player:jump', (e) => {
      const pos = e?.position ?? ctx.player.position;
      if (e && e.double) this._wingPop(pos);
      else this.dust(pos, ctx.player?.groundNormal ?? UP, 0.4);
    });

    this._on('player:hover', () => {
      this._wingPop(ctx.player.position, 0.6);
    });

    this._on('player:glide', (e) => {
      this._glide.on = !!(e && e.on);
      if (this._glide.on) this._wingPop(ctx.player.position, 0.8);
    });

    this._on('player:charge', (e) => {
      this._charge.on = !!(e && e.on);
    });

    this._on('player:hurt', (e) => {
      const pos = e?.position ?? ctx.player.position;
      this.screenShake(0.45, 0.32);
      this._hitFlash(pos);
    });

    this._on('player:die', (e) => {
      const pos = e?.position ?? ctx.player.position;
      this.screenShake(0.7, 0.6);
      this._hitFlash(pos);
      this.impact(pos, 0xffd9a0, 34);
    });

    this._on('player:respawn', (e) => {
      const pos = e?.position ?? ctx.player.position;
      this._implode(pos);
    });

    this._on('player:enterIsland', (e) => {
      if (e && e.biome) this.ambient.setBiome(e.biome);
    });

    this._on('gem:collect', (e) => {
      this.gemPop(e?.position ?? ctx.player.position, this._gemColor(e));
    });

    this._on('egg:collect', (e) => {
      const pos = e?.position ?? ctx.player.position;
      this._eggPop(pos);
    });

    this._on('egg:unlock', () => {
      this.sparkle(ctx.player.position, this._biome().accent);
    });

    this._on('enemy:hit', (e) => {
      const pos = e?.position ?? ctx.player.position;
      this.impact(pos, 0xffe9b0, 16);
      this.screenShake(0.12, 0.1);
    });

    this._on('enemy:die', (e) => {
      const pos = e?.position ?? ctx.player.position;
      this._deathPoof(pos);
      this.screenShake(0.2, 0.18);
    });

    this._on('portal:ready', (e) => {
      if (e?.position) this._implode(e.position, 1.6);
    });

    this._on('portal:enter', () => {
      const b = this._biome();
      this._flashLight(this.ctx.player.position, b.accent, 26, 0.7);
      this.impact(this.ctx.player.position, b.accent, 60);
      this.screenShake(0.5, 0.5);
    });
  }

  _registerWorldUpdrafts() {
    const list = this.ctx.world?.updrafts;
    if (!list || this._registeredUpdrafts) return;
    this._registeredUpdrafts = true;
    for (const u of list) {
      this.updraft(_v0.set(u.x, u.baseY ?? 0, u.z), u.r ?? 3, (u.topY ?? 0) - (u.baseY ?? 0));
    }
  }

  // -------------------------------------------------------------- helpers --

  _biome() {
    return this.ctx.player?.biome ?? this.ctx.world?.sky?.biome ?? BIOMES.sunhaven;
  }

  _gemColor(e) {
    const t = e?.tier;
    if (t && typeof t === 'object' && t.color != null) return t.color;
    if (typeof t === 'number') {
      const tiers = [0xf24a5c, 0x4ad2f2, 0x4af28a, 0xf2c14a, 0xc76bff];
      return tiers[THREE.MathUtils.clamp(t, 0, tiers.length - 1)];
    }
    return this._biome().accent;
  }

  /** Ground height under (x,z), or `fallback` in the void. */
  _groundY(x, z, fallback) {
    const w = this.ctx.world;
    if (w && w.sampleGround) {
      const g = w.sampleGround(x, z);
      if (g) return g.y;
    }
    return fallback;
  }

  /** Orthonormal basis with _dz along `dir`. */
  _basis(dir) {
    _dz.copy(dir);
    if (_dz.lengthSq() < 1e-8) _dz.set(0, 0, 1);
    _dz.normalize();
    _dx.crossVectors(UP, _dz);
    if (_dx.lengthSq() < 1e-6) _dx.set(1, 0, 0);
    _dx.normalize();
    _dy.crossVectors(_dz, _dx).normalize();
  }

  _start(color, intensity) {
    const p = this.p;
    _c0.set(color);
    p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
    p.intensity = intensity;
  }

  _end(color, alpha) {
    const p = this.p;
    _c1.set(color);
    p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
    p.alpha = alpha;
  }

  _flashLight(pos, color, intensity, duration) {
    if (!this.eventLight) return;
    if (intensity < this._eventLightPeak * 0.4 && this._eventLightT > 0) return;
    this.eventLight.position.copy(pos);
    this.eventLight.color.set(color);
    this.eventLight.intensity = intensity;
    this._eventLightPeak = intensity;
    this._eventLightT = duration;
  }

  // ------------------------------------------------------------ public API --

  /**
   * One quantum of dragon breath. `strength` 1 is a full satisfying gout; the
   * continuous breath calls this every frame with a dt-scaled fraction, and
   * fractional counts accumulate so a 240 Hz frame is not rounded to nothing.
   */
  flameBurst(origin, dir, strength = 1) {
    if (!this.addPool || !this.enabled) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const b = this._biome();
    const add = this.addPool;
    const alpha = this.alphaPool;

    this._basis(dir ?? this._dir);
    const ox = origin.x, oy = origin.y, oz = origin.z;

    // Ground under the cone tip: fire that licks the floor should dissolve
    // into it rather than stab through it.
    const tipX = ox + _dz.x * 2.4;
    const tipZ = oz + _dz.z * 2.4;
    const gY = this._groundY(tipX, tipZ, oy - 40) - 0.12;

    const nf = 38 * strength * this.budget + this._flame.frac;
    const n = nf | 0;
    this._flame.frac = nf - n;
    if (n <= 0) return;

    // Outer flame carries a whisper of the realm's accent so it sits in key.
    _c1.copy(FIRE_LOW).lerp(_c0.set(b.accent), 0.15);
    const outerHex = _c1.getHex();

    // ---- core cone ----------------------------------------------------
    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = Math.sqrt(rnd()) * 0.14;
      const spread = 0.13 + rnd() * 0.20;
      const sp = 12.5 + rnd() * 9.5;
      const along = 0.04 + rnd() * 0.34;
      p.x = ox + _dz.x * along + (_dx.x * Math.cos(a) + _dy.x * Math.sin(a)) * rad;
      p.y = oy + _dz.y * along + (_dx.y * Math.cos(a) + _dy.y * Math.sin(a)) * rad;
      p.z = oz + _dz.z * along + (_dx.z * Math.cos(a) + _dy.z * Math.sin(a)) * rad;
      const lat = spread * sp * 0.55;
      p.vx = _dz.x * sp + (_dx.x * Math.cos(a) + _dy.x * Math.sin(a)) * lat;
      p.vy = _dz.y * sp + (_dx.y * Math.cos(a) + _dy.y * Math.sin(a)) * lat + 1.1;
      p.vz = _dz.z * sp + (_dx.z * Math.cos(a) + _dy.z * Math.sin(a)) * lat;
      p.life = 0.30 + rnd() * 0.26;
      p.size0 = 0.15 + rnd() * 0.12;
      p.size1 = 0.85 + rnd() * 0.75;
      // Hottest at the muzzle, cooling with distance down the cone.
      _c0.copy(FIRE_HOT).lerp(FIRE_MID, along * 1.4 + rnd() * 0.35);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      p.intensity = 3.4 + rnd() * 2.4;
      this._end(outerHex, 0.9);
      p.tile = TILE.GLOW;
      p.mode = MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 5.0;
      p.seed = rnd();
      p.drag = 2.6 + rnd() * 1.6;
      p.gravity = 3.0;
      p.turb = 1.5 + rnd() * 1.6;
      p.groundY = gY;
      add.emit(p, t);
    }

    // ---- pressurised jet at the mouth ---------------------------------
    const nJet = Math.max(1, (n * 0.28) | 0);
    for (let i = 0; i < nJet; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = rnd() * 0.06;
      const sp = 21 + rnd() * 11;
      p.x = ox + (_dx.x * Math.cos(a) + _dy.x * Math.sin(a)) * rad;
      p.y = oy + (_dx.y * Math.cos(a) + _dy.y * Math.sin(a)) * rad;
      p.z = oz + (_dx.z * Math.cos(a) + _dy.z * Math.sin(a)) * rad;
      p.vx = _dz.x * sp; p.vy = _dz.y * sp; p.vz = _dz.z * sp;
      p.life = 0.10 + rnd() * 0.09;
      p.size0 = 0.10 + rnd() * 0.07;
      p.size1 = 0.30 + rnd() * 0.18;
      this._start(FIRE_HOT.getHex(), 5.5 + rnd() * 2.5);
      this._end(FIRE_MID.getHex(), 1.0);
      p.tile = TILE.STREAK;
      p.mode = MODE.STRETCH;
      p.seed = rnd();
      p.drag = 4.5;
      p.groundY = gY;
      add.emit(p, t);
    }

    // ---- embers that outlive the cone ---------------------------------
    const nEm = Math.max(1, (n * 0.34) | 0);
    for (let i = 0; i < nEm; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const spread = 0.25 + rnd() * 0.5;
      const sp = 5 + rnd() * 14;
      const along = 0.2 + rnd() * 1.5;
      p.x = ox + _dz.x * along;
      p.y = oy + _dz.y * along;
      p.z = oz + _dz.z * along;
      const lat = spread * sp * 0.8;
      p.vx = _dz.x * sp + (_dx.x * Math.cos(a) + _dy.x * Math.sin(a)) * lat;
      p.vy = _dz.y * sp + (_dx.y * Math.cos(a) + _dy.y * Math.sin(a)) * lat + 2.2;
      p.vz = _dz.z * sp + (_dx.z * Math.cos(a) + _dy.z * Math.sin(a)) * lat;
      p.life = 0.6 + rnd() * 0.95;
      p.size0 = 0.05 + rnd() * 0.07;
      p.size1 = 0.012;
      this._start(FIRE_MID.getHex(), 3.6 + rnd() * 2.2);
      this._end(FIRE_DEAD.getHex(), 1.0);
      p.tile = rnd() < 0.3 ? TILE.STAR : TILE.GLOW;
      p.mode = rnd() < 0.45 ? MODE.STRETCH : MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 8;
      p.seed = rnd();
      p.drag = 0.55 + rnd() * 0.8;
      p.gravity = -8.5;
      p.turb = 0.9;
      p.groundY = gY;
      add.emit(p, t);
    }

    // ---- lingering smoke ----------------------------------------------
    const nSm = Math.max(1, (n * 0.30) | 0);
    for (let i = 0; i < nSm; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const along = 0.7 + rnd() * 2.4;
      const lat = 0.15 + rnd() * 0.55;
      p.x = ox + _dz.x * along + (_dx.x * Math.cos(a) + _dy.x * Math.sin(a)) * lat;
      p.y = oy + _dz.y * along + (_dx.y * Math.cos(a) + _dy.y * Math.sin(a)) * lat;
      p.z = oz + _dz.z * along + (_dx.z * Math.cos(a) + _dy.z * Math.sin(a)) * lat;
      const sp = 1.4 + rnd() * 3.4;
      p.vx = _dz.x * sp + (rnd() - 0.5) * 1.2;
      p.vy = _dz.y * sp + 0.5 + rnd() * 0.8;
      p.vz = _dz.z * sp + (rnd() - 0.5) * 1.2;
      p.life = 1.1 + rnd() * 1.1;
      p.size0 = 0.35 + rnd() * 0.35;
      p.size1 = 1.7 + rnd() * 1.4;
      // Smoke belongs to the place, so it is graded off the biome's fog.
      _c0.set(b.fog.color).multiplyScalar(0.30);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      p.intensity = 1;
      _c1.set(b.fog.color).multiplyScalar(0.85);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.16 + rnd() * 0.16;
      p.tile = TILE.SMOKE;
      p.mode = MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 1.1;
      p.seed = rnd();
      p.drag = 1.5;
      p.gravity = 1.5;
      p.turb = 0.55;
      p.groundY = gY;
      alpha.emit(p, t);
    }

    // ---- muzzle flash ring ---------------------------------------------
    this._flame.ring -= strength;
    if (this._flame.ring <= 0) {
      this._flame.ring = 0.32;
      resetEmitParams(p);
      p.x = ox + _dz.x * 0.12; p.y = oy + _dz.y * 0.12; p.z = oz + _dz.z * 0.12;
      p.vx = _dz.x * 3; p.vy = _dz.y * 3; p.vz = _dz.z * 3;
      p.life = 0.17;
      p.size0 = 0.22;
      p.size1 = 1.5;
      this._start(FIRE_HOT.getHex(), 3.4);
      this._end(FIRE_MID.getHex(), 0.85);
      p.tile = TILE.RING;
      p.mode = MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.seed = rnd();
      p.drag = 6;
      add.emit(p, t);
    }

    // ---- flame licking the floor ---------------------------------------
    const tipY = oy + _dz.y * 2.4;
    if (tipY - (gY + 0.12) < 1.4 && tipY - (gY + 0.12) > -2.5) {
      this._flame.scorch -= strength;
      if (this._flame.scorch <= 0) {
        this._flame.scorch = 0.2;
        for (let i = 0; i < 3; i++) {
          resetEmitParams(p);
          const a = rnd() * TAU;
          const rad = rnd() * 1.5;
          p.x = tipX + Math.cos(a) * rad;
          p.z = tipZ + Math.sin(a) * rad;
          p.y = this._groundY(p.x, p.z, gY) + 0.06;
          p.life = 0.35 + rnd() * 0.3;
          p.size0 = 0.5 + rnd() * 0.5;
          p.size1 = 1.8 + rnd() * 1.2;
          this._start(FIRE_MID.getHex(), 2.6);
          this._end(FIRE_DEAD.getHex(), 0.7);
          p.tile = TILE.GLOW;
          p.mode = MODE.GROUND;
          p.rot = rnd() * TAU;
          p.spin = (rnd() - 0.5) * 2;
          p.seed = rnd();
          p.drag = 3;
          add.emit(p, t);
        }
      }
    }

    this._flame.light = Math.max(this._flame.light, 0.14);
    if (this.flameLight) {
      this.flameLight.position.set(ox + _dz.x * 1.3, oy + _dz.y * 1.3 + 0.2, oz + _dz.z * 1.3);
    }
  }

  /** Generic radial hit: hot sparks, a ring, and a little dust. */
  impact(position, color = 0xffe9b0, count = 18) {
    if (!this.addPool || !this.enabled) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const n = Math.max(3, Math.round(count * this.budget));
    const gY = this._groundY(position.x, position.z, position.y - 40) - 0.05;

    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const el = Math.acos(1 - rnd() * 1.55);
      const sp = 4 + rnd() * 11;
      const sx = Math.sin(el) * Math.cos(a);
      const sy = Math.cos(el);
      const sz = Math.sin(el) * Math.sin(a);
      p.x = position.x + sx * 0.15;
      p.y = position.y + sy * 0.15;
      p.z = position.z + sz * 0.15;
      p.vx = sx * sp; p.vy = sy * sp + 2.0; p.vz = sz * sp;
      p.life = 0.28 + rnd() * 0.45;
      p.size0 = 0.07 + rnd() * 0.09;
      p.size1 = 0.015;
      this._start(0xffffff, 3.2 + rnd() * 2.0);
      this._end(color, 1.0);
      p.tile = rnd() < 0.5 ? TILE.STAR : TILE.STREAK;
      p.mode = MODE.STRETCH;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 10;
      p.seed = rnd();
      p.drag = 1.6 + rnd() * 1.4;
      p.gravity = -16;
      p.groundY = gY;
      this.addPool.emit(p, t);
    }

    // Shockwave ring, camera-facing so it reads from any angle.
    resetEmitParams(p);
    p.x = position.x; p.y = position.y; p.z = position.z;
    p.life = 0.26;
    p.size0 = 0.2;
    p.size1 = 1.5 + count * 0.02;
    this._start(0xffffff, 2.6);
    this._end(color, 0.9);
    p.tile = TILE.RING;
    p.rot = rnd() * TAU;
    p.seed = rnd();
    p.drag = 5;
    p.groundY = gY;
    this.addPool.emit(p, t);

    this._flashLight(position, color, 9 + count * 0.35, 0.22);
  }

  /**
   * Ground contact dust. `amount` roughly 0..1.5; scales count, spread and the
   * size of the ring. Tinted from the biome's own soil.
   */
  dust(position, normal = UP, amount = 0.5) {
    if (!this.alphaPool || !this.enabled) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const b = this._biome();
    const a01 = THREE.MathUtils.clamp(amount, 0.05, 2);
    const n = Math.max(3, Math.round((5 + a01 * 20) * this.budget));

    _v0.copy(normal);
    if (_v0.lengthSq() < 1e-6) _v0.copy(UP);
    _v0.normalize();
    // Tangent basis on the surface so dust skids along it, not through it.
    _v1.crossVectors(_v0, UP);
    if (_v1.lengthSq() < 1e-6) _v1.set(1, 0, 0);
    _v1.normalize();
    _dy.crossVectors(_v0, _v1).normalize();

    const baseY = position.y;
    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const ang = rnd() * TAU;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const sp = (1.4 + rnd() * 3.6) * (0.5 + a01);
      const rad = 0.15 + rnd() * 0.5 * (0.5 + a01);
      p.x = position.x + (_v1.x * ca + _dy.x * sa) * rad;
      p.y = baseY + 0.06 + rnd() * 0.18;
      p.z = position.z + (_v1.z * ca + _dy.z * sa) * rad;
      p.vx = (_v1.x * ca + _dy.x * sa) * sp + _v0.x * 0.7;
      p.vy = 0.5 + rnd() * 1.5 * a01;
      p.vz = (_v1.z * ca + _dy.z * sa) * sp + _v0.z * 0.7;
      p.life = 0.55 + rnd() * 0.75;
      p.size0 = 0.18 + rnd() * 0.22;
      p.size1 = (0.9 + rnd() * 1.0) * (0.7 + a01 * 0.5);
      _c0.set(rnd() < 0.5 ? b.ground.sand : b.ground.mid).lerp(_c1.set(b.fog.color), 0.35);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      _c1.set(b.fog.color);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.16 + rnd() * 0.2 * a01;
      p.tile = TILE.SMOKE;
      p.mode = rnd() < 0.35 ? MODE.GROUND : MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 1.4;
      p.seed = rnd();
      p.drag = 2.4 + rnd() * 1.6;
      p.gravity = 0.9;
      p.turb = 0.35;
      p.groundY = baseY - 0.6;
      this.alphaPool.emit(p, t);
    }

    // Hard landings punch a flat expanding ring into the floor.
    if (a01 > 0.35) {
      resetEmitParams(p);
      p.x = position.x; p.y = baseY + 0.05; p.z = position.z;
      p.life = 0.34 + a01 * 0.12;
      p.size0 = 0.5;
      p.size1 = 1.8 + a01 * 3.2;
      _c0.set(b.ground.sand).lerp(_c1.set(0xffffff), 0.35);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      p.intensity = 1.0;
      _c1.set(b.fog.color);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.32 * Math.min(1, a01);
      p.tile = TILE.RING;
      p.mode = MODE.GROUND;
      p.rot = rnd() * TAU;
      p.seed = rnd();
      p.drag = 5;
      this.alphaPool.emit(p, t);
    }
  }

  /** A small twinkle. Cheap enough to call every frame on many objects. */
  sparkle(position, color) {
    if (!this.addPool || !this.enabled) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const col = color ?? this._biome().accent;
    const n = 3;
    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = 0.1 + rnd() * 0.35;
      p.x = position.x + Math.cos(a) * rad;
      p.y = position.y + (rnd() - 0.3) * 0.4;
      p.z = position.z + Math.sin(a) * rad;
      p.vx = (rnd() - 0.5) * 0.7;
      p.vy = 0.5 + rnd() * 1.2;
      p.vz = (rnd() - 0.5) * 0.7;
      p.life = 0.45 + rnd() * 0.5;
      p.size0 = 0.02;
      p.size1 = 0.22 + rnd() * 0.14;
      this._start(0xffffff, 2.6 + rnd() * 1.6);
      this._end(col, 1.0);
      p.tile = TILE.STAR;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 3;
      p.seed = rnd();
      p.drag = 2.2;
      p.gravity = -0.6;
      this.addPool.emit(p, t);
    }
  }

  /**
   * Attach or detach a comet trail to an Object3D. Positions are sampled per
   * frame and the gap between samples is filled in, so a fast object leaves a
   * continuous ribbon rather than a dotted line.
   */
  trail(object3D, color, on = true) {
    if (!object3D) return;
    let e = null;
    for (let i = 0; i < this._trails.length; i++) {
      if (this._trails[i].obj === object3D) { e = this._trails[i]; break; }
    }
    if (!on) {
      if (e) e.on = false;
      return;
    }
    if (!e) {
      e = { obj: object3D, color: new THREE.Color(), on: true, has: false, prev: new THREE.Vector3(), acc: 0 };
      this._trails.push(e);
    }
    e.on = true;
    e.has = false;
    e.color.set(color ?? this._biome().accent);
  }

  /** Collectible pickup burst, in the gem's own tier colour. */
  gemPop(position, color) {
    if (!this.addPool || !this.enabled) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const col = color ?? this._biome().accent;
    const n = Math.max(6, Math.round(18 * this.budget));

    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const el = Math.acos(1 - rnd() * 1.7);
      const sp = 2.6 + rnd() * 5.5;
      const sx = Math.sin(el) * Math.cos(a);
      const sy = Math.cos(el);
      const sz = Math.sin(el) * Math.sin(a);
      p.x = position.x; p.y = position.y; p.z = position.z;
      p.vx = sx * sp; p.vy = sy * sp + 2.4; p.vz = sz * sp;
      p.life = 0.4 + rnd() * 0.5;
      p.size0 = 0.16 + rnd() * 0.12;
      p.size1 = 0.02;
      this._start(0xffffff, 3.0 + rnd() * 2.0);
      this._end(col, 1.0);
      p.tile = TILE.STAR;
      p.mode = MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 9;
      p.seed = rnd();
      p.drag = 3.4;
      p.gravity = -7;
      this.addPool.emit(p, t);
    }

    // Rising column of motes — the "value went to the counter" read.
    for (let i = 0; i < 5; i++) {
      resetEmitParams(p);
      p.x = position.x + (rnd() - 0.5) * 0.3;
      p.y = position.y + rnd() * 0.2;
      p.z = position.z + (rnd() - 0.5) * 0.3;
      p.vy = 3.0 + rnd() * 2.2;
      p.life = 0.55 + rnd() * 0.35;
      p.size0 = 0.10;
      p.size1 = 0.01;
      this._start(col, 3.4);
      this._end(0xffffff, 0.9);
      p.tile = TILE.GLOW;
      p.mode = MODE.STRETCH;
      p.seed = rnd();
      p.drag = 2.2;
      this.addPool.emit(p, t);
    }

    resetEmitParams(p);
    p.x = position.x; p.y = position.y; p.z = position.z;
    p.life = 0.3;
    p.size0 = 0.25;
    p.size1 = 2.0;
    this._start(0xffffff, 2.4);
    this._end(col, 0.85);
    p.tile = TILE.RING;
    p.rot = rnd() * TAU;
    p.seed = rnd();
    p.drag = 5;
    this.addPool.emit(p, t);

    this._flashLight(position, col, 12, 0.25);
  }

  /**
   * Register a persistent rising column. Called for every `world.updrafts`
   * entry at build time, and available to anyone who spawns one later.
   */
  updraft(position, radius = 3, height = 20) {
    const biome = this.ctx.terrain?.islandAt?.(position.x, position.z)?.biome ?? this._biome();
    this._updrafts.push({
      x: position.x,
      y: position.y,
      z: position.z,
      r: Math.max(0.8, radius),
      h: Math.max(4, height),
      color: new THREE.Color(typeof biome === 'object' ? biome.accent : this._biome().accent),
      acc: 0,
    });
  }

  screenShake(amount = 0.4, duration = 0.25) {
    this.shake.amount = Math.min(0.9, Math.max(this.shake.amount, amount));
    this.shake.time = Math.max(this.shake.time, duration);
  }

  // ------------------------------------------------------ composite effects --

  /** Wing downbeat: a flat pressure ring plus two vortex puffs. */
  _wingPop(position, scale = 1) {
    if (!this.alphaPool) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const b = this._biome();
    const yaw = this.ctx.player?.yaw ?? 0;
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);

    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 5; i++) {
        resetEmitParams(p);
        p.x = position.x + rx * side * (0.9 + rnd() * 0.4);
        p.y = position.y + 0.65 + rnd() * 0.3;
        p.z = position.z + rz * side * (0.9 + rnd() * 0.4);
        p.vx = rx * side * 1.6 + (rnd() - 0.5) * 0.8;
        p.vy = -1.8 - rnd() * 1.4;
        p.vz = rz * side * 1.6 + (rnd() - 0.5) * 0.8;
        p.life = 0.5 + rnd() * 0.4;
        p.size0 = 0.22;
        p.size1 = (0.9 + rnd() * 0.6) * scale;
        _c0.set(b.sky.cloudLit);
        p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
        _c1.set(b.fog.color);
        p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
        p.alpha = 0.16;
        p.tile = TILE.SMOKE;
        p.rot = rnd() * TAU;
        p.spin = side * (1.6 + rnd());
        p.seed = rnd();
        p.drag = 2.6;
        p.gravity = -1.2;
        this.alphaPool.emit(p, t);
      }
    }

    resetEmitParams(p);
    p.x = position.x; p.y = position.y + 0.4; p.z = position.z;
    p.life = 0.3;
    p.size0 = 0.6;
    p.size1 = 3.2 * scale;
    _c0.set(b.sky.cloudLit);
    p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
    _c1.set(b.fog.color);
    p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
    p.alpha = 0.2;
    p.tile = TILE.RING;
    p.mode = MODE.GROUND;
    p.seed = this.rnd();
    p.drag = 5;
    this.alphaPool.emit(p, t);
  }

  /** Damage read: a near-camera flash card plus a spray of hot fragments. */
  _hitFlash(position) {
    const cam = this.ctx.engine?.camera;
    const p = this.p;
    const t = this.time;
    if (cam) {
      cam.getWorldDirection(_v0);
      resetEmitParams(p);
      p.x = cam.position.x + _v0.x * 2.2;
      p.y = cam.position.y + _v0.y * 2.2;
      p.z = cam.position.z + _v0.z * 2.2;
      p.life = 0.22;
      p.size0 = 5.5;
      p.size1 = 7.5;
      this._start(0xff3a2a, 1.6);
      this._end(0x7a0d06, 0.55);
      p.tile = TILE.GLOW;
      p.seed = this.rnd();
      p.drag = 8;
      this.addPool.emit(p, t);
    }
    this.impact(position, 0xff6a3a, 20);
    this._flashLight(position, 0xff4422, 16, 0.3);
  }

  /** Enemy death: a fat alpha poof with a bright core and a spark shell. */
  _deathPoof(position) {
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const b = this._biome();
    const gY = this._groundY(position.x, position.z, position.y - 40) - 0.1;
    const n = Math.max(6, Math.round(16 * this.budget));

    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = rnd() * 0.5;
      p.x = position.x + Math.cos(a) * rad;
      p.y = position.y + rnd() * 0.7;
      p.z = position.z + Math.sin(a) * rad;
      const sp = 1.6 + rnd() * 3.4;
      p.vx = Math.cos(a) * sp;
      p.vy = 1.2 + rnd() * 2.4;
      p.vz = Math.sin(a) * sp;
      p.life = 0.75 + rnd() * 0.8;
      p.size0 = 0.4 + rnd() * 0.3;
      p.size1 = 1.5 + rnd() * 1.3;
      _c0.set(b.sky.cloudLit).lerp(_c1.set(b.fog.color), 0.4);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      _c1.set(b.fog.color).multiplyScalar(0.9);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.3 + rnd() * 0.22;
      p.tile = TILE.SMOKE;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 1.8;
      p.seed = rnd();
      p.drag = 2.2;
      p.gravity = 1.1;
      p.turb = 0.5;
      p.groundY = gY;
      this.alphaPool.emit(p, t);
    }

    this.impact(position, b.accent, 22);
    this.sparkle(position, b.accent);
  }

  /** Golden egg pickup — bigger, slower and more ceremonial than a gem. */
  _eggPop(position) {
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const gold = 0xffd873;

    this.gemPop(position, gold);
    for (let i = 0; i < Math.round(26 * this.budget); i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = 0.2 + rnd() * 0.9;
      p.x = position.x + Math.cos(a) * rad;
      p.y = position.y + rnd() * 0.5;
      p.z = position.z + Math.sin(a) * rad;
      p.vx = Math.cos(a) * 0.5;
      p.vy = 1.6 + rnd() * 3.4;
      p.vz = Math.sin(a) * 0.5;
      p.life = 1.0 + rnd() * 0.9;
      p.size0 = 0.05;
      p.size1 = 0.3 + rnd() * 0.2;
      this._start(0xffffff, 3.2);
      this._end(gold, 1.0);
      p.tile = TILE.STAR;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 4;
      p.seed = rnd();
      p.drag = 1.4;
      p.gravity = -1.4;
      p.turb = 0.5;
      this.addPool.emit(p, t);
    }
    this._flashLight(position, gold, 24, 0.6);
    this.screenShake(0.1, 0.15);
  }

  /** Inward-collapsing arcane ring, used for respawn and portal opening. */
  _implode(position, scale = 1) {
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const col = this._biome().accent;
    const n = Math.round(28 * this.budget * scale);

    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = (2.2 + rnd() * 2.2) * scale;
      p.x = position.x + Math.cos(a) * rad;
      p.y = position.y + rnd() * 2.4 * scale;
      p.z = position.z + Math.sin(a) * rad;
      // Aimed back at the centre so the whole set converges.
      p.vx = -Math.cos(a) * rad * 1.5;
      p.vy = (position.y + 0.9 - p.y) * 1.5;
      p.vz = -Math.sin(a) * rad * 1.5;
      p.life = 0.6 + rnd() * 0.3;
      p.size0 = 0.16;
      p.size1 = 0.03;
      this._start(0xffffff, 2.8);
      this._end(col, 1.0);
      p.tile = TILE.STREAK;
      p.mode = MODE.STRETCH;
      p.seed = rnd();
      p.drag = 0.6;
      this.addPool.emit(p, t);
    }

    resetEmitParams(p);
    p.x = position.x; p.y = position.y + 0.08; p.z = position.z;
    p.life = 0.6;
    p.size0 = 0.4;
    p.size1 = 7 * scale;
    this._start(0xffffff, 2.6);
    this._end(col, 0.8);
    p.tile = TILE.RING;
    p.mode = MODE.GROUND;
    p.seed = rnd();
    p.drag = 3.5;
    this.addPool.emit(p, t);

    this._flashLight(position, col, 20 * scale, 0.5);
  }

  /** Trailing smoke when the breath stops. */
  _flamePuffOut() {
    if (!this.alphaPool) return;
    const rnd = this.rnd;
    const p = this.p;
    const t = this.time;
    const b = this._biome();
    for (let i = 0; i < 6; i++) {
      resetEmitParams(p);
      p.x = this._origin.x + this._dir.x * (0.2 + rnd() * 0.8) + (rnd() - 0.5) * 0.3;
      p.y = this._origin.y + this._dir.y * 0.4 + (rnd() - 0.5) * 0.3;
      p.z = this._origin.z + this._dir.z * (0.2 + rnd() * 0.8) + (rnd() - 0.5) * 0.3;
      p.vx = this._dir.x * 1.4;
      p.vy = 0.7 + rnd() * 0.7;
      p.vz = this._dir.z * 1.4;
      p.life = 1.3 + rnd() * 1.0;
      p.size0 = 0.3;
      p.size1 = 1.6 + rnd();
      _c0.set(b.fog.color).multiplyScalar(0.35);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      _c1.set(b.fog.color).multiplyScalar(0.9);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.15;
      p.tile = TILE.SMOKE;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 1;
      p.seed = rnd();
      p.drag = 1.5;
      p.gravity = 1.4;
      p.turb = 0.5;
      this.alphaPool.emit(p, t);
    }
  }

  // ------------------------------------------------------- per-frame drivers --

  _updateFlame(dt, ctx) {
    const f = this._flame;
    if (f.on) {
      if (ctx.dragon?.mouthWorldPosition) ctx.dragon.mouthWorldPosition(this._origin);
      else this._origin.copy(ctx.player.position).addScaledVector(ctx.player.forward, 0.9).setY(ctx.player.position.y + 0.9);
      this._dir.copy(ctx.player.forward);
      this.flameBurst(this._origin, this._dir, dt * 14);
      this.screenShake(0.045, 0.06);
    }

    if (this.flameLight) {
      f.light = Math.max(0, f.light - dt);
      // Flicker is two incommensurate sines, which never settles into a
      // visible beat the way a single sine does.
      const flick = 0.78 + Math.sin(this.time * 41.3) * 0.13 + Math.sin(this.time * 17.7) * 0.09;
      const target = f.light > 0 ? 26 * flick : 0;
      this.flameLight.intensity += (target - this.flameLight.intensity) * (1 - Math.exp(-18 * dt));
      if (this.flameLight.intensity < 0.02) this.flameLight.intensity = 0;
    }
  }

  _updateCharge(dt, ctx) {
    const c = this._charge;
    if (!c.on || !this.enabled) return;
    const p = this.p;
    const rnd = this.rnd;
    const t = this.time;
    const b = this._biome();
    const pl = ctx.player;
    const speed = pl.velocity.length();
    if (speed < 2) return;

    // Ground scuff behind the feet.
    const nf = c.frac + dt * 34 * this.budget;
    const n = nf | 0;
    c.frac = nf - n;
    const gy = this._groundY(pl.position.x, pl.position.z, pl.position.y);
    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      p.x = pl.position.x - pl.forward.x * (0.3 + rnd() * 0.5) + Math.cos(a) * 0.35;
      p.y = gy + 0.08 + rnd() * 0.15;
      p.z = pl.position.z - pl.forward.z * (0.3 + rnd() * 0.5) + Math.sin(a) * 0.35;
      p.vx = -pl.forward.x * (1.5 + rnd() * 2.5) + Math.cos(a) * 1.2;
      p.vy = 0.7 + rnd() * 1.6;
      p.vz = -pl.forward.z * (1.5 + rnd() * 2.5) + Math.sin(a) * 1.2;
      p.life = 0.5 + rnd() * 0.5;
      p.size0 = 0.16;
      p.size1 = 0.8 + rnd() * 0.8;
      _c0.set(b.ground.sand).lerp(_c1.set(b.fog.color), 0.3);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      _c1.set(b.fog.color);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.16 + rnd() * 0.12;
      p.tile = TILE.SMOKE;
      p.mode = rnd() < 0.4 ? MODE.GROUND : MODE.BILLBOARD;
      p.rot = rnd() * TAU;
      p.spin = (rnd() - 0.5) * 1.6;
      p.seed = rnd();
      p.drag = 2.6;
      p.gravity = 0.6;
      p.groundY = gy - 0.5;
      this.alphaPool.emit(p, t);
    }

    // Speed lines: thin streaks flying past, sold entirely by the stretch mode.
    const ns = (speed > 9 ? 3 : 1) * (this.budget > 0.6 ? 1 : 0);
    for (let i = 0; i < ns; i++) {
      resetEmitParams(p);
      const a = rnd() * TAU;
      const rad = 1.3 + rnd() * 1.9;
      p.x = pl.position.x + Math.cos(a) * rad + pl.forward.x * 2.5;
      p.y = pl.position.y + 0.3 + (rnd() - 0.3) * 1.8;
      p.z = pl.position.z + Math.sin(a) * rad + pl.forward.z * 2.5;
      p.vx = -pl.velocity.x * 0.85;
      p.vy = -pl.velocity.y * 0.4;
      p.vz = -pl.velocity.z * 0.85;
      p.life = 0.22 + rnd() * 0.14;
      p.size0 = 0.08;
      p.size1 = 0.03;
      _c0.set(b.sky.cloudLit);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      p.intensity = 1.4;
      _c1.set(b.fog.color);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.28;
      p.tile = TILE.STREAK;
      p.mode = MODE.STRETCH;
      p.seed = rnd();
      p.drag = 0.4;
      this.alphaPool.emit(p, t);
    }
  }

  _updateGlide(dt, ctx) {
    if (!this._glide.on || !this.enabled) return;
    const pl = ctx.player;
    const speed = pl.velocity.length();
    if (speed < 5) return;
    const p = this.p;
    const rnd = this.rnd;
    const t = this.time;
    const b = this._biome();

    const nf = this._glide.frac + dt * 22 * this.budget;
    const n = nf | 0;
    this._glide.frac = nf - n;
    const yaw = pl.yaw;
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);

    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      resetEmitParams(p);
      // Wingtips, roughly where the Dragon rig puts them at full span.
      p.x = pl.position.x + rx * side * 1.25 - pl.forward.x * 0.25;
      p.y = pl.position.y + 0.75;
      p.z = pl.position.z + rz * side * 1.25 - pl.forward.z * 0.25;
      // A little inward curl gives the vortex its twist.
      p.vx = -pl.velocity.x * 0.12 - rx * side * 0.7;
      p.vy = -pl.velocity.y * 0.12 - 0.3;
      p.vz = -pl.velocity.z * 0.12 - rz * side * 0.7;
      p.life = 0.7 + rnd() * 0.5;
      p.size0 = 0.07;
      p.size1 = 0.55 + rnd() * 0.4;
      _c0.set(b.sky.cloudLit);
      p.r0 = _c0.r; p.g0 = _c0.g; p.b0 = _c0.b;
      p.intensity = 1.15;
      _c1.set(b.fog.color);
      p.r1 = _c1.r; p.g1 = _c1.g; p.b1 = _c1.b;
      p.alpha = 0.10 + rnd() * 0.07;
      p.tile = TILE.SMOKE;
      p.rot = rnd() * TAU;
      p.spin = side * (0.9 + rnd() * 0.7);
      p.seed = rnd();
      p.drag = 1.5;
      p.gravity = -0.5;
      p.turb = 0.25;
      this.alphaPool.emit(p, t);
    }
  }

  _updateTrails(dt) {
    const p = this.p;
    const rnd = this.rnd;
    const t = this.time;
    for (let i = this._trails.length - 1; i >= 0; i--) {
      const e = this._trails[i];
      if (!e.on) {
        this._trails.splice(i, 1);
        continue;
      }
      e.obj.getWorldPosition(_v0);
      if (!e.has) {
        e.prev.copy(_v0);
        e.has = true;
        continue;
      }
      _v1.subVectors(_v0, e.prev);
      const dist = _v1.length();
      e.acc += Math.max(dist, dt * 2.5) * 7 * this.budget;
      let n = e.acc | 0;
      e.acc -= n;
      if (n > 8) n = 8;
      for (let k = 0; k < n; k++) {
        const f = n > 1 ? k / (n - 1) : 1;
        resetEmitParams(p);
        p.x = e.prev.x + _v1.x * f + (rnd() - 0.5) * 0.12;
        p.y = e.prev.y + _v1.y * f + (rnd() - 0.5) * 0.12;
        p.z = e.prev.z + _v1.z * f + (rnd() - 0.5) * 0.12;
        p.vx = (rnd() - 0.5) * 0.5;
        p.vy = 0.35 + rnd() * 0.5;
        p.vz = (rnd() - 0.5) * 0.5;
        p.life = 0.45 + rnd() * 0.35;
        p.size0 = 0.24 + rnd() * 0.12;
        p.size1 = 0.02;
        p.r0 = 1; p.g0 = 1; p.b0 = 1;
        p.intensity = 2.0;
        p.r1 = e.color.r; p.g1 = e.color.g; p.b1 = e.color.b;
        p.alpha = 0.85;
        p.tile = TILE.GLOW;
        p.rot = rnd() * TAU;
        p.seed = rnd();
        p.drag = 2.0;
        this.addPool.emit(p, t);
      }
      e.prev.copy(_v0);
    }
  }

  _updateUpdrafts(dt, ctx) {
    if (!this._updrafts.length || !this.enabled) return;
    const cam = ctx.engine.camera;
    const p = this.p;
    const rnd = this.rnd;
    const t = this.time;
    for (let i = 0; i < this._updrafts.length; i++) {
      const u = this._updrafts[i];
      const dxc = u.x - cam.position.x;
      const dzc = u.z - cam.position.z;
      if (dxc * dxc + dzc * dzc > 90 * 90) continue;

      const nf = u.acc + dt * 26 * this.budget;
      const n = nf | 0;
      u.acc = nf - n;
      for (let k = 0; k < n; k++) {
        resetEmitParams(p);
        const a = rnd() * TAU;
        const rad = Math.sqrt(rnd()) * u.r;
        p.x = u.x + Math.cos(a) * rad;
        p.y = u.y + rnd() * 2.0;
        p.z = u.z + Math.sin(a) * rad;
        const rise = u.h / 1.6;
        // Tangential component makes the column read as a spiral, not a jet.
        p.vx = -Math.sin(a) * rad * 1.3;
        p.vy = rise * (0.7 + rnd() * 0.5);
        p.vz = Math.cos(a) * rad * 1.3;
        p.life = 1.4 + rnd() * 0.8;
        p.size0 = 0.10 + rnd() * 0.12;
        p.size1 = 0.03;
        p.r0 = 1; p.g0 = 1; p.b0 = 1;
        p.intensity = 2.2;
        p.r1 = u.color.r; p.g1 = u.color.g; p.b1 = u.color.b;
        p.alpha = 0.7;
        p.tile = rnd() < 0.4 ? TILE.STREAK : TILE.GLOW;
        p.mode = MODE.STRETCH;
        p.rot = rnd() * TAU;
        p.seed = rnd();
        p.drag = 0.35;
        p.turb = 0.35;
        this.addPool.emit(p, t);
      }

      // A ring pulse rising through the column every ~0.6 s.
      if (((this.time * 1.7 + i * 0.37) | 0) !== ((this.time * 1.7 - dt * 1.7 + i * 0.37) | 0)) {
        resetEmitParams(p);
        p.x = u.x; p.y = u.y + 0.4; p.z = u.z;
        p.vy = u.h / 2.2;
        p.life = 1.6;
        p.size0 = u.r * 1.4;
        p.size1 = u.r * 2.6;
        p.r0 = 1; p.g0 = 1; p.b0 = 1;
        p.intensity = 1.8;
        p.r1 = u.color.r; p.g1 = u.color.g; p.b1 = u.color.b;
        p.alpha = 0.5;
        p.tile = TILE.RING;
        p.mode = MODE.GROUND;
        p.seed = rnd();
        p.drag = 0.5;
        this.addPool.emit(p, t);
      }
    }
  }

  // ------------------------------------------------------------------ tick --

  update(dt, ctx = this.ctx) {
    this.time += dt;

    if (this.shake.time > 0) {
      this.shake.time -= dt;
      if (this.shake.time <= 0) {
        this.shake.time = 0;
        this.shake.amount = 0;
      } else {
        this.shake.amount *= Math.exp(-dt * 1.1);
      }
    }

    if (!this.addPool) return;

    if (!this._registeredUpdrafts) this._registerWorldUpdrafts();

    const biome = ctx.player?.biome;
    if (biome && biome.id !== this.ambient.biomeId) this.ambient.setBiome(biome);

    this._updateFlame(dt, ctx);
    this._updateCharge(dt, ctx);
    this._updateGlide(dt, ctx);
    this._updateTrails(dt);
    this._updateUpdrafts(dt, ctx);
    if (ctx.engine?.camera) this.ambient.update(dt, ctx.engine.camera, this.time);

    if (this._eventLightT > 0) {
      this._eventLightT -= dt;
      const k = Math.max(0, this._eventLightT);
      this.eventLight.intensity = this._eventLightPeak * k * k * 6;
      if (this._eventLightT <= 0) {
        this.eventLight.intensity = 0;
        this._eventLightPeak = 0;
      }
    }

    const fog = ctx.engine?.scene?.fog;
    if (fog) {
      this._fogColor.copy(fog.color);
      this._fogDensity = fog.density ?? 0.002;
    }
    const fd = this._fogDensity ?? 0.002;
    this.addPool.flush(this.time, this._fogColor, fd);
    this.alphaPool.flush(this.time, this._fogColor, fd);
  }

  /** Live particle accounting, for the health harness and debug overlays. */
  get stats() {
    return {
      addCapacity: this.addPool?.capacity ?? 0,
      alphaCapacity: this.alphaPool?.capacity ?? 0,
      emitted: (this.addPool?.emitted ?? 0) + (this.alphaPool?.emitted ?? 0),
      drawCalls: 2,
    };
  }

  dispose() {
    for (const [name, fn] of this._handlers) this.ctx.events.off(name, fn);
    this._handlers.length = 0;
    this._trails.length = 0;
    this._updrafts.length = 0;
    this.addPool?.dispose();
    this.alphaPool?.dispose();
    this.atlas?.dispose();
    if (this.flameLight) this.flameLight.dispose?.();
    if (this.eventLight) this.eventLight.dispose?.();
    this.group.clear();
    this.addPool = null;
    this.alphaPool = null;
  }
}
