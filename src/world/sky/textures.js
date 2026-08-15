/**
 * Procedural sky textures. Everything here is generated in code from a
 * deterministic Rng — no files, no network, no CDN.
 *
 * Owner: SKY.
 */
import * as THREE from 'three';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/* ------------------------------------------------------------------ *
 * Cloud puff atlas — 2x2 tiles.
 *   0,1 : flat-bottomed cumulus lobes
 *   2   : round crown puff (bank tops, tower caps)
 *   3   : sheared wisp / cirrus streak
 * RGB is pure white; all the shape lives in alpha. Lighting is done in
 * the shader from a fake hemispherical normal, so the texture only has to
 * supply a believable silhouette.
 * ------------------------------------------------------------------ */
function blob(g, x, y, r, a, squash = 1) {
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
  grad.addColorStop(0.0, `rgba(255,255,255,${a})`);
  grad.addColorStop(0.42, `rgba(255,255,255,${a * 0.62})`);
  grad.addColorStop(0.74, `rgba(255,255,255,${a * 0.2})`);
  grad.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.save();
  g.translate(x, y);
  g.scale(1, squash);
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function drawCumulus(g, rng, ox, oy, s, flatBottom) {
  const cx = ox + s * 0.5;
  const cy = oy + s * 0.54;
  const spread = s * 0.3;

  // Spine: three fat lobes across the middle.
  for (let i = 0; i < 3; i++) {
    const t = (i - 1) / 1;
    blob(g, cx + t * spread * 0.95, cy + rng.range(-0.03, 0.05) * s, s * rng.range(0.15, 0.2), 0.62, 1);
  }
  // Crown: billows rising above the spine.
  const crowns = 5 + Math.floor(rng.next() * 3);
  for (let i = 0; i < crowns; i++) {
    const t = rng.range(-1, 1);
    const rise = (1 - Math.abs(t) * 0.72) * rng.range(0.1, 0.24);
    blob(
      g,
      cx + t * spread * 1.05,
      cy - s * rise,
      s * rng.range(0.085, 0.155),
      rng.range(0.42, 0.6),
      1
    );
  }
  // Detail: small nubs around the silhouette so the edge is not smooth.
  const nubs = 9 + Math.floor(rng.next() * 6);
  for (let i = 0; i < nubs; i++) {
    const a = rng.range(0, Math.PI * 2);
    const rr = Math.pow(rng.next(), 0.55);
    blob(
      g,
      cx + Math.cos(a) * spread * 1.15 * rr,
      cy + Math.sin(a) * spread * 0.66 * rr - s * 0.03,
      s * rng.range(0.04, 0.095),
      rng.range(0.25, 0.45),
      1
    );
  }

  if (flatBottom) {
    // Shear the base off with a soft vertical wipe — the flat underside is
    // what makes a cumulus read as sitting on an inversion layer.
    const y0 = oy + s * 0.66;
    const y1 = oy + s * 0.84;
    const gr = g.createLinearGradient(0, y0, 0, y1);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = gr;
    g.fillRect(ox, y0, s, oy + s - y0);
    g.globalCompositeOperation = 'lighter';
  }
}

function drawWisp(g, rng, ox, oy, s) {
  const cy = oy + s * 0.5;
  const n = 11 + Math.floor(rng.next() * 6);
  for (let i = 0; i < n; i++) {
    const t = rng.range(-1, 1);
    const taper = 1 - Math.abs(t) * 0.78;
    blob(
      g,
      ox + s * 0.5 + t * s * 0.4,
      cy + rng.range(-0.09, 0.09) * s * taper,
      s * rng.range(0.09, 0.18) * (0.4 + taper),
      rng.range(0.2, 0.4),
      rng.range(0.18, 0.34)
    );
  }
}

export function makePuffAtlas(rng, tile = 384) {
  const size = tile * 2;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, size, size);

  const cells = [
    [0, 0, 'cumulus', true],
    [1, 0, 'cumulus', true],
    [0, 1, 'crown', false],
    [1, 1, 'wisp', false],
  ];
  for (const [gx, gy, kind, flat] of cells) {
    const ox = gx * tile;
    const oy = gy * tile;
    g.save();
    g.beginPath();
    g.rect(ox, oy, tile, tile);
    g.clip();
    g.globalCompositeOperation = 'lighter';
    if (kind === 'wisp') drawWisp(g, rng, ox, oy, tile);
    else drawCumulus(g, rng, ox, oy, tile, flat);
    g.restore();
  }

  // Sharpen the alpha ramp slightly: canvas gradients are too linear and
  // stacked puffs turn into grey soup without a bit of contrast.
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let a = d[i + 3] / 255;
    if (a > 1) a = 1;
    a = a * a * (3 - 2 * a);
    a = Math.min(1, a * 1.18);
    d[i] = 255;
    d[i + 1] = 255;
    d[i + 2] = 255;
    d[i + 3] = (a * 255) | 0;
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  // No mipmaps: this is an atlas, and mip bleeding between tiles is worse
  // than the slight shimmer on small distant puffs (which we fade out anyway).
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ *
 * Tileable value-noise texture. Packs four independent bands so the
 * cloud-sea shader can build a warped fbm from a handful of taps.
 *   R : 5-octave fbm          (the sea height field)
 *   G : low frequency         (domain warp X)
 *   B : low frequency         (domain warp Z)
 *   A : high frequency detail
 * ------------------------------------------------------------------ */
export function makeNoiseTexture(rng, size = 256) {
  const grids = new Map();
  const grid = (F) => {
    let g = grids.get(F);
    if (!g) {
      g = new Float32Array(F * F);
      for (let i = 0; i < F * F; i++) g[i] = rng.next();
      grids.set(F, g);
    }
    return g;
  };
  const sample = (F, u, v) => {
    const g = grid(F);
    const x = u * F;
    const y = v * F;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    let fx = x - x0;
    let fy = y - y0;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const i0 = ((x0 % F) + F) % F;
    const j0 = ((y0 % F) + F) % F;
    const i1 = (i0 + 1) % F;
    const j1 = (j0 + 1) % F;
    const a = g[j0 * F + i0];
    const b = g[j0 * F + i1];
    const cc = g[j1 * F + i0];
    const dd = g[j1 * F + i1];
    return (a + (b - a) * fx) * (1 - fy) + (cc + (dd - cc) * fx) * fy;
  };

  // Pre-create every grid up front so the draw order is deterministic.
  for (const F of [3, 5, 4, 8, 16, 32, 64]) grid(F);

  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    const v = j / size;
    for (let i = 0; i < size; i++) {
      const u = i / size;
      let f = 0;
      let amp = 1;
      let norm = 0;
      for (const F of [4, 8, 16, 32, 64]) {
        f += sample(F, u, v) * amp;
        norm += amp;
        amp *= 0.52;
      }
      f /= norm;
      let det = 0;
      det += sample(16, u, v) * 0.5;
      det += sample(32, u, v) * 0.3;
      det += sample(64, u, v) * 0.2;
      const k = (j * size + i) * 4;
      data[k] = Math.max(0, Math.min(255, f * 255)) | 0;
      data[k + 1] = (sample(3, u, v) * 255) | 0;
      data[k + 2] = (sample(5, u, v) * 255) | 0;
      data[k + 3] = (det * 255) | 0;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ *
 * Moon: a grey albedo disc with maria and craters. The terminator and
 * the halo are shaded live in the material, so this only carries surface
 * detail plus a disc mask in alpha.
 * ------------------------------------------------------------------ */
export function makeMoonTexture(rng, size = 256) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d', { willReadFrequently: true });
  const r = size * 0.5;

  g.clearRect(0, 0, size, size);
  g.save();
  g.beginPath();
  g.arc(r, r, r * 0.94, 0, Math.PI * 2);
  g.clip();

  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);

  // Maria — broad dark seas.
  for (let i = 0; i < 6; i++) {
    const a = rng.range(0, Math.PI * 2);
    const d = Math.pow(rng.next(), 0.7) * r * 0.68;
    const x = r + Math.cos(a) * d;
    const y = r + Math.sin(a) * d;
    const rad = r * rng.range(0.16, 0.34);
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, 'rgba(112,120,140,0.72)');
    grad.addColorStop(0.7, 'rgba(140,146,164,0.4)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }

  // Craters — dark floor, bright rim.
  for (let i = 0; i < 46; i++) {
    const a = rng.range(0, Math.PI * 2);
    const d = Math.sqrt(rng.next()) * r * 0.9;
    const x = r + Math.cos(a) * d;
    const y = r + Math.sin(a) * d;
    const rad = r * Math.pow(rng.next(), 2.1) * 0.16 + r * 0.012;
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = Math.max(1, rad * 0.28);
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.stroke();
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, 'rgba(120,126,146,0.5)');
    grad.addColorStop(1, 'rgba(160,166,184,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();

  // Soft limb so the disc edge is not aliased.
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = (j * size + i) * 4;
      const dx = (i + 0.5 - r) / r;
      const dy = (j + 0.5 - r) / r;
      const dd = Math.sqrt(dx * dx + dy * dy);
      let a = 1 - (dd - 0.9) / 0.06;
      a = a < 0 ? 0 : a > 1 ? 1 : a;
      d[k + 3] = (a * 255) | 0;
      if (a === 0) {
        d[k] = d[k + 1] = d[k + 2] = 255;
      }
    }
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
