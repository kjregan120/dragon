/**
 * Spring-arm follow camera.
 *
 * Framing changes with player state — that is most of what makes a 3D platformer
 * feel good. Gliding pulls back and drops the pitch so you can read the landing;
 * charging tightens and lowers for speed; flame pushes in over the shoulder.
 */
import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/Rng.js';

const FRAMING = {
  ground: { dist: 7.4, height: 2.9, pitch: -0.14, fov: 62, lag: 7 },
  air: { dist: 8.2, height: 3.2, pitch: -0.1, fov: 64, lag: 6 },
  glide: { dist: 10.4, height: 3.0, pitch: -0.02, fov: 74, lag: 3.6 },
  charge: { dist: 6.2, height: 2.2, pitch: -0.08, fov: 78, lag: 9 },
  flame: { dist: 5.6, height: 2.6, pitch: -0.16, fov: 58, lag: 8 },
  hurt: { dist: 6.8, height: 3.0, pitch: -0.2, fov: 62, lag: 5 },
  dead: { dist: 9.0, height: 4.5, pitch: -0.42, fov: 58, lag: 2.5 },
};

const _v = new THREE.Vector3();
const _target = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _dir = new THREE.Vector3();

export class CameraRig {
  constructor(ctx) {
    this.ctx = ctx;
    this.yaw = 0;
    this.pitch = -0.14;
    this.distance = 7.4;
    this.height = 2.9;
    this.fov = 62;
    this.zoom = 1;
    this.position = new THREE.Vector3();
    this.lookAt = new THREE.Vector3();
    this._shakeOffset = new THREE.Vector3();
    this._autoAlign = 0;
    this._initialised = false;
  }

  snapBehindPlayer() {
    const p = this.ctx.player;
    this.yaw = p.yaw + Math.PI;
    this._initialised = false;
  }

  update(dt, ctx) {
    const p = ctx.player;
    const cam = ctx.engine.camera;
    const input = ctx.input;

    // --- orbit input ---
    this.yaw -= input.look.x;
    this.pitch = clamp(this.pitch - input.look.y, -1.15, 0.72);
    this.zoom = clamp(this.zoom + input.zoomDelta * 0.08, 0.65, 1.9);

    // Auto-align behind the player when moving and the stick is idle.
    const lookIdle = Math.abs(input.look.x) < 0.0001;
    if (lookIdle && p.speed > 2.5 && (p.state === 'ground' || p.state === 'charge' || p.state === 'glide')) {
      const behind = p.yaw + Math.PI;
      const rate = p.state === 'glide' ? 1.1 : p.state === 'charge' ? 2.6 : 1.5;
      this.yaw = approachAngle(this.yaw, behind, rate * dt);
    }
    if (input.pressed('camReset')) this.snapBehindPlayer();

    // --- framing per state ---
    const f = FRAMING[p.state] || FRAMING.ground;
    this.distance = damp(this.distance, f.dist * this.zoom, 4, dt);
    this.height = damp(this.height, f.height, 4, dt);
    const speedT = clamp(p.speed / 14, 0, 1);
    const targetFov = f.fov + speedT * 5;
    this.fov = damp(this.fov, targetFov, 4, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
    if (lookIdle) this.pitch = damp(this.pitch, f.pitch, 1.6, dt);

    // --- desired position on the spring arm ---
    _target.copy(p.position);
    _target.y += this.height * 0.55 + 0.8;
    // Lead the target slightly in the direction of travel so the player is not
    // dead-centre when moving fast.
    _v.set(p.velocity.x, 0, p.velocity.z).multiplyScalar(0.09);
    _target.add(_v);

    const cp = Math.cos(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp).normalize();
    _desired.copy(_target).addScaledVector(_dir, this.distance);
    _desired.y += this.height * 0.45;

    // --- collision: pull in if terrain or props are between us ---
    const safe = this._resolveCollision(_target, _desired, ctx);

    if (!this._initialised) {
      this.position.copy(safe);
      this._initialised = true;
    } else {
      const lag = f.lag;
      this.position.x = damp(this.position.x, safe.x, lag, dt);
      this.position.y = damp(this.position.y, safe.y, lag * 1.25, dt);
      this.position.z = damp(this.position.z, safe.z, lag, dt);
    }

    this.lookAt.lerp(_target, 1 - Math.exp(-10 * dt));

    // --- screen shake ---
    const shake = ctx.fx?.shake;
    if (shake && shake.amount > 0) {
      const a = shake.amount * clamp(shake.time * 4, 0, 1);
      const t = ctx.time * 47;
      this._shakeOffset.set(Math.sin(t) * a, Math.sin(t * 1.7 + 1.2) * a, Math.cos(t * 1.3) * a * 0.5);
    } else {
      this._shakeOffset.multiplyScalar(1 - Math.min(1, dt * 12));
    }

    cam.position.copy(this.position).add(this._shakeOffset);
    cam.lookAt(this.lookAt);
  }

  /** Keep the camera out of the ground and out of solid props. */
  _resolveCollision(target, desired, ctx) {
    const out = _v.copy(desired);
    const world = ctx.world;

    // Ground: never let the camera go below terrain + clearance.
    const steps = 8;
    let t = 1;
    for (let i = 1; i <= steps; i++) {
      const s = i / steps;
      const px = lerp(target.x, desired.x, s);
      const pz = lerp(target.z, desired.z, s);
      const py = lerp(target.y, desired.y, s);
      const g = world.sampleGround(px, pz);
      if (g && py < g.y + 1.1) {
        t = Math.max(0.28, s - 1 / steps);
        break;
      }
    }
    out.set(
      lerp(target.x, desired.x, t),
      lerp(target.y, desired.y, t),
      lerp(target.z, desired.z, t)
    );

    const g = world.sampleGround(out.x, out.z);
    if (g && out.y < g.y + 1.1) out.y = g.y + 1.1;

    // Props: push the camera outside any blocker cylinder it lands inside.
    for (const b of world.blockers) {
      if (out.y > b.y + b.h || out.y < b.y - 1) continue;
      const dx = out.x - b.x;
      const dz = out.z - b.z;
      const d = Math.hypot(dx, dz);
      const min = b.r + 0.7;
      if (d < min && d > 0.001) {
        out.x += (dx / d) * (min - d);
        out.z += (dz / d) * (min - d);
      }
    }
    return out;
  }
}

function approachAngle(current, target, t) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + d * clamp(t, 0, 1);
}
