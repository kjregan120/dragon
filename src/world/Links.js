/** STUB — owner: PROPS agent. Replace entirely. See CONTRACTS.md. */
import * as THREE from 'three';

export class Links {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'links';
    this.blockers = [];
    this.updrafts = [];
  }

  build() {
    const { graph, terrain, world } = this.ctx;
    for (const link of graph.links) {
      const a = link.from.clone();
      const b = link.to.clone();
      const ga = terrain.sampleGround(a.x, a.z);
      const gb = terrain.sampleGround(b.x, b.z);
      a.y = ga ? ga.y : 0;
      b.y = gb ? gb.y : 0;

      // Placeholder: a flat slab bridging every gap, so the level is traversable.
      const mid = a.clone().lerp(b, 0.5);
      const len = a.distanceTo(b) + 4;
      const geo = new THREE.BoxGeometry(len, 0.6, 5);
      const mat = new THREE.MeshStandardMaterial({ color: 0x9a8468, roughness: 0.9 });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(mid);
      m.lookAt(b.x, mid.y, b.z);
      m.rotateY(Math.PI / 2);
      const pitch = Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z));
      m.rotateZ(pitch);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);

      const half = 2.5;
      const dir = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
      world.addPlatform({
        test: (x, z) => {
          const p = new THREE.Vector3(x - a.x, 0, z - a.z);
          const along = p.dot(dir);
          if (along < -2 || along > a.distanceTo(new THREE.Vector3(b.x, a.y, b.z)) + 2) return false;
          const perp = Math.abs(p.x * -dir.z + p.z * dir.x);
          return perp < half;
        },
        heightAt: (x, z) => {
          const p = new THREE.Vector3(x - a.x, 0, z - a.z);
          const total = Math.max(0.001, Math.hypot(b.x - a.x, b.z - a.z));
          const t = Math.max(0, Math.min(1, p.dot(dir) / total));
          return a.y + (b.y - a.y) * t + 0.3;
        },
      });

      if (link.type === 'updraft' && link.updraftAt) {
        const g = terrain.sampleGround(link.updraftAt.x, link.updraftAt.z);
        this.updrafts.push({
          x: link.updraftAt.x,
          z: link.updraftAt.z,
          r: 7,
          baseY: g ? g.y : 0,
          topY: Math.max(a.y, b.y) + 26,
          strength: 20,
        });
      }
    }
    return this.group;
  }

  update() {}

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
  }
}
