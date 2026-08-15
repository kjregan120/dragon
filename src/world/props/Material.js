/**
 * The shared prop shader.
 *
 * Every scattered thing in the world — grass, trees, bushes, flowers, rocks,
 * ruins — draws with one of a handful of materials built here. They differ only
 * by uniform, so the renderer compiles a single program and instancing does the
 * rest.
 *
 * Two vertex-stage effects are patched into the stock lambert shader:
 *
 *  - **Wind sway.** Each vertex carries an `aSway` weight (0 at the root, 1 at a
 *    leaf tip). The wind vector is world-space, so a gust rolls coherently
 *    across a whole field rather than every instance wobbling on its own clock.
 *    For instanced meshes the wind is rotated into instance space and divided by
 *    the instance scale, so a big tree and a small one bend by the same metres.
 *
 *  - **Distance fade.** Grass shrinks into the ground as it recedes instead of
 *    popping out. `uFade` is pushed far away for everything that should not do
 *    this.
 */
import * as THREE from 'three';

const PARS = /* glsl */ `
attribute float aSway;
uniform float uTime;
uniform vec3  uWind;
uniform float uWindAmp;
uniform vec2  uFade;
`;

const BODY = /* glsl */ `
{
  vec3 swayOrigin;
  vec3 windLocal = uWind;
  float instScale = 1.0;
  #ifdef USE_INSTANCING
    swayOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
    vec3 iax = instanceMatrix[ 0 ].xyz;
    vec3 iaz = instanceMatrix[ 2 ].xyz;
    instScale = max( 0.0001, length( iax ) );
    windLocal = vec3( dot( uWind, iax / instScale ),
                      0.0,
                      dot( uWind, iaz / max( 0.0001, length( iaz ) ) ) );
  #else
    swayOrigin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  #endif

  float ph = swayOrigin.x * 0.17 + swayOrigin.z * 0.13;
  float w = sin( uTime * 1.15 + ph ) * 0.62 + sin( uTime * 2.37 + ph * 1.9 ) * 0.38;
  float amp = aSway * uWindAmp / instScale;
  transformed.x += windLocal.x * w * amp;
  transformed.z += windLocal.z * w * amp;
  transformed.y -= abs( w ) * amp * 0.20;

  float fade = 1.0 - smoothstep( uFade.x, uFade.y, distance( cameraPosition, swayOrigin ) );
  transformed *= fade;
}
`;

const FAR = new THREE.Vector2(1e6, 1e6 + 1);

export class PropShaders {
  constructor() {
    this.uTime = { value: 0 };
    this.uWind = { value: new THREE.Vector3(0.42, 0, 0.16) };
    this._materials = [];
    this._t = 0;
    this._windAngle = 0.4;
  }

  /** Patch a stock material with sway + fade. `fade` is [start, end] in metres. */
  patch(mat, { windAmp = 0, fade = null } = {}) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.uTime;
      sh.uniforms.uWind = this.uWind;
      sh.uniforms.uWindAmp = { value: windAmp };
      sh.uniforms.uFade = { value: fade ? new THREE.Vector2(fade[0], fade[1]) : FAR.clone() };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + PARS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BODY);
    };
    // Same source for every patched material, so they share one compiled program.
    mat.customProgramCacheKey = () => 'propsway';
    this._materials.push(mat);
    return mat;
  }

  /**
   * Wind is not a constant: it swells and dies so a field is never a metronome.
   * Direction wanders slowly too, which stops the whole world leaning one way.
   */
  update(dt) {
    this._t += dt;
    this.uTime.value = this._t;
    const gust = 0.68 + 0.32 * Math.sin(this._t * 0.23) * Math.sin(this._t * 0.081 + 1.7);
    this._windAngle += dt * 0.035;
    const a = this._windAngle + Math.sin(this._t * 0.11) * 0.35;
    this.uWind.value.set(Math.cos(a) * gust, 0, Math.sin(a) * gust);
  }

  dispose() {
    for (const m of this._materials) m.dispose();
    this._materials.length = 0;
  }
}

/** Opaque, vertex-coloured, cheap. The workhorse for everything solid. */
export function lambert(opts = {}) {
  return new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.FrontSide,
    ...opts,
  });
}
