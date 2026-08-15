/**
 * Geometry construction kit for the prop library.
 *
 * Everything a prop needs is accumulated into a MeshBuilder: position, normal,
 * vertex colour and a per-vertex `aSway` weight that the wind shader reads. All
 * props therefore collapse to a single BufferGeometry with one material, which
 * is what keeps an entire forest inside one draw call.
 *
 * No colours are chosen here — callers pass biome palette colours in.
 */
import * as THREE from 'three';

const _m3 = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();
const IDENTITY = new THREE.Matrix4();

function toColor(c) {
  if (c === undefined || c === null) return _c.setRGB(1, 1, 1);
  if (c.isColor) return c;
  return _c.set(c);
}

export class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.swy = [];
    this.idx = [];
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  get triCount() {
    return this.idx.length / 3;
  }

  /**
   * Append a source geometry, transformed.
   * @param {THREE.BufferGeometry} geo
   * @param {THREE.Matrix4|null} matrix
   * @param {{color?, sway?}} opts  colour/sway may be constants or fn(pos, normal, i)
   */
  add(geo, matrix, opts = {}) {
    const p = geo.getAttribute('position');
    if (!p) return this;
    let na = geo.getAttribute('normal');
    if (!na) {
      geo.computeVertexNormals();
      na = geo.getAttribute('normal');
    }
    const index = geo.getIndex();
    const base = this.vertexCount;
    const mat = matrix || IDENTITY;
    _m3.getNormalMatrix(mat);

    const colFn = typeof opts.color === 'function' ? opts.color : null;
    const solid = colFn ? null : toColor(opts.color).clone();
    const swayFn = typeof opts.sway === 'function' ? opts.sway : null;
    const swayVal = swayFn ? 0 : opts.sway || 0;

    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).applyMatrix4(mat);
      _n.fromBufferAttribute(na, i).applyMatrix3(_m3).normalize();
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      const c = colFn ? colFn(_v, _n, i) : solid;
      this.col.push(c.r, c.g, c.b);
      this.swy.push(swayFn ? swayFn(_v, _n, i) : swayVal);
    }

    if (index) {
      for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
    return this;
  }

  /** Append another builder's contents, optionally transformed. */
  addBuilder(mb, matrix = null, swayBias = 0) {
    const base = this.vertexCount;
    const n = mb.vertexCount;
    if (matrix) _m3.getNormalMatrix(matrix);
    for (let i = 0; i < n; i++) {
      _v.set(mb.pos[i * 3], mb.pos[i * 3 + 1], mb.pos[i * 3 + 2]);
      _n.set(mb.nrm[i * 3], mb.nrm[i * 3 + 1], mb.nrm[i * 3 + 2]);
      if (matrix) {
        _v.applyMatrix4(matrix);
        _n.applyMatrix3(_m3).normalize();
      }
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.col.push(mb.col[i * 3], mb.col[i * 3 + 1], mb.col[i * 3 + 2]);
      this.swy.push(Math.min(1, mb.swy[i] + swayBias));
    }
    for (let i = 0; i < mb.idx.length; i++) this.idx.push(base + mb.idx[i]);
    return this;
  }

  /** Raw triangle push, used by the blade/ribbon generators. */
  tri(a, b, c, nrm, colA, colB, colC, sA, sB, sC) {
    const base = this.vertexCount;
    const pts = [a, b, c];
    const cols = [colA, colB, colC || colB];
    const sws = [sA, sB, sC === undefined ? sB : sC];
    for (let i = 0; i < 3; i++) {
      this.pos.push(pts[i].x, pts[i].y, pts[i].z);
      this.nrm.push(nrm.x, nrm.y, nrm.z);
      this.col.push(cols[i].r, cols[i].g, cols[i].b);
      this.swy.push(sws[i]);
    }
    this.idx.push(base, base + 1, base + 2);
    return this;
  }

  /**
   * Low-level vertex push. Returns the vertex index so callers can stitch their
   * own topology — grass blades and petals are cheaper built this way than by
   * allocating a BufferGeometry each.
   */
  vert(p, n, c, s = 0) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.col.push(c.r, c.g, c.b);
    this.swy.push(s);
    return this.pos.length / 3 - 1;
  }

  face(a, b, c) {
    this.idx.push(a, b, c);
    return this;
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.swy, 1));
    const Arr = this.vertexCount > 65000 ? Uint32Array : Uint16Array;
    g.setIndex(new THREE.BufferAttribute(new Arr(this.idx), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ---------------------------------------------------------------- helpers ---

/** Deterministic value hash in [0,1) from three floats. No Math.random. */
export function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth-ish 3D value noise built on hash3. Cheap, deterministic, seamless enough. */
export function vnoise3(x, y, z) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  let acc = 0;
  for (let dz = 0; dz < 2; dz++) {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const wx = dx ? u : 1 - u;
        const wy = dy ? v : 1 - v;
        const wz = dz ? w : 1 - w;
        acc += wx * wy * wz * hash3(xi + dx, yi + dy, zi + dz);
      }
    }
  }
  return acc * 2 - 1;
}

/**
 * A tapered tube swept along a poly-line using parallel transport frames.
 * Used for trunks, branches, ropes, vines and cables.
 */
export function tubeGeometry(pts, radii, radial = 6, opts = {}) {
  const n = pts.length;
  const tangents = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a);
    if (t.lengthSq() < 1e-9) t.set(0, 1, 0);
    tangents.push(t.normalize());
  }

  // Seed a frame perpendicular to the first tangent.
  let normal = new THREE.Vector3(1, 0, 0);
  if (Math.abs(tangents[0].x) > 0.85) normal.set(0, 1, 0);
  normal.crossVectors(tangents[0], normal).normalize();

  const positions = [];
  const normals = [];
  const indices = [];
  const binorm = new THREE.Vector3();
  const prevT = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const twist = opts.twist || 0;
  const ribs = opts.ribs || 0;

  for (let i = 0; i < n; i++) {
    if (i > 0) {
      prevT.copy(tangents[i - 1]);
      axis.crossVectors(prevT, tangents[i]);
      const len = axis.length();
      if (len > 1e-6) {
        axis.divideScalar(len);
        const ang = Math.acos(THREE.MathUtils.clamp(prevT.dot(tangents[i]), -1, 1));
        q.setFromAxisAngle(axis, ang);
        normal.applyQuaternion(q).normalize();
      }
    }
    binorm.crossVectors(tangents[i], normal).normalize();
    const r = radii[i];
    const tw = twist * (i / (n - 1));
    for (let s = 0; s < radial; s++) {
      const a = (s / radial) * Math.PI * 2 + tw;
      const wob = ribs ? 1 + ribs * Math.cos(a * 3 + i * 0.8) : 1;
      const cx = Math.cos(a) * r * wob;
      const cy = Math.sin(a) * r * wob;
      const px = pts[i].x + normal.x * cx + binorm.x * cy;
      const py = pts[i].y + normal.y * cx + binorm.y * cy;
      const pz = pts[i].z + normal.z * cx + binorm.z * cy;
      positions.push(px, py, pz);
      const nx = normal.x * Math.cos(a) + binorm.x * Math.sin(a);
      const ny = normal.y * Math.cos(a) + binorm.y * Math.sin(a);
      const nz = normal.z * Math.cos(a) + binorm.z * Math.sin(a);
      normals.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < n - 1; i++) {
    for (let s = 0; s < radial; s++) {
      const sn = (s + 1) % radial;
      const a = i * radial + s;
      const b = i * radial + sn;
      const c = (i + 1) * radial + s;
      const d = (i + 1) * radial + sn;
      indices.push(a, c, d, a, d, b);
    }
  }

  // Cap the tip so branch ends do not read as hollow pipes.
  if (opts.cap !== false) {
    const tipIdx = positions.length / 3;
    positions.push(pts[n - 1].x, pts[n - 1].y, pts[n - 1].z);
    normals.push(tangents[n - 1].x, tangents[n - 1].y, tangents[n - 1].z);
    const ring = (n - 1) * radial;
    for (let s = 0; s < radial; s++) {
      indices.push(ring + s, tipIdx, ring + ((s + 1) % radial));
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  return g;
}

/**
 * A faceted lump: displaced icosahedron, flat shaded. The workhorse for rocks,
 * boulders, canopy puffs and rubble.
 */
export function faceted(seed, opts = {}) {
  const detail = opts.detail ?? 1;
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const jitter = opts.jitter ?? 0.28;
  const freq = opts.freq ?? 1.6;
  const lobes = opts.lobes ?? 0.24;
  const sx = opts.sx ?? 1;
  const sy = opts.sy ?? 1;
  const sz = opts.sz ?? 1;
  const flatten = opts.flatten ?? 0; // 0..1 clips the underside flat

  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i);
    const nx = _v.x;
    const ny = _v.y;
    const nz = _v.z;
    let r = 1;
    r += vnoise3(nx * freq + seed, ny * freq + seed * 1.7, nz * freq + seed * 2.3) * jitter;
    r += vnoise3(nx * freq * 2.4 + seed * 3.1, ny * freq * 2.4, nz * freq * 2.4) * jitter * 0.45;
    r += lobes * Math.cos(Math.atan2(nz, nx) * (2 + Math.floor(seed * 3) % 3) + seed * 6.2) * (1 - Math.abs(ny));
    _v.set(nx * r * sx, ny * r * sy, nz * r * sz);
    if (flatten > 0 && _v.y < -sy * (1 - flatten)) _v.y = -sy * (1 - flatten);
    p.setXYZ(i, _v.x, _v.y, _v.z);
  }

  const out = opts.smooth ? g : g.toNonIndexed();
  if (!opts.smooth) g.dispose();
  out.computeVertexNormals();
  return out;
}

/** A convex faceted prism — crystals, obelisks, shards. */
export function prism(sides, opts = {}) {
  const rBot = opts.rBot ?? 1;
  const rTop = opts.rTop ?? 0.25;
  const h = opts.h ?? 3;
  const tipH = opts.tipH ?? 0.9;
  const jitter = opts.jitter ?? 0;
  const seed = opts.seed ?? 0;
  const positions = [];
  const indices = [];
  const ringsY = [0, h * 0.12, h];
  const ringsR = [rBot * 0.86, rBot, rTop];
  for (let ri = 0; ri < ringsY.length; ri++) {
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const jr = 1 + (jitter ? (hash3(s, ri, seed) - 0.5) * jitter : 0);
      positions.push(Math.cos(a) * ringsR[ri] * jr, ringsY[ri], Math.sin(a) * ringsR[ri] * jr);
    }
  }
  for (let ri = 0; ri < ringsY.length - 1; ri++) {
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      const a = ri * sides + s;
      const b = ri * sides + sn;
      const c = (ri + 1) * sides + s;
      const d = (ri + 1) * sides + sn;
      indices.push(a, c, d, a, d, b);
    }
  }
  const top = positions.length / 3;
  positions.push(0, h + tipH, 0);
  const last = (ringsY.length - 1) * sides;
  for (let s = 0; s < sides; s++) indices.push(last + s, top, last + ((s + 1) % sides));
  const bot = positions.length / 3;
  positions.push(0, -0.05, 0);
  for (let s = 0; s < sides; s++) indices.push(s, ((s + 1) % sides), bot);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}

/**
 * A weathered stone block: a box with chamfered, chipped corners so ruins never
 * read as programmer boxes.
 */
export function stoneBlock(seed, w, h, d, chip = 0.12) {
  const g = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i);
    const n = vnoise3(_v.x * 2.1 + seed, _v.y * 2.1 + seed * 1.3, _v.z * 2.1 + seed * 2.7);
    const edge =
      (Math.abs(_v.x) > w * 0.24 ? 1 : 0) +
      (Math.abs(_v.y) > h * 0.24 ? 1 : 0) +
      (Math.abs(_v.z) > d * 0.24 ? 1 : 0);
    const k = edge >= 2 ? chip : chip * 0.35;
    _v.x += n * k * w;
    _v.y += vnoise3(_v.z * 3.3, seed, _v.x * 3.3) * k * h;
    _v.z += vnoise3(seed * 4.4, _v.x * 2.7, _v.y * 2.7) * k * d;
    p.setXYZ(i, _v.x, _v.y, _v.z);
  }
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}

/** Shared scratch matrix pool — avoids allocation inside the build loops. */
export const M = {
  a: new THREE.Matrix4(),
  b: new THREE.Matrix4(),
  q: new THREE.Quaternion(),
  v: new THREE.Vector3(),
  s: new THREE.Vector3(),
  e: new THREE.Euler(),
};

export function trs(pos, rotEuler, scale, out = new THREE.Matrix4()) {
  M.e.set(rotEuler.x || 0, rotEuler.y || 0, rotEuler.z || 0);
  M.q.setFromEuler(M.e);
  M.s.set(scale.x ?? scale, scale.y ?? scale, scale.z ?? scale);
  return out.compose(pos, M.q, M.s);
}

/**
 * A folded ribbon swept along a poly-line — palm fronds, willow strands, vines,
 * banners. Three vertices per row (left, raised spine, right) so the strip has a
 * visible crease instead of reading as a flat sticker.
 */
export function ribbon(pts, widths, opts = {}) {
  const n = pts.length;
  const up = opts.up || new THREE.Vector3(0, 1, 0);
  const fold = opts.fold ?? 0.35;
  const positions = [];
  const normals = [];
  const indices = [];
  const t = new THREE.Vector3();
  const side = new THREE.Vector3();
  const nor = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    t.subVectors(b, a);
    if (t.lengthSq() < 1e-9) t.set(0, 1, 0);
    t.normalize();
    side.crossVectors(t, up);
    if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
    side.normalize();
    nor.crossVectors(side, t).normalize();
    const w = widths[i];
    // left, spine (lifted along the normal), right
    positions.push(pts[i].x - side.x * w, pts[i].y - side.y * w, pts[i].z - side.z * w);
    normals.push(nor.x, nor.y, nor.z);
    positions.push(
      pts[i].x + nor.x * w * fold,
      pts[i].y + nor.y * w * fold,
      pts[i].z + nor.z * w * fold
    );
    normals.push(nor.x, nor.y, nor.z);
    positions.push(pts[i].x + side.x * w, pts[i].y + side.y * w, pts[i].z + side.z * w);
    normals.push(nor.x, nor.y, nor.z);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    indices.push(a, a + 1, b + 1, a, b + 1, b);
    indices.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  return g;
}

/** Blend two hex/Color values into `out`. */
export function mixColor(out, a, b, t) {
  out.set(a);
  _c.set(b);
  out.lerp(_c, t);
  return out;
}
