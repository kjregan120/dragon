/**
 * Assembles one run: graph -> terrain -> everything that sits on the terrain.
 *
 * Also owns the merged ground query. Terrain answers for islands; platforms
 * (bridges, step-stones, moving pads) register themselves here and are folded
 * into the same `sampleGround` the Controller and camera already use, so nobody
 * downstream needs to know the difference.
 */
import * as THREE from 'three';
import { buildLevelGraph } from './LevelGraph.js';
import { Terrain } from './Terrain.js';
import { Sky } from './Sky.js';
import { Props } from './Props.js';
import { Water } from './Water.js';
import { Links } from './Links.js';

export class World {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'world';
    this.platforms = [];
    this.blockers = [];
    this.updrafts = [];
    this._sample = {};
  }

  addPlatform(p) {
    this.platforms.push(p);
    return p;
  }

  removePlatform(p) {
    const i = this.platforms.indexOf(p);
    if (i >= 0) this.platforms.splice(i, 1);
  }

  /** Terrain + platforms. This is what every actor stands on. */
  sampleGround(x, z) {
    const g = this.terrain.sampleGround(x, z, this._sample);
    let best = g;
    for (let i = 0; i < this.platforms.length; i++) {
      const pl = this.platforms[i];
      if (!pl.test(x, z)) continue;
      const y = pl.heightAt(x, z);
      if (!best || y > best.y) {
        best = {
          y,
          normal: pl.normal || UP,
          slope: 0,
          island: best?.island ?? null,
          islandId: best?.islandId ?? -1,
          u: best?.u ?? 0,
          biome: best?.biome ?? this.terrain.islands[0].biome,
          platform: pl,
        };
      }
    }
    return best;
  }

  async build(seed, onProgress = () => {}) {
    const ctx = this.ctx;
    const step = (t, label) => onProgress(t, label);

    step(0.02, 'Charting the realm');
    this.graph = buildLevelGraph(ctx.rng.fork('graph'), { difficulty: ctx.difficulty ?? 1 });
    ctx.graph = this.graph;
    await frame();

    step(0.12, 'Raising the islands');
    this.terrain = new Terrain(this.graph, ctx.rng.fork('terrain'));
    ctx.terrain = this.terrain;
    this.terrain.build(1);
    this.group.add(this.terrain.group);
    await frame();

    // Every site was authored in XZ only. Drop it onto the finished ground.
    step(0.32, 'Placing the mission');
    this._resolveSiteHeights();

    step(0.36, 'Painting the sky');
    this.sky = new Sky(ctx);
    this.sky.build();
    this.sky.setBiome(this.terrain.islands[0].biome, true);
    this.group.add(this.sky.group);
    await frame();

    step(0.44, 'Building the crossings');
    this.links = new Links(ctx);
    this.links.build();
    this.group.add(this.links.group);
    this.updrafts = this.links.updrafts;
    await frame();

    step(0.56, 'Filling the water');
    this.water = new Water(ctx);
    this.water.build();
    this.group.add(this.water.group);
    await frame();

    step(0.62, 'Growing the wilds');
    this.props = new Props(ctx);
    await this.props.build((t, l) => step(0.62 + t * 0.26, l));
    this.group.add(this.props.group);
    await frame();

    this.blockers = [...(this.props.blockers || []), ...(this.links.blockers || [])];

    step(0.9, 'Ready');
    return this.group;
  }

  _resolveSiteHeights() {
    const drop = (v, offset = 0) => {
      const g = this.terrain.sampleGround(v.x, v.z);
      v.y = (g ? g.y : 0) + offset;
      return !!g;
    };
    for (const site of this.graph.eggSites) drop(site.pos);
    for (const site of this.graph.enemySites) drop(site.pos);
    drop(this.graph.portal.pos);
    drop(this.graph.spawn, 0.1);
    for (const link of this.graph.links) {
      drop(link.from);
      drop(link.to);
    }
  }

  /**
   * Re-merge blocker lists if a subsystem grew one. Length-compare rather than
   * rebuilding every frame: the Controller walks this array per frame, so it
   * must not allocate, but Props may legitimately add blockers after build().
   */
  _syncBlockers() {
    const a = this.props?.blockers ?? EMPTY;
    const b = this.links?.blockers ?? EMPTY;
    if (this._blockerCounts && this._blockerCounts[0] === a.length && this._blockerCounts[1] === b.length) return;
    this._blockerCounts = [a.length, b.length];
    this.blockers.length = 0;
    for (let i = 0; i < a.length; i++) this.blockers.push(a[i]);
    for (let i = 0; i < b.length; i++) this.blockers.push(b[i]);
  }

  update(dt, ctx) {
    this.sky?.update(dt, ctx);
    this.water?.update(dt, ctx);
    this.links?.update(dt, ctx);
    this.props?.update(dt, ctx);
    this._syncBlockers();
  }

  dispose() {
    this.props?.dispose();
    this.water?.dispose();
    this.links?.dispose();
    this.sky?.dispose();
    this.terrain?.dispose();
    this.group.clear();
    this.platforms.length = 0;
    this.blockers.length = 0;
    this.updrafts.length = 0;
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Yield to the browser so the loading bar can actually paint.
 * Races rAF against a timer: rAF is suspended on hidden/uncomposited tabs, and
 * generation must still finish if the player alt-tabs away during loading.
 */
export function frame() {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 24);
    requestAnimationFrame(finish);
  });
}
