/** STUB — owner: PLAY agent. Replace entirely. See CONTRACTS.md. */
import * as THREE from 'three';

const _v = new THREE.Vector3();

export class Combat {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'combat';
    this.iframes = 0;
  }

  update(dt, ctx) {
    this.iframes = Math.max(0, this.iframes - dt);
    const player = ctx.player;
    const enemies = ctx.enemies;
    if (!enemies) return;

    if (player.state === 'flame') {
      _v.copy(player.position).addScaledVector(player.forward, 2.4).setY(player.position.y + 0.8);
      enemies.damageAt(_v, 2.2, 'flame');
    }
    if (player.state === 'charge') {
      enemies.damageAt(player.position, 1.5, 'charge');
    }
  }

  dispose() {}
}
