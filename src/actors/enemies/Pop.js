/**
 * Shared, pooled visual support for the enemy cast.
 *
 * `Fx.js` is still a stub at the time of writing, so the cast carries its own
 * feedback: the death burst, the ground shock ring, the alert mark that pops
 * over a head, and the turret's projectiles. All four are single InstancedMesh
 * pools with dynamic instance matrices — four extra draw calls for the whole
 * level, no per-emit allocation, and nothing to garbage collect mid-fight.
 */
import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const ZERO = new THREE.Vector3(0, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);

const SHARDS = 220;
const RINGS = 10;
const MARKS = 16;

export class EnemyFx {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'enemy-fx';
    this.shakeAmount = 0;
  }

  build() {
    // ------------------------------------------------------------ shards ----
    const shardGeo = new THREE.TetrahedronGeometry(0.13, 0);
    const shardMat = new THREE.MeshStandardMaterial({
      roughness: 0.45,
      metalness: 0.15,
      emissive: 0xffffff,
      emissiveIntensity: 0.35,
      vertexColors: false,
    });
    // Emissive tracks instanceColor so the shards glow in the colour they were
    // spawned with rather than washing out to white.
    shardMat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\n totalEmissiveRadiance *= vColor;\n#endif'
      );
    };
    shardMat.customProgramCacheKey = () => 'enemy-shard-v1';
    this.shardMat = shardMat;
    this.shardGeo = shardGeo;
    const shards = new THREE.InstancedMesh(shardGeo, shardMat, SHARDS);
    shards.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shards.frustumCulled = false;
    shards.castShadow = false;
    shards.receiveShadow = false;
    shards.count = SHARDS;
    this.shards = shards;
    this.group.add(shards);
    this._shard = [];
    for (let i = 0; i < SHARDS; i++) {
      this._shard.push({
        life: 0,
        max: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        rot: new THREE.Euler(),
        size: 1,
      });
      shards.setColorAt(i, _c.setRGB(1, 1, 1));
      shards.setMatrixAt(i, _m.makeScale(0, 0, 0));
    }
    this._shardCursor = 0;

    // ------------------------------------------------------------- rings ----
    const ringGeo = new THREE.RingGeometry(0.62, 1.0, 28, 1);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.ringGeo = ringGeo;
    this.ringMat = ringMat;
    const rings = new THREE.InstancedMesh(ringGeo, ringMat, RINGS);
    rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    rings.frustumCulled = false;
    rings.renderOrder = 3;
    this.rings = rings;
    this.group.add(rings);
    this._ring = [];
    for (let i = 0; i < RINGS; i++) {
      this._ring.push({ life: 0, max: 1, pos: new THREE.Vector3(), r0: 0.4, r1: 3, col: new THREE.Color() });
      rings.setColorAt(i, _c.setRGB(0, 0, 0));
      rings.setMatrixAt(i, _m.makeScale(0, 0, 0));
    }
    this._ringCursor = 0;

    // ------------------------------------------------------------- marks ----
    // The alert tell: a fat exclamation mark that pops over an enemy's head.
    const markGeo = buildMarkGeometry();
    const markMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.markGeo = markGeo;
    this.markMat = markMat;
    const marks = new THREE.InstancedMesh(markGeo, markMat, MARKS);
    marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    marks.frustumCulled = false;
    marks.renderOrder = 4;
    marks.count = 0;
    this.marks = marks;
    this.group.add(marks);
    this._markCount = 0;

    return this.group;
  }

  // ------------------------------------------------------------------ api ----

  /** Death burst: chunky shards thrown outward, biased upward. */
  burst(position, colorA, colorB, count = 16, power = 1, rng = null) {
    const r = rng;
    for (let i = 0; i < count; i++) {
      const s = this._shard[this._shardCursor];
      this._shardCursor = (this._shardCursor + 1) % SHARDS;
      const a = r ? r.range(0, Math.PI * 2) : (i / count) * Math.PI * 2;
      const up = r ? r.range(0.25, 1.05) : 0.3 + (i % 5) * 0.16;
      const sp = (r ? r.range(2.6, 6.4) : 3.4 + (i % 4)) * power;
      s.life = s.max = (r ? r.range(0.5, 1.0) : 0.75) * (0.8 + power * 0.3);
      s.pos.copy(position);
      s.pos.x += Math.cos(a) * 0.18;
      s.pos.z += Math.sin(a) * 0.18;
      s.vel.set(Math.cos(a) * sp, up * sp * 1.15 + 1.6, Math.sin(a) * sp);
      s.spin.set(
        r ? r.range(-16, 16) : 8,
        r ? r.range(-16, 16) : -6,
        r ? r.range(-16, 16) : 11
      );
      s.rot.set(a, up, 0);
      s.size = (r ? r.range(0.55, 1.25) : 0.9) * power;
      this.shards.setColorAt(this._shardCursor === 0 ? SHARDS - 1 : this._shardCursor - 1,
        _c.copy(i % 3 === 0 ? colorB : colorA).multiplyScalar(1.15));
    }
    if (this.shards.instanceColor) this.shards.instanceColor.needsUpdate = true;
  }

  /** Expanding shock ring flat on the ground. */
  ring(position, color, r1 = 3.2, life = 0.45) {
    const g = this._ring[this._ringCursor];
    const idx = this._ringCursor;
    this._ringCursor = (this._ringCursor + 1) % RINGS;
    g.life = g.max = life;
    g.pos.copy(position);
    g.r0 = 0.3;
    g.r1 = r1;
    g.col.copy(color);
    this.rings.setColorAt(idx, g.col);
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  /**
   * Queue an alert mark for this frame. Stateless by design: whoever is alerted
   * re-posts every frame, so nothing has to be cleaned up when an enemy dies.
   */
  pushMark(position, color, scale, camera) {
    if (this._markCount >= MARKS) return;
    const i = this._markCount++;
    _q.copy(camera.quaternion);
    _s.set(scale, scale, scale);
    _m.compose(position, _q, _s);
    this.marks.setMatrixAt(i, _m);
    this.marks.setColorAt(i, color);
  }

  shake(amount) {
    this.shakeAmount = Math.max(this.shakeAmount, amount);
    this.ctx.fx?.screenShake?.(amount, 0.22);
  }

  // --------------------------------------------------------------- update ----

  update(dt, ctx) {
    // shards
    let any = false;
    for (let i = 0; i < SHARDS; i++) {
      const s = this._shard[i];
      if (s.life <= 0) continue;
      any = true;
      s.life -= dt;
      if (s.life <= 0) {
        this.shards.setMatrixAt(i, _m.makeScale(0, 0, 0));
        continue;
      }
      s.vel.y -= 26 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.rot.x += s.spin.x * dt;
      s.rot.y += s.spin.y * dt;
      s.rot.z += s.spin.z * dt;
      const t = s.life / s.max;
      const k = s.size * (0.35 + t * 0.85);
      _q.setFromEuler(s.rot);
      _s.set(k, k, k);
      _m.compose(s.pos, _q, _s);
      this.shards.setMatrixAt(i, _m);
    }
    if (any) this.shards.instanceMatrix.needsUpdate = true;

    // rings
    let anyRing = false;
    for (let i = 0; i < RINGS; i++) {
      const g = this._ring[i];
      if (g.life <= 0) continue;
      anyRing = true;
      g.life -= dt;
      if (g.life <= 0) {
        this.rings.setMatrixAt(i, _m.makeScale(0, 0, 0));
        continue;
      }
      const t = 1 - g.life / g.max;
      const r = g.r0 + (g.r1 - g.r0) * (1 - Math.pow(1 - t, 2.2));
      _s.set(r, 1, r);
      _m.compose(g.pos, _q.identity(), _s);
      this.rings.setMatrixAt(i, _m);
      this.rings.setColorAt(i, _c.copy(g.col).multiplyScalar(Math.pow(1 - t, 1.5)));
      anyRing = true;
    }
    if (anyRing) {
      this.rings.instanceMatrix.needsUpdate = true;
      if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
    }

    // marks were pushed during the enemy update; commit and reset for next frame
    this.marks.count = this._markCount;
    if (this._markCount) {
      this.marks.instanceMatrix.needsUpdate = true;
      if (this.marks.instanceColor) this.marks.instanceColor.needsUpdate = true;
    }
    this._markCount = 0;
  }

  dispose() {
    this.shardGeo?.dispose();
    this.shardMat?.dispose();
    this.ringGeo?.dispose();
    this.ringMat?.dispose();
    this.markGeo?.dispose();
    this.markMat?.dispose();
    this.shards?.dispose();
    this.rings?.dispose();
    this.marks?.dispose();
    this.group.clear();
  }
}

/** A chunky "!" built from two boxes, centred on its own origin. */
function buildMarkGeometry() {
  const bar = new THREE.BoxGeometry(0.16, 0.42, 0.06);
  bar.translate(0, 0.15, 0);
  const dot = new THREE.BoxGeometry(0.16, 0.15, 0.06);
  dot.translate(0, -0.19, 0);
  const merged = mergeSimple([bar, dot]);
  bar.dispose();
  dot.dispose();
  return merged;
}

/** Tiny non-indexed merge — avoids pulling in BufferGeometryUtils for two boxes. */
function mergeSimple(geos) {
  let total = 0;
  const parts = geos.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    total += ng.attributes.position.count;
    return ng;
  });
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o * 3);
    nor.set(p.attributes.normal.array, o * 3);
    o += p.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  for (let i = 0; i < parts.length; i++) if (parts[i] !== geos[i]) parts[i].dispose();
  return out;
}

// ---------------------------------------------------------------------------

const MAX_SHOTS = 28;

/**
 * Turret ordnance. Slow, big, and clearly lit — these exist to be dodged, so
 * they are deliberately readable rather than fast.
 */
export class Projectiles {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'enemy-shots';
    this.list = [];
  }

  build() {
    const geo = new THREE.IcosahedronGeometry(0.24, 0);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false });
    this.geo = geo;
    this.mat = mat;
    const mesh = new THREE.InstancedMesh(geo, mat, MAX_SHOTS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = MAX_SHOTS;
    this.mesh = mesh;
    this.group.add(mesh);

    // A soft halo so the bolt reads against bright terrain too.
    const haloGeo = new THREE.IcosahedronGeometry(0.46, 0);
    const haloMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.haloGeo = haloGeo;
    this.haloMat = haloMat;
    const halo = new THREE.InstancedMesh(haloGeo, haloMat, MAX_SHOTS);
    halo.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    halo.frustumCulled = false;
    halo.renderOrder = 2;
    halo.count = MAX_SHOTS;
    this.halo = halo;
    this.group.add(halo);

    for (let i = 0; i < MAX_SHOTS; i++) {
      this.list.push({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        damage: 1,
        col: new THREE.Color(),
        spin: 0,
      });
      mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      halo.setMatrixAt(i, _m.makeScale(0, 0, 0));
    }
    return this.group;
  }

  spawn(origin, dir, speed, damage, color, life = 4) {
    for (let i = 0; i < MAX_SHOTS; i++) {
      const p = this.list[i];
      if (p.alive) continue;
      p.alive = true;
      p.pos.copy(origin);
      p.vel.copy(dir).normalize().multiplyScalar(speed);
      p.life = life;
      p.damage = damage;
      p.col.copy(color);
      p.spin = 0;
      this.mesh.setColorAt(i, p.col);
      this.halo.setColorAt(i, p.col);
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
      if (this.halo.instanceColor) this.halo.instanceColor.needsUpdate = true;
      return p;
    }
    return null;
  }

  /** Kill every shot inside a sphere — the player's flame swats them. */
  clearNear(position, radius, fx) {
    let n = 0;
    const r2 = radius * radius;
    for (let i = 0; i < MAX_SHOTS; i++) {
      const p = this.list[i];
      if (!p.alive) continue;
      if (p.pos.distanceToSquared(position) > r2) continue;
      p.alive = false;
      n++;
      fx?.burst(p.pos, p.col, p.col, 5, 0.5);
      this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      this.halo.setMatrixAt(i, _m.makeScale(0, 0, 0));
    }
    if (n) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.halo.instanceMatrix.needsUpdate = true;
    }
    return n;
  }

  update(dt, ctx, fx) {
    const player = ctx.player;
    let dirty = false;
    for (let i = 0; i < MAX_SHOTS; i++) {
      const p = this.list[i];
      if (!p.alive) continue;
      dirty = true;
      p.life -= dt;
      p.vel.y -= 3.4 * dt; // gentle arc, so a shot can be jumped over
      p.pos.addScaledVector(p.vel, dt);
      p.spin += dt * 9;

      let done = p.life <= 0;

      // player
      _v.copy(player.position).setY(player.position.y + 0.75);
      if (!done && p.pos.distanceToSquared(_v) < 1.15) {
        ctx.controller?.hurt(p.damage, p.pos.clone());
        fx?.burst(p.pos, p.col, p.col, 8, 0.7);
        fx?.shake(0.35);
        done = true;
      }

      // ground
      if (!done) {
        const g = ctx.world.sampleGround(p.pos.x, p.pos.z);
        if (g && p.pos.y <= g.y + 0.1) {
          fx?.burst(_v2.set(p.pos.x, g.y + 0.15, p.pos.z), p.col, p.col, 7, 0.6);
          fx?.ring(_v2.set(p.pos.x, g.y + 0.06, p.pos.z), p.col, 1.9, 0.32);
          done = true;
        } else if (!g && p.pos.y < ctx.graph.killPlaneY + 40) {
          done = true;
        }
      }

      if (done) {
        p.alive = false;
        this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
        this.halo.setMatrixAt(i, _m.makeScale(0, 0, 0));
        continue;
      }

      // Stretch along the flight direction so it reads as a bolt, not a ball.
      const speed = p.vel.length();
      _v.copy(p.vel).divideScalar(speed || 1);
      _q.setFromUnitVectors(UP, _v);
      _q.multiply(_q2.setFromAxisAngle(UP, p.spin));
      const st = 1 + Math.min(0.9, speed * 0.035);
      _s.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
      _m.compose(p.pos, _q, _s);
      this.mesh.setMatrixAt(i, _m);
      _s.multiplyScalar(1 + Math.sin(p.spin * 2) * 0.12);
      _m.compose(p.pos, _q, _s);
      this.halo.setMatrixAt(i, _m);
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.halo.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.geo?.dispose();
    this.mat?.dispose();
    this.haloGeo?.dispose();
    this.haloMat?.dispose();
    this.mesh?.dispose();
    this.halo?.dispose();
    this.group.clear();
    this.list.length = 0;
  }
}

const _q2 = new THREE.Quaternion();
