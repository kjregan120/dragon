/**
 * Stars and a moon for the dark biomes.
 *
 * Both fade in on `uNight`, which Sky derives from how dark `biome.sky.zenith`
 * is — so duskmere, cinderpeak and arcanum get a sky full of them, frostspire
 * gets a faint scatter, and sunhaven gets none, with no per-biome switch
 * anywhere. Placement is one deterministic pass off `rng.fork('sky')`.
 *
 * Star colours are drawn from the biome palette (cloudLit / sunTint / accent),
 * so the night sky of Arcanum is violet-cyan and the night sky of Cinderpeak
 * is ember-warm without a single literal in this file.
 *
 * Owner: SKY.
 */
import * as THREE from 'three';
import { pick } from './common.js';

const STAR_VERT = /* glsl */ `
precision highp float;
attribute float aSize;
attribute float aTwinkle;
attribute float aTone;
uniform float uTime, uPixelRatio, uNight;
varying float vA;
varying float vTone;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;

  // Fade out anything hugging the horizon: it would otherwise sit in the
  // bright haze band and below the cloud sea's rim.
  vec3 d = normalize(position);
  float horizon = smoothstep(0.02, 0.24, d.y);

  float tw = 0.72 + 0.28 * sin(uTime * (0.6 + aTwinkle * 2.4) + aTwinkle * 43.0);
  vA = uNight * horizon * tw;
  vTone = aTone;
  gl_PointSize = aSize * uPixelRatio * (0.85 + 0.3 * tw);
}
`;

const STAR_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCloudLit, uSunTint, uAccent;
varying float vA;
varying float vTone;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float d = length(q) * 2.0;
  float core = exp(-d * d * 7.0);
  float halo = exp(-d * 2.6) * 0.25;
  // a hint of a diffraction cross on the brightest ones
  float cross = (exp(-abs(q.x) * 60.0) + exp(-abs(q.y) * 60.0)) * exp(-d * 3.0) * 0.18;
  float a = (core + halo + cross);
  if (a < 0.004) discard;
  vec3 warm = mix(uCloudLit, uSunTint, 0.7);
  vec3 cool = mix(uCloudLit, uAccent, 0.6);
  vec3 col = mix(cool, warm, vTone);
  gl_FragColor = vec4(col * (1.0 + core * 1.6), a * vA);
}
`;

const MOON_VERT = /* glsl */ `
varying vec2 vQ;
void main() {
  vQ = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MOON_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform vec3 uCloudLit, uSunTint, uCloudShadow, uAccent, uHorizon;
uniform vec3 uSunDirView;
uniform float uNight, uDiscScale;
varying vec2 vQ;

void main() {
  float rr = length(vQ);

  // Halo: a wide soft bloom around the disc, tinted with the palette.
  float halo = exp(-pow(max(rr - uDiscScale, 0.0) * (2.6 / uDiscScale), 1.25));
  vec3 haloCol = mix(uHorizon, uCloudLit, 0.55);
  vec3 col = haloCol * halo * 0.42;
  float a = halo * 0.5;

  // Disc.
  vec2 q = vQ / uDiscScale;
  float inside = 1.0 - smoothstep(0.985, 1.0, length(q));
  if (inside > 0.001) {
    vec2 uvm = q * 0.5 + 0.5;
    vec4 tex = texture2D(uMap, uvm);
    float r2 = min(dot(q, q), 1.0);
    vec3 n = normalize(vec3(q, sqrt(1.0 - r2)));
    float ndl = dot(n, uSunDirView);
    float lit = smoothstep(-0.12, 0.42, ndl);
    vec3 surface = mix(uCloudLit, uSunTint, 0.25) * tex.rgb;
    vec3 dark = mix(uCloudShadow, uAccent, 0.18) * 0.5;
    vec3 disc = mix(dark, surface, lit);
    // limb darkening
    disc *= mix(1.0, 0.72, smoothstep(0.55, 1.0, sqrt(r2)));
    float da = tex.a * inside;
    col = mix(col, disc * 1.35, da);
    a = max(a, da);
  }

  gl_FragColor = vec4(col, a * uNight);
}
`;

export class Night {
  constructor(U, rng, opts) {
    const { starCount, radius, starTexRadius, moonTex, moonSize, renderOrder } = opts;
    this.group = new THREE.Group();
    this.group.name = 'sky-night';

    // ---- stars ----------------------------------------------------------
    const pos = new Float32Array(starCount * 3);
    const size = new Float32Array(starCount);
    const tw = new Float32Array(starCount);
    const tone = new Float32Array(starCount);
    let n = 0;
    let guard = 0;
    while (n < starCount && guard++ < starCount * 8) {
      // Uniform on the sphere, upper hemisphere only.
      const u = rng.range(-1, 1);
      const a = rng.range(0, Math.PI * 2);
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      if (u < 0.0) continue;
      pos[n * 3] = Math.cos(a) * s * radius;
      pos[n * 3 + 1] = u * radius;
      pos[n * 3 + 2] = Math.sin(a) * s * radius;
      // Magnitude distribution: mostly faint, a handful bright.
      const m = Math.pow(rng.next(), 3.1);
      size[n] = starTexRadius * (0.55 + m * 3.6);
      tw[n] = rng.next();
      tone[n] = rng.next();
      n++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, n * 3), 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size.subarray(0, n), 1));
    g.setAttribute('aTwinkle', new THREE.BufferAttribute(tw.subarray(0, n), 1));
    g.setAttribute('aTone', new THREE.BufferAttribute(tone.subarray(0, n), 1));
    this.starGeo = g;

    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: pick(U, ['uCloudLit', 'uSunTint', 'uAccent', 'uTime', 'uPixelRatio', 'uNight']),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
    });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.renderOrder = renderOrder;
    this.stars.frustumCulled = false;
    this.stars.name = 'sky-stars';
    this.group.add(this.stars);

    // ---- moon -----------------------------------------------------------
    this.moonTex = moonTex;
    this.moonGeo = new THREE.PlaneGeometry(moonSize * 3.4, moonSize * 3.4);
    this.moonMat = new THREE.ShaderMaterial({
      vertexShader: MOON_VERT,
      fragmentShader: MOON_FRAG,
      uniforms: {
        ...pick(U, ['uCloudLit', 'uSunTint', 'uCloudShadow', 'uAccent', 'uHorizon', 'uSunDirView', 'uNight']),
        uMap: { value: moonTex },
        uDiscScale: { value: 1 / 3.4 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
    });
    this.moon = new THREE.Mesh(this.moonGeo, this.moonMat);
    this.moon.renderOrder = renderOrder + 1;
    this.moon.frustumCulled = false;
    this.moon.name = 'sky-moon';
    this.moonDist = radius * 0.94;
    this.group.add(this.moon);
  }

  update(camPos, camQuat, moonDir) {
    this.group.position.copy(camPos);
    this.moon.position.copy(moonDir).multiplyScalar(this.moonDist);
    this.moon.quaternion.copy(camQuat);
  }

  dispose() {
    this.starGeo.dispose();
    this.starMat.dispose();
    this.moonGeo.dispose();
    this.moonMat.dispose();
    this.moonTex.dispose();
  }
}
