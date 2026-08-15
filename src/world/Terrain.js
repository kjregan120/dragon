/**
 * Island terrain.
 *
 * Ground height is an *analytic* function of (x, z) — not a baked heightfield.
 * The render mesh is that function sampled on a polar grid, and physics calls
 * the same function directly. They can never drift apart, ground queries cost
 * a few noise evaluations, and there is no collision mesh to build.
 *
 * Island outlines are noise-warped, never circular: a perfect disc silhouette
 * is the single fastest way to make a procedural world look procedural.
 */
import * as THREE from 'three';
import { getBiome } from './Biomes.js';
import { makeNoise2D, fbm2, ridged2, clamp, lerp, smoothstep } from '../core/Rng.js';

export class Island {
  constructor(node, rng) {
    this.id = node.id;
    this.node = node;
    this.center = node.center.clone();
    this.radius = node.radius;
    this.biome = getBiome(node.biome);
    this.biomeId = node.biome;

    const r = rng.fork('island' + node.id);
    this.noise = makeNoise2D(r);
    this.outlineNoise = makeNoise2D(r.fork('outline'));
    this.detailNoise = makeNoise2D(r.fork('detail'));

    // Shape parameters — these are what make two islands feel different.
    this.outlineWarp = r.range(0.14, 0.28);
    this.outlineFreq = r.range(1.4, 3.2);
    this.domeHeight = r.range(3, 11);
    this.hillAmp = r.range(4, 13);
    this.hillFreq = r.range(0.012, 0.03);
    this.ridgeAmp = node.hazard ? r.range(8, 22) : r.range(0, 9);
    this.ridgeFreq = r.range(0.008, 0.018);
    this.ridgeMaskAngle = r.range(0, Math.PI * 2);
    this.rimLip = r.range(0, 3.5);
    this.maxDepth = this.radius * r.range(0.75, 1.5);
    this.rootSpikes = r.int(3, 7);
    this.rootPhase = r.range(0, Math.PI * 2);

    // Optional lake. Basins are carved analytically so the shore reads correctly.
    // It must not swallow a plateau: those are the spawn point, the portal pad
    // and every egg site, and drowning one makes the run unplayable.
    this.lake = null;
    if (r.bool(0.42)) {
      const pads = node.plateaus || [];
      for (let attempt = 0; attempt < 20; attempt++) {
        const [lx, lz] = r.disc(this.radius * 0.4);
        const x = this.center.x + lx;
        const z = this.center.z + lz;
        const lr = this.radius * r.range(0.16, 0.3);
        let clear = true;
        for (const p of pads) {
          // 1.5 is the basin's outer falloff in _rawLocal; keep the pad outside it.
          if (Math.hypot(x - p.x, z - p.z) < lr * 1.5 + p.r + 3) {
            clear = false;
            break;
          }
        }
        if (clear) {
          this.lake = { x, z, r: lr, depth: r.range(3.5, 8) };
          break;
        }
      }
    }

    // Plateaus must know the height they flatten to, sampled before flattening.
    this.plateaus = (node.plateaus || []).map((p) => ({
      ...p,
      h: this._rawLocal(p.x - this.center.x, p.z - this.center.z),
    }));

    this._computeExtent();
    if (this.lake) this.lake.y = this.center.y + this.heightAt(this.lake.x, this.lake.z) + this.lake.depth * 0.55;
  }

  /** Noise-warped outline radius at a given angle. Periodic by construction. */
  outlineRadius(theta) {
    const k = this.outlineFreq;
    const n = this.outlineNoise(Math.cos(theta) * k, Math.sin(theta) * k);
    const n2 = this.outlineNoise(Math.cos(theta) * k * 2.7 + 40, Math.sin(theta) * k * 2.7 + 40);
    return this.radius * (1 - this.outlineWarp + this.outlineWarp * (n * 0.72 + n2 * 0.28) + this.outlineWarp);
  }

  /** Height above island base, before plateau flattening. Local coords. */
  _rawLocal(dx, dz) {
    const r = Math.hypot(dx, dz);
    const theta = Math.atan2(dz, dx);
    const R = this.outlineRadius(theta);
    const u = r / R;

    // Crown: the island is highest in the middle and rolls off to the rim.
    const dome = (1 - Math.pow(clamp(u, 0, 1), 3.2)) * this.domeHeight;

    // Detail fades out near the rim so edges stay clean and walkable.
    const rimFade = smoothstep(1.0, 0.72, u);

    const hills = fbm2(this.noise, dx * this.hillFreq, dz * this.hillFreq, 5, 2.02, 0.5) * this.hillAmp * rimFade;

    // Ridges only occupy one lobe of the island, so peaks feel placed, not sprayed.
    const maskDir = Math.cos(theta - this.ridgeMaskAngle);
    const ridgeMask = smoothstep(-0.1, 0.75, maskDir) * smoothstep(0.05, 0.45, u);
    const ridges =
      ridged2(this.noise, dx * this.ridgeFreq + 100, dz * this.ridgeFreq + 100, 4, 2.1, 0.5) *
      this.ridgeAmp *
      ridgeMask *
      rimFade;

    // A raised lip just inside the rim — reads as an eroded edge and stops the
    // player from walking straight off without seeing it coming.
    const lip = this.rimLip * smoothstep(0.74, 0.9, u) * smoothstep(1.0, 0.9, u);

    let h = dome + hills + ridges + lip;

    if (this.lake) {
      const ld = Math.hypot(dx + this.center.x - this.lake.x, dz + this.center.z - this.lake.z);
      const basin = smoothstep(this.lake.r * 1.5, this.lake.r * 0.15, ld);
      h -= basin * this.lake.depth;
    }

    return h;
  }

  /** Height above island base with plateaus applied. Local coords. */
  _heightLocal(dx, dz) {
    let h = this._rawLocal(dx, dz);
    const px = dx + this.center.x;
    const pz = dz + this.center.z;
    for (let i = 0; i < this.plateaus.length; i++) {
      const p = this.plateaus[i];
      const d = Math.hypot(px - p.x, pz - p.z);
      const w = smoothstep(p.r, p.r * 0.5, d) * (p.strength ?? 1);
      if (w > 0) h = lerp(h, p.h, w);
    }
    return h;
  }

  /** World-space ground height. Returns null if (x, z) is off this island. */
  heightAt(x, z) {
    const dx = x - this.center.x;
    const dz = z - this.center.z;
    return this._heightLocal(dx, dz);
  }

  /** Normalised radial position: <1 inside, >1 off the edge. */
  uAt(x, z) {
    const dx = x - this.center.x;
    const dz = z - this.center.z;
    const r = Math.hypot(dx, dz);
    if (r < 1e-5) return 0;
    return r / this.outlineRadius(Math.atan2(dz, dx));
  }

  contains(x, z) {
    return this.uAt(x, z) <= 1;
  }

  /** Analytic-ish normal by central difference. */
  normalAt(x, z, out = new THREE.Vector3()) {
    const e = 0.6;
    const hL = this.heightAt(x - e, z);
    const hR = this.heightAt(x + e, z);
    const hD = this.heightAt(x, z - e);
    const hU = this.heightAt(x, z + e);
    return out.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  _computeExtent() {
    let maxR = 0;
    let minH = Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < 64; i++) {
      const t = (i / 64) * Math.PI * 2;
      maxR = Math.max(maxR, this.outlineRadius(t));
    }
    for (let i = 0; i < 400; i++) {
      const t = (i / 400) * Math.PI * 2 * 7;
      const rr = ((i * 37) % 100) / 100;
      const R = this.outlineRadius(t);
      const h = this._heightLocal(Math.cos(t) * R * rr, Math.sin(t) * R * rr);
      minH = Math.min(minH, h);
      maxH = Math.max(maxH, h);
    }
    this.maxOutlineRadius = maxR;
    this.minHeight = minH;
    this.maxHeight = maxH;
    this.topY = this.center.y + maxH;
    this.bottomY = this.center.y - this.maxDepth;
  }

  /** Underside depth below the island base, for the floating-rock silhouette. */
  _undersideDepth(u, theta) {
    // Broad tapering cone.
    let d = this.maxDepth * Math.pow(clamp(1 - u, 0, 1), 0.62);
    // Craggy roots: a few long spikes plus general noise.
    const spike = Math.cos((theta - this.rootPhase) * this.rootSpikes);
    d *= 1 + 0.34 * spike * smoothstep(0.9, 0.15, u);
    const n = ridged2(this.detailNoise, Math.cos(theta) * 2.4, Math.sin(theta) * 2.4 + u * 3.1, 4, 2.2, 0.55);
    d *= 1 + 0.3 * n * smoothstep(1.0, 0.2, u);
    return Math.max(d, 0.6);
  }

  /**
   * Build the render mesh: a polar grid for the top surface and a second one
   * for the underside, sharing the rim ring so the island is watertight.
   */
  buildMesh(quality = 1) {
    const segs = Math.round(clamp(this.radius * 2.1 * quality, 96, 224));
    const ringsTop = Math.round(clamp(this.radius * 0.85 * quality, 40, 88));
    const ringsBot = Math.round(clamp(this.radius * 0.35 * quality, 14, 34));

    const vertCount = 1 + segs * ringsTop + segs * ringsBot + 1;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices = [];

    const b = this.biome;
    const cBase = new THREE.Color(b.ground.base);
    const cMid = new THREE.Color(b.ground.mid);
    const cPeak = new THREE.Color(b.ground.peak);
    const cCliff = new THREE.Color(b.ground.cliff);
    const cSand = new THREE.Color(b.ground.sand);
    const cRock = new THREE.Color(b.rock.base);
    const cRockDark = new THREE.Color(b.rock.base).multiplyScalar(0.45);

    const tmpN = new THREE.Vector3();
    const col = new THREE.Color();
    let vi = 0;

    const writeVert = (x, y, z, c) => {
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = z;
      colors[vi * 3] = c.r;
      colors[vi * 3 + 1] = c.g;
      colors[vi * 3 + 2] = c.b;
      return vi++;
    };

    const range = Math.max(0.001, this.maxHeight - this.minHeight);

    const topColor = (x, z, h, u) => {
      this.normalAt(x, z, tmpN);
      const slope = 1 - clamp(tmpN.y, 0, 1);
      const t = clamp((h - this.minHeight) / range, 0, 1);

      if (t < 0.5) col.copy(cBase).lerp(cMid, t * 2);
      else col.copy(cMid).lerp(cPeak, (t - 0.5) * 2);

      // Steep faces expose rock. Sharp-ish transition reads as strata.
      const cliffW = smoothstep(0.34, 0.72, slope);
      col.lerp(cCliff, cliffW);

      // Shoreline sand around any lake.
      if (this.lake) {
        const ld = Math.hypot(x - this.lake.x, z - this.lake.z);
        const shore = smoothstep(this.lake.r * 1.45, this.lake.r * 1.05, ld);
        col.lerp(cSand, shore * 0.85);
      }
      // Rim erosion.
      col.lerp(cCliff, smoothstep(0.9, 1.0, u) * 0.7);

      // Large-scale mottling keeps big surfaces from reading as flat paint.
      const m = this.detailNoise(x * 0.045, z * 0.045) * 0.5 + this.detailNoise(x * 0.14, z * 0.14) * 0.5;
      col.offsetHSL(m * 0.014, m * 0.05, m * 0.045);
      return col;
    };

    // ---- top: centre vertex, then rings outward ----
    const cx = this.center.x;
    const cz = this.center.z;
    const cy = this.center.y;

    const h0 = this._heightLocal(0, 0);
    writeVert(cx, cy + h0, cz, topColor(cx, cz, h0, 0));

    for (let ri = 1; ri <= ringsTop; ri++) {
      // Bias sampling density toward the rim, where the silhouette lives.
      const u = Math.pow(ri / ringsTop, 0.82);
      for (let si = 0; si < segs; si++) {
        const theta = (si / segs) * Math.PI * 2;
        const R = this.outlineRadius(theta);
        const rr = u * R;
        const dx = Math.cos(theta) * rr;
        const dz = Math.sin(theta) * rr;
        const h = this._heightLocal(dx, dz);
        writeVert(cx + dx, cy + h, cz + dz, topColor(cx + dx, cz + dz, h, u));
      }
    }

    // top faces: centre fan
    for (let si = 0; si < segs; si++) {
      const a = 1 + si;
      const bb = 1 + ((si + 1) % segs);
      indices.push(0, bb, a);
    }
    // top faces: quads between rings
    for (let ri = 1; ri < ringsTop; ri++) {
      const r0 = 1 + (ri - 1) * segs;
      const r1 = 1 + ri * segs;
      for (let si = 0; si < segs; si++) {
        const sn = (si + 1) % segs;
        const a = r0 + si;
        const bb = r0 + sn;
        const c = r1 + si;
        const d = r1 + sn;
        indices.push(a, d, c, a, bb, d);
      }
    }

    // ---- underside: from the rim ring inward/downward to a tip ----
    const rimStart = 1 + (ringsTop - 1) * segs;
    const botStart = vi;

    for (let ri = 1; ri <= ringsBot; ri++) {
      const t = ri / (ringsBot + 1);
      // Pull inward as we descend, with an overhang just under the rim.
      const u = 1 - Math.pow(t, 0.75);
      for (let si = 0; si < segs; si++) {
        const theta = (si / segs) * Math.PI * 2;
        const R = this.outlineRadius(theta);
        const rr = u * R;
        const dx = Math.cos(theta) * rr;
        const dz = Math.sin(theta) * rr;
        const depth = this._undersideDepth(u, theta) * smoothstep(0, 0.12, t);
        const rimH = this._heightLocal(Math.cos(theta) * R * 0.995, Math.sin(theta) * R * 0.995);
        const y = cy + lerp(rimH, 0, smoothstep(0, 0.3, t)) - depth;
        const shade = lerp(1, 0.42, smoothstep(0, 0.55, t));
        const nn = this.detailNoise(dx * 0.06, dz * 0.06) * 0.5 + 0.5;
        col.copy(cRock).lerp(cRockDark, 1 - shade).offsetHSL(0, 0, (nn - 0.5) * 0.09);
        writeVert(cx + dx, y, cz + dz, col);
      }
    }
    const tipY = cy - this.maxDepth * 1.08;
    const tipIdx = writeVert(cx, tipY, cz, cRockDark);

    // stitch rim -> first underside ring
    for (let si = 0; si < segs; si++) {
      const sn = (si + 1) % segs;
      const a = rimStart + si;
      const bb = rimStart + sn;
      const c = botStart + si;
      const d = botStart + sn;
      indices.push(a, c, d, a, d, bb);
    }
    // underside rings
    for (let ri = 1; ri < ringsBot; ri++) {
      const r0 = botStart + (ri - 1) * segs;
      const r1 = botStart + ri * segs;
      for (let si = 0; si < segs; si++) {
        const sn = (si + 1) % segs;
        indices.push(r0 + si, r1 + si, r1 + sn, r0 + si, r1 + sn, r0 + sn);
      }
    }
    // tip fan
    const lastRing = botStart + (ringsBot - 1) * segs;
    for (let si = 0; si < segs; si++) {
      const sn = (si + 1) % segs;
      indices.push(lastRing + si, tipIdx, lastRing + sn);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      dithering: true,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `island-${this.id}-${this.biomeId}`;
    mesh.userData.islandId = this.id;
    this.mesh = mesh;
    return mesh;
  }

  dispose() {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
    }
  }
}

export class Terrain {
  constructor(graph, rng) {
    this.graph = graph;
    this.islands = graph.islands.map((n) => new Island(n, rng));
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    this._byId = new Map(this.islands.map((i) => [i.id, i]));
  }

  build(quality = 1) {
    for (const isl of this.islands) this.group.add(isl.buildMesh(quality));
    return this.group;
  }

  getIsland(id) {
    return this._byId.get(id);
  }

  /** Which island (if any) covers this XZ point. Islands never overlap in XZ. */
  islandAt(x, z) {
    for (let i = 0; i < this.islands.length; i++) {
      const isl = this.islands[i];
      const dx = x - isl.center.x;
      const dz = z - isl.center.z;
      if (dx * dx + dz * dz > isl.maxOutlineRadius * isl.maxOutlineRadius) continue;
      if (isl.contains(x, z)) return isl;
    }
    return null;
  }

  /**
   * THE ground query. Every actor stands on the result of this.
   * Returns null over the void, which is the signal to fall.
   */
  sampleGround(x, z, out = {}) {
    const isl = this.islandAt(x, z);
    if (!isl) return null;
    const h = isl.heightAt(x, z);
    out.y = isl.center.y + h;
    out.island = isl;
    out.islandId = isl.id;
    out.normal = isl.normalAt(x, z, out.normal || new THREE.Vector3());
    out.slope = Math.acos(clamp(out.normal.y, -1, 1));
    out.u = isl.uAt(x, z);
    out.biome = isl.biome;
    return out;
  }

  /** Nearest safe ground to a point — used to respawn after a fall. */
  nearestGround(x, z, maxRings = 5) {
    const direct = this.sampleGround(x, z);
    if (direct && direct.u < 0.9) return direct;
    let best = null;
    let bestD = Infinity;
    for (const isl of this.islands) {
      const d = Math.hypot(isl.center.x - x, isl.center.z - z);
      if (d < bestD) {
        bestD = d;
        best = isl;
      }
    }
    if (!best) return null;
    return this.sampleGround(best.center.x, best.center.z);
  }

  dispose() {
    for (const isl of this.islands) isl.dispose();
    this.group.clear();
  }
}
