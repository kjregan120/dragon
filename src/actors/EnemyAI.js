/**
 * Enemy behaviour.
 *
 * One state machine, parameterised per archetype, driven once per frame by
 * Enemies.update. Kept separate from the rigs so behaviour can be tuned without
 * touching geometry.
 *
 * States: spawn -> patrol -> alert -> chase -> windup -> strike -> recover
 *         (hurt / flee / dead can interrupt from anywhere)
 *
 * Two rules matter more than the rest:
 *  - Enemies never leave their island. Every move is validated against
 *    `world.sampleGround` before it is committed, so nobody walks into the void.
 *  - Every attack has a visible windup. An attack that lands the same frame it
 *    starts is unreadable and feels unfair.
 */
import * as THREE from 'three';
import { clamp, damp } from '../core/Rng.js';

export const TUNING = {
  gnorc: {
    health: 2, speed: 3.1, chaseSpeed: 5.0, sight: 17, attackRange: 2.0,
    windup: 0.42, strike: 0.16, recover: 0.62, damage: 1, turn: 7,
    patrolRadius: 7, immuneToCharge: false, immuneToFlame: false, gems: 3,
  },
  thief: {
    health: 1, speed: 4.2, chaseSpeed: 9.6, sight: 22, attackRange: 0,
    windup: 0, strike: 0, recover: 0, damage: 0, turn: 9,
    patrolRadius: 11, immuneToCharge: false, immuneToFlame: true, gems: 12,
    flees: true, fleeRange: 15,
  },
  brute: {
    health: 3, speed: 2.0, chaseSpeed: 3.4, sight: 15, attackRange: 2.6,
    windup: 0.78, strike: 0.2, recover: 0.95, damage: 2, turn: 3.2,
    patrolRadius: 5, immuneToCharge: true, immuneToFlame: false, gems: 6,
  },
  flyer: {
    health: 1, speed: 3.4, chaseSpeed: 8.5, sight: 24, attackRange: 2.2,
    windup: 0.5, strike: 0.34, recover: 1.1, damage: 1, turn: 5,
    patrolRadius: 9, immuneToCharge: false, immuneToFlame: false, gems: 4,
    flying: true, hoverHeight: 4.4,
  },
  turret: {
    health: 2, speed: 0, chaseSpeed: 0, sight: 26, attackRange: 24,
    windup: 0.85, strike: 0.1, recover: 1.5, damage: 1, turn: 2.6,
    patrolRadius: 0, immuneToCharge: true, immuneToFlame: false, gems: 5,
    stationary: true, ranged: true,
  },
};

const _to = new THREE.Vector3();
const _step = new THREE.Vector3();
const _flat = new THREE.Vector3();

/** Shortest signed angular difference. */
function angleTo(current, target) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Try to move an enemy to (x, z). Refuses if the destination is off the world,
 * off its home island, or too steep — the enemy simply stays put and picks a
 * new wander target next tick.
 */
function tryMove(e, x, z, ctx) {
  const g = ctx.world.sampleGround(x, z);
  if (!g) return false;
  if (g.islandId !== e.homeIsland) return false;
  if (g.u > 0.9) return false;
  if (!e.tune.flying && g.slope > 0.8) return false;
  e.position.x = x;
  e.position.z = z;
  e.groundY = g.y;
  return true;
}

export function stepEnemy(e, dt, ctx) {
  const t = e.tune;
  const player = ctx.player;
  const alive = e.alive;

  // --------------------------------------------------------------- dead ----
  if (!alive) {
    e.deadTime += dt;
    if (!t.flying) e.position.y = damp(e.position.y, e.groundY, 6, dt);
    else e.position.y = damp(e.position.y, e.groundY, 3, dt);
    if (e.deadTime > 1.1 && e.group.visible) {
      e.group.visible = false;
      e.despawned = true;
    }
    return;
  }

  _flat.set(player.position.x - e.position.x, 0, player.position.z - e.position.z);
  const dist = _flat.length();
  const canSee = dist < t.sight;

  // --------------------------------------------------------------- hurt ----
  if (e.state === 'hurt') {
    e.stateTime += dt;
    // Ride out the knockback.
    if (e.knock.lengthSq() > 0.01) {
      const nx = e.position.x + e.knock.x * dt;
      const nz = e.position.z + e.knock.z * dt;
      tryMove(e, nx, nz, ctx);
      e.knock.multiplyScalar(Math.exp(-6 * dt));
    }
    if (e.stateTime > 0.45) setState(e, canSee ? 'chase' : 'patrol');
    return;
  }

  // Facing is shared by every active state.
  const faceTarget = () => {
    const want = Math.atan2(_flat.x, _flat.z);
    e.yaw += angleTo(e.yaw, want) * clamp(t.turn * dt, 0, 1);
  };

  switch (e.state) {
    // ------------------------------------------------------------ patrol ----
    case 'patrol': {
      if (!t.stationary) {
        e.wanderTime -= dt;
        if (e.wanderTime <= 0) {
          e.wanderTime = e.rnd.range(1.6, 4.2);
          const a = e.rnd.range(0, Math.PI * 2);
          const r = e.rnd.range(0.35, 1) * t.patrolRadius;
          e.target.set(e.home.x + Math.cos(a) * r, 0, e.home.z + Math.sin(a) * r);
        }
        _to.set(e.target.x - e.position.x, 0, e.target.z - e.position.z);
        const d = _to.length();
        if (d > 0.6) {
          _to.multiplyScalar(1 / d);
          const want = Math.atan2(_to.x, _to.z);
          e.yaw += angleTo(e.yaw, want) * clamp(t.turn * 0.5 * dt, 0, 1);
          const sp = t.speed * e.rnd_speed;
          if (!tryMove(e, e.position.x + _to.x * sp * dt, e.position.z + _to.z * sp * dt, ctx)) {
            e.wanderTime = 0; // blocked — repick immediately
          }
          e.locomotion = damp(e.locomotion, sp, 6, dt);
        } else {
          e.locomotion = damp(e.locomotion, 0, 6, dt);
        }
      }
      if (canSee && (!t.flees || dist < t.fleeRange)) setState(e, 'alert');
      break;
    }

    // ------------------------------------------------------------- alert ----
    case 'alert': {
      e.stateTime += dt;
      faceTarget();
      e.locomotion = damp(e.locomotion, 0, 8, dt);
      // Post the "!" every frame; EnemyFx keeps no state of its own.
      ctx.enemyFx?.pushMark(
        _to.copy(e.position).setY(e.position.y + e.meta.height * 1.15),
        e.markColor,
        1,
        ctx.engine.camera
      );
      if (e.stateTime > 0.5) setState(e, t.flees ? 'flee' : 'chase');
      break;
    }

    // -------------------------------------------------------------- flee ----
    // The thief. Runs from the player, which is the whole point: it can only be
    // caught with a charge, so it must be genuinely faster than a run.
    case 'flee': {
      const away = _flat.clone().multiplyScalar(-1);
      const d = away.length();
      if (d > 0.001) away.multiplyScalar(1 / d);
      // Curve back toward home so it never runs itself into the void.
      const homePull = _step.set(e.home.x - e.position.x, 0, e.home.z - e.position.z);
      const homeDist = homePull.length();
      if (homeDist > t.patrolRadius * 1.6) {
        homePull.multiplyScalar(1 / Math.max(0.001, homeDist));
        away.lerp(homePull, 0.55).normalize();
      }
      const want = Math.atan2(away.x, away.z);
      e.yaw += angleTo(e.yaw, want) * clamp(t.turn * dt, 0, 1);
      const sp = t.chaseSpeed;
      if (!tryMove(e, e.position.x + away.x * sp * dt, e.position.z + away.z * sp * dt, ctx)) {
        // Cornered: dodge sideways rather than freezing against the rim.
        tryMove(e, e.position.x - away.z * sp * dt, e.position.z + away.x * sp * dt, ctx);
      }
      e.locomotion = damp(e.locomotion, sp, 8, dt);
      if (dist > t.sight * 1.4) setState(e, 'patrol');
      break;
    }

    // ------------------------------------------------------------- chase ----
    case 'chase': {
      faceTarget();
      if (!t.stationary && dist > t.attackRange * 0.85) {
        const dir = _flat.clone().multiplyScalar(1 / Math.max(0.001, dist));
        const sp = t.chaseSpeed;
        if (!tryMove(e, e.position.x + dir.x * sp * dt, e.position.z + dir.z * sp * dt, ctx)) {
          // Can't follow off the island — hold the edge and wait.
          e.locomotion = damp(e.locomotion, 0, 8, dt);
        } else {
          e.locomotion = damp(e.locomotion, sp, 6, dt);
        }
      } else {
        e.locomotion = damp(e.locomotion, 0, 9, dt);
      }
      if (dist <= t.attackRange && e.cooldown <= 0) setState(e, 'windup');
      else if (dist > t.sight * 1.5) setState(e, 'patrol');
      break;
    }

    // ------------------------------------------------ windup / strike ----
    case 'windup': {
      e.stateTime += dt;
      faceTarget();
      e.locomotion = damp(e.locomotion, 0, 10, dt);
      if (e.stateTime >= t.windup) setState(e, 'strike');
      break;
    }

    case 'strike': {
      e.stateTime += dt;
      if (!e.struck) {
        e.struck = true;
        if (t.ranged) {
          ctx.projectiles?.fire(e.position, player.position, e.meta, e.markColor);
        } else if (dist <= t.attackRange + 0.7) {
          ctx.controller?.hurt(t.damage, e.position);
        }
        if (t.flying) {
          // Commit the dive: keep the momentum through the strike.
          e.diveTime = 0.45;
        }
      }
      if (e.stateTime >= t.strike) setState(e, 'recover');
      break;
    }

    case 'recover': {
      e.stateTime += dt;
      e.locomotion = damp(e.locomotion, 0, 8, dt);
      if (e.stateTime >= t.recover) {
        e.cooldown = 0.35;
        setState(e, canSee ? 'chase' : 'patrol');
      }
      break;
    }
  }

  e.cooldown = Math.max(0, e.cooldown - dt);

  // ------------------------------------------------------------ altitude ----
  const g = ctx.world.sampleGround(e.position.x, e.position.z);
  if (g) e.groundY = g.y;
  if (t.flying) {
    // Hover, but drop toward the player during a dive.
    let want = e.groundY + t.hoverHeight + Math.sin(ctx.time * 1.7 + e.phase) * 0.5;
    if (e.diveTime > 0) {
      e.diveTime -= dt;
      want = player.position.y + 0.6;
    }
    e.position.y = damp(e.position.y, want, e.diveTime > 0 ? 9 : 2.6, dt);
  } else {
    e.position.y = damp(e.position.y, e.groundY + (e.meta.groundOffset || 0), 12, dt);
  }
}

export function setState(e, next) {
  if (e.state === next) return;
  e.state = next;
  e.stateTime = 0;
  e.struck = false;
  if (e.onState) e.onState(next);
}
