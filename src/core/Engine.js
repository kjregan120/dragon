/**
 * Renderer, lighting rig and post-processing stack.
 *
 * Owns nothing gameplay-related. Subsystems talk to it through:
 *   engine.scene / engine.camera
 *   engine.applyBiomeLighting(biome, blend)   — art direction
 *   engine.focusShadows(target, radius)       — keeps the shadow map tight
 *   engine.render(dt)
 */
import * as THREE from 'three';
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  BloomEffect,
  ToneMappingEffect,
  ToneMappingMode,
  SMAAEffect,
  SMAAPreset,
  VignetteEffect,
  BrightnessContrastEffect,
  HueSaturationEffect,
  NormalPass,
  DepthDownsamplingPass,
  SSAOEffect,
  BlendFunction,
  KernelSize,
  Pass,
} from 'postprocessing';
import { damp } from './Rng.js';

export const QUALITY = {
  low: { ssao: false, shadowMap: 1024, bloom: true, smaa: SMAAPreset.LOW, pixelRatio: 1.0, softShadow: false },
  medium: { ssao: false, shadowMap: 2048, bloom: true, smaa: SMAAPreset.MEDIUM, pixelRatio: 1.0, softShadow: true },
  high: { ssao: true, shadowMap: 2048, bloom: true, smaa: SMAAPreset.HIGH, pixelRatio: 1.25, softShadow: true },
  ultra: { ssao: true, shadowMap: 4096, bloom: true, smaa: SMAAPreset.ULTRA, pixelRatio: 1.5, softShadow: true },
};

export class Engine {
  constructor(canvas, qualityName = 'high', opts = {}) {
    this.canvas = canvas;
    this.qualityName = qualityName;
    this.quality = QUALITY[qualityName];

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // SMAA handles this in the composer
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
      // Only for the screenshot harness — costs bandwidth, so off in play.
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.pixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Tone mapping happens in the composer, not here.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.quality.softShadow
      ? THREE.PCFSoftShadowMap
      : THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = true;
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / window.innerHeight,
      0.15,
      3000
    );
    this.camera.position.set(0, 12, 24);

    this.scene.fog = new THREE.FogExp2(0xa9d4f2, 0.0022);

    this._buildLights();
    this._buildComposer();

    this.clock = new THREE.Clock();
    this._onResize = this._onResize.bind(this);
    window.addEventListener('resize', this._onResize);

    // Live values that lerp toward the target biome so island transitions blend.
    this._lit = {
      sunColor: new THREE.Color(0xfff0cf),
      sunIntensity: 3.4,
      ambSky: new THREE.Color(0xa9d4f2),
      ambGround: new THREE.Color(0x5d7a3c),
      ambIntensity: 1.15,
      fogColor: new THREE.Color(0xa9d4f2),
      fogDensity: 0.0022,
      sunDir: new THREE.Vector3(0.5, 0.6, 0.4).normalize(),
    };
    this._target = JSON.parse(JSON.stringify({ fogDensity: 0.0022 }));
    this._targetBiome = null;
    this._transitionRate = 1.6;

    this.frameTimeMs = 16;
    this._perfSamples = [];
  }

  _buildLights() {
    this.sun = new THREE.DirectionalLight(0xfff0cf, 3.4);
    this.sun.castShadow = true;
    const s = this.quality.shadowMap;
    this.sun.shadow.mapSize.set(s, s);
    this.sun.shadow.camera.near = 0.5;
    this.sun.shadow.camera.far = 260;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = this.quality.softShadow ? 2.2 : 1;
    this.sun.target.position.set(0, 0, 0);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // Hemisphere light stands in for sky bounce. It is what keeps shadows
    // coloured rather than black, which is most of the Spyro look.
    this.hemi = new THREE.HemisphereLight(0xa9d4f2, 0x5d7a3c, 1.15);
    this.scene.add(this.hemi);

    // A dim fill from the anti-sun direction, so silhouettes never go flat.
    this.fill = new THREE.DirectionalLight(0xbcd8ff, 0.45);
    this.fill.position.set(-0.6, 0.35, -0.5);
    this.scene.add(this.fill);

    this._shadowRadius = 55;
  }

  _buildComposer() {
    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    const effects = [];

    if (this.quality.ssao) {
      this.normalPass = new NormalPass(this.scene, this.camera);
      this.depthDownsamplingPass = new DepthDownsamplingPass({
        normalBuffer: this.normalPass.texture,
        resolutionScale: 0.5,
      });
      this.composer.addPass(this.normalPass);
      this.composer.addPass(this.depthDownsamplingPass);

      this.ssao = new SSAOEffect(this.camera, this.normalPass.texture, {
        blendFunction: BlendFunction.MULTIPLY,
        distanceScaling: true,
        depthAwareUpsampling: true,
        normalDepthBuffer: this.depthDownsamplingPass.texture,
        samples: 16,
        rings: 5,
        luminanceInfluence: 0.55,
        radius: 0.055,
        intensity: 2.1,
        bias: 0.03,
        fade: 0.02,
        resolutionScale: 0.75,
        worldDistanceThreshold: 90,
        worldDistanceFalloff: 20,
        worldProximityThreshold: 6,
        worldProximityFalloff: 2,
      });
      // AO in a stylised game should tint, not blacken.
      this.ssao.color = new THREE.Color(0x1b2a3a);
      effects.push(this.ssao);
    }

    // Bloom belongs in scene-referred (pre-tonemap) space so bright highlights
    // bleed the way real light does rather than smearing display values.
    this.bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      intensity: 0.82,
      luminanceThreshold: 0.78,
      luminanceSmoothing: 0.28,
      mipmapBlur: true,
      kernelSize: KernelSize.LARGE,
      radius: 0.7,
    });
    effects.push(this.bloom);

    // Khronos PBR Neutral, not AGX/ACES. Both of those desaturate highlights hard
    // — correct for filmic realism, wrong for a game whose whole identity is
    // saturated colour. NEUTRAL compresses range while holding hue and chroma.
    this.toneMapping = new ToneMappingEffect({
      mode: ToneMappingMode.NEUTRAL,
      resolution: 256,
    });
    effects.push(this.toneMapping);

    // Grading runs *after* tone mapping, on display-referred values. Putting it
    // before means the tonemap simply undoes it.
    this.grade = new HueSaturationEffect({ hue: 0, saturation: 0.22 });
    effects.push(this.grade);

    this.contrast = new BrightnessContrastEffect({ brightness: 0.012, contrast: 0.11 });
    effects.push(this.contrast);

    this.vignette = new VignetteEffect({
      offset: 0.3,
      darkness: 0.38,
      blendFunction: BlendFunction.NORMAL,
    });
    effects.push(this.vignette);

    this.smaa = new SMAAEffect({ preset: this.quality.smaa });
    effects.push(this.smaa);

    this.effectPass = new EffectPass(this.camera, ...effects);
    this.composer.addPass(this.effectPass);

    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  /**
   * Set the lighting target. Called with the biome the player is currently in;
   * values ease toward it so crossing an island border is a gradual grade shift.
   */
  applyBiomeLighting(biome, immediate = false) {
    this._targetBiome = biome;
    if (immediate) this._blendLighting(1e6);
  }

  _blendLighting(dt) {
    const b = this._targetBiome;
    if (!b) return;
    const L = this._lit;
    const r = this._transitionRate;

    const tSun = new THREE.Color(b.sun.color);
    const tAmbS = new THREE.Color(b.ambient.sky);
    const tAmbG = new THREE.Color(b.ambient.ground);
    const tFog = new THREE.Color(b.fog.color);

    const k = 1 - Math.exp(-r * Math.min(dt, 1));
    L.sunColor.lerp(tSun, k);
    L.ambSky.lerp(tAmbS, k);
    L.ambGround.lerp(tAmbG, k);
    L.fogColor.lerp(tFog, k);
    L.sunIntensity = damp(L.sunIntensity, b.sun.intensity, r, Math.min(dt, 1));
    L.ambIntensity = damp(L.ambIntensity, b.ambient.intensity, r, Math.min(dt, 1));
    L.fogDensity = damp(L.fogDensity, b.fog.density, r, Math.min(dt, 1));

    const el = THREE.MathUtils.degToRad(b.sun.elevation);
    const az = THREE.MathUtils.degToRad(b.sun.azimuth);
    const target = new THREE.Vector3(
      Math.cos(el) * Math.sin(az),
      Math.sin(el),
      Math.cos(el) * Math.cos(az)
    );
    L.sunDir.lerp(target, k).normalize();

    this.sun.color.copy(L.sunColor);
    this.sun.intensity = L.sunIntensity;
    this.hemi.color.copy(L.ambSky);
    this.hemi.groundColor.copy(L.ambGround);
    this.hemi.intensity = L.ambIntensity;
    this.scene.fog.color.copy(L.fogColor);
    this.scene.fog.density = L.fogDensity;
    this.fill.color.copy(L.ambSky);
    this.fill.position.copy(L.sunDir).multiplyScalar(-1).setY(0.4).normalize();
    this.fill.intensity = 0.35 + b.ambient.intensity * 0.12;
  }

  get sunDirection() {
    return this._lit.sunDir;
  }

  /**
   * Re-centre the directional light's ortho frustum on the action. Without this
   * the shadow map covers the whole level and everything is mush.
   */
  focusShadows(target, radius = this._shadowRadius) {
    this._shadowRadius = radius;
    const d = this._lit.sunDir;
    this.sun.position.copy(target).addScaledVector(d, 140);
    this.sun.target.position.copy(target);
    this.sun.target.updateMatrixWorld();

    const cam = this.sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 40;
    cam.far = 260;

    // Snap to texel grid — stops shadow edges from crawling as the camera moves.
    const texelsPerUnit = this.quality.shadowMap / (radius * 2);
    cam.updateProjectionMatrix();
    this.sun.updateMatrixWorld();
    const shadowMatrix = cam.matrixWorldInverse;
    const p = target.clone().applyMatrix4(shadowMatrix);
    const snapped = p.clone();
    snapped.x = Math.round(p.x * texelsPerUnit) / texelsPerUnit;
    snapped.y = Math.round(p.y * texelsPerUnit) / texelsPerUnit;
    const delta = snapped.sub(p).applyMatrix4(cam.matrixWorld.clone().setPosition(0, 0, 0));
    this.sun.position.add(delta);
    this.sun.target.position.add(delta);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
  }

  setQuality(name) {
    if (!QUALITY[name] || name === this.qualityName) return;
    this.qualityName = name;
    this.quality = QUALITY[name];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.pixelRatio));
    this.renderer.shadowMap.type = this.quality.softShadow
      ? THREE.PCFSoftShadowMap
      : THREE.PCFShadowMap;
    const s = this.quality.shadowMap;
    this.sun.shadow.mapSize.set(s, s);
    if (this.sun.shadow.map) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    if (this.ssao) this.ssao.blendMode.opacity.value = this.quality.ssao ? 1 : 0;
    this._onResize();
  }

  /** Drops quality a tier if we sit below ~45fps for a while. */
  _autoScale(dtMs) {
    this._perfSamples.push(dtMs);
    if (this._perfSamples.length < 120) return;
    const avg = this._perfSamples.reduce((a, b) => a + b, 0) / this._perfSamples.length;
    this._perfSamples.length = 0;
    this.frameTimeMs = avg;
    const order = ['low', 'medium', 'high', 'ultra'];
    const i = order.indexOf(this.qualityName);
    if (avg > 22 && i > 0) this.setQuality(order[i - 1]);
  }

  render(dt) {
    this._blendLighting(dt);
    const t0 = performance.now();
    this.composer.render(dt);
    // Snapshot before reset — info is zeroed by reset(), so anything reading it
    // afterwards (the screenshot harness, debug overlays) would see nothing.
    const info = this.renderer.info;
    this.stats = {
      triangles: info.render.triangles,
      drawCalls: info.render.calls,
      programs: info.programs?.length ?? 0,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
    };
    info.reset();
    this._autoScale(performance.now() - t0);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.composer.dispose();
    this.renderer.dispose();
  }
}
