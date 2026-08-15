/**
 * The prop library.
 *
 * Everything the world is dressed with is grown here from the biome palette and
 * a deterministic Rng: no two trees share a silhouette, and every colour in the
 * result traces back to `biome.foliage` / `biome.rock` / `biome.accent`.
 *
 * Each builder returns a `MeshBuilder` (position + normal + vertex colour +
 * per-vertex `aSway` weight) so the caller can bake it to one geometry and feed
 * an InstancedMesh, or fold it into a merged island mesh.
 *
 * Vertex budget matters: a tree is ~400-700 vertices, a grass tuft is 30, and
 * there are tens of thousands of the latter.
 */
import * as THREE from 'three';
import { MeshBuilder, faceted, prism, stoneBlock, tubeGeometry, ribbon, trs } from './Build.js';

const UP = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _e = { x: 0, y: 0, z: 0 };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Flat-shaded low-poly reads as mud unless the faces carry their own gradient.
 * Every builder tints by face normal: skyward faces catch light, undersides go
 * toward the shadow. This is the whole reason the props look painted.
 */
function shade(base, up = 0.22, down = 0.18) {
  return (v, n) => _c.copy(base).multiplyScalar(1 - down + (up + down) * (n.y * 0.5 + 0.5));
}

/** As `shade`, but also ramps bottom-to-top between two colours. */
function shadeGrad(bottom, top, y0, y1, up = 0.2, down = 0.16) {
  return (v, n) => {
    _c.copy(bottom).lerp(top, clamp01((v.y - y0) / (y1 - y0 || 1)));
    return _c.multiplyScalar(1 - down + (up + down) * (n.y * 0.5 + 0.5));
  };
}

function tint(hex, rng, h = 0.03, s = 0.09, l = 0.09) {
  return new THREE.Color(hex).offsetHSL(rng.range(-h, h), rng.range(-s, s), rng.range(-l, l));
}

/** Rotate `dir` by `ang` away from itself, around azimuth `az` of its own frame. */
function splay(dir, az, ang, out = new THREE.Vector3()) {
  _v2.set(0, 1, 0);
  if (Math.abs(dir.y) > 0.94) _v2.set(1, 0, 0);
  _v2.crossVectors(dir, _v2).normalize();
  _v3.crossVectors(dir, _v2).normalize();
  out.copy(dir).multiplyScalar(Math.cos(ang));
  out.addScaledVector(_v2, Math.sin(ang) * Math.cos(az));
  out.addScaledVector(_v3, Math.sin(ang) * Math.sin(az));
  return out.normalize();
}

// ============================================================== palette =====

export function makePalette(biome) {
  const f = biome.foliage;
  return {
    canopyA: new THREE.Color(f.canopyA),
    canopyB: new THREE.Color(f.canopyB),
    canopyC: new THREE.Color(f.canopyC),
    trunk: new THREE.Color(f.trunk),
    grass: new THREE.Color(f.grass),
    flowerA: new THREE.Color(f.flowerA),
    flowerB: new THREE.Color(f.flowerB),
    rock: new THREE.Color(biome.rock.base),
    rockAccent: new THREE.Color(biome.rock.accent),
    accent: new THREE.Color(biome.accent),
    ground: new THREE.Color(biome.ground.base),
    groundPeak: new THREE.Color(biome.ground.peak),
    sand: new THREE.Color(biome.ground.sand),
    cliff: new THREE.Color(biome.ground.cliff),
    foam: new THREE.Color(biome.water.foam),
    id: biome.id,
  };
}

// ================================================================= trees =====

const TREE_CFG = {
  broadleaf: {
    h: [6.5, 11.5], trunkR: 0.30, depth: 3, split: [2, 3], spread: 0.62, shrink: 0.68,
    radShrink: 0.56, taper: 0.66, bend: 0.20, droop: 0.06, lean: 0.05, gnarl: 0.16,
    canopy: 'puffs', puff: 1.55, puffs: [2, 3],
  },
  umbrella: {
    h: [7, 12.5], trunkR: 0.38, depth: 2, split: [4, 5], spread: 1.0, shrink: 0.54,
    radShrink: 0.46, taper: 0.58, bend: 0.30, droop: -0.06, lean: 0.03, gnarl: 0.10,
    canopy: 'flat', puff: 2.5,
  },
  birch: {
    h: [8.5, 14], trunkR: 0.19, depth: 3, split: [2, 2], spread: 0.40, shrink: 0.60,
    radShrink: 0.60, taper: 0.72, bend: 0.11, droop: 0.12, lean: 0.10, gnarl: 0.06,
    canopy: 'puffs', puff: 1.05, puffs: [1, 2], pale: true,
  },
  willow: {
    h: [5.5, 8.5], trunkR: 0.46, depth: 2, split: [3, 4], spread: 0.88, shrink: 0.62,
    radShrink: 0.50, taper: 0.54, bend: 0.36, droop: 0.20, lean: 0.02, gnarl: 0.22,
    canopy: 'droop', puff: 1.1,
  },
  deadwood: {
    h: [4.5, 9.5], trunkR: 0.27, depth: 4, split: [2, 3], spread: 0.74, shrink: 0.66,
    radShrink: 0.62, taper: 0.48, bend: 0.38, droop: 0.02, lean: 0.13, gnarl: 0.40,
    canopy: 'none',
  },
  crystaltree: {
    h: [5, 9.5], trunkR: 0.26, depth: 3, split: [2, 3], spread: 0.70, shrink: 0.62,
    radShrink: 0.58, taper: 0.52, bend: 0.20, droop: -0.02, lean: 0.04, gnarl: 0.18,
    canopy: 'shards', puff: 0.9,
  },
};

export const TREES_BY_BIOME = {
  sunhaven: ['broadleaf', 'umbrella', 'broadleaf'],
  emberfall: ['broadleaf', 'birch', 'umbrella'],
  duskmere: ['willow', 'deadwood', 'birch'],
  frostspire: ['conifer', 'conifer', 'deadwood'],
  cinderpeak: ['deadwood', 'conifer', 'deadwood'],
  verdant: ['palm', 'broadleaf', 'umbrella'],
  arcanum: ['crystaltree', 'deadwood', 'crystaltree'],
};

/**
 * A tree. `species` picks the generator; everything else is drawn from `rng`,
 * so calling this three times with the same species yields three trees that
 * are recognisably the same kind and obviously not the same individual.
 * Returns `{ mb, height, radius }` — radius is the trunk collision radius.
 */
export function buildTree(rng, species, pal) {
  if (species === 'conifer') return buildConifer(rng, pal);
  if (species === 'palm') return buildPalm(rng, pal);
  const cfg = TREE_CFG[species] || TREE_CFG.broadleaf;
  const mb = new MeshBuilder();
  const H = rng.range(cfg.h[0], cfg.h[1]);

  const barkBase = cfg.pale
    ? new THREE.Color(pal.trunk).lerp(pal.groundPeak, 0.62)
    : tint(pal.trunk, rng, 0.02, 0.06, 0.07);
  const barkTop = barkBase.clone().offsetHSL(0, -0.05, cfg.pale ? 0.06 : 0.09);
  const leafBase = tint(
    rng.next() < 0.5 ? pal.canopyA : pal.canopyB, rng, 0.025, 0.1, 0.07
  );
  const leafTop = new THREE.Color(pal.canopyC).offsetHSL(0, 0, 0.03);

  const ctx = {
    cfg, H, pal, mb, rng,
    bark: shadeGrad(barkBase, barkTop, 0, H * 0.9, 0.2, 0.22),
    leafBase, leafTop,
    canopyRadius: 0,
  };

  const lean = rng.range(0, Math.PI * 2);
  const dir = new THREE.Vector3(Math.cos(lean) * cfg.lean, 1, Math.sin(lean) * cfg.lean).normalize();
  grow(ctx, new THREE.Vector3(0, 0, 0), dir, H * (cfg.depth >= 3 ? 0.42 : 0.58), cfg.trunkR * rng.range(0.85, 1.2), cfg.depth);

  // Roots flaring into the ground stop the trunk reading as a pole stuck in mud.
  const nRoots = rng.int(3, 5);
  for (let i = 0; i < nRoots; i++) {
    const a = (i / nRoots) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const rr = cfg.trunkR * rng.range(1.5, 2.6);
    const g = faceted(rng.next() * 9 + 3, {
      detail: 0, jitter: 0.3, sx: rr * 0.5, sy: cfg.trunkR * 0.85, sz: rr,
    });
    _e.x = 0; _e.y = a; _e.z = 0;
    mb.add(g, trs(_v.set(Math.cos(a) * rr * 0.5, cfg.trunkR * 0.2, Math.sin(a) * rr * 0.5), _e, 1, _m), {
      color: shade(barkBase, 0.16, 0.24), sway: 0,
    });
    g.dispose();
  }

  return { mb, height: H, radius: Math.max(0.38, cfg.trunkR * 1.7), canopy: ctx.canopyRadius };
}

function grow(ctx, from, dir, len, rad, depth) {
  const { cfg, rng, mb, H } = ctx;
  const isTrunk = depth === cfg.depth;
  const segs = isTrunk ? 5 : 3;

  _v2.set(-dir.z, 0, dir.x);
  if (_v2.lengthSq() < 1e-6) _v2.set(1, 0, 0);
  _v2.normalize();
  const bendMag = len * cfg.bend * rng.range(0.4, 1.5) * rng.sign();
  const bend = _v2.clone().multiplyScalar(bendMag);
  bend.y += isTrunk ? len * 0.04 : -len * cfg.droop;

  const pts = [];
  const radii = [];
  const tipR = rad * cfg.taper;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = new THREE.Vector3(
      from.x + dir.x * len * t + bend.x * t * t,
      from.y + dir.y * len * t + bend.y * t * t,
      from.z + dir.z * len * t + bend.z * t * t
    );
    if (i > 0 && i < segs) {
      const g = cfg.gnarl * rad;
      p.x += rng.gauss(0, g);
      p.z += rng.gauss(0, g);
      p.y += rng.gauss(0, g * 0.4);
    }
    pts.push(p);
    radii.push(rad + (tipR - rad) * t);
  }
  if (isTrunk) radii[0] = rad * 1.5;

  const geo = tubeGeometry(pts, radii, isTrunk ? 6 : 4, { ribs: isTrunk ? 0.09 : 0 });
  mb.add(geo, null, { color: ctx.bark, sway: (v) => swayAt(v.y, H) * 0.55 });
  geo.dispose();

  const end = pts[segs];
  const endDir = new THREE.Vector3(
    dir.x * len + 2 * bend.x, dir.y * len + 2 * bend.y, dir.z * len + 2 * bend.z
  ).normalize();

  if (depth <= 1) {
    canopyAt(ctx, end, endDir, rad);
    return;
  }

  const n = rng.int(cfg.split[0], cfg.split[1]);
  const az0 = rng.range(0, Math.PI * 2);
  for (let i = 0; i < n; i++) {
    const az = az0 + (i / n) * Math.PI * 2 + rng.gauss(0, 0.35);
    const ang = cfg.spread * rng.range(0.65, 1.4);
    const nd = splay(endDir, az, ang);
    grow(ctx, end, nd, len * cfg.shrink * rng.range(0.8, 1.15), rad * cfg.radShrink, depth - 1);
  }
  // One low limb off the trunk breaks the tuning-fork symmetry of pure recursion.
  if (isTrunk && cfg.canopy !== 'none' && rng.bool(0.5)) {
    const az = rng.range(0, Math.PI * 2);
    const mid = pts[Math.max(1, segs - 2)];
    grow(ctx, mid, splay(dir, az, cfg.spread * 1.35), len * cfg.shrink * 0.8, rad * cfg.radShrink * 0.9, depth - 2);
  }
}

function swayAt(y, H) {
  const t = clamp01(y / H);
  return t * t * (3 - 2 * t);
}

function canopyAt(ctx, at, dir, rad) {
  const { cfg, rng, mb, H, pal } = ctx;
  ctx.canopyRadius = Math.max(ctx.canopyRadius, Math.hypot(at.x, at.z) + (cfg.puff || 0));

  if (cfg.canopy === 'none') {
    // Charred / bare: a few splintered twigs instead of leaves.
    for (let i = 0; i < 2; i++) {
      const g = faceted(rng.next() * 20, { detail: 0, jitter: 0.5, sx: rad * 0.9, sy: rad * 2.4, sz: rad * 0.9 });
      _e.x = rng.range(-0.6, 0.6); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.6, 0.6);
      mb.add(g, trs(_v.copy(at).addScaledVector(dir, rad * 1.6 * i), _e, 1, _m), {
        color: shade(ctx.leafBase, 0.18, 0.22), sway: swayAt(at.y, H) * 0.7,
      });
      g.dispose();
    }
    return;
  }

  if (cfg.canopy === 'shards') {
    const n = rng.int(2, 4);
    for (let i = 0; i < n; i++) {
      const s = cfg.puff * rng.range(0.5, 1.1);
      const g = prism(rng.int(4, 6), {
        rBot: s * 0.42, rTop: s * 0.16, h: s * 1.2, tipH: s * 0.8, jitter: 0.3, seed: rng.next() * 7,
      });
      _e.x = rng.range(-2.6, 2.6); _e.y = rng.range(0, 6.28); _e.z = rng.range(-2.6, 2.6);
      const p = _v.copy(at).addScaledVector(dir, s * 0.5);
      p.x += rng.gauss(0, s * 0.8);
      p.y += rng.gauss(0, s * 0.7);
      p.z += rng.gauss(0, s * 0.8);
      const col = pal.accent.clone().lerp(pal.canopyC, rng.range(0.1, 0.55));
      mb.add(g, trs(p, _e, 1, _m), { color: shade(col, 0.3, 0.1), sway: swayAt(at.y, H) * 0.4 });
      g.dispose();
    }
    return;
  }

  if (cfg.canopy === 'droop') {
    const n = rng.int(4, 7);
    for (let i = 0; i < n; i++) {
      const L = rng.range(2.2, 4.6);
      const a = rng.range(0, Math.PI * 2);
      const outR = rng.range(0.3, 1.5);
      const segs = 5;
      const pts = [];
      const widths = [];
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        pts.push(new THREE.Vector3(
          at.x + Math.cos(a) * outR * Math.sqrt(t) + dir.x * 0.3,
          at.y - L * t * t * 0.92 + L * 0.06 * (1 - t),
          at.z + Math.sin(a) * outR * Math.sqrt(t) + dir.z * 0.3
        ));
        widths.push((0.30 - 0.22 * t) * rng.range(0.85, 1.2));
      }
      const g = ribbon(pts, widths, { fold: 0.5 });
      mb.add(g, null, {
        color: shadeGrad(ctx.leafBase, ctx.leafTop, at.y - L, at.y, 0.24, 0.2),
        sway: (v) => 0.35 + 0.65 * clamp01((at.y - v.y) / L),
      });
      g.dispose();
    }
    return;
  }

  const flat = cfg.canopy === 'flat';
  const n = flat ? rng.int(2, 3) : rng.int(cfg.puffs[0], cfg.puffs[1]);
  for (let i = 0; i < n; i++) {
    const s = cfg.puff * rng.range(0.72, 1.3);
    const g = faceted(rng.next() * 31, {
      detail: 0,
      jitter: 0.36,
      lobes: 0.2,
      sx: rng.range(0.95, 1.35),
      sy: flat ? rng.range(0.4, 0.58) : rng.range(0.68, 1.0),
      sz: rng.range(0.95, 1.35),
    });
    const p = _v.copy(at).addScaledVector(dir, s * (flat ? 0.15 : 0.42));
    p.x += rng.gauss(0, s * 0.42);
    p.y += rng.gauss(0, s * (flat ? 0.16 : 0.3));
    p.z += rng.gauss(0, s * 0.42);
    _e.x = rng.range(-0.4, 0.4); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.4, 0.4);
    const col = ctx.leafBase.clone().lerp(ctx.leafTop, rng.range(0, 0.6));
    mb.add(g, trs(p, _e, s, _m), {
      color: shadeGrad(col.clone().multiplyScalar(0.78), col, p.y - s, p.y + s * 0.9, 0.26, 0.24),
      sway: swayAt(p.y, H) * 1.0,
    });
    g.dispose();
  }
}

function buildConifer(rng, pal) {
  const mb = new MeshBuilder();
  const H = rng.range(7, 15);
  const baseR = rng.range(1.5, 2.6);
  const trunkR = rng.range(0.17, 0.28);
  const bark = tint(pal.trunk, rng, 0.02, 0.06, 0.06);
  const needle = tint(rng.bool() ? pal.canopyA : pal.canopyB, rng, 0.02, 0.1, 0.07);
  const needleTip = new THREE.Color(pal.canopyC);

  // Trunk, leaning a touch so a stand of firs is not a bed of nails.
  const leanA = rng.range(0, Math.PI * 2);
  const leanK = rng.range(0.01, 0.07);
  const pts = [];
  const radii = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    pts.push(new THREE.Vector3(Math.cos(leanA) * leanK * H * t * t, H * t, Math.sin(leanA) * leanK * H * t * t));
    radii.push(trunkR * (1.6 - 1.2 * t) + 0.03);
  }
  const tg = tubeGeometry(pts, radii, 5, {});
  mb.add(tg, null, { color: shade(bark, 0.18, 0.24), sway: (v) => swayAt(v.y, H) * 0.4 });
  tg.dispose();

  const tiers = rng.int(6, 9);
  for (let i = 0; i < tiers; i++) {
    const t = 0.16 + (i / (tiers - 1)) * 0.8;
    const y = H * t;
    const r = baseR * Math.pow(1 - t, 0.85) * rng.range(0.86, 1.14) + 0.16;
    const th = H * 0.2 * rng.range(0.8, 1.25);
    const g = new THREE.ConeGeometry(r, th, 7, 1, true);
    const pa = g.getAttribute('position');
    for (let k = 0; k < pa.count; k++) {
      _v.fromBufferAttribute(pa, k);
      _v.x *= 1 + (((k * 7919) % 13) / 13 - 0.5) * 0.34;
      _v.z *= 1 + (((k * 6151) % 11) / 11 - 0.5) * 0.34;
      _v.y -= _v.lengthSq() > 0 ? Math.hypot(_v.x, _v.z) * 0.22 : 0;
      pa.setXYZ(k, _v.x, _v.y, _v.z);
    }
    const flat = g.toNonIndexed();
    g.dispose();
    flat.computeVertexNormals();
    const cx = Math.cos(leanA) * leanK * H * t * t;
    const cz = Math.sin(leanA) * leanK * H * t * t;
    _e.x = rng.range(-0.05, 0.05); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.05, 0.05);
    mb.add(flat, trs(_v.set(cx, y + th * 0.32, cz), _e, 1, _m), {
      color: shadeGrad(needle.clone().multiplyScalar(0.7), needle.clone().lerp(needleTip, 0.35), y - th, y + th, 0.22, 0.26),
      sway: swayAt(y, H) * 0.8,
    });
    flat.dispose();
  }

  // A spire so the top does not look chopped.
  const tip = new THREE.ConeGeometry(baseR * 0.22, H * 0.16, 6);
  const tipFlat = tip.toNonIndexed();
  tip.dispose();
  tipFlat.computeVertexNormals();
  _e.x = 0; _e.y = 0; _e.z = 0;
  mb.add(tipFlat, trs(_v.set(pts[4].x, H * 1.02, pts[4].z), _e, 1, _m), {
    color: shade(needle.clone().lerp(needleTip, 0.4), 0.24, 0.2), sway: 1.0,
  });
  tipFlat.dispose();

  return { mb, height: H, radius: Math.max(0.4, trunkR * 2.2), canopy: baseR };
}

function buildPalm(rng, pal) {
  const mb = new MeshBuilder();
  const H = rng.range(8, 15);
  const trunkR = rng.range(0.20, 0.32);
  const bark = tint(pal.trunk, rng, 0.02, 0.07, 0.08);
  const curveA = rng.range(0, Math.PI * 2);
  const curveK = rng.range(0.07, 0.26);

  const pts = [];
  const radii = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push(new THREE.Vector3(Math.cos(curveA) * curveK * H * t * t, H * t, Math.sin(curveA) * curveK * H * t * t));
    radii.push(trunkR * (1.55 - 0.75 * t));
  }
  const tg = tubeGeometry(pts, radii, 6, { ribs: 0.14 });
  mb.add(tg, null, {
    color: shadeGrad(bark.clone().multiplyScalar(0.82), bark.clone().offsetHSL(0, -0.04, 0.1), 0, H, 0.2, 0.22),
    sway: (v) => swayAt(v.y, H) * 0.7,
  });
  tg.dispose();

  const top = pts[6];
  const nF = rng.int(7, 10);
  const az0 = rng.range(0, Math.PI * 2);
  const leafA = tint(pal.canopyB, rng, 0.02, 0.1, 0.06);
  const leafB = new THREE.Color(pal.canopyC);
  for (let i = 0; i < nF; i++) {
    const a = az0 + (i / nF) * Math.PI * 2 + rng.gauss(0, 0.2);
    const L = rng.range(2.6, 4.6);
    const droop = rng.range(0.5, 1.25);
    const segs = 5;
    const fp = [];
    const fw = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      fp.push(new THREE.Vector3(
        top.x + Math.cos(a) * L * t,
        top.y + L * 0.34 * t - L * droop * t * t,
        top.z + Math.sin(a) * L * t
      ));
      fw.push((0.34 + 0.24 * Math.sin(t * Math.PI)) * (1 - t * 0.55) * rng.range(0.85, 1.15));
    }
    const g = ribbon(fp, fw, { fold: 0.55 });
    mb.add(g, null, {
      color: shadeGrad(leafA, leafB, top.y - L, top.y + L * 0.4, 0.26, 0.2),
      sway: (v) => 0.4 + 0.6 * clamp01(Math.hypot(v.x - top.x, v.z - top.z) / L),
    });
    g.dispose();
  }
  // Fruit cluster under the crown.
  if (rng.bool(0.5)) {
    for (let i = 0; i < 4; i++) {
      const g = faceted(rng.next() * 17, { detail: 0, jitter: 0.2, sx: 1, sy: 0.9, sz: 1 });
      const a = rng.range(0, 6.28);
      _e.x = 0; _e.y = a; _e.z = 0;
      mb.add(g, trs(_v.set(top.x + Math.cos(a) * 0.35, top.y - rng.range(0.2, 0.7), top.z + Math.sin(a) * 0.35), _e, 0.24, _m), {
        color: shade(pal.flowerB, 0.24, 0.2), sway: 0.6,
      });
      g.dispose();
    }
  }

  return { mb, height: H, radius: Math.max(0.36, trunkR * 2.0), canopy: 4 };
}

// ================================================================ bushes =====

export function buildBush(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const s = rng.range(0.7, 1.5);
  const leaf = tint(rng.bool() ? pal.canopyB : pal.canopyC, rng, 0.03, 0.12, 0.08);
  const leafDark = leaf.clone().multiplyScalar(0.6);
  const n = variant === 2 ? rng.int(2, 3) : rng.int(3, 5);
  let top = 0;

  if (variant === 1) {
    // Fern / frond clump — a spray of ribbons, no mass.
    const nF = rng.int(5, 9);
    for (let i = 0; i < nF; i++) {
      const a = rng.range(0, 6.28);
      const L = s * rng.range(0.9, 1.7);
      const segs = 4;
      const fp = [];
      const fw = [];
      for (let k = 0; k <= segs; k++) {
        const t = k / segs;
        fp.push(new THREE.Vector3(Math.cos(a) * L * t * 0.85, L * (1.05 * t - 0.55 * t * t), Math.sin(a) * L * t * 0.85));
        fw.push(s * (0.16 + 0.14 * Math.sin(t * Math.PI)) * (1 - t * 0.5));
      }
      const g = ribbon(fp, fw, { fold: 0.6 });
      mb.add(g, null, {
        color: shadeGrad(leafDark, leaf, 0, L, 0.26, 0.18),
        sway: (v) => clamp01(v.y / (L * 0.7)) * 0.9,
      });
      g.dispose();
      top = Math.max(top, L * 0.6);
    }
    return { mb, height: top, radius: s * 0.7 };
  }

  for (let i = 0; i < n; i++) {
    const r = s * rng.range(0.45, 0.85);
    const g = faceted(rng.next() * 13, {
      detail: 0, jitter: 0.34, lobes: 0.22,
      sx: rng.range(0.95, 1.4), sy: rng.range(0.55, 0.85), sz: rng.range(0.95, 1.4),
    });
    const a = rng.range(0, 6.28);
    const rr = s * rng.range(0, 0.5);
    const p = _v.set(Math.cos(a) * rr, r * rng.range(0.5, 0.85), Math.sin(a) * rr);
    _e.x = rng.range(-0.3, 0.3); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.3, 0.3);
    const col = leaf.clone().offsetHSL(0, 0, rng.range(-0.05, 0.05));
    mb.add(g, trs(p, _e, r, _m), {
      color: shadeGrad(col.clone().multiplyScalar(0.62), col, p.y - r, p.y + r, 0.28, 0.26),
      sway: (v) => clamp01(v.y / (s * 1.2)) * 0.85,
    });
    g.dispose();
    top = Math.max(top, p.y + r);
  }

  // Berries / blossoms so bushes carry a spot of the biome's flower colour.
  if (variant === 2 || rng.bool(0.35)) {
    const berries = rng.int(4, 9);
    for (let i = 0; i < berries; i++) {
      const a = rng.range(0, 6.28);
      const rr = s * rng.range(0.2, 0.75);
      const g = faceted(rng.next() * 29, { detail: 0, jitter: 0.14 });
      mb.add(g, trs(
        _v.set(Math.cos(a) * rr, rng.range(top * 0.4, top * 0.95), Math.sin(a) * rr),
        { x: 0, y: a, z: 0 }, s * 0.1, _m
      ), { color: shade(rng.bool() ? pal.flowerA : pal.flowerB, 0.3, 0.1), sway: 0.85 });
      g.dispose();
    }
  }

  return { mb, height: top, radius: s * 0.62 };
}

// ================================================================= rocks =====

export function buildRock(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const base = tint(pal.rock, rng, 0.015, 0.07, 0.08);
  const acc = new THREE.Color(pal.rockAccent);
  const capCol = pal.id === 'frostspire' ? pal.groundPeak
    : pal.id === 'cinderpeak' ? pal.accent
      : pal.grass;

  const colFn = (topY) => (v, n) => {
    _c.copy(base).lerp(acc, clamp01((v.y / topY) * 0.7));
    // Weathering: horizontal upward faces catch moss / snow / ash.
    const cap = clamp01((n.y - 0.55) / 0.4) * (0.16 + 0.32 * clamp01(v.y / topY));
    if (cap > 0) _c.lerp(capCol, cap * 0.85);
    return _c.multiplyScalar(0.8 + 0.34 * (n.y * 0.5 + 0.5));
  };

  if (variant === 2) {
    // Stacked slabs — reads as strata, gives ruins-adjacent geology.
    const layers = rng.int(3, 5);
    let y = 0;
    const R = rng.range(0.7, 1.5);
    for (let i = 0; i < layers; i++) {
      const t = i / layers;
      const r = R * (1 - t * 0.45) * rng.range(0.85, 1.15);
      const h = rng.range(0.18, 0.42) * R;
      const g = faceted(rng.next() * 41, { detail: 0, jitter: 0.16, sx: r, sy: h, sz: r * rng.range(0.7, 1.3) });
      _e.x = rng.range(-0.1, 0.1); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.1, 0.1);
      mb.add(g, trs(_v.set(rng.gauss(0, R * 0.12), y + h, rng.gauss(0, R * 0.12)), _e, 1, _m), {
        color: colFn(R * 2.2), sway: 0,
      });
      g.dispose();
      y += h * 1.85;
    }
    return { mb, height: y, radius: R * 0.9 };
  }

  if (variant === 3) {
    // Shard cluster — angular splinters driven into the ground.
    const n = rng.int(3, 6);
    let top = 0;
    const R = rng.range(0.5, 1.2);
    for (let i = 0; i < n; i++) {
      const h = R * rng.range(1.0, 2.6);
      const g = prism(rng.int(4, 6), {
        rBot: R * rng.range(0.16, 0.34), rTop: R * 0.1, h: h * 0.8, tipH: h * 0.3,
        jitter: 0.35, seed: rng.next() * 5,
      });
      const a = rng.range(0, 6.28);
      const rr = R * rng.range(0, 0.7);
      _e.x = rng.range(-0.45, 0.45); _e.y = a; _e.z = rng.range(-0.45, 0.45);
      mb.add(g, trs(_v.set(Math.cos(a) * rr, -R * 0.1, Math.sin(a) * rr), _e, 1, _m), {
        color: colFn(h), sway: 0,
      });
      g.dispose();
      top = Math.max(top, h);
    }
    return { mb, height: top, radius: R };
  }

  // Boulders: one big lump plus a couple of chips resting against it.
  const R = variant === 1 ? rng.range(0.35, 0.8) : rng.range(0.9, 2.3);
  const g = faceted(rng.next() * 53, {
    detail: variant === 1 ? 0 : 1,
    jitter: 0.3, lobes: 0.24, flatten: 0.35,
    sx: R * rng.range(0.85, 1.3), sy: R * rng.range(0.6, 1.0), sz: R * rng.range(0.85, 1.3),
  });
  _e.x = rng.range(-0.18, 0.18); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.18, 0.18);
  mb.add(g, trs(_v.set(0, R * 0.55, 0), _e, 1, _m), { color: colFn(R * 1.5), sway: 0 });
  g.dispose();

  const chips = rng.int(0, 3);
  for (let i = 0; i < chips; i++) {
    const cr = R * rng.range(0.14, 0.34);
    const cg = faceted(rng.next() * 61, { detail: 0, jitter: 0.36, flatten: 0.4, sx: cr, sy: cr * 0.7, sz: cr });
    const a = rng.range(0, 6.28);
    _e.x = rng.range(-0.4, 0.4); _e.y = a; _e.z = rng.range(-0.4, 0.4);
    mb.add(cg, trs(_v.set(Math.cos(a) * R * rng.range(0.8, 1.4), cr * 0.55, Math.sin(a) * R * rng.range(0.8, 1.4)), _e, 1, _m), {
      color: colFn(R * 1.5), sway: 0,
    });
    cg.dispose();
  }

  return { mb, height: R * 1.3, radius: R * 0.9 };
}

// =============================================================== flowers =====

export function buildFlower(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const stalks = rng.int(1, 3);
  const petalCol = rng.bool() ? pal.flowerA : pal.flowerB;
  const stemCol = new THREE.Color(pal.grass).multiplyScalar(0.78);
  let top = 0;

  for (let s = 0; s < stalks; s++) {
    const H = rng.range(0.32, 0.78) * (variant === 2 ? 1.6 : 1);
    const ox = rng.gauss(0, 0.1);
    const oz = rng.gauss(0, 0.1);
    const leanA = rng.range(0, 6.28);
    const lean = rng.range(0.04, 0.2) * H;
    const tipX = ox + Math.cos(leanA) * lean;
    const tipZ = oz + Math.sin(leanA) * lean;

    // Stem: one folded strip is two triangles and reads fine at this size.
    const w = 0.022;
    const sideX = -Math.sin(leanA) * w;
    const sideZ = Math.cos(leanA) * w;
    const nrm = _v3.set(Math.cos(leanA), 0.6, Math.sin(leanA)).normalize();
    const cBot = _c.copy(stemCol).multiplyScalar(0.7).clone();
    const cTop = stemCol;
    const a0 = mb.vert(_v.set(ox - sideX, 0, oz - sideZ), nrm, cBot, 0);
    const a1 = mb.vert(_v.set(ox + sideX, 0, oz + sideZ), nrm, cBot, 0);
    const b0 = mb.vert(_v.set(tipX - sideX * 0.6, H, tipZ - sideZ * 0.6), nrm, cTop, 0.9);
    const b1 = mb.vert(_v.set(tipX + sideX * 0.6, H, tipZ + sideZ * 0.6), nrm, cTop, 0.9);
    mb.face(a0, a1, b1).face(a0, b1, b0);

    const col = new THREE.Color(petalCol).offsetHSL(rng.range(-0.03, 0.03), 0, rng.range(-0.08, 0.08));
    if (variant === 2) {
      // Spike: a stack of small bells up the stalk.
      const bells = rng.int(3, 6);
      for (let i = 0; i < bells; i++) {
        const t = 0.45 + (i / bells) * 0.5;
        const g = faceted(rng.next() * 71, { detail: 0, jitter: 0.22, sx: 1, sy: 1.5, sz: 1 });
        const a = rng.range(0, 6.28);
        mb.add(g, trs(_v.set(ox + (tipX - ox) * t + Math.cos(a) * 0.05, H * t, oz + (tipZ - oz) * t + Math.sin(a) * 0.05),
          { x: 0.4, y: a, z: 0 }, 0.055, _m), { color: shade(col, 0.3, 0.14), sway: 0.75 * t });
        g.dispose();
      }
    } else {
      // Head: a petal fan around a centre.
      const petals = variant === 1 ? rng.int(4, 5) : rng.int(5, 7);
      const pr = rng.range(0.075, 0.145);
      const tiltA = rng.range(0, 6.28);
      const tilt = rng.range(0, 0.5);
      const nUp = _v3.set(Math.cos(tiltA) * Math.sin(tilt), Math.cos(tilt), Math.sin(tiltA) * Math.sin(tilt)).normalize();
      const centre = mb.vert(_v.set(tipX, H, tipZ), nUp, _c.copy(col).lerp(pal.flowerB, 0.4).multiplyScalar(1.15).clone(), 0.95);
      const ring = [];
      for (let i = 0; i < petals; i++) {
        const a = (i / petals) * Math.PI * 2 + rng.range(-0.1, 0.1);
        const rr = pr * rng.range(0.85, 1.2);
        ring.push(mb.vert(
          _v.set(tipX + Math.cos(a) * rr, H + nUp.y * 0.004 - Math.sin(tilt) * 0.01 + rr * 0.18, tipZ + Math.sin(a) * rr),
          nUp, _c.copy(col).multiplyScalar(0.9 + 0.2 * ((i % 2) ? 1 : 0)).clone(), 0.95
        ));
      }
      for (let i = 0; i < petals; i++) mb.face(centre, ring[i], ring[(i + 1) % petals]);
    }
    top = Math.max(top, H);
  }
  return { mb, height: top, radius: 0.16 };
}

// ============================================================= mushrooms =====

export function buildMushroom(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const big = variant === 1;
  const H = big ? rng.range(1.1, 2.6) : rng.range(0.22, 0.7);
  const capR = H * rng.range(0.45, 0.85);
  const stemR = capR * rng.range(0.16, 0.3);
  const glow = pal.id === 'duskmere' || pal.id === 'arcanum';
  const capCol = glow
    ? new THREE.Color(pal.accent).lerp(pal.flowerA, rng.range(0.1, 0.6))
    : new THREE.Color(pal.flowerB).lerp(pal.rock, rng.range(0.05, 0.35));
  const stemCol = new THREE.Color(pal.groundPeak).lerp(pal.rockAccent, 0.4).offsetHSL(0, -0.1, 0.08);

  const n = big ? 1 : rng.int(1, 3);
  let top = 0;
  for (let i = 0; i < n; i++) {
    const s = i === 0 ? 1 : rng.range(0.45, 0.8);
    const a = rng.range(0, 6.28);
    const off = i === 0 ? 0 : capR * rng.range(0.7, 1.4);
    const ox = Math.cos(a) * off;
    const oz = Math.sin(a) * off;
    const h = H * s;
    const cr = capR * s;

    const pts = [];
    const radii = [];
    const bend = rng.range(-0.2, 0.2) * h;
    for (let k = 0; k <= 3; k++) {
      const t = k / 3;
      pts.push(new THREE.Vector3(ox + bend * t * t, h * t * 0.94, oz + bend * t * t * 0.5));
      radii.push(stemR * s * (1.5 - 0.7 * t));
    }
    const sg = tubeGeometry(pts, radii, 5, {});
    mb.add(sg, null, { color: shade(stemCol, 0.16, 0.22), sway: (v) => clamp01(v.y / h) * 0.5 });
    sg.dispose();

    const cg = faceted(rng.next() * 83, {
      detail: big ? 1 : 0, jitter: 0.16, flatten: 0.55,
      sx: cr, sy: cr * rng.range(0.5, 0.85), sz: cr,
    });
    _e.x = rng.range(-0.1, 0.1); _e.y = rng.range(0, 6.28); _e.z = rng.range(-0.1, 0.1);
    mb.add(cg, trs(_v.set(pts[3].x, pts[3].y, pts[3].z), _e, 1, _m), {
      color: (v, nn) => {
        _c.copy(capCol);
        if (nn.y < -0.1) _c.lerp(stemCol, 0.65); // gills underneath
        return _c.multiplyScalar(0.82 + 0.36 * (nn.y * 0.5 + 0.5));
      },
      sway: (v) => clamp01(v.y / h) * 0.6,
    });
    cg.dispose();

    if (!glow && rng.bool(0.6)) {
      const spots = rng.int(3, 6);
      for (let k = 0; k < spots; k++) {
        const sa = rng.range(0, 6.28);
        const sr = cr * rng.range(0.2, 0.72);
        const g = faceted(rng.next() * 97, { detail: 0, jitter: 0.2, sy: 0.4 });
        mb.add(g, trs(_v.set(pts[3].x + Math.cos(sa) * sr, pts[3].y + cr * 0.42 * (1 - (sr / cr) ** 2), pts[3].z + Math.sin(sa) * sr),
          { x: 0, y: sa, z: 0 }, cr * 0.13, _m), { color: shade(pal.foam, 0.2, 0.1), sway: 0.55 });
        g.dispose();
      }
    }
    top = Math.max(top, h + cr * 0.5);
  }
  return { mb, height: top, radius: capR * 0.6, glow };
}

// =============================================================== crystals ====

export function buildCrystal(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const S = variant === 1 ? rng.range(1.6, 3.4) : rng.range(0.7, 1.7);
  const n = rng.int(3, 6);
  const core = new THREE.Color(pal.accent);
  const deep = core.clone().lerp(pal.rock, 0.45).multiplyScalar(0.7);
  let top = 0;

  // A rock collar hides the join between crystal and ground.
  const collar = faceted(rng.next() * 11, { detail: 0, jitter: 0.34, flatten: 0.5, sx: S * 0.6, sy: S * 0.2, sz: S * 0.6 });
  _e.x = 0; _e.y = rng.range(0, 6.28); _e.z = 0;
  mb.add(collar, trs(_v.set(0, S * 0.1, 0), _e, 1, _m), { color: shade(pal.rock, 0.18, 0.24), sway: 0 });
  collar.dispose();

  for (let i = 0; i < n; i++) {
    const h = S * rng.range(0.55, 1.6);
    const r = S * rng.range(0.1, 0.26);
    const g = prism(rng.int(5, 7), { rBot: r, rTop: r * 0.55, h: h * 0.78, tipH: h * 0.34, jitter: 0.14, seed: rng.next() * 13 });
    const a = rng.range(0, 6.28);
    const rr = S * rng.range(0, 0.38);
    _e.x = rng.range(-0.42, 0.42); _e.y = a; _e.z = rng.range(-0.42, 0.42);
    mb.add(g, trs(_v.set(Math.cos(a) * rr, S * 0.04, Math.sin(a) * rr), _e, 1, _m), {
      color: (v, nn) => _c.copy(deep).lerp(core, clamp01(v.y / (h * 0.9)) * 0.95).multiplyScalar(0.85 + 0.4 * (nn.y * 0.5 + 0.5)),
      sway: 0,
    });
    g.dispose();
    top = Math.max(top, h);
  }
  return { mb, height: top, radius: S * 0.55 };
}

// ================================================================= ruins =====

/** Ruins are one-offs, merged straight into the island mesh. */
export function buildRuin(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const stone = tint(pal.rock, rng, 0.01, 0.05, 0.06);
  const stoneHi = new THREE.Color(pal.rockAccent);
  const moss = pal.id === 'frostspire' ? pal.groundPeak : pal.id === 'cinderpeak' ? pal.accent : pal.grass;
  const col = (h) => (v, n) => {
    _c.copy(stone).lerp(stoneHi, clamp01(v.y / h) * 0.5);
    const m = clamp01((n.y - 0.5) / 0.5) * 0.3 + clamp01(1 - v.y / (h * 0.5)) * 0.14;
    _c.lerp(moss, m * 0.5);
    return _c.multiplyScalar(0.8 + 0.36 * (n.y * 0.5 + 0.5));
  };
  const push = (g, pos, rot, scale, h) => {
    _e.x = rot.x; _e.y = rot.y; _e.z = rot.z;
    mb.add(g, trs(_v.set(pos.x, pos.y, pos.z), _e, scale, _m), { color: col(h), sway: 0 });
    g.dispose();
  };
  const yaw = rng.range(0, 6.28);
  let top = 0;
  let rad = 1;

  if (variant === 0) {
    // Broken colonnade: a row of drums, one column still standing.
    const n = rng.int(2, 4);
    const gap = rng.range(2.2, 3.6);
    for (let i = 0; i < n; i++) {
      const cx = Math.cos(yaw) * (i - (n - 1) / 2) * gap;
      const cz = Math.sin(yaw) * (i - (n - 1) / 2) * gap;
      const drums = rng.int(1, 5);
      const dr = rng.range(0.42, 0.66);
      let y = 0;
      // Plinth.
      push(stoneBlock(rng.next() * 3, dr * 3, 0.32, dr * 3, 0.1), { x: cx, y: 0.14, z: cz }, { x: 0, y: yaw, z: 0 }, 1, 4);
      y = 0.3;
      for (let d = 0; d < drums; d++) {
        const dh = rng.range(0.55, 0.95);
        const g = prism(9, { rBot: dr, rTop: dr * 0.94, h: dh, tipH: 0.001, jitter: 0.05, seed: rng.next() * 9 });
        push(g, { x: cx + rng.gauss(0, 0.05), y, z: cz + rng.gauss(0, 0.05) },
          { x: rng.gauss(0, 0.02), y: rng.range(0, 6.28), z: rng.gauss(0, 0.02) }, 1, 5);
        y += dh;
      }
      if (drums >= 4 && rng.bool(0.6)) {
        push(stoneBlock(rng.next() * 7, dr * 2.6, 0.34, dr * 2.6, 0.14), { x: cx, y: y + 0.17, z: cz }, { x: 0, y: yaw, z: 0 }, 1, 6);
        y += 0.34;
      }
      top = Math.max(top, y);
      rad = Math.max(rad, Math.hypot(cx, cz) + dr * 1.6);
      // A fallen drum lying beside it.
      if (rng.bool(0.5)) {
        const g = prism(9, { rBot: dr, rTop: dr * 0.9, h: rng.range(0.6, 1.1), tipH: 0.001, jitter: 0.06, seed: rng.next() * 4 });
        const a = rng.range(0, 6.28);
        push(g, { x: cx + Math.cos(a) * rng.range(1, 2), y: dr, z: cz + Math.sin(a) * rng.range(1, 2) },
          { x: Math.PI / 2, y: a, z: 0 }, 1, 2);
      }
    }
  } else if (variant === 1) {
    // Collapsed wall with a doorway.
    const L = rng.range(3.5, 6.5);
    const H = rng.range(1.6, 3.4);
    const rows = Math.max(3, Math.round(H / 0.55));
    const cols = Math.max(4, Math.round(L / 0.85));
    const doorC = rng.int(1, cols - 2);
    for (let r = 0; r < rows; r++) {
      const rowH = H / rows;
      const decay = clamp01(1 - (r / rows) * rng.range(0.5, 1.4));
      for (let c = 0; c < cols; c++) {
        if (c === doorC && r < rows * 0.6) continue;
        if (rng.next() > 0.25 + decay * 0.8) continue;
        const bw = (L / cols) * rng.range(0.82, 0.98);
        const lx = (c - (cols - 1) / 2) * (L / cols) + ((r % 2) ? L / cols * 0.2 : 0);
        push(stoneBlock(rng.next() * 11, bw, rowH * 0.94, rng.range(0.5, 0.75), 0.13),
          { x: Math.cos(yaw) * lx, y: rowH * (r + 0.5), z: Math.sin(yaw) * lx },
          { x: rng.gauss(0, 0.02), y: yaw + rng.gauss(0, 0.05), z: rng.gauss(0, 0.02) }, 1, H);
      }
    }
    // Rubble at the foot.
    for (let i = 0; i < rng.int(4, 9); i++) {
      const a = rng.range(0, 6.28);
      const d = rng.range(0.4, L * 0.6);
      const s = rng.range(0.16, 0.42);
      push(stoneBlock(rng.next() * 17, s * 2, s * 1.4, s * 1.7, 0.22),
        { x: Math.cos(yaw) * rng.range(-L / 2, L / 2) + Math.cos(a) * d * 0.4, y: s * 0.7, z: Math.sin(yaw) * rng.range(-L / 2, L / 2) + Math.sin(a) * d * 0.4 },
        { x: rng.range(0, 0.5), y: rng.range(0, 6.28), z: rng.range(0, 0.5) }, 1, 1);
    }
    top = H;
    rad = L * 0.55;
  } else {
    // A standing archway — the most readable "someone built this" silhouette.
    const w = rng.range(2.2, 3.6);
    const h = rng.range(2.4, 4.2);
    const t = rng.range(0.45, 0.75);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    for (const s of [-1, 1]) {
      const legs = Math.max(3, Math.round(h / 0.7));
      for (let i = 0; i < legs; i++) {
        push(stoneBlock(rng.next() * 23, t, (h / legs) * 0.95, t * 1.1, 0.14),
          { x: cy * (w / 2) * s, y: (h / legs) * (i + 0.5), z: sy * (w / 2) * s },
          { x: 0, y: yaw + rng.gauss(0, 0.03), z: 0 }, 1, h);
      }
    }
    const vous = 7;
    for (let i = 0; i <= vous; i++) {
      const a = Math.PI * (i / vous);
      const r = w / 2;
      push(stoneBlock(rng.next() * 29 + i, t * 0.9, t * 0.85, t * 1.05, 0.12),
        { x: cy * Math.cos(a) * r, y: h + Math.sin(a) * r * 0.85, z: sy * Math.cos(a) * r },
        { x: 0, y: yaw, z: -a + Math.PI / 2 }, 1, h + r);
    }
    top = h + w * 0.5;
    rad = w * 0.62;
  }
  return { mb, height: top, radius: rad };
}

// ================================================================ totems =====

export function buildTotem(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const stone = tint(pal.rock, rng, 0.01, 0.06, 0.07);
  const accent = new THREE.Color(pal.accent);
  const H = rng.range(2.4, 5.2);
  const R = rng.range(0.32, 0.55);
  const yaw = rng.range(0, 6.28);
  const col = (v, n) => _c.copy(stone).multiplyScalar(0.8 + 0.36 * (n.y * 0.5 + 0.5));
  const push = (g, pos, rot, scale, c) => {
    _e.x = rot.x; _e.y = rot.y; _e.z = rot.z;
    mb.add(g, trs(_v.set(pos.x, pos.y, pos.z), _e, scale, _m), { color: c || col, sway: 0 });
    g.dispose();
  };

  push(faceted(rng.next() * 31, { detail: 0, jitter: 0.24, flatten: 0.5, sx: R * 2.1, sy: R * 0.5, sz: R * 2.1 }),
    { x: 0, y: R * 0.25, z: 0 }, { x: 0, y: yaw, z: 0 }, 1);

  const blocks = rng.int(3, 5);
  let y = R * 0.4;
  for (let i = 0; i < blocks; i++) {
    const bh = (H / blocks) * rng.range(0.85, 1.15);
    const bw = R * 2 * (1 - (i / blocks) * 0.22);
    push(stoneBlock(rng.next() * 37 + i, bw, bh, bw * rng.range(0.8, 1.0), 0.1),
      { x: rng.gauss(0, 0.03), y: y + bh / 2, z: rng.gauss(0, 0.03) },
      { x: 0, y: yaw + rng.gauss(0, 0.12), z: 0 }, 1);

    // A carved face: brow, snout and two glowing eyes, per block.
    if (rng.bool(0.7)) {
      const fz = Math.cos(yaw) * bw * 0.5;
      const fx = -Math.sin(yaw) * bw * 0.5;
      const ey = y + bh * 0.62;
      for (const s of [-1, 1]) {
        const ex = fx * 0.98 - Math.cos(yaw) * bw * 0.24 * s;
        const ez = fz * 0.98 - Math.sin(yaw) * bw * 0.24 * s;
        push(faceted(rng.next() * 43, { detail: 0, jitter: 0.1 }), { x: ex, y: ey, z: ez },
          { x: 0, y: yaw, z: 0 }, R * 0.16, shade(accent, 0.24, 0.05));
      }
      push(prism(4, { rBot: R * 0.34, rTop: R * 0.2, h: R * 0.22, tipH: R * 0.18, jitter: 0.1, seed: rng.next() }),
        { x: fx * 0.94, y: y + bh * 0.3, z: fz * 0.94 }, { x: Math.PI / 2, y: yaw, z: 0 }, 1);
    }
    y += bh;
  }

  // Cap: either a wing-like slab or a crystal finial.
  if (variant === 1 || rng.bool(0.4)) {
    push(prism(6, { rBot: R * 0.5, rTop: R * 0.22, h: R * 1.1, tipH: R * 1.0, jitter: 0.12, seed: rng.next() * 3 }),
      { x: 0, y, z: 0 }, { x: 0, y: yaw, z: 0 }, 1,
      (v, n) => _c.copy(accent).multiplyScalar(0.7 + 0.5 * clamp01((v.y - y) / (R * 2)) + 0.2 * n.y));
    y += R * 2.1;
  } else {
    push(stoneBlock(rng.next() * 47, R * 3.2, R * 0.45, R * 1.4, 0.12), { x: 0, y: y + R * 0.25, z: 0 },
      { x: 0, y: yaw + rng.gauss(0, 0.1), z: 0 }, 1);
    y += R * 0.5;
  }

  return { mb, height: y, radius: R * 1.5 };
}

// ============================================================ groundcover ====

/**
 * A tuft of grass: the single most important prop in the game, because bare
 * ground is what makes a procedural world look unfinished.
 *
 * Instances are never Y-rotated — the blades already point every direction
 * inside the clump — which lets the wind shader treat instance space as world
 * space and keeps a gust coherent across a whole meadow.
 */
export function buildGrassTuft(rng, pal, variant) {
  const mb = new MeshBuilder();
  const base = new THREE.Color(variant.color || pal.grass);
  const root = base.clone().multiplyScalar(0.42).lerp(pal.ground, 0.3);
  const tipC = base.clone().offsetHSL(0.01, -0.05, 0.14);
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const cA = new THREE.Color();
  const cB = new THREE.Color();

  for (let i = 0; i < variant.blades; i++) {
    const a = rng.range(0, Math.PI * 2);
    const rr = Math.sqrt(rng.next()) * variant.spread;
    const bx = Math.cos(a) * rr;
    const bz = Math.sin(a) * rr;
    const h = variant.h * rng.range(0.6, 1.4);
    const w = variant.w * rng.range(0.75, 1.3);
    const la = rng.range(0, Math.PI * 2);
    const lean = rng.range(0.15, 0.62) * h;
    const dx = Math.cos(la) * lean;
    const dz = Math.sin(la) * lean;

    side.set(-Math.sin(la), 0, Math.cos(la));
    dir.set(dx, h, dz).normalize();
    nrm.crossVectors(dir, side).normalize();
    // Bias the normal skyward: real grass reads as a lit mass, not vertical cards.
    nrm.y += 1.15;
    nrm.normalize();

    p0.set(bx, 0, bz);
    p1.set(bx + dx * 0.3, h * 0.58, bz + dz * 0.3);
    p2.set(bx + dx, h * 0.98, bz + dz);

    cA.copy(root);
    cB.copy(base).lerp(tipC, 0.35);
    const tipCol = _c.copy(tipC).multiplyScalar(1.06).clone();

    const v0 = mb.vert(_v.set(p0.x - side.x * w, 0, p0.z - side.z * w), nrm, cA, 0);
    const v1 = mb.vert(_v.set(p0.x + side.x * w, 0, p0.z + side.z * w), nrm, cA, 0);
    const v2 = mb.vert(_v.set(p1.x - side.x * w * 0.62, p1.y, p1.z - side.z * w * 0.62), nrm, cB, 0.34);
    const v3 = mb.vert(_v.set(p1.x + side.x * w * 0.62, p1.y, p1.z + side.z * w * 0.62), nrm, cB, 0.34);
    const v4 = mb.vert(p2, nrm, tipCol, 1);
    mb.face(v0, v1, v3).face(v0, v3, v2).face(v2, v3, v4);
  }
  return mb;
}

/** Tiny scatter dressing: pebbles, twigs, bone shards, fallen leaves. */
export function buildDetritus(rng, pal, variant = 0) {
  const mb = new MeshBuilder();
  const n = rng.int(2, 5);
  for (let i = 0; i < n; i++) {
    const s = rng.range(0.06, 0.2);
    const a = rng.range(0, 6.28);
    const rr = rng.range(0, 0.35);
    let g;
    let col;
    if (variant === 1) {
      g = faceted(rng.next() * 59, { detail: 0, jitter: 0.4, sx: 2.4, sy: 0.35, sz: 0.6 });
      col = new THREE.Color(pal.canopyA).lerp(pal.canopyC, rng.next());
    } else {
      g = faceted(rng.next() * 67, { detail: 0, jitter: 0.34, flatten: 0.45, sx: 1.2, sy: 0.7, sz: 1 });
      col = new THREE.Color(pal.rock).lerp(pal.rockAccent, rng.next());
    }
    _e.x = rng.range(-0.3, 0.3); _e.y = a; _e.z = rng.range(-0.3, 0.3);
    mb.add(g, trs(_v.set(Math.cos(a) * rr, s * 0.35, Math.sin(a) * rr), _e, s, _m), {
      color: shade(col, 0.2, 0.22), sway: variant === 1 ? 0.2 : 0,
    });
    g.dispose();
  }
  return mb;
}
