/**
 * Billowing cloud banks built out of lit impostor puffs.
 *
 * The trick that makes these read as volume rather than as decals: each quad
 * is view-plane aligned, so its local XY *is* view-space XY, which means a
 * hemispherical normal `(q.x, q.y, sqrt(1-r^2))` is a genuine view-space
 * normal. Light it with the sun transformed into view space and every puff
 * gets a correct lit crown and shadowed flank that swings around as the camera
 * orbits. Add a per-instance "how deep in the bank am I" term and a per-instance
 * "how high in the bank am I" term and a cluster of these turns into a
 * cumulus with a bright top and a bruised underside.
 *
 * One layer = one draw call.
 *
 * Owner: SKY.
 */
import * as THREE from 'three';
import { pick } from './common.js';

const VERT = /* glsl */ `
precision highp float;
attribute vec3 iCenter;
attribute vec2 iScale;
attribute float iRot;
attribute vec2 iMix;     // x = depth in bank (0 outer .. 1 core), y = height in bank
attribute float iAlpha;
attribute vec2 iUvOff;
attribute float iSeed;

uniform float uTime;
uniform vec2 uDrift;
uniform float uSway;

varying vec2 vUv;
varying vec2 vQ;
varying float vShade;
varying float vUp;
varying float vAlpha;
varying vec3 vView;

void main() {
  vec3 c = iCenter;
  float ph = iSeed * 6.2831853;
  c.x += uDrift.x * uTime + sin(uTime * 0.09 + ph) * uSway;
  c.z += uDrift.y * uTime + cos(uTime * 0.073 + ph * 1.7) * uSway;
  c.y += sin(uTime * 0.061 + ph * 2.3) * uSway * 0.22;

  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  float sr = sin(iRot);
  float cr = cos(iRot);
  vec2 q = position.xy;                       // -0.5 .. 0.5
  vec2 r = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
  mv.xy += r * iScale;

  vQ = r * 2.0;
  vUv = iUvOff + (uv * 0.94 + 0.03) * 0.5;
  vShade = iMix.x;
  vUp = iMix.y;
  vAlpha = iAlpha;
  vView = mv.xyz;

  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform vec3 uCloudLit, uCloudShadow, uHorizon, uSunTint, uGroundC;
uniform vec3 uSunDirView;
uniform vec2 uFade;
uniform float uBright, uSilver, uFlat, uSunPower, uNight, uUnder;

varying vec2 vUv;
varying vec2 vQ;
varying float vShade;
varying float vUp;
varying float vAlpha;
varying vec3 vView;

void main() {
  float tex = texture2D(uMap, vUv).a;
  float a = tex * vAlpha;
  if (a < 0.004) discard;

  // Fake hemispherical normal, in view space because the quad is view aligned.
  float r2 = min(dot(vQ, vQ), 1.0);
  vec3 n = normalize(vec3(vQ, sqrt(1.0 - r2) + uFlat));

  float ndl = dot(n, uSunDirView);
  // Wrapped diffuse: clouds forward-scatter, so the terminator is very soft.
  float lit = smoothstep(-0.65, 0.9, ndl);
  lit = lit * lit * (3.0 - 2.0 * lit);

  vec3 col = mix(uCloudShadow, uCloudLit, lit);
  col = mix(col, uCloudShadow, (1.0 - vUp) * uUnder);
  col = mix(col, mix(uCloudShadow, uGroundC, 0.3), vShade * 0.5);
  col *= uBright;

  // Silver lining: when the sun is behind the bank, thin edges glow.
  float toSun = max(dot(normalize(vView), uSunDirView), 0.0);
  float edge = 1.0 - smoothstep(0.02, 0.55, tex);
  col += uSunTint * pow(toSun, 8.0) * edge * uSilver * uSunPower;
  col += uSunTint * pow(toSun, 2.5) * 0.08 * uSilver * uSunPower;

  // Aerial perspective — dissolve into the horizon instead of ending.
  float d = length(vView);
  float fade = smoothstep(uFade.x, uFade.y, d);
  col = mix(col, uHorizon, fade * 0.92);
  a *= 1.0 - fade * 0.92;

  gl_FragColor = vec4(col, a);
}
`;

const UV_OFF = [
  [0.0, 0.5], // cumulus A (flat bottomed)
  [0.5, 0.5], // cumulus B
  [0.0, 0.0], // crown
  [0.5, 0.0], // wisp
];

let QUAD = null;
function quadSource() {
  if (!QUAD) QUAD = new THREE.PlaneGeometry(1, 1, 1, 1);
  return QUAD;
}

export class PuffLayer {
  /**
   * @param {object} opts
   *   U            shared sky uniforms
   *   map          puff atlas texture
   *   items        [{x,y,z,sx,sy,rot,shade,up,alpha,variant}]
   *   renderOrder  painter order within the sky
   *   fade         [near, far] metres of aerial perspective
   *   bright/silver/flat/under  material feel knobs
   *   drift        [vx, vz] metres/second
   *   sway         local jitter amplitude
   */
  constructor(opts) {
    const {
      U,
      map,
      items,
      renderOrder,
      fade,
      bright = 1,
      silver = 1,
      flat = 0.28,
      under = 0.42,
      drift = [0, 0],
      sway = 0,
      name = 'puffs',
    } = opts;

    this.items = items;
    this.n = items.length;
    this.sortAcc = 0;
    this._order = new Int32Array(this.n);
    this._key = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) this._order[i] = i;

    const src = quadSource();
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = src.index;
    geo.setAttribute('position', src.attributes.position);
    geo.setAttribute('uv', src.attributes.uv);
    geo.instanceCount = this.n;

    this.aCenter = new THREE.InstancedBufferAttribute(new Float32Array(this.n * 3), 3);
    this.aScale = new THREE.InstancedBufferAttribute(new Float32Array(this.n * 2), 2);
    this.aRot = new THREE.InstancedBufferAttribute(new Float32Array(this.n), 1);
    this.aMix = new THREE.InstancedBufferAttribute(new Float32Array(this.n * 2), 2);
    this.aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(this.n), 1);
    this.aUvOff = new THREE.InstancedBufferAttribute(new Float32Array(this.n * 2), 2);
    this.aSeed = new THREE.InstancedBufferAttribute(new Float32Array(this.n), 1);
    for (const a of [this.aCenter, this.aScale, this.aRot, this.aMix, this.aAlpha, this.aUvOff, this.aSeed]) {
      a.setUsage(THREE.DynamicDrawUsage);
    }
    geo.setAttribute('iCenter', this.aCenter);
    geo.setAttribute('iScale', this.aScale);
    geo.setAttribute('iRot', this.aRot);
    geo.setAttribute('iMix', this.aMix);
    geo.setAttribute('iAlpha', this.aAlpha);
    geo.setAttribute('iUvOff', this.aUvOff);
    geo.setAttribute('iSeed', this.aSeed);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        ...pick(U, [
          'uCloudLit',
          'uCloudShadow',
          'uHorizon',
          'uSunTint',
          'uGroundC',
          'uSunDirView',
          'uSunPower',
          'uNight',
          'uTime',
        ]),
        uMap: { value: map },
        uFade: { value: new THREE.Vector2(fade[0], fade[1]) },
        uDrift: { value: new THREE.Vector2(drift[0], drift[1]) },
        uBright: { value: bright },
        uSilver: { value: silver },
        uFlat: { value: flat },
        uUnder: { value: under },
        uSway: { value: sway },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
      blending: THREE.NormalBlending,
    });

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = renderOrder;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = name;

    this._write();
  }

  _write() {
    const it = this.items;
    const ord = this._order;
    const c = this.aCenter.array;
    const s = this.aScale.array;
    const r = this.aRot.array;
    const m = this.aMix.array;
    const al = this.aAlpha.array;
    const uo = this.aUvOff.array;
    const sd = this.aSeed.array;
    for (let k = 0; k < this.n; k++) {
      const p = it[ord[k]];
      c[k * 3] = p.x;
      c[k * 3 + 1] = p.y;
      c[k * 3 + 2] = p.z;
      s[k * 2] = p.sx;
      s[k * 2 + 1] = p.sy;
      r[k] = p.rot;
      m[k * 2] = p.shade;
      m[k * 2 + 1] = p.up;
      al[k] = p.alpha;
      const off = UV_OFF[p.variant & 3];
      uo[k * 2] = off[0];
      uo[k * 2 + 1] = off[1];
      sd[k] = p.seed;
    }
    this.aCenter.needsUpdate = true;
    this.aScale.needsUpdate = true;
    this.aRot.needsUpdate = true;
    this.aMix.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aUvOff.needsUpdate = true;
    this.aSeed.needsUpdate = true;
  }

  /**
   * Re-sort back to front for the camera. Alpha blending inside one instanced
   * draw has no depth sort of its own, so without this the banks visibly
   * self-intersect. Throttled — a few hundred instances every third of a
   * second is nothing, doing it every frame would not be.
   */
  sortFor(camPos) {
    const it = this.items;
    const key = this._key;
    for (let i = 0; i < this.n; i++) {
      const p = it[i];
      const dx = p.x - camPos.x;
      const dy = p.y - camPos.y;
      const dz = p.z - camPos.z;
      key[i] = dx * dx + dy * dy + dz * dz;
    }
    const ord = Array.from(this._order);
    ord.sort((a, b) => key[b] - key[a]);
    for (let i = 0; i < this.n; i++) this._order[i] = ord[i];
    this._write();
  }

  update(dt, camPos) {
    this.sortAcc -= dt;
    if (this.sortAcc <= 0) {
      this.sortAcc = 0.33;
      this.sortFor(camPos);
    }
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/* ------------------------------------------------------------------ *
 * Bank generators. These are pure placement helpers — they push plain
 * objects into `out` so a layer can be assembled from several shapes.
 * ------------------------------------------------------------------ */

/**
 * A cumulus bank: a squashed ellipsoid of puffs with the crown biased upward
 * and the interior marked as "deep" so the shader can bruise it.
 */
export function cumulusBank(out, rng, o) {
  const {
    x,
    y,
    z,
    radius,
    height,
    count,
    puffMin,
    puffMax,
    alpha = 1,
    variants = [0, 1, 2],
    flatten = 1,
  } = o;
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, Math.PI * 2);
    const rr = Math.pow(rng.next(), 0.62);
    const px = x + Math.cos(a) * rr * radius;
    const pz = z + Math.sin(a) * rr * radius * 0.8;
    // higher toward the middle of the bank -> a domed crown
    const crown = (1 - rr) * height;
    const py = y + rng.range(-0.18, 0.55) * height + crown * rng.range(0.25, 1.0);
    const up = Math.min(1, Math.max(0, (py - (y - height * 0.35)) / (height * 1.7 + 1e-3)));
    const size = rng.range(puffMin, puffMax) * (0.72 + (1 - rr) * 0.5);
    out.push({
      x: px,
      y: py,
      z: pz,
      sx: size,
      sy: size * flatten * rng.range(0.86, 1.08),
      rot: rng.range(-0.5, 0.5),
      shade: Math.pow(1 - rr, 1.5) * rng.range(0.55, 1),
      up,
      alpha: alpha * rng.range(0.82, 1),
      variant: rng.pick(variants),
      seed: rng.next(),
    });
  }
}

/** A vertical tower: cumulus congestus rising out of the cloud sea. */
export function towerBank(out, rng, o) {
  const { x, y, z, radius, height, count, puffMin, puffMax, alpha = 1 } = o;
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const taper = 1 - t * 0.55;
    const a = rng.range(0, Math.PI * 2);
    const rr = Math.pow(rng.next(), 0.5) * taper;
    const px = x + Math.cos(a) * rr * radius;
    const pz = z + Math.sin(a) * rr * radius;
    const py = y + t * height + rng.range(-0.06, 0.06) * height;
    const size = rng.range(puffMin, puffMax) * (0.62 + taper * 0.6);
    out.push({
      x: px,
      y: py,
      z: pz,
      sx: size,
      sy: size * rng.range(0.9, 1.15),
      rot: rng.range(-0.6, 0.6),
      shade: (1 - t) * rng.range(0.4, 0.9),
      up: Math.min(1, t * 1.15 + 0.06),
      alpha: alpha * rng.range(0.85, 1),
      variant: t > 0.6 ? 2 : rng.pick([0, 1, 2]),
      seed: rng.next(),
    });
  }
}

/** Wind-sheared streaks — mist under the islands, cirrus up top. */
export function streakBank(out, rng, o) {
  const { x, y, z, radius, count, lenMin, lenMax, thin = 0.16, alpha = 0.5 } = o;
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, Math.PI * 2);
    const rr = Math.sqrt(rng.next());
    const len = rng.range(lenMin, lenMax);
    out.push({
      x: x + Math.cos(a) * rr * radius,
      y: y + rng.range(-1, 1) * radius * 0.03,
      z: z + Math.sin(a) * rr * radius,
      sx: len,
      sy: len * thin * rng.range(0.7, 1.4),
      rot: rng.range(-0.09, 0.09),
      shade: rng.range(0, 0.25),
      up: rng.range(0.6, 1),
      alpha: alpha * rng.range(0.55, 1),
      variant: 3,
      seed: rng.next(),
    });
  }
}
