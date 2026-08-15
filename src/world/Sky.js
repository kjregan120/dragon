/**
 * The atmosphere.
 *
 * Assembles the sky from the layer classes in ./sky/: a gradient dome with the
 * sun baked into its shader, three parallaxing cloud decks, a cloud sea far
 * below the islands, a ring of distant silhouetted islands, and stars + moon
 * for the dark biomes.
 *
 * Every layer binds the SAME uniform objects (see sky/common.js), so blending
 * to a new biome is a handful of colour lerps per frame rather than a walk over
 * a dozen materials. The blend is eased rather than snapped because the player
 * crosses biome borders mid-run and a hard cut is jarring.
 *
 * The whole rig rides with the camera and writes no depth, so it always sits
 * behind gameplay geometry no matter how far the player travels.
 */
import * as THREE from 'three';
import { makeSkyUniforms, srgbLuma } from './sky/common.js';
import { Dome } from './sky/Dome.js';
import { PuffLayer, cumulusBank, towerBank, streakBank } from './sky/PuffLayer.js';
import { CloudSeaSurface } from './sky/CloudSea.js';
import { HorizonRing } from './sky/Horizon.js';
import { Night } from './sky/Night.js';
import { makePuffAtlas, makeNoiseTexture, makeMoonTexture } from './sky/textures.js';
import { damp, clamp } from '../core/Rng.js';

const RADIUS = 2400;

export class Sky {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'sky';
    this.group.matrixAutoUpdate = false;

    this.U = makeSkyUniforms();
    this.time = 0;

    // Live values that ease toward the target biome.
    this._night = 0;
    this._sunPower = 1;
    this._targetBiome = null;
    this._sunDir = new THREE.Vector3(0.5, 0.6, 0.4).normalize();
    this._moonDir = new THREE.Vector3(-0.5, 0.45, -0.4).normalize();
    this._tmp = new THREE.Vector3();
    this._layers = [];
  }

  build() {
    const rng = this.ctx.rng.fork('sky');
    const q = this.ctx.engine?.qualityName ?? 'high';
    const density = q === 'low' ? 0.45 : q === 'medium' ? 0.7 : 1;

    this.puffAtlas = makePuffAtlas(rng.fork('puffs'));
    this.noiseTex = makeNoiseTexture(rng.fork('noise'));
    this.moonTex = makeMoonTexture(rng.fork('moon'));

    // ---- dome (carries the sun disc and aureole in its shader) ----
    this.dome = new Dome(this.U, RADIUS);
    this.group.add(this.dome.mesh);

    // ---- how far below the islands the world drops away ----
    const bounds = this.ctx.graph.bounds;
    const deckY = this.ctx.graph.killPlaneY - 140;
    const spread = Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) + 600;

    // ---- cloud decks ----
    // Three layers at different distances so parallax reads as real depth:
    // high cirrus, mid cumulus at island height, and low mist under the rims.
    const high = [];
    const highRng = rng.fork('high');
    streakBank(high, highRng, {
      x: 0, y: 780, z: 0, radius: 2000,
      count: Math.round(70 * density), lenMin: 260, lenMax: 620, thin: 0.1, alpha: 0.34,
    });
    this._add(new PuffLayer({
      U: this.U, map: this.puffAtlas, items: high, renderOrder: -960,
      fade: [900, 2400], bright: 1.06, silver: 0.7, flat: 0.5, under: 0.2,
      drift: [3.4, 1.1], sway: 0.5, name: 'sky-cirrus',
    }));

    const mid = [];
    const midRng = rng.fork('mid');
    const bankCount = Math.round(9 * density);
    for (let i = 0; i < bankCount; i++) {
      const a = midRng.range(0, Math.PI * 2);
      const r = midRng.range(0.35, 1) * 1500;
      cumulusBank(mid, midRng, {
        x: Math.cos(a) * r,
        y: midRng.range(180, 420),
        z: Math.sin(a) * r,
        radius: midRng.range(150, 320),
        height: midRng.range(70, 150),
        count: Math.round(midRng.int(16, 30) * density),
        puffMin: 110, puffMax: 230,
        alpha: 0.96, flatten: 0.8,
      });
    }
    this._add(new PuffLayer({
      U: this.U, map: this.puffAtlas, items: mid, renderOrder: -950,
      fade: [700, 2300], bright: 1, silver: 1.15, flat: 0.24, under: 0.5,
      drift: [1.9, 0.6], sway: 1.1, name: 'sky-cumulus',
    }));

    // Towers climbing out of the deck below — the strongest altitude cue there
    // is, because they give the drop a measurable scale.
    const low = [];
    const lowRng = rng.fork('low');
    const towers = Math.round(7 * density);
    for (let i = 0; i < towers; i++) {
      const a = lowRng.range(0, Math.PI * 2);
      const r = lowRng.range(0.4, 1.15) * 1250;
      towerBank(low, lowRng, {
        x: Math.cos(a) * r,
        y: deckY + lowRng.range(10, 90),
        z: Math.sin(a) * r,
        radius: lowRng.range(90, 190),
        height: lowRng.range(230, 520),
        count: Math.round(lowRng.int(14, 26) * density),
        puffMin: 130, puffMax: 260,
        alpha: 0.92,
      });
    }
    streakBank(low, lowRng, {
      x: 0, y: deckY + 120, z: 0, radius: 1700,
      count: Math.round(54 * density), lenMin: 300, lenMax: 700, thin: 0.13, alpha: 0.42,
    });
    this._add(new PuffLayer({
      U: this.U, map: this.puffAtlas, items: low, renderOrder: -930,
      fade: [500, 2200], bright: 0.92, silver: 1.35, flat: 0.2, under: 0.72,
      drift: [1.1, -0.5], sway: 0.8, name: 'sky-underdeck',
    }));

    // ---- the sea of cloud the islands float over ----
    this.cloudSea = new CloudSeaSurface(this.U, this.noiseTex, {
      radius: Math.max(2600, spread),
      y: deckY,
      fade: [400, 2400],
      scale: 0.0016,
      relief: 1,
      renderOrder: -940,
    });
    this.group.add(this.cloudSea.mesh);

    // ---- distant land so the world reads bigger than the playfield ----
    // Distant land. Kept sparse, hazy and mostly BELOW eye level: these exist to
    // imply a bigger world at the edge of vision, and the moment they read as
    // discrete objects they turn into a swarm of floating cones instead.
    this.horizonFar = new HorizonRing(this.U, rng.fork('hzFar'), {
      count: Math.round(13 * density), radius: 2150, radiusJitter: 0.22,
      y: -70, yJitter: 70, scaleMin: 55, scaleMax: 150,
      haze: 0.95, follow: 0.94, opacity: 0.42, renderOrder: -920, name: 'sky-horizon-far',
    });
    this.group.add(this.horizonFar.mesh);

    this.horizonNear = new HorizonRing(this.U, rng.fork('hzNear'), {
      count: Math.round(6 * density), radius: 1450, radiusJitter: 0.26,
      y: -110, yJitter: 80, scaleMin: 30, scaleMax: 78,
      haze: 0.84, follow: 0.8, opacity: 0.58, renderOrder: -910, name: 'sky-horizon-near',
    });
    this.group.add(this.horizonNear.mesh);

    // ---- stars and moon, revealed by how dark the biome is ----
    this.night = new Night(this.U, rng.fork('night'), {
      starCount: Math.round(1400 * density),
      radius: RADIUS * 0.92,
      starTexRadius: 1.1,
      moonTex: this.moonTex,
      moonSize: 120,
      renderOrder: -970,
    });
    this.group.add(this.night.group);

    this.U.uPixelRatio.value = this.ctx.engine?.renderer.getPixelRatio() ?? 1;
    return this.group;
  }

  _add(layer) {
    this._layers.push(layer);
    this.group.add(layer.mesh);
  }

  /**
   * Point the shared uniforms at a biome. `immediate` snaps (used once at
   * spawn); otherwise Sky eases there over a couple of seconds so crossing an
   * island border is a grade shift rather than a cut.
   */
  setBiome(biome, immediate = false) {
    if (!biome) return;
    this._targetBiome = biome;
    if (immediate) this._blend(1e6);
  }

  _blend(dt) {
    const b = this._targetBiome;
    if (!b) return;
    const U = this.U;
    const k = 1 - Math.exp(-1.4 * Math.min(dt, 1));

    U.uZenith.value.lerp(_c(b.sky.zenith), k);
    U.uHorizon.value.lerp(_c(b.sky.horizon), k);
    U.uGroundC.value.lerp(_c(b.sky.ground), k);
    U.uSunTint.value.lerp(_c(b.sky.sunTint), k);
    U.uCloudLit.value.lerp(_c(b.sky.cloudLit), k);
    U.uCloudShadow.value.lerp(_c(b.sky.cloudShadow), k);
    U.uAccent.value.lerp(_c(b.accent), k);

    // "Night" is derived from how dark the zenith is, so a biome never has to
    // declare it separately and can never disagree with its own palette.
    const targetNight = clamp(1 - srgbLuma(b.sky.zenith) * 3.4, 0, 1);
    this._night = damp(this._night, targetNight, 1.4, Math.min(dt, 1));
    U.uNight.value = this._night;

    this._sunPower = damp(this._sunPower, b.sun.intensity / 3.2, 1.4, Math.min(dt, 1));
    U.uSunPower.value = this._sunPower;
  }

  update(dt, ctx) {
    const cam = ctx.engine.camera;
    const camPos = cam.position;

    this.time += dt;
    this._blend(dt);

    // The sun must agree with the light that actually casts the shadows, or the
    // scene lights from one direction and looks lit from another.
    this._sunDir.copy(ctx.engine.sunDirection);
    this.U.uSunDir.value.copy(this._sunDir);
    this.U.uTime.value = this.time;
    this.U.uCamPos.value.copy(camPos);

    // View-space sun, for layers that fake scattering in screen space.
    this._tmp.copy(this._sunDir).transformDirection(cam.matrixWorldInverse);
    this.U.uSunDirView.value.copy(this._tmp);

    // Moon opposes the sun, lifted so it is never under the horizon at night.
    this._moonDir.copy(this._sunDir).multiplyScalar(-1);
    this._moonDir.y = Math.abs(this._moonDir.y) * 0.6 + 0.35;
    this._moonDir.normalize();
    this.U.uMoonDir.value.copy(this._moonDir);

    this.dome.update(camPos);
    this.cloudSea.update(camPos);
    this.horizonFar.update(camPos);
    this.horizonNear.update(camPos);
    this.night.update(camPos, cam.quaternion, this._moonDir);
    for (const l of this._layers) l.update(dt, camPos);
  }

  dispose() {
    this.dome?.dispose();
    this.cloudSea?.dispose();
    this.horizonFar?.dispose();
    this.horizonNear?.dispose();
    this.night?.dispose();
    for (const l of this._layers) l.dispose();
    this._layers.length = 0;
    this.puffAtlas?.dispose();
    this.noiseTex?.dispose();
    this.group.clear();
  }
}

const _scratch = new THREE.Color();
function _c(hex) {
  return _scratch.set(hex);
}
