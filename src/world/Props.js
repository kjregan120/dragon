/**
 * World dressing: vegetation, rocks, ruins, crystals, groundcover.
 *
 * Builds a small library of procedural variants per biome (see props/Species.js),
 * scatters them over the islands with rejection sampling, then collapses the
 * whole lot into one InstancedMesh per (biome, kind, variant). A realm of ~10k
 * placed objects costs a few dozen draw calls.
 *
 * Scatter obeys the rules in CONTRACTS.md — nothing on steep ground, nothing
 * underwater, nothing near a mission site, nothing hanging off the rim — plus a
 * minimum-spacing test via a coarse spatial hash, because uniform random
 * placement reads as noise rather than as a landscape.
 */
import * as THREE from 'three';
import { makePalette, TREES_BY_BIOME, buildTree, buildBush, buildRock, buildFlower, buildMushroom, buildCrystal, buildRuin, buildTotem, buildGrassTuft, buildDetritus } from './props/Species.js';
import { PropShaders, lambert } from './props/Material.js';
import { frame } from './World.js';

// Objects per square metre of island surface, before biome weighting.
const DENSITY = 0.011;
// Groundcover has to be dense enough to read as a surface rather than as
// scattered weeds. Distance fade (below) is what keeps the cost bounded.
const GRASS_DENSITY = 0.34;
const DETRITUS_DENSITY = 0.014;

// Which kinds are solid enough to stop the player.
const SOLID = { tree: 1, rock: 1, ruin: 1, totem: 1, crystal: 1 };

// Minimum spacing in metres, per kind.
const SPACING = { tree: 4.2, bush: 2.0, rock: 2.4, flower: 0.9, ruin: 6.0, crystal: 2.6, mushroom: 1.2, totem: 6.5 };

const VARIANTS = 3;

// Groundcover tuft descriptors, fine to coarse. Short and wide beats tall and
// sparse: tall blades at low density read as weeds poking out of bare ground.
const GRASS_VARIANTS = [
  { blades: 5, spread: 0.22, h: 0.2, w: 0.032 },
  { blades: 6, spread: 0.3, h: 0.28, w: 0.038 },
  { blades: 4, spread: 0.18, h: 0.36, w: 0.03 },
  { blades: 7, spread: 0.36, h: 0.24, w: 0.044 },
];
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _norm = new THREE.Vector3();

export class Props {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'props';
    this.blockers = [];
    this.shaders = new PropShaders();
    this._meshes = [];
    this._geometries = [];
  }

  async build(onProgress = () => {}) {
    const { ctx } = this;
    const rng = ctx.rng.fork('props');
    const terrain = ctx.terrain;
    const quality = ctx.engine?.qualityName ?? 'high';
    const densityScale = quality === 'low' ? 0.4 : quality === 'medium' ? 0.7 : 1;

    // One material per behaviour class so the renderer compiles one program.
    this.matWorld = this.shaders.patch(lambert(), { windAmp: 0.14 });
    this.matGrass = this.shaders.patch(lambert({ side: THREE.DoubleSide }), {
      windAmp: 0.28,
      fade: [26, 44],
    });
    this.matCrystal = this.shaders.patch(
      lambert({ emissive: 0xffffff, emissiveIntensity: 0.35, transparent: true, opacity: 0.92 }),
      { windAmp: 0 }
    );

    // Keep-out discs around anything the player must be able to reach.
    const keepOut = [];
    const addKeepOut = (p, r) => keepOut.push({ x: p.x, z: p.z, r });
    addKeepOut(ctx.graph.spawn, 12);
    addKeepOut(ctx.graph.portal.pos, 13);
    for (const s of ctx.graph.eggSites) addKeepOut(s.pos, 8);
    for (const s of ctx.graph.enemySites) addKeepOut(s.pos, 7);
    for (const l of ctx.graph.links) {
      addKeepOut(l.from, 7);
      addKeepOut(l.to, 7);
    }

    // placements[key] = { geo, mat, kind, list: Matrix4[] }
    const placements = new Map();
    const libs = new Map();

    const islands = terrain.islands;
    for (let i = 0; i < islands.length; i++) {
      const isl = islands[i];
      onProgress(i / islands.length, `Growing ${isl.biome.name}`);

      const lib = this._library(libs, isl.biomeId, isl.biome, rng);
      const grid = new SpacingGrid(6);
      const irng = rng.fork('isl' + isl.id);

      const area = Math.PI * isl.radius * isl.radius;
      const weights = isl.biome.props;
      const kinds = Object.keys(weights).filter((k) => weights[k] > 0 && lib[k]?.length);
      const totalW = kinds.reduce((a, k) => a + weights[k], 0) || 1;

      const target = Math.round(area * DENSITY * densityScale);
      // Rejection sampling: oversample, keep what passes. Cheaper and more
      // natural-looking than trying to place exactly N valid points.
      const attempts = target * 4;
      for (let a = 0; a < attempts; a++) {
        const kind = pickWeighted(irng, kinds, weights, totalW);
        const [dx, dz] = irng.disc(isl.maxOutlineRadius);
        const x = isl.center.x + dx;
        const z = isl.center.z + dz;
        const g = this._validSpot(x, z, isl, keepOut, 0.6, 0.93);
        if (!g) continue;
        if (!grid.tryPlace(x, z, SPACING[kind] ?? 2)) continue;

        const variant = irng.int(0, lib[kind].length - 1);
        const item = lib[kind][variant];
        const scale = irng.range(0.78, 1.28) * (kind === 'ruin' || kind === 'totem' ? 1.1 : 1);
        // Small props tilt with the ground; tall ones stay upright or they look
        // like they were knocked over.
        const tilt = kind === 'tree' || kind === 'totem' || kind === 'ruin' ? 0.18 : 0.6;
        this._compose(x, g.y, z, g.normal, irng.range(0, Math.PI * 2), scale, tilt);

        const key = `${isl.biomeId}|${kind}|${variant}`;
        let p = placements.get(key);
        if (!p) {
          p = { geo: item.geo, mat: kind === 'crystal' ? this.matCrystal : this.matWorld, kind, list: [] };
          placements.set(key, p);
        }
        p.list.push(_m.clone());

        if (SOLID[kind]) {
          this.blockers.push({ x, z, r: Math.max(0.35, item.radius * scale * 0.8), y: g.y, h: item.height * scale });
        }
      }

      // --- groundcover: dense, tiny, distance-faded ---
      const grassTarget = Math.round(area * GRASS_DENSITY * densityScale);
      for (let a = 0; a < grassTarget; a++) {
        const [dx, dz] = irng.disc(isl.maxOutlineRadius);
        const x = isl.center.x + dx;
        const z = isl.center.z + dz;
        const g = this._validSpot(x, z, isl, null, 0.72, 0.97);
        if (!g) continue;
        const variant = irng.int(0, lib.grass.length - 1);
        this._compose(x, g.y, z, g.normal, irng.range(0, Math.PI * 2), irng.range(0.7, 1.45), 0.8);
        const key = `${isl.biomeId}|grass|${variant}`;
        let p = placements.get(key);
        if (!p) {
          p = { geo: lib.grass[variant].geo, mat: this.matGrass, kind: 'grass', list: [] };
          placements.set(key, p);
        }
        p.list.push(_m.clone());
      }

      // --- detritus: twigs, pebbles, fallen leaves ---
      const detTarget = Math.round(area * DETRITUS_DENSITY * densityScale);
      for (let a = 0; a < detTarget; a++) {
        const [dx, dz] = irng.disc(isl.maxOutlineRadius);
        const x = isl.center.x + dx;
        const z = isl.center.z + dz;
        const g = this._validSpot(x, z, isl, null, 0.7, 0.95);
        if (!g) continue;
        const variant = irng.int(0, lib.detritus.length - 1);
        this._compose(x, g.y, z, g.normal, irng.range(0, Math.PI * 2), irng.range(0.7, 1.3), 0.95);
        const key = `${isl.biomeId}|detritus|${variant}`;
        let p = placements.get(key);
        if (!p) {
          p = { geo: lib.detritus[variant].geo, mat: this.matWorld, kind: 'detritus', list: [] };
          placements.set(key, p);
        }
        p.list.push(_m.clone());
      }

      if (i % 2 === 1) await frame();
    }

    // --- collapse to instanced meshes ---
    for (const [key, p] of placements) {
      if (!p.list.length) continue;
      const mesh = new THREE.InstancedMesh(p.geo, p.mat, p.list.length);
      for (let i = 0; i < p.list.length; i++) mesh.setMatrixAt(i, p.list[i]);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = p.kind !== 'grass' && p.kind !== 'detritus';
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // instances span a whole island
      mesh.name = 'props-' + key;
      this.group.add(mesh);
      this._meshes.push(mesh);
    }

    onProgress(1, 'Wilds grown');
    return this.group;
  }

  /** Build (and cache) the variant library for one biome. */
  _library(cache, biomeId, biome, rng) {
    if (cache.has(biomeId)) return cache.get(biomeId);
    const pal = makePalette(biome);
    const r = rng.fork('lib' + biomeId);
    const species = TREES_BY_BIOME[biomeId] || TREES_BY_BIOME.sunhaven;

    // The species builders are not uniform: most return {mb, height, radius},
    // but the small ones return a bare MeshBuilder. Normalise both here rather
    // than special-casing at every call site.
    const make = (fn, n = VARIANTS, fallback = {}) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        let res;
        try {
          res = fn(r, i);
        } catch (err) {
          console.warn('[props] variant build failed', err);
          continue;
        }
        if (!res) continue;
        const mb = res.mb ?? (typeof res.toGeometry === 'function' ? res : null);
        if (!mb || mb.vertexCount === 0) continue;
        const geo = mb.toGeometry();
        this._geometries.push(geo);
        out.push({
          geo,
          height: res.height ?? fallback.height ?? 1,
          radius: res.radius ?? fallback.radius ?? 0.5,
        });
      }
      return out;
    };

    const lib = {
      tree: make((rr, i) => buildTree(rr, species[i % species.length], pal)),
      bush: make((rr, i) => buildBush(rr, pal, i)),
      rock: make((rr, i) => buildRock(rr, pal, i)),
      flower: make((rr, i) => buildFlower(rr, pal, i)),
      mushroom: make((rr, i) => buildMushroom(rr, pal, i)),
      crystal: make((rr, i) => buildCrystal(rr, pal, i)),
      ruin: make((rr, i) => buildRuin(rr, pal, i)),
      totem: make((rr, i) => buildTotem(rr, pal, i)),
      // buildGrassTuft takes a descriptor, not an index: four tuft sizes from
      // fine lawn to coarse clump so a field has variety at every scale.
      grass: make(
        (rr, i) => buildGrassTuft(rr, pal, GRASS_VARIANTS[i]),
        GRASS_VARIANTS.length,
        { height: 0.5, radius: 0.3 }
      ),
      detritus: make((rr, i) => buildDetritus(rr, pal, i), 3, { height: 0.2, radius: 0.2 }),
    };
    cache.set(biomeId, lib);
    return lib;
  }

  /**
   * Is this a legal place to put something? Returns the ground sample or null.
   * Every rule here exists because breaking it produced a visible bug: props on
   * cliff faces, props submerged in lakes, props blocking the spawn pad.
   */
  _validSpot(x, z, island, keepOut, maxSlope, maxU) {
    const g = this.ctx.terrain.sampleGround(x, z);
    if (!g || g.islandId !== island.id) return null;
    if (g.slope > maxSlope) return null;
    if (g.u > maxU) return null;
    if (island.lake && g.y < island.lake.y + 0.25) return null;
    if (keepOut) {
      for (let i = 0; i < keepOut.length; i++) {
        const k = keepOut[i];
        const dx = x - k.x;
        const dz = z - k.z;
        if (dx * dx + dz * dz < k.r * k.r) return null;
      }
    }
    return g;
  }

  /** Write a placement matrix into the shared scratch `_m`. */
  _compose(x, y, z, normal, yaw, scale, tiltAmount) {
    _pos.set(x, y, z);
    _scl.setScalar(scale);
    // Blend the surface normal toward straight up by (1 - tiltAmount).
    _norm.copy(normal).lerp(_up, 1 - tiltAmount).normalize();
    _q.setFromUnitVectors(_up, _norm);
    _q.multiply(_yawQuat(yaw));
    _m.compose(_pos, _q, _scl);
  }

  update(dt) {
    this.shaders.update(dt);
  }

  dispose() {
    for (const m of this._meshes) {
      m.dispose?.();
      this.group.remove(m);
    }
    for (const g of this._geometries) g.dispose();
    this._meshes.length = 0;
    this._geometries.length = 0;
    this.blockers.length = 0;
    this.shaders.dispose();
    this.group.clear();
  }
}

const _yq = new THREE.Quaternion();
function _yawQuat(yaw) {
  return _yq.setFromAxisAngle(_up, yaw);
}

function pickWeighted(rng, kinds, weights, total) {
  let r = rng.next() * total;
  for (let i = 0; i < kinds.length; i++) {
    r -= weights[kinds[i]];
    if (r <= 0) return kinds[i];
  }
  return kinds[kinds.length - 1];
}

/**
 * Coarse spatial hash for minimum-spacing tests. Bucket size is the largest
 * spacing we ever ask for, so a query only ever touches the 9 neighbouring
 * cells.
 */
class SpacingGrid {
  constructor(cell) {
    this.cell = cell;
    this.map = new Map();
  }

  tryPlace(x, z, minDist) {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    const d2 = minDist * minDist;
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const bucket = this.map.get(ix + ',' + iz);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 2) {
          const dx = bucket[i] - x;
          const dz = bucket[i + 1] - z;
          if (dx * dx + dz * dz < d2) return false;
        }
      }
    }
    const key = cx + ',' + cz;
    let b = this.map.get(key);
    if (!b) {
      b = [];
      this.map.set(key, b);
    }
    b.push(x, z);
    return true;
  }
}
