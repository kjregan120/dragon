/**
 * The gradient dome: zenith -> horizon -> abyss, plus the sun disc, its
 * aureole and the azimuthal scattering that brightens the sky toward the sun.
 *
 * Notes on the falloff. A straight lerp from zenith to horizon looks like a
 * paint chip; real skies compress almost all of the horizon colour into the
 * bottom ~15 degrees. So the vertical parameter is `pow(up, 0.55)`, the zenith
 * gets an extra deepening term, and two exponential bands (one wide, one very
 * tight) are laid over the top to give the luminous strip that sells distance.
 * The bands use |h| so they continue a little below the horizon and meet the
 * far rim of the cloud sea without a seam.
 *
 * Owner: SKY.
 */
import * as THREE from 'three';
import { pick, DITHER_GLSL } from './common.js';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uZenith, uHorizon, uGroundC, uSunTint;
uniform vec3 uSunDir;
uniform float uSunPower, uNight, uTime;
varying vec3 vDir;

${DITHER_GLSL}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float up = max(h, 0.0);
  float ah = abs(h);

  // --- vertical gradient -------------------------------------------------
  float t = pow(up, 0.55);
  vec3 col = mix(uHorizon, uZenith, t);
  // deepen the very top so the dome has a ceiling rather than a flat wash
  col = mix(col, uZenith * 0.78, pow(up, 2.6) * 0.6);

  // --- horizon band ------------------------------------------------------
  float wide  = exp(-ah * 9.0);
  float tight = exp(-ah * 38.0);
  vec3 glow = mix(uHorizon, uSunTint, 0.42);
  col = mix(col, glow, wide * 0.34 + tight * 0.42);

  // --- below the horizon: haze, then abyss ------------------------------
  float below = smoothstep(-0.03, -0.42, h);
  col = mix(col, mix(uGroundC, uHorizon, 0.12), below);
  col = mix(col, uGroundC * 0.42, smoothstep(-0.35, -0.95, h));

  // --- sun -------------------------------------------------------------
  float sd = dot(d, uSunDir);
  float az = max(sd, 0.0);
  float sunUp = smoothstep(-0.22, 0.06, uSunDir.y);
  float p = uSunPower * mix(0.35, 1.0, sunUp);

  // broad azimuthal scattering, strongest along the horizon
  col += uSunTint * pow(az, 2.6) * (0.06 + 0.42 * wide) * p;
  // aureole, two lobes
  col += uSunTint * pow(az, 14.0) * 0.34 * p;
  col += uSunTint * pow(az, 90.0) * 0.75 * p;
  col += uSunTint * pow(az, 700.0) * 1.9 * p;

  // disc — a hard core with a soft limb, hot enough to bloom
  float ca = 0.99974;               // cos(1.3 deg)
  float disc = smoothstep(ca, mix(ca, 1.0, 0.55), sd);
  vec3 core = mix(uSunTint, vec3(1.0), 0.55);
  col += core * disc * 7.0 * p * (1.0 - uNight * 0.55);

  // --- night lift: keep the darkest biomes from crushing to pure black ---
  col += uZenith * uNight * 0.18 * smoothstep(-0.1, 0.7, h);

  // 8-bit gradients over a whole screen band badly; break it up.
  col += (skyDither(gl_FragCoord.xy) - 0.5) * 0.0035;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Dome {
  constructor(U, radius) {
    this.geo = new THREE.SphereGeometry(radius, 48, 32);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: pick(U, [
        'uZenith',
        'uHorizon',
        'uGroundC',
        'uSunTint',
        'uSunDir',
        'uSunPower',
        'uNight',
        'uTime',
      ]),
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      transparent: false,
      fog: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = 'sky-dome';
  }

  update(camPos) {
    this.mesh.position.copy(camPos);
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
