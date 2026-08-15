/**
 * Gems and dragon eggs.
 *
 * Gems are drawn as one InstancedMesh per tier — five draw calls for the whole
 * realm instead of one per gem — with spin, bob and the pickup arc written
 * straight into the instance matrices. Eggs are few enough to be real objects,
 * and get a pedestal so they read as a prize rather than as litter.
 *
 * Pickup uses a magnetise arc rather than a hard radius: once you are close
 * enough the gem comes to you. It costs nothing and it is most of why
 * collecting feels good.
 */
import * as THREE from 'three';
import { GEM_TIERS } from '../world/Biomes.js';
import { clamp, damp, smoothstep } from '../core/Rng.js';

const MAGNET_RANGE = 4.6;
const COLLECT_RANGE = 1.15;
const EGG_RANGE = 2.3;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** A cut gem: two stacked pyramids with a girdle, so it catches light properly. */
function gemGeometry(radius) {
  const g = new THREE.CylinderGeometry(radius, radius, radius * 0.34, 8, 1, false);
  const top = new THREE.ConeGeometry(radius, radius * 1.15, 8);
  top.translate(0, radius * 0.745, 0);
  const bot = new THREE.ConeGeometry(radius, radius * 0.8, 8);
  bot.rotateX(Math.PI);
  bot.translate(0, -radius * 0.57, 0);

  const merged = mergeGeometries([g, top, bot]);
  g.dispose();
  top.dispose();
  bot.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** Minimal geometry merge — avoids pulling in the BufferGeometryUtils addon. */
function mergeGeometries(list) {
  let vCount = 0;
  let iCount = 0;
  for (const geo of list) {
    vCount += geo.attributes.position.count;
    iCount += geo.index ? geo.index.count : geo.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const idx = new Uint16Array(iCount);
  let vo = 0;
  let io = 0;
  for (const geo of list) {
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    pos.set(p.array.subarray(0, p.count * 3), vo * 3);
    if (n) nrm.set(n.array.subarray(0, n.count * 3), vo * 3);
    if (geo.index) {
      for (let i = 0; i < geo.index.count; i++) idx[io + i] = vo + geo.index.getX(i);
      io += geo.index.count;
    } else {
      for (let i = 0; i < p.count; i++) idx[io + i] = vo + i;
      io += p.count;
    }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export class Collectibles {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'collectibles';
    this.gems = [];
    this.eggs = [];
    this.gemsTotal = 0;
    this.gemsCollected = 0;
    this.eggsCollected = 0;
    this._tiers = [];
    this._streak = 0;
    this._streakTimer = 0;
    this._disposables = [];
  }

  async build() {
    const { ctx } = this;
    const rng = ctx.rng.fork('collectibles');

    // One instanced bucket per tier.
    for (const tier of GEM_TIERS) {
      const geo = gemGeometry(0.3 * tier.scale);
      const mat = new THREE.MeshStandardMaterial({
        color: tier.color,
        emissive: tier.color,
        emissiveIntensity: 0.85,
        roughness: 0.08,
        metalness: 0.25,
        flatShading: true,
      });
      this._disposables.push(geo, mat);
      this._tiers.push({ tier, geo, mat, items: [], mesh: null });
    }

    // --- scatter gems ---
    // Clusters, not uniform noise: a handful of gems together reads as a reward
    // for going somewhere, whereas evenly-spread gems read as wallpaper.
    for (const isl of ctx.terrain.islands) {
      const irng = rng.fork('gems' + isl.id);
      const clusters = irng.int(5, 9);
      for (let c = 0; c < clusters; c++) {
        const [cx, cz] = irng.disc(isl.radius * 0.78);
        const n = irng.int(3, 7);
        // Richer clusters further from the island centre — mild risk/reward.
        const far = Math.hypot(cx, cz) / isl.radius;
        for (let i = 0; i < n; i++) {
          const [ox, oz] = irng.disc(2.8);
          const x = isl.center.x + cx + ox;
          const z = isl.center.z + cz + oz;
          const g = ctx.terrain.sampleGround(x, z);
          if (!g || g.u > 0.9 || g.slope > 0.62) continue;
          if (isl.lake && g.y < isl.lake.y + 0.3) continue;
          const weights = far > 0.55 ? [6, 6, 4, 2.2, 0.8] : [10, 6, 3, 1.2, 0.25];
          const tier = irng.weighted(GEM_TIERS, weights);
          this._addGem(x, g.y + 0.62, z, tier, irng);
        }
      }
    }

    // --- eggs ---
    for (let i = 0; i < ctx.graph.eggSites.length; i++) {
      this._addEgg(ctx.graph.eggSites[i], i);
    }

    // Build the instanced meshes now that counts are known.
    for (const bucket of this._tiers) {
      if (!bucket.items.length) continue;
      const mesh = new THREE.InstancedMesh(bucket.geo, bucket.mat, bucket.items.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.name = 'gems-' + bucket.tier.name;
      bucket.mesh = mesh;
      this.group.add(mesh);
    }

    this.gemsTotal = this.gems.reduce((a, g) => a + g.value, 0);

    ctx.events.on('egg:unlock', ({ index }) => this.unlockEgg(index));
    ctx.events.on('enemy:die', ({ position, gems }) => {
      if (gems) this.spawnGems(position, gems);
    });

    return this.group;
  }

  _addGem(x, y, z, tier, rng) {
    const bucket = this._tiers[GEM_TIERS.indexOf(tier)] || this._tiers[0];
    const gem = {
      home: new THREE.Vector3(x, y, z),
      pos: new THREE.Vector3(x, y, z),
      value: tier.value,
      tier,
      taken: false,
      magnet: 0,
      pop: 0,
      phase: rng ? rng.range(0, Math.PI * 2) : Math.random() * 6.28,
      spin: rng ? rng.range(1.6, 2.6) : 2,
      bucket,
      index: bucket.items.length,
    };
    bucket.items.push(gem);
    this.gems.push(gem);
    return gem;
  }

  _addEgg(site, index) {
    const ctx = this.ctx;
    const biome = ctx.terrain.getIsland(site.island)?.biome ?? ctx.terrain.islands[0].biome;
    const holder = new THREE.Group();
    holder.position.set(site.pos.x, site.pos.y, site.pos.z);

    // Pedestal, so the egg reads as placed rather than dropped.
    const pedGeo = new THREE.CylinderGeometry(0.9, 1.15, 0.42, 12);
    const pedMat = new THREE.MeshStandardMaterial({ color: biome.rock.accent, roughness: 0.85, flatShading: true });
    const ped = new THREE.Mesh(pedGeo, pedMat);
    ped.position.y = 0.21;
    ped.castShadow = true;
    ped.receiveShadow = true;
    holder.add(ped);

    const eggGeo = new THREE.SphereGeometry(0.44, 22, 18);
    eggGeo.scale(1, 1.34, 1);
    const eggMat = new THREE.MeshStandardMaterial({
      color: 0xfff6e0,
      roughness: 0.34,
      metalness: 0.02,
      emissive: new THREE.Color(biome.accent),
      emissiveIntensity: 0.25,
    });
    const mesh = new THREE.Mesh(eggGeo, eggMat);
    mesh.position.y = 1.05;
    mesh.castShadow = true;
    holder.add(mesh);

    // Locked eggs sit inside a visible cage of light.
    const cageGeo = new THREE.IcosahedronGeometry(0.95, 1);
    const cageMat = new THREE.MeshBasicMaterial({
      color: biome.accent,
      wireframe: true,
      transparent: true,
      opacity: 0.75,
    });
    const cage = new THREE.Mesh(cageGeo, cageMat);
    cage.position.y = 1.05;
    cage.visible = !!site.locked;
    holder.add(cage);

    const light = new THREE.PointLight(biome.accent, 4, 9, 2);
    light.position.y = 1.2;
    holder.add(light);

    this.group.add(holder);
    this._disposables.push(pedGeo, pedMat, eggGeo, eggMat, cageGeo, cageMat);

    this.eggs.push({
      holder, mesh, cage, light, index, site,
      taken: false,
      locked: !!site.locked,
      phase: index * 1.7,
      pop: 0,
    });
  }

  /** Enemy death drops. Value is split into a small burst of red gems. */
  spawnGems(position, value) {
    const n = clamp(Math.round(value), 1, 8);
    const bucket = this._tiers[0];
    if (!bucket?.mesh) return;
    // Reuse already-collected slots so the instance buffer never has to grow.
    let reused = 0;
    for (const gem of bucket.items) {
      if (!gem.taken || reused >= n) continue;
      const a = (reused / n) * Math.PI * 2;
      const r = 0.9 + reused * 0.12;
      gem.home.set(position.x + Math.cos(a) * r, position.y + 0.7, position.z + Math.sin(a) * r);
      const g = this.ctx.world.sampleGround(gem.home.x, gem.home.z);
      if (g) gem.home.y = g.y + 0.62;
      gem.pos.copy(gem.home);
      gem.taken = false;
      gem.magnet = 0;
      gem.pop = 1;
      reused++;
      this.gemsTotal += gem.value;
    }
  }

  unlockEgg(index) {
    const egg = this.eggs.find((e) => e.index === index);
    if (!egg || !egg.locked) return;
    egg.locked = false;
    egg.cage.visible = false;
    this.ctx.fx?.impact?.(egg.holder.position, egg.light.color.getHex(), 24);
    this.ctx.hud?.toast?.('An egg is freed!');
  }

  update(dt, ctx) {
    const player = ctx.player.position;
    const t = ctx.time;

    // Collection streak: chaining pickups raises the pitch of the pickup sound.
    this._streakTimer = Math.max(0, this._streakTimer - dt);
    if (this._streakTimer === 0) this._streak = 0;

    for (const bucket of this._tiers) {
      const mesh = bucket.mesh;
      if (!mesh) continue;
      const items = bucket.items;
      for (let i = 0; i < items.length; i++) {
        const gem = items[i];

        if (gem.taken) {
          // Collapse the instance to nothing rather than paying to remove it.
          _m.makeScale(0, 0, 0);
          mesh.setMatrixAt(i, _m);
          continue;
        }

        const d = gem.pos.distanceTo(player);
        if (d < MAGNET_RANGE) {
          gem.magnet = damp(gem.magnet, 1, 5, dt);
          _dir.subVectors(player, gem.pos);
          _dir.y += 0.6;
          const pull = gem.magnet * (1 - smoothstep(0, MAGNET_RANGE, d)) * 26;
          gem.pos.addScaledVector(_dir.normalize(), pull * dt);
        } else {
          gem.magnet = damp(gem.magnet, 0, 4, dt);
          gem.pos.lerp(gem.home, 1 - Math.exp(-6 * dt));
        }

        if (d < COLLECT_RANGE) {
          gem.taken = true;
          this.gemsCollected += gem.value;
          this._streak++;
          this._streakTimer = 1.4;
          ctx.events.emit('gem:collect', {
            value: gem.value,
            position: gem.pos.clone(),
            tier: gem.tier,
            streak: this._streak,
          });
          continue;
        }

        gem.pop = damp(gem.pop, 0, 4, dt);
        const bob = Math.sin(t * 2.1 + gem.phase) * 0.12;
        _p.copy(gem.pos).setY(gem.pos.y + bob);
        _q.setFromAxisAngle(_up, t * gem.spin + gem.phase);
        const scale = 1 + gem.pop * 0.8 + gem.magnet * 0.15;
        _s.setScalar(scale);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(i, _m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // --- eggs ---
    for (const egg of this.eggs) {
      if (egg.taken) continue;
      egg.mesh.rotation.y += dt * 0.7;
      egg.mesh.position.y = 1.05 + Math.sin(t * 1.4 + egg.phase) * 0.07;
      egg.light.intensity = 3.4 + Math.sin(t * 2.2 + egg.phase) * 1.1;
      if (egg.locked) {
        egg.cage.rotation.y -= dt * 0.5;
        egg.cage.rotation.x += dt * 0.22;
        continue;
      }
      if (egg.holder.position.distanceTo(player) < EGG_RANGE) {
        egg.taken = true;
        egg.holder.visible = false;
        this.eggsCollected++;
        ctx.events.emit('egg:collect', { index: egg.index, position: egg.holder.position.clone() });
      }
    }
  }

  dispose() {
    for (const bucket of this._tiers) {
      bucket.mesh?.dispose();
    }
    for (const d of this._disposables) d.dispose();
    this._disposables.length = 0;
    this._tiers.length = 0;
    this.gems.length = 0;
    this.eggs.length = 0;
    this.group.clear();
  }
}
