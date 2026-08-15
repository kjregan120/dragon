/**
 * Shared state for every sky layer.
 *
 * All sky materials bind the *same* uniform objects, so the biome blend is a
 * single write per frame rather than a walk over a dozen materials. Nothing in
 * here holds a colour literal — everything is filled from `biome.sky` /
 * `biome.sun` by Sky.setBiome().
 *
 * Owner: SKY.
 */
import * as THREE from 'three';

/** Perceptual luminance of an sRGB hex, used to decide how "night" a biome is. */
export function srgbLuma(hex) {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function makeSkyUniforms() {
  return {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uGroundC: { value: new THREE.Color() },
    uSunTint: { value: new THREE.Color() },
    uCloudLit: { value: new THREE.Color() },
    uCloudShadow: { value: new THREE.Color() },
    uAccent: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.4).normalize() },
    uSunDirView: { value: new THREE.Vector3(0, 0, -1) },
    uMoonDir: { value: new THREE.Vector3(-0.5, 0.4, -0.4).normalize() },
    uCamPos: { value: new THREE.Vector3() },
    uSunPower: { value: 1 },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
  };
}

/** Pick out the shared uniforms a material actually needs. */
export function pick(U, names) {
  const out = {};
  for (const n of names) out[n] = U[n];
  return out;
}

/** Cheap ordered-ish dither. Wide sky gradients band horribly without it. */
export const DITHER_GLSL = /* glsl */ `
float skyDither(vec2 fc) {
  return fract(sin(dot(fc, vec2(12.9898, 78.233))) * 43758.5453);
}
`;
