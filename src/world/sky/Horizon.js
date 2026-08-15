/**
 * Distant floating islands and spires ringing the horizon.
 *
 * Pure scenery: no collision, no fog, no shadows, one merged draw call per
 * ring. Their job is to say "the playable area is a few hundred metres of a
 * realm that goes on for kilometres". They are shaded as pure atmosphere —
 * a vertical ramp from the abyss colour to a hint of zenith, a sun-side rim,
 * and a haze term that pushes the far ring almost all the way into the horizon
 * colour.
 *
 * Each ring follows the camera at less than 1:1, so they parallax against the
 * playable islands as the player crosses the level.
 *
 * Owner: SKY.
 */
import * as THREE from 'three';
import { pick } from './common.js';

const VERT = /* glsl */ `
attribute float aH;
attribute float aHaze;
varying float vH;
varying float vHaze;
varying vec3 vN;
void main() {
  vH = aH;
  vHaze = aHaze;
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uHorizon, uZenith, uGroundC, uSunTint;
uniform vec3 uSunDirView;
uniform float uSunPower, uOpacity;
varying float vH;
varying float vHaze;
varying vec3 vN;

void main() {
  vec3 deep = mix(uGroundC, uHorizon, 0.2);
  vec3 top = mix(uHorizon, uZenith, 0.34);
  vec3 col = mix(deep, top, smoothstep(0.0, 1.0, vH));

  float s = max(dot(normalize(vN), uSunDirView), 0.0);
  col = mix(col, mix(uHorizon, uSunTint, 0.65), pow(s, 2.2) * 0.4 * uSunPower);

  col = mix(col, uHorizon, vHaze * 0.82);
  float a = uOpacity * (1.0 - vHaze * 0.42);
  gl_FragColor = vec4(col, a);
}
`;

/** Minimal geometry merge with two extra float attributes. */
class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.h = [];
    this.haze = [];
  }

  add(geo, mat4, yMin, ySpan, haze) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.applyMatrix4(mat4);
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) {
      this.pos.push(p[i], p[i + 1], p[i + 2]);
      this.nrm.push(n[i], n[i + 1], n[i + 2]);
      this.h.push(Math.min(1, Math.max(0, (p[i + 1] - yMin) / ySpan)));
      this.haze.push(haze);
    }
    g.dispose();
    if (g !== geo) geo.dispose();
  }

  finish() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute('aH', new THREE.Float32BufferAttribute(this.h, 1));
    geo.setAttribute('aHaze', new THREE.Float32BufferAttribute(this.haze, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const S = new THREE.Vector3();
const P = new THREE.Vector3();

function floatingIsland(b, rng, cx, cy, cz, scale, haze) {
  const rTop = scale * rng.range(0.75, 1.25);
  const slab = scale * rng.range(0.16, 0.3);
  const keel = scale * rng.range(1.6, 3.4);
  const yMin = cy - keel;
  const ySpan = keel + slab + scale * 1.6;

  // Cap
  M.compose(P.set(cx, cy, cz), Q.identity(), S.set(1, 1, 1));
  b.add(new THREE.CylinderGeometry(rTop * 0.92, rTop, slab, 9, 1), M, yMin, ySpan, haze);

  // Keel — the classic torn-off underside.
  const keelGeo = new THREE.ConeGeometry(rTop * 0.99, keel, 9, 1);
  keelGeo.rotateX(Math.PI);
  M.compose(P.set(cx, cy - slab * 0.5 - keel * 0.5, cz), Q.identity(), S.set(1, 1, 1));
  b.add(keelGeo, M, yMin, ySpan, haze);

  // Spires
  const spires = rng.int(1, 3);
  for (let i = 0; i < spires; i++) {
    const a = rng.range(0, Math.PI * 2);
    const d = rng.next() * rTop * 0.6;
    const hs = scale * rng.range(0.5, 1.7);
    const rs = rTop * rng.range(0.1, 0.26);
    M.compose(
      P.set(cx + Math.cos(a) * d, cy + slab * 0.5 + hs * 0.5, cz + Math.sin(a) * d),
      Q.identity(),
      S.set(1, 1, 1)
    );
    b.add(new THREE.ConeGeometry(rs, hs, 6, 1), M, yMin, ySpan, haze);
  }

  // A satellite shard or two, because a lone silhouette reads as a prop.
  const shards = rng.int(0, 2);
  for (let i = 0; i < shards; i++) {
    const a = rng.range(0, Math.PI * 2);
    const d = rTop * rng.range(1.4, 2.6);
    const sc = scale * rng.range(0.12, 0.3);
    const yy = cy + rng.range(-0.6, 0.9) * scale;
    const g = new THREE.ConeGeometry(sc, sc * 2.4, 6, 1);
    g.rotateX(Math.PI);
    M.compose(P.set(cx + Math.cos(a) * d, yy, cz + Math.sin(a) * d), Q.identity(), S.set(1, 1, 1));
    b.add(g, M, yMin, ySpan, haze);
    M.compose(P.set(cx + Math.cos(a) * d, yy + sc * 1.2, cz + Math.sin(a) * d), Q.identity(), S.set(1, 1, 1));
    b.add(new THREE.CylinderGeometry(sc * 0.85, sc, sc * 0.5, 7, 1), M, yMin, ySpan, haze);
  }
}

export class HorizonRing {
  constructor(U, rng, opts) {
    const { count, radius, radiusJitter, y, yJitter, scaleMin, scaleMax, haze, follow, opacity, renderOrder, name } =
      opts;

    this.follow = follow;
    this.y = 0;
    const b = new Builder();
    // Golden-angle spacing keeps the ring from clumping while staying
    // deterministic and dependent only on this fork.
    const step = (Math.PI * 2) / count;
    for (let i = 0; i < count; i++) {
      const a = i * step + rng.range(-0.42, 0.42) * step;
      const r = radius * rng.range(1 - radiusJitter, 1 + radiusJitter);
      const sc = rng.range(scaleMin, scaleMax);
      const hz = haze * rng.range(0.82, 1.12);
      floatingIsland(
        b,
        rng,
        Math.cos(a) * r,
        y + rng.range(-1, 1) * yJitter,
        Math.sin(a) * r,
        sc,
        Math.min(1, hz)
      );
    }
    this.geo = b.finish();

    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        ...pick(U, ['uHorizon', 'uZenith', 'uGroundC', 'uSunTint', 'uSunDirView', 'uSunPower']),
        uOpacity: { value: opacity },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      fog: false,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.renderOrder = renderOrder;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = name;
  }

  update(camPos) {
    this.mesh.position.set(camPos.x * this.follow, 0, camPos.z * this.follow);
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
