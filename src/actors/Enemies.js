/**
 * The enemy cast.
 *
 * Each archetype's rig, geometry and clip set is built exactly once (see
 * enemies/*.js) and then shared: every instance gets its own Skeleton and
 * AnimationMixer but reuses the same BufferGeometry, and every enemy of a given
 * kind in a given biome shares one material. Forty enemies therefore cost forty
 * draw calls and five geometries rather than forty of everything.
 *
 * Behaviour lives in EnemyAI.js. This file owns construction, animation
 * dispatch, damage resolution and the gate/egg-unlock bookkeeping.
 */
import * as THREE from 'three';
import { buildGnorc } from './enemies/Gnorc.js';
import { buildThief } from './enemies/Thief.js';
import { buildBrute } from './enemies/Brute.js';
import { buildFlyer } from './enemies/Flyer.js';
import { buildTurret } from './enemies/Turret.js';
import { enemyPalette } from './enemies/Palette.js';
import { makeEnemyMaterial } from './enemies/Rig.js';
import { EnemyFx, Projectiles } from './enemies/Pop.js';
import { stepEnemy, setState, TUNING } from './EnemyAI.js';
import { getBiome } from '../world/Biomes.js';
import { frame } from '../world/World.js';
import { clamp } from '../core/Rng.js';

const BUILDERS = {
  gnorc: buildGnorc,
  thief: buildThief,
  brute: buildBrute,
  flyer: buildFlyer,
  turret: buildTurret,
};

// Which clip plays in which state. Falls back down the list if a rig is missing
// one, so a partially-authored archetype still animates instead of T-posing.
const STATE_CLIPS = {
  patrol: ['walk', 'idle'],
  idle: ['idle'],
  alert: ['alert', 'idle'],
  chase: ['run', 'walk', 'idle'],
  flee: ['flee', 'run', 'walk', 'idle'],
  windup: ['windup', 'attack', 'alert', 'idle'],
  strike: ['attack', 'idle'],
  recover: ['recover', 'idle'],
  hurt: ['hurt', 'idle'],
  dead: ['die', 'hurt', 'idle'],
};

const _v = new THREE.Vector3();

export class Enemies {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'enemies';
    this.list = [];
    this._archetypes = new Map();
    this._materials = new Map();
    this._gates = new Map();
  }

  async build() {
    const ctx = this.ctx;
    const rng = ctx.rng.fork('enemies');

    this.fx = new EnemyFx(ctx);
    this.fx.build();
    this.group.add(this.fx.group);
    ctx.enemyFx = this.fx;

    try {
      this.projectiles = new Projectiles(ctx);
      this.projectiles.build?.();
      if (this.projectiles.group) this.group.add(this.projectiles.group);
      ctx.projectiles = this.projectiles;
    } catch (err) {
      console.warn('[enemies] projectiles unavailable', err);
      this.projectiles = null;
    }

    // Build every archetype up front — the cost is one-off and it keeps the
    // first encounter from hitching while a rig is generated mid-run.
    for (const kind of Object.keys(BUILDERS)) {
      try {
        this._archetypes.set(kind, BUILDERS[kind]());
      } catch (err) {
        console.error(`[enemies] failed to build ${kind}`, err);
      }
      await frame();
    }

    for (const site of ctx.graph.enemySites) {
      const island = ctx.terrain.getIsland(site.island);
      if (!island) continue;
      const biome = island.biome;
      const weights = biome.enemies;
      const srng = rng.fork(`site${site.island}_${site.pos.x.toFixed(1)}_${site.pos.z.toFixed(1)}`);

      // Gates guard an egg and must be beatable head-on, so no thieves there.
      const kinds = Object.keys(weights).filter(
        (k) => this._archetypes.has(k) && weights[k] > 0 && !(site.kind === 'gate' && k === 'thief')
      );
      if (!kinds.length) continue;

      const made = [];
      for (let i = 0; i < site.count; i++) {
        const kind = srng.weighted(kinds.map((k) => ({ k })), kinds.map((k) => weights[k])).k;
        const e = this._spawn(kind, site, island, biome, srng);
        if (e) made.push(e);
      }

      if (site.kind === 'gate' && site.guardsEgg != null && made.length) {
        this._gates.set(site, { remaining: made.length, egg: site.guardsEgg });
        for (const e of made) e.gateSite = site;
      }
      await frame();
    }

    return this.group;
  }

  _material(biomeId, kind) {
    const key = biomeId + '|' + kind;
    let m = this._materials.get(key);
    if (!m) {
      m = makeEnemyMaterial(enemyPalette(getBiome(biomeId), kind));
      this._materials.set(key, m);
    }
    return m;
  }

  _spawn(kind, site, island, biome, rng) {
    const arch = this._archetypes.get(kind);
    if (!arch) return null;
    const tune = TUNING[kind];
    const meta = arch.meta || { height: 1.4, radius: 0.5 };

    // Scatter around the site, but only onto legal ground.
    let x = site.pos.x;
    let z = site.pos.z;
    let ground = null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const [dx, dz] = rng.disc(attempt === 0 ? 0 : 4.5);
      const g = this.ctx.terrain.sampleGround(site.pos.x + dx, site.pos.z + dz);
      if (g && g.islandId === island.id && g.u < 0.88 && g.slope < 0.7) {
        x = site.pos.x + dx;
        z = site.pos.z + dz;
        ground = g;
        break;
      }
    }
    if (!ground) return null;

    const inst = arch.rig.instantiate();
    const mesh = new THREE.SkinnedMesh(arch.geometry, this._material(biome.id, kind));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.add(inst.root);
    mesh.bind(inst.skeleton);

    const holder = new THREE.Group();
    holder.name = `enemy-${kind}`;
    const scale = (meta.scale ?? 1) * rng.range(0.93, 1.08);
    holder.scale.setScalar(scale);
    holder.add(mesh);
    this.group.add(holder);

    const mixer = new THREE.AnimationMixer(mesh);
    const actions = {};
    for (const [name, clip] of Object.entries(arch.clips || {})) {
      if (!clip || !clip.tracks) continue;
      const a = mixer.clipAction(clip);
      const once = name === 'attack' || name === 'hurt' || name === 'die' || name === 'alert';
      a.loop = once ? THREE.LoopOnce : THREE.LoopRepeat;
      a.clampWhenFinished = once;
      actions[name] = a;
    }

    const e = {
      kind,
      meta,
      tune,
      scale,
      group: holder,
      mesh,
      // Held so dispose() can free it: every Skeleton owns a bone DataTexture,
      // and 40-odd undisposed ones per run is a real GPU leak across restarts.
      skeleton: inst.skeleton,
      mixer,
      actions,
      current: null,
      position: holder.position,
      radius: (meta.radius ?? 0.5) * scale,
      health: tune.health,
      maxHealth: tune.health,
      alive: true,
      state: 'patrol',
      stateTime: 0,
      deadTime: 0,
      cooldown: rng.range(0, 0.8),
      struck: false,
      diveTime: 0,
      locomotion: 0,
      yaw: rng.range(0, Math.PI * 2),
      phase: rng.range(0, Math.PI * 2),
      rnd: rng.fork('e' + this.list.length),
      rnd_speed: rng.range(0.85, 1.15),
      home: new THREE.Vector3(x, ground.y, z),
      target: new THREE.Vector3(x, ground.y, z),
      wanderTime: rng.range(0, 2),
      knock: new THREE.Vector3(),
      homeIsland: island.id,
      groundY: ground.y,
      site,
      iframes: 0,
      markColor: new THREE.Color(biome.accent),
      despawned: false,
      hitBy: (dmgKind) => this._hit(e, dmgKind),
    };

    holder.position.set(x, ground.y + (tune.flying ? tune.hoverHeight : 0), z);
    holder.rotation.y = e.yaw;
    e.onState = (next) => this._playFor(e, next);
    this._playFor(e, 'patrol');
    this.list.push(e);
    return e;
  }

  _playFor(e, state) {
    const names = STATE_CLIPS[state] || STATE_CLIPS.idle;
    let action = null;
    let chosen = null;
    for (const n of names) {
      if (e.actions[n]) {
        action = e.actions[n];
        chosen = n;
        break;
      }
    }
    if (!action || action === e.current) return;
    action.reset();
    action.enabled = true;
    action.setEffectiveWeight(1);
    if (e.current) e.current.crossFadeTo(action, 0.18, false);
    action.play();
    e.current = action;
    e.currentName = chosen;
  }

  /**
   * Apply a hit. Returns true if it connected — the caller uses that to decide
   * whether to spawn feedback, so an immune enemy must report false.
   */
  _hit(e, dmgKind) {
    if (!e.alive || e.iframes > 0) return false;
    const t = e.tune;
    if (dmgKind === 'charge' && t.immuneToCharge) {
      // Bounces off. Still worth feedback so the player learns the rule.
      this.fx?.ring(e.position, e.markColor, 1.6, 0.3);
      this.ctx.events.emit('enemy:deflect', { enemy: e, kind: e.kind, position: e.position.clone() });
      return false;
    }
    if (dmgKind === 'flame' && t.immuneToFlame) return false;

    e.health -= dmgKind === 'flame' ? 2 : 1;
    e.iframes = 0.25;
    this.ctx.events.emit('enemy:hit', { enemy: e, kind: e.kind, position: e.position.clone() });

    if (e.health <= 0) {
      this._kill(e, dmgKind);
    } else {
      _v.subVectors(e.position, this.ctx.player.position).setY(0).normalize();
      e.knock.copy(_v).multiplyScalar(7);
      setState(e, 'hurt');
    }
    return true;
  }

  _kill(e, dmgKind) {
    e.alive = false;
    e.deadTime = 0;
    setState(e, 'dead');
    this.fx?.burst(e.position, e.markColor, new THREE.Color(0xffffff), 18, 1, e.rnd);
    this.fx?.ring(e.position, e.markColor, 2.6, 0.4);
    this.fx?.shake(0.18);

    // Gate bookkeeping: the last guard falling unlocks the egg it was guarding.
    if (e.gateSite) {
      const gate = this._gates.get(e.gateSite);
      if (gate) {
        gate.remaining--;
        if (gate.remaining <= 0) {
          this.ctx.events.emit('egg:unlock', { index: gate.egg });
          this._gates.delete(e.gateSite);
        }
      }
    }

    this.ctx.events.emit('enemy:die', {
      enemy: e,
      kind: e.kind,
      position: e.position.clone(),
      gems: e.tune.gems,
      cause: dmgKind,
    });
  }

  /** Called by Combat. Returns everything that actually took the hit. */
  damageAt(position, radius, kind) {
    const hit = [];
    for (const e of this.list) {
      if (!e.alive) continue;
      const dy = Math.abs(e.position.y - position.y);
      if (dy > radius + e.meta.height) continue;
      const dx = e.position.x - position.x;
      const dz = e.position.z - position.z;
      if (dx * dx + dz * dz <= (radius + e.radius) * (radius + e.radius)) {
        if (e.hitBy(kind)) hit.push(e);
      }
    }
    return hit;
  }

  update(dt, ctx) {
    const camPos = ctx.engine.camera.position;
    for (const e of this.list) {
      if (e.despawned) continue;

      e.iframes = Math.max(0, e.iframes - dt);
      stepEnemy(e, dt, ctx);

      e.group.position.copy(e.position);
      e.group.rotation.y = e.yaw;

      // Animation speed tracks actual ground speed so feet don't skate.
      if (e.currentName === 'walk' || e.currentName === 'run' || e.currentName === 'flee') {
        const base = e.currentName === 'walk' ? e.tune.speed : e.tune.chaseSpeed;
        e.current.timeScale = clamp(e.locomotion / Math.max(0.6, base), 0.35, 1.8);
      }

      // Hit flash, driven through the material's shared tint uniform.
      const u = e.mesh.material.userData?.u?.uHit;
      if (u) {
        const flash = e.iframes > 0 ? Math.min(1, e.iframes * 3.2) : 0;
        u.value.set(1, 0.55, 0.5, flash * 0.75);
      }

      // Only tick mixers for things near enough to see.
      const d2 = e.position.distanceToSquared(camPos);
      if (d2 < 90 * 90) e.mixer.update(dt);
      else if (d2 < 200 * 200) e.mixer.update(dt * 0.5);
    }

    this.fx?.update(dt, ctx);
    this.projectiles?.update?.(dt, ctx);
  }

  dispose() {
    for (const e of this.list) {
      e.mixer.stopAllAction();
      e.mixer.uncacheRoot(e.mesh);
      e.skeleton?.dispose();
      e.group.removeFromParent();
    }
    this.list.length = 0;
    for (const arch of this._archetypes.values()) arch.geometry?.dispose();
    this._archetypes.clear();
    for (const m of this._materials.values()) m.dispose();
    this._materials.clear();
    this._gates.clear();
    this.fx?.dispose();
    this.projectiles?.dispose?.();
    this.group.clear();
  }
}
