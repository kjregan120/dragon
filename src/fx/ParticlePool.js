/**
 * The single GPU particle pool everything in the game emits into.
 *
 * Design notes, because the shape of this thing is deliberate:
 *
 *  - **Nothing is simulated on the CPU.** A particle is written once, at emit
 *    time, as 26 floats of "initial conditions", and the vertex shader then
 *    evaluates its whole trajectory analytically from `uTime - birth`. The
 *    per-frame CPU cost of ten thousand live particles is therefore exactly one
 *    uniform write plus one partial buffer upload. No per-frame allocation, no
 *    garbage, no sort.
 *
 *  - Motion is the closed-form solution of `v' = -k·v + g` (linear drag plus
 *    constant acceleration), not Euler integration, so particles behave the
 *    same at 30 fps and 240 fps and never explode at low frame rates.
 *
 *  - Ring buffer allocation. Overflowing simply recycles the oldest slot, which
 *    is the correct failure mode for VFX: a busy moment sheds its stalest
 *    particles instead of dropping the new, salient ones.
 *
 *  - Two instances of this class exist (additive + alpha), so the whole VFX
 *    layer is **two draw calls**. Per-instance blend modes in a single call are
 *    possible with premultiplied alpha, but they force alpha puffs and fire to
 *    share one unsorted order, and smoke landing in front of a flame then eats
 *    it. Two buckets with a fixed render order gives fire-over-smoke for free.
 *
 * Softness: a real depth prepass is deliberately not used (see Fx.js). Instead
 * every particle carries the ground height under its emitter, and the fragment
 * shader dissolves it as it sinks toward that plane. Combined with the
 * ground-aligned billboard mode, contact with terrain reads soft without
 * costing a second scene render.
 */
import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS } from './Textures.js';

/** Billboard orientation, packed into the instance data alongside the tile. */
export const MODE = {
  /** Camera-facing quad. The default for glows, puffs, sparks. */
  BILLBOARD: 0,
  /** Camera-facing, but local +Y follows screen-space velocity and stretches. */
  STRETCH: 1,
  /** Lies flat in the XZ plane. Shockwave rings, ground scuff, scorch smears. */
  GROUND: 2,
};

const FLOATS = 26;

/**
 * The emit descriptor. One shared, mutable instance is reused for every emit in
 * the game, which is what keeps the whole VFX layer allocation-free.
 */
export function makeEmitParams() {
  return {
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    life: 1,
    size0: 0.2,
    size1: 0.2,
    r0: 1, g0: 1, b0: 1,
    /** HDR multiplier on the start colour. > 1 pushes the particle into bloom. */
    intensity: 1,
    r1: 1, g1: 1, b1: 1,
    alpha: 1,
    rot: 0,
    spin: 0,
    tile: 0,
    mode: MODE.BILLBOARD,
    seed: 0,
    /** Linear drag coefficient, 1/s. ~0.5 floaty, ~4 snaps to a stop. */
    drag: 1,
    /** Constant vertical acceleration, m/s². Negative falls, positive rises. */
    gravity: 0,
    /** Amplitude of the per-particle wander, m/s. */
    turb: 0,
    /** World height the particle dissolves into. -9999 disables. */
    groundY: -9999,
  };
}

export function resetEmitParams(p) {
  p.x = p.y = p.z = 0;
  p.vx = p.vy = p.vz = 0;
  p.life = 1;
  p.size0 = p.size1 = 0.2;
  p.r0 = p.g0 = p.b0 = 1;
  p.intensity = 1;
  p.r1 = p.g1 = p.b1 = 1;
  p.alpha = 1;
  p.rot = 0;
  p.spin = 0;
  p.tile = 0;
  p.mode = MODE.BILLBOARD;
  p.seed = 0;
  p.drag = 1;
  p.gravity = 0;
  p.turb = 0;
  p.groundY = -9999;
  return p;
}

const VERT = /* glsl */ `
precision highp float;

attribute vec3 aP0;   // spawn position, world space
attribute vec3 aV0;   // spawn velocity, m/s
attribute vec4 aT;    // birth, 1/life, size0, size1
attribute vec4 aC0;   // start colour rgb, HDR intensity
attribute vec4 aC1;   // end colour rgb, alpha multiplier
attribute vec4 aR;    // rot0, spin, packed(tile + mode*16), seed 0..1
attribute vec4 aPh;   // drag, gravity, turbulence, groundY

uniform float uTime;
uniform vec2  uTileScale;

varying vec2  vUv;
varying vec3  vColor;
varying float vAlpha;
varying float vWorldY;
varying float vGroundY;
varying float vSoft;
varying float vDepth;

void main() {
  float age = uTime - aT.x;
  float t = age * aT.y;

  if (t < 0.0 || t >= 1.0) {
    // Dead slot: collapse to a point outside the clip volume. Four such
    // vertices cost far less than any CPU-side compaction scheme would.
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vUv = vec2(0.0);
    vColor = vec3(0.0);
    vAlpha = 0.0;
    vWorldY = 0.0;
    vGroundY = -1.0;
    vSoft = 1.0;
    vDepth = 1.0;
    return;
  }

  // ---------------------------------------------------------- trajectory --
  // Exact solution of v' = -k v + g, so frame rate never changes the path.
  float k = max(aPh.x, 0.02);
  vec3  g = vec3(0.0, aPh.y, 0.0);
  float e = exp(-k * age);
  vec3  gk = g / k;
  vec3  pos = aP0 + (aV0 - gk) * ((1.0 - e) / k) + gk * age;

  // Cheap deterministic wander. Three phase-shifted sinusoids read as curl
  // noise at particle scale and cost three ALU ops.
  float ph = aR.w * 6.2831853;
  pos += vec3(
    sin(age * 2.30 + ph),
    sin(age * 1.62 + ph * 1.91 + 1.7),
    cos(age * 2.07 + ph * 1.33)
  ) * (aPh.z * age);

  // ------------------------------------------------------------- shading --
  float ts = t * t * (3.0 - 2.0 * t);
  float size = mix(aT.z, aT.w, ts);
  // Fast attack so nothing pops in, long soft tail so nothing pops out.
  float env = smoothstep(0.0, 0.07, t) * pow(1.0 - t, 1.15);

  vColor = mix(aC0.rgb * aC0.a, aC1.rgb, ts);
  vAlpha = env * aC1.a;

  float packed = aR.z;
  float mode = floor(packed * 0.0625);
  float tile = packed - mode * 16.0;
  float col = mod(tile, ${ATLAS_COLS}.0);
  float row = floor(tile / ${ATLAS_COLS}.0);
  vUv = (vec2(col, row) + (position.xy + 0.5)) * uTileScale;

  // ----------------------------------------------------------- billboard --
  float rot = aR.x + aR.y * age;
  float cr = cos(rot), sr = sin(rot);
  vec2 q = position.xy;
  vec2 qr = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);

  vec4 mv;
  float worldY;

  if (mode < 0.5) {
    mv = viewMatrix * vec4(pos, 1.0);
    mv.xy += qr * size;
    // Exact world height of this corner: the camera basis lives in the rows of
    // the view matrix, so its Y components are viewMatrix[1][0] / [1][1].
    worldY = pos.y + size * (qr.x * viewMatrix[1][0] + qr.y * viewMatrix[1][1]);
  } else if (mode < 1.5) {
    vec3 v = (aV0 - gk) * e + gk;
    vec3 vv = (viewMatrix * vec4(v, 0.0)).xyz;
    float dl = length(vv.xy);
    vec2 dir = dl > 1e-4 ? vv.xy / dl : vec2(0.0, 1.0);
    vec2 per = vec2(-dir.y, dir.x);
    float stretch = 1.0 + min(dl * 0.075, 3.0);
    mv = viewMatrix * vec4(pos, 1.0);
    mv.xy += dir * (q.y * size * stretch) + per * (q.x * size * 0.6);
    worldY = pos.y + size * stretch * q.y * viewMatrix[1][1];
  } else {
    vec3 wp = pos + vec3(qr.x, 0.0, qr.y) * size;
    mv = viewMatrix * vec4(wp, 1.0);
    worldY = wp.y;
  }

  vWorldY = worldY;
  vGroundY = aPh.w;
  vSoft = size * 0.55 + 0.12;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uAtlas;
uniform vec3  uFogColor;
uniform float uFogDensity;

varying vec2  vUv;
varying vec3  vColor;
varying float vAlpha;
varying float vWorldY;
varying float vGroundY;
varying float vSoft;
varying float vDepth;

void main() {
  float a = texture2D(uAtlas, vUv).a * vAlpha;
  if (a < 0.004) discard;

  // Dissolve into the ground plane instead of slicing through it.
  a *= smoothstep(0.0, vSoft, vWorldY - vGroundY);
  // And out of the camera's face, so flying through a puff never full-screens.
  a *= smoothstep(0.15, 1.10, vDepth);
  if (a < 0.004) discard;

  float fd = vDepth * uFogDensity;
  float fog = 1.0 - exp(-fd * fd);

  vec3 c = vColor;
  #ifdef FX_ADDITIVE
    // Emitted light is attenuated by fog, not tinted by it.
    a *= 1.0 - fog;
  #else
    c = mix(c, uFogColor, fog);
  #endif

  gl_FragColor = vec4(c, a);
}
`;

export class ParticlePool {
  /**
   * @param {THREE.Texture} atlas   shared sprite atlas (alpha channel only)
   * @param {number} capacity       hard ceiling on live particles
   * @param {boolean} additive      additive bucket (fire, magic) vs alpha (dust, smoke)
   */
  constructor(atlas, capacity, additive) {
    this.capacity = capacity;
    this.additive = additive;
    this._cursor = 0;
    this._high = 0;
    this._lo = Infinity;
    this._hi = -1;
    this.emitted = 0;

    this.data = new Float32Array(capacity * FLOATS);

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
        3
      )
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);

    // One interleaved buffer keeps the upload to a single contiguous range no
    // matter how many of the seven attributes an emit touches.
    this._interleaved = new THREE.InstancedInterleavedBuffer(this.data, FLOATS, 1);
    this._interleaved.setUsage(THREE.DynamicDrawUsage);
    const iv = (name, size, offset) =>
      geo.setAttribute(name, new THREE.InterleavedBufferAttribute(this._interleaved, size, offset));
    iv('aP0', 3, 0);
    iv('aV0', 3, 3);
    iv('aT', 4, 6);
    iv('aC0', 4, 10);
    iv('aC1', 4, 14);
    iv('aR', 4, 18);
    iv('aPh', 4, 22);

    geo.instanceCount = 0;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-1e7, -1e7, -1e7),
      new THREE.Vector3(1e7, 1e7, 1e7)
    );
    this.geometry = geo;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uAtlas: { value: atlas },
        uTileScale: { value: new THREE.Vector2(1 / ATLAS_COLS, 1 / ATLAS_ROWS) },
        uFogColor: { value: new THREE.Color(0xa9d4f2) },
        uFogDensity: { value: 0.0022 },
      },
      defines: additive ? { FX_ADDITIVE: '' } : {},
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.material.name = additive ? 'fx.particles.add' : 'fx.particles.alpha';

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = this.material.name;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    // Alpha first, additive second: fire always lands on top of its own smoke.
    this.mesh.renderOrder = additive ? 901 : 900;
  }

  /** Write one particle. `time` is the pool clock, used as the birth stamp. */
  emit(p, time) {
    const i = this._cursor;
    this._cursor = this._cursor + 1 >= this.capacity ? 0 : this._cursor + 1;
    if (i + 1 > this._high) this._high = i + 1;
    if (i < this._lo) this._lo = i;
    if (i > this._hi) this._hi = i;
    this.emitted++;

    const d = this.data;
    let o = i * FLOATS;
    d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.z;
    d[o + 3] = p.vx; d[o + 4] = p.vy; d[o + 5] = p.vz;
    d[o + 6] = time;
    d[o + 7] = 1 / Math.max(p.life, 0.016);
    d[o + 8] = p.size0;
    d[o + 9] = p.size1;
    d[o + 10] = p.r0; d[o + 11] = p.g0; d[o + 12] = p.b0; d[o + 13] = p.intensity;
    d[o + 14] = p.r1; d[o + 15] = p.g1; d[o + 16] = p.b1; d[o + 17] = p.alpha;
    d[o + 18] = p.rot;
    d[o + 19] = p.spin;
    d[o + 20] = (p.tile | 0) + (p.mode | 0) * 16;
    d[o + 21] = p.seed;
    d[o + 22] = p.drag; d[o + 23] = p.gravity; d[o + 24] = p.turb; d[o + 25] = p.groundY;
  }

  /** Push the frame's writes to the GPU and refresh the shared uniforms. */
  flush(time, fogColor, fogDensity) {
    this.material.uniforms.uTime.value = time;
    if (fogColor) this.material.uniforms.uFogColor.value.copy(fogColor);
    this.material.uniforms.uFogDensity.value = fogDensity;
    this.geometry.instanceCount = this._high;

    if (this._hi < this._lo) return;
    const buf = this._interleaved;
    const start = this._lo * FLOATS;
    const count = (this._hi - this._lo + 1) * FLOATS;
    if (buf.addUpdateRange) {
      buf.clearUpdateRanges();
      buf.addUpdateRange(start, count);
    } else if (buf.updateRange) {
      buf.updateRange.offset = start;
      buf.updateRange.count = count;
    }
    buf.needsUpdate = true;
    this._lo = Infinity;
    this._hi = -1;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
