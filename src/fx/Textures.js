/**
 * Procedurally drawn sprite atlas for every particle in the game.
 *
 * One 4x2 atlas, generated once into a canvas at boot. Nothing is loaded from
 * disk or the network. Only the alpha channel is ever read by the shaders — RGB
 * is always white — so the tiles are pure *shape*, and colour comes entirely
 * from per-particle instance data. That is what lets one draw call serve fire,
 * smoke, snow, runes and sparks at the same time.
 *
 * Tile indices (must match TILE below and the atlas lookup in ParticlePool):
 *   0 glow    1 smoke   2 star    3 ring
 *   4 leaf    5 flake   6 rune    7 streak
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/Rng.js';

export const TILE = {
  GLOW: 0,
  SMOKE: 1,
  STAR: 2,
  RING: 3,
  LEAF: 4,
  FLAKE: 5,
  RUNE: 6,
  STREAK: 7,
};

export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 2;

/** A radial alpha ramp with `power` falloff, as a canvas gradient. */
function ramp(g, cx, cy, r, power, peak = 1, stops = 20) {
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (let i = 0; i <= stops; i++) {
    const t = i / stops;
    const a = Math.pow(1 - t, power) * peak;
    grad.addColorStop(t, `rgba(255,255,255,${a.toFixed(5)})`);
  }
  return grad;
}

function blob(g, cx, cy, r, power, peak) {
  g.fillStyle = ramp(g, cx, cy, r, power, peak, 14);
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
}

/** A soft tapered lens, used for star flares and spark streaks. */
function flare(g, cx, cy, len, wid, angle, peak, power = 2.6) {
  g.save();
  g.translate(cx, cy);
  g.rotate(angle);
  g.scale(wid, len);
  g.fillStyle = ramp(g, 0, 0, 1, power, peak, 12);
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

// --------------------------------------------------------------- tiles ----

function tileGlow(g, T) {
  const c = T / 2;
  g.globalCompositeOperation = 'lighter';
  // Wide halo, then a tight core. Two lobes read as "hot thing" far better
  // than a single gaussian, which always looks like a fuzzy dot.
  blob(g, c, c, T * 0.46, 2.6, 0.85);
  blob(g, c, c, T * 0.2, 1.7, 0.9);
  blob(g, c, c, T * 0.075, 1.2, 1.0);
}

function tileSmoke(g, T) {
  const c = T / 2;
  const rnd = mulberry32(0x5eed01);
  g.globalCompositeOperation = 'lighter';
  // Cauliflower silhouette: overlapping lobes clustered off-centre so the puff
  // has a readable "top" rather than being radially symmetric.
  for (let i = 0; i < 22; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.pow(rnd(), 0.55) * T * 0.19;
    const bx = c + Math.cos(a) * r;
    const by = c + Math.sin(a) * r * 0.92 - T * 0.015;
    blob(g, bx, by, T * (0.1 + rnd() * 0.14), 2.0, 0.26);
  }
  // A touch of internal structure so the puff is not a flat disc.
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.pow(rnd(), 0.7) * T * 0.16;
    blob(g, c + Math.cos(a) * r, c + Math.sin(a) * r, T * (0.05 + rnd() * 0.06), 1.6, 0.2);
  }
  // Feather the rim so the puff never shows a hard circular cut.
  g.globalCompositeOperation = 'destination-in';
  const mask = g.createRadialGradient(c, c, 0, c, c, T * 0.47);
  mask.addColorStop(0.0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.55, 'rgba(255,255,255,1)');
  mask.addColorStop(0.82, 'rgba(255,255,255,0.55)');
  mask.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = mask;
  g.fillRect(0, 0, T, T);
}

function tileStar(g, T) {
  const c = T / 2;
  g.globalCompositeOperation = 'lighter';
  const L = T * 0.47;
  // Long primary cross.
  flare(g, c, c, L, T * 0.028, 0, 0.95, 2.9);
  flare(g, c, c, L, T * 0.028, Math.PI / 2, 0.95, 2.9);
  // Short diagonal cross at 45 degrees.
  flare(g, c, c, L * 0.44, T * 0.02, Math.PI / 4, 0.6, 3.0);
  flare(g, c, c, L * 0.44, T * 0.02, -Math.PI / 4, 0.6, 3.0);
  // Core.
  blob(g, c, c, T * 0.13, 2.2, 0.85);
  blob(g, c, c, T * 0.045, 1.1, 1.0);
}

function tileRing(g, T) {
  const c = T / 2;
  const R = T * 0.475;
  const grad = g.createRadialGradient(c, c, 0, c, c, R);
  grad.addColorStop(0.0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.015)');
  grad.addColorStop(0.68, 'rgba(255,255,255,0.16)');
  grad.addColorStop(0.83, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.9, 'rgba(255,255,255,1)');
  grad.addColorStop(0.96, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, T, T);
}

function tileLeaf(g, T) {
  const c = T / 2;
  g.globalCompositeOperation = 'source-over';
  g.save();
  g.translate(c, c);
  g.rotate(0.18);
  // Pointed oval with both tips drawn out — an actual leaf silhouette rather
  // than a blob, which is what sells falling autumn foliage in motion.
  g.beginPath();
  g.moveTo(0, -T * 0.42);
  g.bezierCurveTo(T * 0.26, -T * 0.16, T * 0.22, T * 0.2, 0, T * 0.42);
  g.bezierCurveTo(-T * 0.22, T * 0.2, -T * 0.26, -T * 0.16, 0, -T * 0.42);
  g.closePath();
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.fill();
  // Midrib + veins, punched slightly darker via alpha erase.
  g.globalCompositeOperation = 'destination-out';
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = T * 0.018;
  g.beginPath();
  g.moveTo(0, -T * 0.36);
  g.lineTo(0, T * 0.38);
  g.stroke();
  g.lineWidth = T * 0.012;
  for (let i = -2; i <= 2; i++) {
    const y = i * T * 0.11;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(T * 0.15, y + T * 0.07);
    g.moveTo(0, y);
    g.lineTo(-T * 0.15, y + T * 0.07);
    g.stroke();
  }
  g.restore();
  g.globalCompositeOperation = 'source-over';
}

function tileFlake(g, T) {
  const c = T / 2;
  g.globalCompositeOperation = 'lighter';
  // Six-fold crystal. Kept soft — snow is only ever a few pixels across, and a
  // crisp flake aliases into sparkling noise.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    flare(g, c, c, T * 0.4, T * 0.035, a, 0.5, 2.4);
    const bx = c + Math.cos(a + Math.PI / 2) * T * 0.22;
    const by = c + Math.sin(a + Math.PI / 2) * T * 0.22;
    blob(g, bx, by, T * 0.07, 2.0, 0.3);
  }
  blob(g, c, c, T * 0.2, 2.2, 0.5);
  blob(g, c, c, T * 0.06, 1.2, 0.75);
}

function tileRune(g, T) {
  const c = T / 2;
  g.globalCompositeOperation = 'lighter';
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.lineWidth = T * 0.035;
  g.lineCap = 'round';
  // Circle + inscribed triangle + tick marks: reads as a glyph at any size.
  g.beginPath();
  g.arc(c, c, T * 0.3, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i / 3) * Math.PI * 2;
    const x = c + Math.cos(a) * T * 0.21;
    const y = c + Math.sin(a) * T * 0.21;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.stroke();
  g.lineWidth = T * 0.028;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    g.beginPath();
    g.moveTo(c + Math.cos(a) * T * 0.34, c + Math.sin(a) * T * 0.34);
    g.lineTo(c + Math.cos(a) * T * 0.43, c + Math.sin(a) * T * 0.43);
    g.stroke();
  }
  blob(g, c, c, T * 0.16, 2.4, 0.35);
}

function tileStreak(g, T) {
  const c = T / 2;
  g.globalCompositeOperation = 'lighter';
  // Vertical, because the shader aligns local +Y with the velocity vector.
  flare(g, c, c, T * 0.46, T * 0.05, 0, 0.9, 2.2);
  flare(g, c, c, T * 0.3, T * 0.022, 0, 1.0, 1.6);
  blob(g, c, c, T * 0.05, 1.4, 0.9);
}

const DRAWERS = [tileGlow, tileSmoke, tileStar, tileRing, tileLeaf, tileFlake, tileRune, tileStreak];

/**
 * Build the atlas. Each tile is rendered on its own scratch canvas so that
 * per-tile `destination-in` masking cannot bleed into its neighbours, then
 * blitted in. Shapes stay inside ~94% of the tile so mip levels pull in
 * transparent gutter rather than the tile next door.
 */
export function makeSpriteAtlas(tileSize = 256) {
  const T = tileSize;
  const canvas = document.createElement('canvas');
  canvas.width = T * ATLAS_COLS;
  canvas.height = T * ATLAS_ROWS;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);

  const scratch = document.createElement('canvas');
  scratch.width = scratch.height = T;
  const sg = scratch.getContext('2d');

  for (let i = 0; i < DRAWERS.length; i++) {
    sg.setTransform(1, 0, 0, 1, 0, 0);
    sg.globalCompositeOperation = 'source-over';
    sg.clearRect(0, 0, T, T);
    DRAWERS[i](sg, T);
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    // flipY is on for CanvasTexture, so atlas row 0 lives in the *lower* half
    // of the canvas. Mapping it here keeps the shader lookup trivial.
    g.drawImage(scratch, col * T, (ATLAS_ROWS - 1 - row) * T);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'fx.atlas';
  // Shape data, not colour data — must not be sRGB-decoded.
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 1;
  tex.needsUpdate = true;
  return tex;
}
