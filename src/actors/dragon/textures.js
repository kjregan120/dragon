/**
 * Procedural skin textures for the dragon.
 *
 * Everything is generated from a seeded Rng into DataTextures — no canvas, no
 * files, no network. One tileable scale field drives three maps:
 *
 *   detail    -> `map`          subtle albedo shading in the scale crevices
 *   normal    -> `normalMap`    the scales themselves, as surface relief
 *   rough     -> `roughnessMap` crevices read rougher than scale crowns
 *
 * The field is periodic in both axes so the tube UVs can repeat freely.
 */
import * as THREE from 'three';

const SIZE = 256;
/** Scale columns / rows per tile. Rows overlap so the scales look layered. */
const NX = 9;
const NY = 15;

/** Periodic value noise on an N x N lattice, bilinear with a smoothstep fade. */
function makeNoise(table) {
  const lat = (i, j, N) => {
    const ii = ((i % N) + N) % N;
    const jj = ((j % N) + N) % N;
    return table[(ii * 71 + jj * 149 + N * 13) & 511];
  };
  return (x, y, N) => {
    const fx = x * N;
    const fy = y * N;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const tx = fx - i;
    const ty = fy - j;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = lat(i, j, N);
    const b = lat(i + 1, j, N);
    const c = lat(i, j + 1, N);
    const d = lat(i + 1, j + 1, N);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
}

function makeTex(data, srgb) {
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function makeDragonTextures(rng) {
  const table = new Float32Array(512);
  for (let i = 0; i < 512; i++) table[i] = rng.next();
  const noise = makeNoise(table);

  const h = new Float32Array(SIZE * SIZE);
  const tone = new Float32Array(SIZE * SIZE);

  for (let py = 0; py < SIZE; py++) {
    const v = (py + 0.5) / SIZE;
    const row0 = Math.floor(v * NY);
    for (let px = 0; px < SIZE; px++) {
      const u = (px + 0.5) / SIZE;
      let best = 0;
      let bestTone = 0.5;
      for (let dr = -2; dr <= 2; dr++) {
        const r = row0 + dr;
        const cy = (r + 0.5) / NY;
        const off = (((r % 2) + 2) % 2) * (0.5 / NX);
        const col0 = Math.floor(u * NX - off * NX);
        for (let dc = -1; dc <= 1; dc++) {
          const c = col0 + dc;
          const cx = (c + 0.5) / NX + off;
          let dx = u - cx;
          dx -= Math.round(dx);
          let dy = v - cy;
          dy -= Math.round(dy);
          const ex = (dx * NX) / 0.60;
          // Scales are taller than the row pitch, so they shingle.
          const ey = (dy * NY) / 1.45;
          const e = ex * ex + ey * ey;
          if (e < 1) {
            // Crown biased toward the upper half of the scale, sharp lower lip.
            const hh = Math.sqrt(1 - e) * (0.72 + 0.28 * (1 - Math.min(1, Math.abs(dy) * NY)));
            if (hh > best) {
              best = hh;
              bestTone = table[(((((c % NX) + NX) % NX) * 37 + (((r % NY) + NY) % NY) * 91) & 511)];
            }
          }
        }
      }
      const fine = noise(u, v, 40) - 0.5;
      const i = py * SIZE + px;
      h[i] = Math.min(1, Math.max(0, best + fine * 0.13));
      tone[i] = bestTone;
    }
  }

  // ---- detail albedo + roughness ----
  const detail = new Uint8Array(SIZE * SIZE * 4);
  const rough = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const hh = h[i];
    // Crevices darken, crowns lift a touch. Per-scale tone keeps it organic.
    const shade = 0.80 + 0.20 * Math.pow(hh, 0.65);
    const vary = 0.94 + 0.13 * tone[i];
    const d = Math.min(1, shade * vary);
    const c = Math.round(d * 255);
    detail[i * 4] = c;
    detail[i * 4 + 1] = c;
    detail[i * 4 + 2] = Math.round(Math.min(1, d * 1.01) * 255);
    detail[i * 4 + 3] = 255;
    const rg = Math.round((0.72 + 0.32 * (1 - hh)) * 255);
    rough[i * 4] = 255;
    rough[i * 4 + 1] = Math.min(255, rg);
    rough[i * 4 + 2] = 0;
    rough[i * 4 + 3] = 255;
  }

  // ---- normal map (periodic sobel) ----
  const normal = new Uint8Array(SIZE * SIZE * 4);
  const at = (x, y) => h[(((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)];
  const STR = 2.6;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const gx =
        at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy =
        at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -gx * STR;
      let ny = -gy * STR;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      const i = (y * SIZE + x) * 4;
      normal[i] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[i + 2] = Math.round((nz / len) * 0.5 * 255 + 127.5);
      normal[i + 3] = 255;
    }
  }

  return {
    detail: makeTex(detail, true),
    normal: makeTex(normal, false),
    rough: makeTex(rough, false),
  };
}
