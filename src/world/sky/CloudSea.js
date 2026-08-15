/**
 * The cloud sea: the floor of the world.
 *
 * The islands float over an endless drop, so the single most important thing
 * the sky does is give that drop a bottom you can read distance against. This
 * is a shaded height field, not a texture on a plane: a domain-warped fbm is
 * sampled from world XZ, offset once along the view ray so crests overhang
 * their own troughs (fake parallax), differentiated for a normal, and lit from
 * the same sun the shadows use. Troughs sink toward the abyss colour, crests
 * catch the sun tint, and the whole thing dissolves into the horizon colour
 * before the disc runs out so there is no visible rim.
 *
 * Owner: SKY.
 */
import * as THREE from 'three';
import { pick } from './common.js';

const VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform vec3 uCloudLit, uCloudShadow, uHorizon, uSunTint, uGroundC, uZenith;
uniform vec3 uSunDir, uCamPos;
uniform float uTime, uSunPower, uNight;
uniform vec2 uFade;
uniform float uScale, uRelief;
varying vec3 vWorld;

float field(vec2 p) {
  vec2 warp = (texture2D(uNoise, p * 0.37).gb - 0.5) * 1.5;
  float h = texture2D(uNoise, p + warp * 0.2).r;
  h = mix(h, texture2D(uNoise, p * 2.6 - warp * 0.09).r, 0.34);
  h += (texture2D(uNoise, p * 7.0).a - 0.5) * 0.14;
  return clamp(h * 1.22 - 0.1, 0.0, 1.0);
}

void main() {
  vec3 rel = vWorld - uCamPos;
  float dist = length(rel);
  vec3 vdir = rel / max(dist, 1e-4);

  vec2 drift = vec2(uTime * 0.00042, uTime * 0.00026);
  vec2 p0 = vWorld.xz * uScale + drift;

  // One parallax step: shift the lookup toward the viewer in proportion to
  // the local cloud height, so tall crests hide the trough behind them.
  float h0 = field(p0);
  vec2 par = vdir.xz / max(-vdir.y, 0.22) * (h0 * uRelief) * uScale;
  par = clamp(par, vec2(-0.05), vec2(0.05));
  vec2 p = p0 - par;

  float h = field(p);

  // Normal by finite difference on the cheap base band.
  float e = 0.0055;
  float hx = texture2D(uNoise, p + vec2(e, 0.0)).r;
  float hz = texture2D(uNoise, p + vec2(0.0, e)).r;
  float hc = texture2D(uNoise, p).r;
  vec3 n = normalize(vec3((hc - hx) * 5.5, 0.26, (hc - hz) * 5.5));

  float ndl = dot(n, normalize(uSunDir));
  float lit = smoothstep(-0.45, 0.95, ndl);
  lit = lit * lit * (3.0 - 2.0 * lit);

  vec3 col = mix(uCloudShadow, uCloudLit, lit);

  // Troughs: gaps in the deck that fall away into the void below it.
  float gap = smoothstep(0.5, 0.05, h);
  col = mix(col, mix(uCloudShadow, uGroundC, 0.72), gap * 0.9);
  // rim of the gaps picks up bounce
  col = mix(col, mix(uCloudShadow, uHorizon, 0.4), smoothstep(0.34, 0.5, h) * (1.0 - smoothstep(0.5, 0.66, h)) * 0.35);

  // Crests catch the sun.
  float crest = smoothstep(0.62, 0.95, h);
  col += uSunTint * crest * 0.3 * uSunPower * max(uSunDir.y + 0.25, 0.0);

  // Broad glitter along the sun azimuth.
  float toSun = max(dot(vdir, normalize(uSunDir)), 0.0);
  col += uSunTint * pow(toSun, 6.0) * 0.22 * uSunPower;

  // Aerial perspective. The far colour is a touch below the horizon colour so
  // the deck reads as being under the haze rather than floating in it.
  float fade = smoothstep(uFade.x, uFade.y, dist);
  col = mix(col, mix(uHorizon, uGroundC, 0.22), fade);
  col = mix(col, uZenith * 0.5, uNight * 0.25);

  float a = 1.0 - smoothstep(uFade.y * 0.86, uFade.y * 1.02, dist);
  gl_FragColor = vec4(col, a);
}
`;

export class CloudSeaSurface {
  constructor(U, noise, opts) {
    const { radius, y, fade, scale, relief, renderOrder } = opts;
    this.y = y;
    this.geo = new THREE.CircleGeometry(radius, 128);
    this.geo.rotateX(-Math.PI / 2);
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
          'uZenith',
          'uSunDir',
          'uCamPos',
          'uTime',
          'uSunPower',
          'uNight',
        ]),
        uNoise: { value: noise },
        uFade: { value: new THREE.Vector2(fade[0], fade[1]) },
        uScale: { value: scale },
        uRelief: { value: relief },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.renderOrder = renderOrder;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = 'cloud-sea';
  }

  update(camPos) {
    // Follows the camera in XZ only: the pattern is world-locked so this is
    // invisible, but it means the deck never runs out no matter how far the
    // player travels.
    this.mesh.position.set(camPos.x, this.y, camPos.z);
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
