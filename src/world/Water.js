/** STUB — owner: PROPS agent. Replace entirely. See CONTRACTS.md. */
import * as THREE from 'three';

export class Water {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'water';
    this._lakes = [];
  }

  build() {
    for (const isl of this.ctx.terrain.islands) {
      if (!isl.lake) continue;
      this._lakes.push(isl.lake);
      const geo = new THREE.CircleGeometry(isl.lake.r * 1.35, 48);
      const mat = new THREE.MeshStandardMaterial({
        color: isl.biome.water.shallow,
        transparent: true,
        opacity: 0.72,
        roughness: 0.12,
        metalness: 0.0,
      });
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(isl.lake.x, isl.lake.y, isl.lake.z);
      m.receiveShadow = true;
      this.group.add(m);
    }
    return this.group;
  }

  surfaceAt(x, z) {
    for (const l of this._lakes) {
      if (Math.hypot(x - l.x, z - l.z) < l.r * 1.35) return l.y;
    }
    return null;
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
