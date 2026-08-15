/**
 * Biome motes — the ambient particulate that makes each realm feel like air
 * rather than vacuum.
 *
 * This is deliberately camera-local: motes are spawned inside a slab that
 * follows the camera and is biased along its view direction, so the ~60-200
 * live particles are always the ones the player can actually see. Nothing is
 * tracked, retained or recycled — each mote is fire-and-forget with a long
 * life, and the spawn rate is simply `targetCount / life`.
 *
 * Every colour is pulled from the biome palette (Biomes.js), never hardcoded,
 * so a mote drifting past a tree is always in the same key as the tree.
 */
import * as THREE from 'three';
import { TILE } from './Textures.js';
import { MODE, resetEmitParams } from './ParticlePool.js';

/**
 * Per-biome recipes. `pick` names the palette entries a mote may take, and the
 * `y` band is relative to the camera so snow arrives from above while pollen
 * hangs at eye level.
 */
const RECIPES = {
  sunhaven: {
    // Sunlit pollen and dandelion down, hanging almost motionless.
    tile: TILE.GLOW, add: true, count: 110, life: [7, 12],
    size: [0.055, 0.10], grow: 0.85, drag: 1.1, gravity: -0.06, turb: 0.30,
    intensity: 1.9, alpha: 0.5, spin: [-0.3, 0.3],
    pick: ['foliage.flowerA', 'foliage.grass', 'sky.cloudLit'],
    radius: 20, y: [-4, 9],
  },
  emberfall: {
    // Autumn leaves: heavy tumble, wide wander, long fall.
    tile: TILE.LEAF, add: false, count: 70, life: [9, 15],
    size: [0.13, 0.19], grow: 1.0, drag: 1.5, gravity: -0.75, turb: 1.05,
    intensity: 1.0, alpha: 0.95, spin: [-2.4, 2.4],
    pick: ['foliage.canopyA', 'foliage.canopyB', 'foliage.canopyC'],
    radius: 22, y: [0, 17],
  },
  duskmere: {
    // Fireflies. Pushed well over 1.0 so the bloom pass gives them a halo.
    tile: TILE.STAR, add: true, count: 60, life: [5, 9],
    size: [0.07, 0.13], grow: 1.0, drag: 1.4, gravity: 0.02, turb: 0.75,
    intensity: 4.2, alpha: 0.95, spin: [-0.8, 0.8],
    pick: ['accent', 'foliage.flowerA', 'foliage.flowerB'],
    radius: 19, y: [-3, 6],
  },
  frostspire: {
    // Snow. Highest count of any biome — sparse snow reads as dirt on the lens.
    tile: TILE.FLAKE, add: false, count: 210, life: [7, 12],
    size: [0.07, 0.13], grow: 1.0, drag: 1.7, gravity: -0.85, turb: 0.55,
    intensity: 1.0, alpha: 0.8, spin: [-1.2, 1.2],
    pick: ['sky.cloudLit', 'ground.peak', 'water.foam'],
    radius: 22, y: [1, 19],
  },
  cinderpeak: {
    // Rising embers off the caldera, flickering as they cool.
    tile: TILE.GLOW, add: true, count: 130, life: [3.5, 7],
    size: [0.045, 0.085], grow: 0.6, drag: 0.9, gravity: 0.95, turb: 0.85,
    intensity: 3.6, alpha: 0.9, spin: [-0.4, 0.4],
    pick: ['accent', 'foliage.flowerA', 'foliage.flowerB'],
    radius: 20, y: [-9, 4],
  },
  verdant: {
    // Dense jungle pollen, thick enough to catch god-ray-ish light.
    tile: TILE.GLOW, add: true, count: 150, life: [7, 13],
    size: [0.05, 0.095], grow: 0.9, drag: 1.2, gravity: -0.05, turb: 0.32,
    intensity: 1.8, alpha: 0.45, spin: [-0.25, 0.25],
    pick: ['foliage.flowerA', 'foliage.grass', 'foliage.canopyC'],
    radius: 18, y: [-4, 8],
  },
  arcanum: {
    // Glyphs, drifting upward and rotating. Far fewer, far larger.
    tile: TILE.RUNE, add: true, count: 34, life: [5, 9],
    size: [0.24, 0.42], grow: 1.35, drag: 1.0, gravity: 0.22, turb: 0.28,
    intensity: 2.6, alpha: 0.75, spin: [-0.55, 0.55],
    pick: ['accent', 'foliage.flowerB', 'sky.cloudLit'],
    radius: 21, y: [-5, 8],
  },
};

const DEFAULT = RECIPES.sunhaven;

function dig(obj, path) {
  let v = obj;
  for (const k of path.split('.')) {
    if (v == null) return 0xffffff;
    v = v[k];
  }
  return typeof v === 'number' ? v : 0xffffff;
}

export class Ambient {
  /**
   * @param {ParticlePool} addPool
   * @param {ParticlePool} alphaPool
   * @param {object} p       shared emit descriptor
   * @param {() => number} rnd
   */
  constructor(addPool, alphaPool, p, rnd) {
    this.add = addPool;
    this.alpha = alphaPool;
    this.p = p;
    this.rnd = rnd;
    this.enabled = true;
    /** 0..1 global density scale, dropped by the quality tier. */
    this.density = 1;

    this._recipe = DEFAULT;
    this._colors = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
    this._nColors = 1;
    this._acc = 0;
    this._fade = 0; // ramps 0->1 after a biome change so swaps are not abrupt
    this._scratch = new THREE.Color();
    this._fwd = new THREE.Vector3();
    this.biomeId = null;
  }

  setBiome(biome) {
    if (!biome || biome.id === this.biomeId) return;
    this.biomeId = biome.id;
    this._recipe = RECIPES[biome.id] ?? DEFAULT;
    const picks = this._recipe.pick;
    this._nColors = Math.min(picks.length, this._colors.length);
    for (let i = 0; i < this._nColors; i++) this._colors[i].setHex(dig(biome, picks[i]));
    // Cross-fade the spawn rate rather than the particles: the old biome's
    // motes simply live out their remaining life while the new ones ramp in.
    this._fade = 0;
  }

  update(dt, camera, time) {
    if (!this.enabled || !this.biomeId) return;
    const r = this._recipe;
    this._fade = Math.min(1, this._fade + dt * 0.55);

    const target = r.count * this.density * this._fade;
    const meanLife = (r.life[0] + r.life[1]) * 0.5;
    this._acc += (target / meanLife) * dt;
    let n = this._acc | 0;
    if (n <= 0) return;
    this._acc -= n;
    if (n > 24) n = 24; // never let a hitch dump a whole biome's worth at once

    const pool = r.add ? this.add : this.alpha;
    const p = this.p;
    const rnd = this.rnd;

    // Bias the spawn slab ahead of the camera; motes behind it are wasted.
    camera.getWorldDirection(this._fwd);
    const cx = camera.position.x + this._fwd.x * r.radius * 0.35;
    const cy = camera.position.y;
    const cz = camera.position.z + this._fwd.z * r.radius * 0.35;

    for (let i = 0; i < n; i++) {
      resetEmitParams(p);
      const a = rnd() * Math.PI * 2;
      const rad = Math.sqrt(rnd()) * r.radius;
      p.x = cx + Math.cos(a) * rad;
      p.z = cz + Math.sin(a) * rad;
      p.y = cy + r.y[0] + rnd() * (r.y[1] - r.y[0]);

      p.life = r.life[0] + rnd() * (r.life[1] - r.life[0]);
      const s = r.size[0] + rnd() * (r.size[1] - r.size[0]);
      p.size0 = s;
      p.size1 = s * r.grow;

      const c = this._colors[(rnd() * this._nColors) | 0];
      p.r0 = c.r; p.g0 = c.g; p.b0 = c.b;
      p.intensity = r.intensity * (0.75 + rnd() * 0.5);
      // Ends slightly desaturated toward the same hue, so the tail never
      // flashes to a different colour as it fades.
      this._scratch.copy(c).multiplyScalar(0.72);
      p.r1 = this._scratch.r; p.g1 = this._scratch.g; p.b1 = this._scratch.b;
      p.alpha = r.alpha * (0.7 + rnd() * 0.5);

      p.tile = r.tile;
      p.mode = MODE.BILLBOARD;
      p.rot = rnd() * Math.PI * 2;
      p.spin = r.spin[0] + rnd() * (r.spin[1] - r.spin[0]);
      p.seed = rnd();
      p.drag = r.drag * (0.8 + rnd() * 0.5);
      p.gravity = r.gravity;
      p.turb = r.turb * (0.6 + rnd() * 0.8);
      // A whisper of lateral drift so the field is not statically falling.
      p.vx = (rnd() - 0.5) * 0.5;
      p.vy = (rnd() - 0.5) * 0.25;
      p.vz = (rnd() - 0.5) * 0.5;

      pool.emit(p, time);
    }
  }
}
