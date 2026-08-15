/**
 * The dragon: one SkinnedMesh on one Skeleton, generated in code.
 *
 * Why generated rather than loaded: the clip set this game needs (glide turns,
 * charge, flame, additive head-look) does not come with any off-the-shelf model,
 * and retargeting a downloaded rig costs more than authoring one. Generating it
 * also means the silhouette can be tuned to the camera and the palette can track
 * the biome.
 *
 * Skinning strategy: build the skeleton first, read bind-pose bone positions,
 * then generate geometry in that space and weight each vertex to the nearest
 * bones *within its allowed group* — so head verts can never bind to the tail.
 */
import * as THREE from 'three';
import { clamp, damp } from '../core/Rng.js';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const BACK = new THREE.Vector3(0, 0, -1);

/**
 * Bone tree. Offsets are local to the parent. The dragon faces +Z.
 *
 * Proportions are the whole ballgame for this silhouette. The rule the classic
 * games follow: the head is huge (about a third of the torso length), the neck
 * is SHORT and thick, the torso is a compact barrel, and the legs are stubby.
 * Lengthen the neck or shrink the head even slightly and it stops reading as a
 * cartoon dragon and starts reading as a sauropod.
 *
 * Layout, nose to tail-tip, in metres along Z:
 *   nose ≈ +1.02 · head bone +0.63 · chest +0.22 · hips −0.28 · tail tip −1.15
 * Total ≈ 2.17 m long, shoulder ≈ 0.69 m — a chunky, low, wide animal.
 */
const SKELETON_SPEC = [
  ['root', null, [0, 0, 0]],
  ['hips', 'root', [0, 0.5, -0.26]],
  ['spine1', 'hips', [0, 0.04, 0.22]],
  ['chest', 'spine1', [0, 0.03, 0.24]],
  // The neck climbs far more than it reaches. That is what sits the head high
  // and close over the chest instead of slung out front like a grazing animal.
  ['neckA', 'chest', [0, 0.15, 0.08]],
  ['neckB', 'neckA', [0, 0.13, 0.06]],
  ['neckC', 'neckB', [0, 0.1, 0.05]],
  ['head', 'neckC', [0, 0.06, 0.06]],
  // Hinged at the BACK of the mouth line, not out under the snout — that is
  // what made the old jaw read as a detached slab floating below the skull.
  ['jaw', 'head', [0, -0.02, -0.05]],
  ['tailA', 'hips', [0, 0.01, -0.2]],
  ['tailB', 'tailA', [0, 0, -0.18]],
  ['tailC', 'tailB', [0, 0, -0.16]],
  ['tailD', 'tailC', [0, 0, -0.14]],
  ['tailE', 'tailD', [0, 0, -0.11]],
  // hind legs — stubby and set wide. Long legs turn a dragon into a lizard.
  ['thighL', 'hips', [0.19, -0.05, -0.02]],
  ['shinL', 'thighL', [0.02, -0.2, 0.01]],
  ['footL', 'shinL', [0, -0.17, 0.04]],
  ['thighR', 'hips', [-0.19, -0.05, -0.02]],
  ['shinR', 'thighR', [-0.02, -0.2, 0.01]],
  ['footR', 'shinR', [0, -0.17, 0.04]],
  // fore legs
  ['armL', 'chest', [0.17, -0.12, 0.06]],
  ['foreL', 'armL', [0.02, -0.2, 0.01]],
  ['handL', 'foreL', [0, -0.17, 0.04]],
  ['armR', 'chest', [-0.17, -0.12, 0.06]],
  ['foreR', 'armR', [-0.02, -0.2, 0.01]],
  ['handR', 'foreR', [0, -0.17, 0.04]],
  // wings — ~2.6 m span, enough to look like it could actually glide
  ['wingL1', 'chest', [0.17, 0.18, -0.05]],
  ['wingL2', 'wingL1', [0.42, 0.12, -0.05]],
  ['wingL3', 'wingL2', [0.4, -0.02, -0.1]],
  ['wingL4', 'wingL3', [0.32, -0.06, -0.11]],
  ['wingR1', 'chest', [-0.17, 0.18, -0.05]],
  ['wingR2', 'wingR1', [-0.42, 0.12, -0.05]],
  ['wingR3', 'wingR2', [-0.4, -0.02, -0.1]],
  ['wingR4', 'wingR3', [-0.32, -0.06, -0.11]],
];

const SPINE_CHAIN = ['tailE', 'tailD', 'tailC', 'tailB', 'tailA', 'hips', 'spine1', 'chest', 'neckA', 'neckB', 'neckC', 'head'];

// Radius profile along the spine chain, in the same order. The bulge at hips
// and chest is what gives the barrel body; the neck stays thick, never a stalk.
const SPINE_RADII = [0.035, 0.065, 0.1, 0.14, 0.185, 0.255, 0.275, 0.265, 0.205, 0.185, 0.17, 0.155];

const PALETTE = {
  body: 0x7b4bc4,
  bodyDark: 0x5a3396,
  belly: 0xf0c85a,
  bellyDark: 0xd8a83c,
  horn: 0xf2b93c,
  spike: 0xf7cf55,
  wing: 0xe8622e,
  wingDark: 0xb43f18,
  claw: 0xfff0cc,
  eye: 0xffffff,
  pupil: 0x14121f,
};

/** Accumulates a skinned geometry piece by piece. */
class SkinBuilder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.si = [];
    this.sw = [];
    this.idx = [];
  }

  get count() {
    return this.pos.length / 3;
  }

  vert(p, n, color, weights) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(color.r, color.g, color.b);
    const w = weights.slice(0, 4);
    while (w.length < 4) w.push([0, 0]);
    for (let i = 0; i < 4; i++) this.si.push(w[i][0]);
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += w[i][1];
    if (sum <= 0) sum = 1;
    for (let i = 0; i < 4; i++) this.sw.push(w[i][1] / sum);
    return this.count - 1;
  }

  tri(a, b, c) {
    this.idx.push(a, b, c);
  }

  quad(a, b, c, d) {
    this.idx.push(a, b, c, a, c, d);
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

export class Dragon {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'dragon';
    this.bones = {};
    this.boneIndex = {};
    this._headLookTarget = null;
    this._headLookWeight = 0;
    this._tint = new THREE.Color(0xffffff);
    this._tintAmount = 0;
    this.current = null;
    this._breath = 0;
  }

  async build() {
    this._buildSkeleton();
    this._buildMesh();
    this._buildClips();
    this.play('idle', { fade: 0 });
    return this.group;
  }

  _buildSkeleton() {
    const bones = [];
    for (const [name, parent, off] of SKELETON_SPEC) {
      const b = new THREE.Bone();
      b.name = name;
      b.position.set(off[0], off[1], off[2]);
      this.bones[name] = b;
      this.boneIndex[name] = bones.length;
      bones.push(b);
      if (parent) this.bones[parent].add(b);
    }
    this.boneList = bones;
    this.root = bones[0];
    this.group.add(this.root);

    this.skeleton = new THREE.Skeleton(bones);
    this.root.updateMatrixWorld(true);

    // Bind-pose world positions — the space all geometry is authored in.
    this.bindPos = {};
    for (const b of bones) {
      this.bindPos[b.name] = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
    }
  }

  /** Weight a point to the nearest bones within `group`. */
  _weightsFor(point, group, hardness = 2.4, maxBones = 2) {
    const scored = group.map((n) => ({
      i: this.boneIndex[n],
      d: this.bindPos[n].distanceTo(point),
    }));
    scored.sort((a, b) => a.d - b.d);
    const take = scored.slice(0, maxBones);
    return take.map((s) => [s.i, 1 / Math.pow(s.d + 0.04, hardness)]);
  }

  _rigid(name) {
    return [[this.boneIndex[name], 1]];
  }

  _buildMesh() {
    const B = new SkinBuilder();
    const cBody = new THREE.Color(PALETTE.body);
    const cBodyDark = new THREE.Color(PALETTE.bodyDark);
    const cBelly = new THREE.Color(PALETTE.belly);

    // ---------- body tube along the spine chain ----------
    const chainPts = SPINE_CHAIN.map((n) => this.bindPos[n].clone());
    const curve = new THREE.CatmullRomCurve3(chainPts, false, 'centripetal', 0.5);
    const RINGS = 68;
    const SIDES = 14;
    const ringIdx = [];
    const tmp = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i <= RINGS; i++) {
      const t = i / RINGS;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const side = new THREE.Vector3().crossVectors(up, tan).normalize();
      const vup = new THREE.Vector3().crossVectors(tan, side).normalize();

      // Interpolate the radius profile.
      const f = t * (SPINE_RADII.length - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(SPINE_RADII.length - 1, i0 + 1);
      let radius = THREE.MathUtils.lerp(SPINE_RADII[i0], SPINE_RADII[i1], f - i0);
      // Taper hard at the tail tip and slightly at the head join.
      radius *= 1 - Math.pow(Math.max(0, 1 - t * 14), 2) * 0.55;

      const row = [];
      for (let s = 0; s < SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2;
        // Squash vertically and widen the belly for a chunkier, readable body.
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const rx = radius * (1.05 + 0.12 * Math.max(0, -sn));
        const ry = radius * 0.92;
        tmp.copy(p).addScaledVector(side, cs * rx).addScaledVector(vup, sn * ry);
        const n = new THREE.Vector3().addScaledVector(side, cs).addScaledVector(vup, sn).normalize();

        // Belly plates on the underside, darker along the spine ridge.
        const belly = clamp(-sn * 1.35, 0, 1);
        const topShade = clamp(sn, 0, 1);
        const col = cBody.clone().lerp(cBodyDark, topShade * 0.35).lerp(cBelly, Math.pow(belly, 1.4));

        row.push(B.vert(tmp, n, col, this._weightsFor(tmp, SPINE_CHAIN, 3.0, 3)));
      }
      ringIdx.push(row);
    }
    for (let i = 0; i < RINGS; i++) {
      for (let s = 0; s < SIDES; s++) {
        const sn = (s + 1) % SIDES;
        B.quad(ringIdx[i][s], ringIdx[i][sn], ringIdx[i + 1][sn], ringIdx[i + 1][s]);
      }
    }
    // Cap the tail tip.
    const tipCenter = B.vert(chainPts[0], new THREE.Vector3(0, 0, -1), cBody, this._rigid('tailE'));
    for (let s = 0; s < SIDES; s++) B.tri(tipCenter, ringIdx[0][(s + 1) % SIDES], ringIdx[0][s]);

    // ---------- head ----------
    this._buildHead(B);

    // ---------- back spikes ----------
    // Four-sided pyramids with real thickness. The previous two-triangle version
    // read as cardboard cutouts from every angle except dead side-on.
    const cSpike = new THREE.Color(PALETTE.spike);
    const cSpikeDark = new THREE.Color(PALETTE.horn);
    for (let i = 0; i < 15; i++) {
      const t = 0.1 + (i / 14) * 0.8;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const side = new THREE.Vector3().crossVectors(up, tan).normalize();
      const vup = new THREE.Vector3().crossVectors(tan, side).normalize();
      const f = t * (SPINE_RADII.length - 1);
      const r = SPINE_RADII[Math.min(SPINE_RADII.length - 1, Math.round(f))];
      // Tallest over the shoulders, tapering to the tail and the neck.
      const h = (0.045 + 0.115 * Math.sin(t * Math.PI)) * (i % 2 === 0 ? 1 : 0.86);
      const halfLen = 0.026 + 0.028 * Math.sin(t * Math.PI);
      const halfW = 0.014 + 0.016 * Math.sin(t * Math.PI);
      const base = p.clone().addScaledVector(vup, r * 0.9);
      const w = this._weightsFor(base, SPINE_CHAIN, 3.0, 2);

      const corner = (dz, dx) =>
        B.vert(
          base.clone().addScaledVector(tan, dz * halfLen).addScaledVector(side, dx * halfW),
          vup,
          cSpikeDark,
          w
        );
      const q = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
      const tip = B.vert(
        base.clone().addScaledVector(vup, h).addScaledVector(tan, -0.012),
        vup,
        cSpike,
        w
      );
      for (let k = 0; k < 4; k++) B.tri(q[k], q[(k + 1) % 4], tip);
      B.quad(q[3], q[2], q[1], q[0]);
    }

    // ---------- limbs ----------
    for (const side of [1, -1]) {
      const S = side > 0 ? 'L' : 'R';
      this._limb(B, [`thigh${S}`, `shin${S}`, `foot${S}`], [0.145, 0.108, 0.088], side, false);
      this._limb(B, [`arm${S}`, `fore${S}`, `hand${S}`], [0.115, 0.088, 0.074], side, true);
      this._wing(B, S, side);
    }

    // ---------- assemble ----------
    const geo = B.toGeometry();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.02,
      side: THREE.DoubleSide,
      dithering: true,
    });
    mat.userData.tintUniform = { value: new THREE.Vector4(1, 1, 1, 0) };
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTint = mat.userData.tintUniform;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uTint;')
        .replace(
          '#include <dithering_fragment>',
          '#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uTint.rgb, uTint.a);'
        );
    };
    this.material = mat;

    this.mesh = new THREE.SkinnedMesh(geo, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.bind(this.skeleton);
    this.group.add(this.mesh);

    this.mixer = new THREE.AnimationMixer(this.mesh);
    this.actions = {};

    this._buildEyes();
  }

  /**
   * The head.
   *
   * Built as two half-tubes that share an exact mouth line: the skull is the
   * half-ellipse above it, the jaw the half-ellipse below. Sharing that line is
   * what keeps the jaw seated in the skull instead of floating under it as a
   * separate slab, and it means opening the jaw reveals a real mouth cavity.
   */
  _buildHead(B) {
    const head = this.bindPos.head.clone();
    const cBody = new THREE.Color(PALETTE.body);
    const cBodyDark = new THREE.Color(PALETTE.bodyDark);
    const cMuzzle = new THREE.Color(PALETTE.body).lerp(new THREE.Color(PALETTE.belly), 0.28);
    const cHorn = new THREE.Color(PALETTE.horn);
    const cMouth = new THREE.Color(0x5a2438);
    const cTooth = new THREE.Color(PALETTE.claw);
    const skullW = this._rigid('head');
    const jawW = this._rigid('jaw');

    // All head geometry is authored in head-local space; binding decides motion.
    const mk = (x, y, z, c, w) =>
      B.vert(new THREE.Vector3(head.x + x, head.y + y, head.z + z), new THREE.Vector3(0, 1, 0), c, w);

    const N = 9; // samples across each half-ellipse, mouth-edge to mouth-edge

    // [z, halfWidth, topY, mouthY] — brow at z≈-0.04 is the widest point.
    // Short and blunt: length:width is about 1.3:1. Stretch it past ~1.6:1 and
    // the snout goes crocodilian and the charm evaporates.
    const skull = [
      [-0.130, 0.112, 0.086, -0.050],
      [-0.040, 0.152, 0.158, -0.036],
      [0.055, 0.155, 0.150, -0.026],
      [0.130, 0.138, 0.120, -0.021],
      [0.200, 0.112, 0.092, -0.018],
      [0.255, 0.090, 0.068, -0.015],
      [0.290, 0.072, 0.048, -0.010],
    ];
    // [z, halfWidth, mouthY, bottomY] — slightly narrower so it nests inside.
    const jaw = [
      [-0.122, 0.100, -0.050, -0.098],
      [-0.036, 0.136, -0.036, -0.138],
      [0.060, 0.139, -0.026, -0.128],
      [0.135, 0.124, -0.021, -0.106],
      [0.205, 0.100, -0.018, -0.078],
      [0.258, 0.078, -0.015, -0.054],
      [0.288, 0.062, -0.010, -0.038],
    ];

    const halfRing = (rows, up, color, weight) =>
      rows.map(([z, hw, a, b]) => {
        const ring = [];
        for (let k = 0; k < N; k++) {
          const t = (k / (N - 1)) * Math.PI;
          const x = Math.cos(t) * hw;
          const y = a + Math.sin(t) * (b - a) * up;
          // Darken over the crown, lighten toward the muzzle.
          const shade = Math.sin(t);
          const c = color.clone().lerp(cBodyDark, shade * 0.42 * (up > 0 ? 1 : 0.3));
          ring.push(mk(x, y, z, c, weight));
        }
        return ring;
      });

    // up = +1 means the ellipse bulges from `a` (mouth) toward `b` (top).
    const skullRings = halfRing(
      skull.map(([z, hw, top, mouth]) => [z, hw, mouth, top]),
      1,
      cBody,
      skullW
    );
    const jawRings = halfRing(
      jaw.map(([z, hw, mouth, bot]) => [z, hw, mouth, bot]),
      1,
      cMuzzle,
      jawW
    );

    const stitch = (rings) => {
      for (let i = 0; i < rings.length - 1; i++) {
        for (let k = 0; k < N - 1; k++) {
          B.quad(rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]);
        }
      }
    };
    stitch(skullRings);
    stitch(jawRings);

    // Roof of the mouth and floor of the jaw — flat strips closing each half.
    for (let i = 0; i < skullRings.length - 1; i++) {
      const [z0, hw0, , m0] = skull[i];
      const [z1, hw1, , m1] = skull[i + 1];
      const a = mk(hw0 * 0.98, m0 - 0.004, z0, cMouth, skullW);
      const b = mk(-hw0 * 0.98, m0 - 0.004, z0, cMouth, skullW);
      const c = mk(-hw1 * 0.98, m1 - 0.004, z1, cMouth, skullW);
      const d = mk(hw1 * 0.98, m1 - 0.004, z1, cMouth, skullW);
      B.quad(a, b, c, d);
    }
    for (let i = 0; i < jawRings.length - 1; i++) {
      const [z0, hw0, m0] = jaw[i];
      const [z1, hw1, m1] = jaw[i + 1];
      const a = mk(hw0 * 0.98, m0 + 0.004, z0, cMouth, jawW);
      const b = mk(-hw0 * 0.98, m0 + 0.004, z0, cMouth, jawW);
      const c = mk(-hw1 * 0.98, m1 + 0.004, z1, cMouth, jawW);
      const d = mk(hw1 * 0.98, m1 + 0.004, z1, cMouth, jawW);
      B.quad(a, d, c, b);
    }

    // Cap the back of the skull and the jaw hinge.
    const capFan = (ring, color, weight, z, cy) => {
      const centre = mk(0, cy, z, color, weight);
      for (let k = 0; k < N - 1; k++) B.tri(centre, ring[k], ring[k + 1]);
    };
    capFan(skullRings[0], cBodyDark, skullW, skull[0][0], (skull[0][2] + skull[0][3]) / 2);
    capFan(jawRings[0], cBodyDark, jawW, jaw[0][0], (jaw[0][2] + jaw[0][3]) / 2);
    capFan(skullRings[skullRings.length - 1], cMuzzle, skullW, 0.298, 0.016);
    capFan(jawRings[jawRings.length - 1], cMuzzle, jawW, 0.295, -0.024);

    // --- brow ridges: a heavy shelf over each eye, the main character cue ---
    for (const s of [1, -1]) {
      const brow = [
        [-0.02, 0.062, 0.168],
        [0.05, 0.072, 0.172],
        [0.115, 0.062, 0.150],
      ];
      let prev = null;
      for (const [z, hw, y] of brow) {
        const inner = mk(s * (0.055), y - 0.03, z, cBodyDark, skullW);
        const outer = mk(s * (0.055 + hw), y - 0.052, z, cBodyDark, skullW);
        const top = mk(s * (0.055 + hw * 0.45), y, z, cBody, skullW);
        const ring = [inner, top, outer];
        if (prev) for (let k = 0; k < 2; k++) B.quad(prev[k], prev[k + 1], ring[k + 1], ring[k]);
        prev = ring;
      }
    }

    // --- nostrils ---
    for (const s of [1, -1]) {
      const nz = 0.248;
      const nx = s * 0.036;
      const r = 0.015;
      const ring = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ring.push(mk(nx + Math.cos(a) * r, 0.062 + Math.sin(a) * r, nz + 0.012, cBodyDark, skullW));
      }
      const centre = mk(nx, 0.058, nz, new THREE.Color(0x2a1430), skullW);
      for (let k = 0; k < 6; k++) B.tri(centre, ring[(k + 1) % 6], ring[k]);
    }

    // --- ear fins at the back of the skull ---
    for (const s of [1, -1]) {
      const base = [s * 0.098, 0.088, -0.095];
      const w = skullW;
      const a = mk(base[0], base[1], base[2], cBodyDark, w);
      const b = mk(base[0], base[1] - 0.05, base[2] - 0.045, cBodyDark, w);
      const c = mk(base[0] + s * 0.088, base[1] + 0.062, base[2] - 0.078, cHorn, w);
      const d = mk(base[0] + s * 0.05, base[1] - 0.028, base[2] - 0.098, cHorn, w);
      B.tri(a, b, c);
      B.tri(b, d, c);
    }

    // --- horns: swept back off the brow ---
    for (const s of [1, -1]) {
      const segs = 7;
      let prev = null;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const r = 0.038 * (1 - t) + 0.004;
        const cx = s * (0.072 + t * 0.052);
        const cy = 0.152 + t * 0.26 - t * t * 0.06;
        const cz = -0.05 - t * 0.235 + Math.sin(t * 1.6) * 0.05;
        const ring = [];
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          ring.push(
            mk(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.9, cz + Math.sin(a) * r * 0.3, cHorn, skullW)
          );
        }
        if (prev) for (let k = 0; k < 6; k++) B.quad(prev[k], prev[(k + 1) % 6], ring[(k + 1) % 6], ring[k]);
        prev = ring;
      }
    }

    // --- two small fangs, so an open mouth reads ---
    for (const s of [1, -1]) {
      const tx = s * 0.09;
      const tz = 0.155;
      const a = mk(tx - 0.016, -0.028, tz - 0.016, cTooth, skullW);
      const b = mk(tx + 0.016, -0.028, tz - 0.016, cTooth, skullW);
      const c = mk(tx, -0.028, tz + 0.018, cTooth, skullW);
      const tip = mk(tx, -0.072, tz, cTooth, skullW);
      B.tri(a, b, tip);
      B.tri(b, c, tip);
      B.tri(c, a, tip);
    }
  }

  _buildEyes() {
    const eyeGeo = new THREE.SphereGeometry(0.055, 14, 12);
    const eyeMat = new THREE.MeshStandardMaterial({ color: PALETTE.eye, roughness: 0.25 });
    const pupilGeo = new THREE.SphereGeometry(0.03, 12, 10);
    const pupilMat = new THREE.MeshStandardMaterial({ color: PALETTE.pupil, roughness: 0.3 });
    this.eyes = [];
    for (const s of [1, -1]) {
      // Tucked under the brow shelf, set forward on the cheek where the skull
      // is widest — big enough to carry expression at gameplay distance.
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      e.position.set(s * 0.118, 0.076, 0.062);
      e.scale.set(1.05, 1.2, 0.9);
      const p = new THREE.Mesh(pupilGeo, pupilMat);
      p.position.set(s * 0.028, -0.002, 0.04);
      e.add(p);
      this.bones.head.add(e);
      this.eyes.push(e);
    }
    this._blinkTimer = 2.5;
    this._blink = 0;
    this._eyeGeo = eyeGeo;
    this._eyeMat = eyeMat;
    this._pupilGeo = pupilGeo;
    this._pupilMat = pupilMat;
  }

  /**
   * A limb: tapered tube down the bone chain, then an actual foot with three
   * splayed toes and claws. The old version stopped at a capped cylinder, which
   * is the single clearest "programmer art" tell on a quadruped.
   */
  _limb(B, chain, radii, side, isFront) {
    const cBody = new THREE.Color(PALETTE.body);
    const cDark = new THREE.Color(PALETTE.bodyDark);
    const cClaw = new THREE.Color(PALETTE.claw);
    const cBelly = new THREE.Color(PALETTE.belly);
    const pts = chain.map((n) => this.bindPos[n].clone());
    const ankle = pts[pts.length - 1];

    const SIDES = 9;
    let prev = null;
    const ringAt = (p, dir, r, w, bulge) => {
      const sideV = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      if (sideV.lengthSq() < 0.01) sideV.set(1, 0, 0);
      const upV = new THREE.Vector3().crossVectors(dir, sideV).normalize();
      const ring = [];
      for (let k = 0; k < SIDES; k++) {
        const a = (k / SIDES) * Math.PI * 2;
        // Slight forward bulge gives the limb a muscle mass rather than a pipe.
        const rr = r * (1 + bulge * Math.max(0, Math.cos(a)) * 0.35);
        const v = p.clone().addScaledVector(sideV, Math.cos(a) * rr).addScaledVector(upV, Math.sin(a) * rr);
        const n = new THREE.Vector3().addScaledVector(sideV, Math.cos(a)).addScaledVector(upV, Math.sin(a));
        ring.push(B.vert(v, n, cBody.clone().lerp(cDark, 0.22 + 0.22 * Math.sin(a)), w));
      }
      return ring;
    };

    // Shoulder/haunch mass, so the limb grows out of the body.
    const rootDir = new THREE.Vector3().subVectors(pts[1], pts[0]).normalize();
    const haunch = pts[0].clone().addScaledVector(rootDir, -0.055);
    prev = ringAt(haunch, rootDir, radii[0] * (isFront ? 1.28 : 1.52), this._weightsFor(pts[0], chain, 3.0, 2), 0.5);

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dir =
        i < pts.length - 1
          ? new THREE.Vector3().subVectors(pts[i + 1], p).normalize()
          : new THREE.Vector3().subVectors(p, pts[i - 1]).normalize();
      const r = radii[Math.min(radii.length - 1, i)] ?? radii[radii.length - 1];
      const w = this._weightsFor(p, chain, 3.0, 2);
      const ring = ringAt(p, dir, r, w, i === 0 ? 0.35 : 0.12);
      for (let k = 0; k < SIDES; k++) B.quad(prev[k], prev[(k + 1) % SIDES], ring[(k + 1) % SIDES], ring[k]);
      prev = ring;
    }

    // ---- foot: a low wedge on the ground, plus three toes with claws ----
    const footBone = this._rigid(chain[chain.length - 1]);
    const rFoot = radii[radii.length - 1];
    const fk = (x, y, z, c) =>
      B.vert(new THREE.Vector3(ankle.x + x, ankle.y + y, ankle.z + z), new THREE.Vector3(0, 1, 0), c, footBone);

    const sole = -rFoot * 0.95;
    const heelZ = -rFoot * 0.85;
    const toeZ = rFoot * 1.75;
    const hw = rFoot * 1.15;

    // Close the ankle into the pad.
    const pad = [
      fk(-hw, sole, heelZ, cDark),
      fk(hw, sole, heelZ, cDark),
      fk(hw, sole, toeZ, cDark),
      fk(-hw, sole, toeZ, cDark),
    ];
    const top = [
      fk(-hw * 0.8, sole + rFoot * 0.95, heelZ * 0.7, cBody),
      fk(hw * 0.8, sole + rFoot * 0.95, heelZ * 0.7, cBody),
      fk(hw * 0.7, sole + rFoot * 0.5, toeZ * 0.85, cBody),
      fk(-hw * 0.7, sole + rFoot * 0.5, toeZ * 0.85, cBody),
    ];
    B.quad(pad[0], pad[1], pad[2], pad[3]);
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      B.quad(pad[k], top[k], top[kn], pad[kn]);
    }
    B.quad(top[3], top[2], top[1], top[0]);
    for (let k = 0; k < SIDES; k++) {
      B.tri(prev[k], prev[(k + 1) % SIDES], top[k % 4]);
    }

    for (let t = -1; t <= 1; t++) {
      const tx = t * hw * 0.62;
      const spread = t * 0.028;
      const a = fk(tx - rFoot * 0.3, sole, toeZ * 0.75, cBody);
      const b = fk(tx + rFoot * 0.3, sole, toeZ * 0.75, cBody);
      const c = fk(tx + rFoot * 0.22 + spread, sole + rFoot * 0.28, toeZ * 0.8, cBody);
      const d = fk(tx - rFoot * 0.22 + spread, sole + rFoot * 0.28, toeZ * 0.8, cBody);
      const tipBase = [a, b, c, d];
      const claw = fk(tx + spread * 2, sole + rFoot * 0.12, toeZ + rFoot * 0.62, cClaw);
      for (let k = 0; k < 4; k++) B.tri(tipBase[k], tipBase[(k + 1) % 4], claw);
      B.quad(a, d, c, b);
    }

    // A pale scute up the front of the lower leg — reads as armour plating.
    if (!isFront) {
      const shin = pts[1];
      const kneeDir = new THREE.Vector3().subVectors(pts[2], shin).normalize();
      const fwd = new THREE.Vector3(0, 0, 1).addScaledVector(kneeDir, -kneeDir.z).normalize();
      for (let i = 0; i < 3; i++) {
        const t = i / 3;
        const p0 = shin.clone().lerp(ankle, t);
        const p1 = shin.clone().lerp(ankle, t + 0.3);
        const r = radii[1] * 0.98;
        const a = B.vert(p0.clone().addScaledVector(fwd, r).add(new THREE.Vector3(side * 0.012, 0, 0)), fwd, cBelly, footBone);
        const b = B.vert(p1.clone().addScaledVector(fwd, r).add(new THREE.Vector3(side * 0.012, 0, 0)), fwd, cBelly, footBone);
        const c = B.vert(p1.clone().addScaledVector(fwd, r).add(new THREE.Vector3(-side * 0.012, 0, 0)), fwd, cBelly, footBone);
        const d = B.vert(p0.clone().addScaledVector(fwd, r).add(new THREE.Vector3(-side * 0.012, 0, 0)), fwd, cBelly, footBone);
        B.quad(a, b, c, d);
      }
    }
  }

  _wing(B, S, side) {
    const chain = [`wing${S}1`, `wing${S}2`, `wing${S}3`, `wing${S}4`];
    const pts = chain.map((n) => this.bindPos[n].clone());
    const cWing = new THREE.Color(PALETTE.wing);
    const cWingDark = new THREE.Color(PALETTE.wingDark);
    const cBone = new THREE.Color(PALETTE.bodyDark);

    // Leading-edge arm: a thin tapered tube along the wing bones.
    const SIDES = 6;
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dir = i < pts.length - 1
        ? new THREE.Vector3().subVectors(pts[i + 1], p).normalize()
        : new THREE.Vector3().subVectors(p, pts[i - 1]).normalize();
      const sideV = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      const upV = new THREE.Vector3().crossVectors(dir, sideV).normalize();
      const r = 0.055 * (1 - i / pts.length) + 0.012;
      const w = this._weightsFor(p, chain, 3.0, 2);
      const ring = [];
      for (let k = 0; k < SIDES; k++) {
        const a = (k / SIDES) * Math.PI * 2;
        const v = p.clone().addScaledVector(sideV, Math.cos(a) * r).addScaledVector(upV, Math.sin(a) * r);
        ring.push(B.vert(v, new THREE.Vector3(0, 1, 0), cBone, w));
      }
      if (prev) for (let k = 0; k < SIDES; k++) B.quad(prev[k], prev[(k + 1) % SIDES], ring[(k + 1) % SIDES], ring[k]);
      prev = ring;
    }

    // ---- membrane ----
    // The inner trailing corner is blended onto the CHEST bone, not the wing
    // bones. Bind it purely to the wing and the membrane root tears away from
    // the body the moment the wing moves.
    const chest = this.bindPos.chest.clone();
    const chestIdx = this.boneIndex.chest;
    const rows = 6;
    const cols = 14;
    const grid = [];
    const posGrid = [];

    const armPointAt = (ct) => {
      const seg = ct * (pts.length - 1);
      const s0 = Math.floor(seg);
      const s1 = Math.min(pts.length - 1, s0 + 1);
      return pts[s0].clone().lerp(pts[s1], seg - s0);
    };

    for (let r = 0; r <= rows; r++) {
      const row = [];
      const prow = [];
      const rt = r / rows;
      for (let c = 0; c <= cols; c++) {
        const ct = c / cols;
        const base = armPointAt(ct);

        // Chord grows toward the wingtip; scalloped trailing edge between the
        // finger struts, which is what makes a membrane read as a membrane.
        const chord = (0.3 + ct * 0.56) * rt;
        const scallop = 1 - 0.26 * Math.pow(Math.sin(ct * Math.PI * 3.5), 2) * rt * rt;
        const anchor = base.clone().lerp(chest, 0.16 * rt * (1 - ct) * (1 - ct));
        const p = anchor.addScaledVector(BACK, chord * scallop);
        // Slight droop so the membrane isn't a flat plane.
        p.y -= rt * rt * 0.085 * (0.35 + ct) + Math.sin(ct * Math.PI) * rt * 0.03;

        const wingW = this._weightsFor(base, chain, 2.6, 2);
        const bodyBlend = rt * Math.pow(1 - ct, 2.2) * 0.9;
        let w = wingW;
        if (bodyBlend > 0.02) {
          const total = wingW.reduce((s, x) => s + x[1], 0) || 1;
          w = wingW.map(([i, v]) => [i, (v / total) * (1 - bodyBlend)]).concat([[chestIdx, bodyBlend]]);
        }

        const col = cWing
          .clone()
          .lerp(cWingDark, rt * 0.5 + 0.1 * Math.sin(ct * 9))
          // Warmer and more translucent-looking toward the trailing edge.
          .offsetHSL(0, 0.05 * rt, 0.06 * rt);
        row.push(B.vert(p, UP, col, w));
        prow.push(p);
      }
      grid.push(row);
      posGrid.push(prow);
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (side > 0) B.quad(grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]);
        else B.quad(grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]);
      }
    }

    // ---- finger struts: raised ribs from each wing joint to the trailing edge ----
    for (let j = 1; j < pts.length; j++) {
      const ct = j / (pts.length - 1);
      const c = Math.round(ct * cols);
      const wCol = this._weightsFor(armPointAt(ct), chain, 2.6, 2);
      let prevPair = null;
      for (let r = 0; r <= rows; r++) {
        const base = posGrid[r][Math.min(c, cols)];
        const thick = 0.016 * (1 - r / rows) + 0.004;
        const a = B.vert(base.clone().add(new THREE.Vector3(0, thick, 0)), UP, cBone, wCol);
        const b = B.vert(base.clone().add(new THREE.Vector3(0, -thick * 0.5, -thick)), UP, cBone, wCol);
        if (prevPair) {
          B.quad(prevPair[0], a, b, prevPair[1]);
          B.quad(prevPair[1], b, a, prevPair[0]);
        }
        prevPair = [a, b];
      }
    }
  }

  // ---------------------------------------------------------------- clips ----

  /**
   * Poses are euler offsets from the rest pose, in degrees, keyed by bone name.
   * Any bone omitted from a key returns to rest.
   */
  _clip(name, duration, keys, loop = THREE.LoopRepeat) {
    const boneNames = new Set();
    for (const k of keys) for (const n of Object.keys(k.pose)) boneNames.add(n);

    const tracks = [];
    for (const bn of boneNames) {
      const times = [];
      const values = [];
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      for (const k of keys) {
        const p = k.pose[bn] || [0, 0, 0];
        e.set(p[0] * DEG, p[1] * DEG, p[2] * DEG, 'XYZ');
        q.setFromEuler(e);
        times.push(k.t);
        values.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${bn}.quaternion`, times, values));
    }

    // Optional root bob, authored as absolute local offsets from the rest pose.
    const rootKeys = keys.filter((k) => k.root);
    if (rootKeys.length) {
      const rest = this.bones.root.position;
      const times = [];
      const values = [];
      for (const k of keys) {
        const o = k.root || [0, 0, 0];
        times.push(k.t);
        values.push(rest.x + o[0], rest.y + o[1], rest.z + o[2]);
      }
      tracks.push(new THREE.VectorKeyframeTrack('root.position', times, values));
    }

    const clip = new THREE.AnimationClip(name, duration, tracks);
    const action = this.mixer.clipAction(clip);
    action.loop = loop;
    if (loop === THREE.LoopOnce) action.clampWhenFinished = true;
    this.actions[name] = action;
    return action;
  }

  _buildClips() {
    const legStand = {
      thighL: [12, 0, 0], shinL: [-24, 0, 0], footL: [14, 0, 0],
      thighR: [12, 0, 0], shinR: [-24, 0, 0], footR: [14, 0, 0],
      armL: [-8, 0, 0], foreL: [16, 0, 0], handL: [-10, 0, 0],
      armR: [-8, 0, 0], foreR: [16, 0, 0], handR: [-10, 0, 0],
    };
    // A rigid membrane cannot concertina the way a real wing folds — any pose
    // that tries it drives the sheet through itself. Sweeping it back far enough
    // to furl also carries the membrane across the spine and out the far flank.
    // So the resting pose drapes rather than folds: swept back moderately and
    // rolled DOWN (negative Z) so the wing hangs against its own flank like a
    // closed cape. Reads as "wings at rest" and can never self-intersect.
    const wingsFolded = {
      wingL1: [0, 34, -54], wingL2: [0, 46, -20], wingL3: [0, 30, -12], wingL4: [0, 18, -8],
      wingR1: [0, -34, 54], wingR2: [0, -46, 20], wingR3: [0, -30, 12], wingR4: [0, -18, 8],
    };
    const wingsOut = {
      wingL1: [0, 4, 6], wingL2: [0, 8, -4], wingL3: [0, 10, -6], wingL4: [0, 12, -8],
      wingR1: [0, -4, -6], wingR2: [0, -8, 4], wingR3: [0, -10, 6], wingR4: [0, -12, 8],
    };
    const mix = (...o) => Object.assign({}, ...o);

    // idle — weight shift, slow tail sway, breathing handled additively
    this._clip('idle', 3.4, [
      { t: 0, pose: mix(legStand, wingsFolded, { neckA: [-6, 3, 0], neckB: [-4, 2, 0], head: [4, -2, 1], tailA: [0, 5, 0], tailB: [0, 8, 0], tailC: [0, 10, 2], tailD: [0, 9, 3], tailE: [0, 7, 3] }), root: [0, 0, 0] },
      { t: 1.7, pose: mix(legStand, wingsFolded, { neckA: [-4, -3, 0], neckB: [-3, -2, 0], head: [3, 2, -1], tailA: [0, -5, 0], tailB: [0, -8, 0], tailC: [0, -10, -2], tailD: [0, -9, -3], tailE: [0, -7, -3] }), root: [0, -0.012, 0] },
      { t: 3.4, pose: mix(legStand, wingsFolded, { neckA: [-6, 3, 0], neckB: [-4, 2, 0], head: [4, -2, 1], tailA: [0, 5, 0], tailB: [0, 8, 0], tailC: [0, 10, 2], tailD: [0, 9, 3], tailE: [0, 7, 3] }), root: [0, 0, 0] },
    ]);

    // idleLook — a curious glance, played occasionally over idle
    this._clip('idleLook', 2.6, [
      { t: 0, pose: mix(legStand, wingsFolded, {}) },
      { t: 0.7, pose: mix(legStand, wingsFolded, { neckA: [-10, 26, 0], neckB: [-6, 18, 0], head: [6, 14, -4] }) },
      { t: 1.7, pose: mix(legStand, wingsFolded, { neckA: [-8, -22, 0], neckB: [-5, -16, 0], head: [5, -12, 4] }) },
      { t: 2.6, pose: mix(legStand, wingsFolded, {}) },
    ], THREE.LoopOnce);

    const gait = (name, dur, amp, lift, bob) => {
      const L = (ph) => ({
        thighL: [12 + Math.sin(ph) * amp, 0, 0],
        shinL: [-24 - Math.max(0, Math.sin(ph + 1.2)) * lift, 0, 0],
        footL: [14 + Math.sin(ph + 2) * amp * 0.4, 0, 0],
        thighR: [12 + Math.sin(ph + Math.PI) * amp, 0, 0],
        shinR: [-24 - Math.max(0, Math.sin(ph + Math.PI + 1.2)) * lift, 0, 0],
        footR: [14 + Math.sin(ph + Math.PI + 2) * amp * 0.4, 0, 0],
        armL: [-8 + Math.sin(ph + Math.PI) * amp * 0.8, 0, 0],
        foreL: [16 + Math.max(0, Math.sin(ph + Math.PI + 1.2)) * lift * 0.6, 0, 0],
        handL: [-10, 0, 0],
        armR: [-8 + Math.sin(ph) * amp * 0.8, 0, 0],
        foreR: [16 + Math.max(0, Math.sin(ph + 1.2)) * lift * 0.6, 0, 0],
        handR: [-10, 0, 0],
        hips: [0, Math.sin(ph) * amp * 0.14, Math.sin(ph) * amp * 0.1],
        spine1: [0, Math.sin(ph + 0.4) * amp * 0.1, 0],
        chest: [-amp * 0.06, Math.sin(ph + 0.8) * amp * 0.08, 0],
        neckA: [-6 - amp * 0.1, Math.sin(ph + 1.2) * amp * 0.12, 0],
        head: [4 + Math.sin(ph * 2) * amp * 0.08, 0, 0],
        tailA: [0, Math.sin(ph + 0.6) * amp * 0.3, 0],
        tailB: [0, Math.sin(ph + 1.0) * amp * 0.4, 0],
        tailC: [0, Math.sin(ph + 1.4) * amp * 0.5, 0],
        tailD: [0, Math.sin(ph + 1.8) * amp * 0.5, 0],
        tailE: [0, Math.sin(ph + 2.2) * amp * 0.45, 0],
      });
      const keys = [];
      const N = 8;
      for (let i = 0; i <= N; i++) {
        const ph = (i / N) * Math.PI * 2;
        keys.push({ t: (i / N) * dur, pose: mix(L(ph), wingsFolded), root: [0, Math.abs(Math.sin(ph)) * bob, 0] });
      }
      return this._clip(name, dur, keys);
    };
    gait('walk', 0.95, 22, 16, 0.02);
    gait('run', 0.62, 34, 26, 0.045);
    gait('sprint', 0.46, 42, 32, 0.06);

    // charge — head down, horns forward, body low and level
    this._clip('charge', 0.4, [
      { t: 0, pose: mix(wingsFolded, { hips: [-8, 0, 0], spine1: [-6, 0, 0], chest: [-10, 0, 0], neckA: [16, 4, 0], neckB: [12, 2, 0], neckC: [8, 0, 0], head: [10, 0, 0], thighL: [30, 0, 0], shinL: [-48, 0, 0], thighR: [4, 0, 0], shinR: [-20, 0, 0], armL: [-26, 0, 0], foreL: [34, 0, 0], armR: [10, 0, 0], foreR: [12, 0, 0], tailA: [10, 0, 0], tailB: [8, 6, 0], tailC: [6, 10, 0], tailD: [4, 8, 0], tailE: [2, 6, 0] }), root: [0, -0.13, 0] },
      { t: 0.2, pose: mix(wingsFolded, { hips: [-8, 0, 0], spine1: [-6, 0, 0], chest: [-10, 0, 0], neckA: [16, -4, 0], neckB: [12, -2, 0], neckC: [8, 0, 0], head: [10, 0, 0], thighL: [4, 0, 0], shinL: [-20, 0, 0], thighR: [30, 0, 0], shinR: [-48, 0, 0], armL: [10, 0, 0], foreL: [12, 0, 0], armR: [-26, 0, 0], foreR: [34, 0, 0], tailA: [10, 0, 0], tailB: [8, -6, 0], tailC: [6, -10, 0], tailD: [4, -8, 0], tailE: [2, -6, 0] }), root: [0, -0.11, 0] },
      { t: 0.4, pose: mix(wingsFolded, { hips: [-8, 0, 0], spine1: [-6, 0, 0], chest: [-10, 0, 0], neckA: [16, 4, 0], neckB: [12, 2, 0], neckC: [8, 0, 0], head: [10, 0, 0], thighL: [30, 0, 0], shinL: [-48, 0, 0], thighR: [4, 0, 0], shinR: [-20, 0, 0], armL: [-26, 0, 0], foreL: [34, 0, 0], armR: [10, 0, 0], foreR: [12, 0, 0], tailA: [10, 0, 0], tailB: [8, 6, 0], tailC: [6, 10, 0], tailD: [4, 8, 0], tailE: [2, 6, 0] }), root: [0, -0.13, 0] },
    ]);

    // jump — a compress/extend pop
    this._clip('jump', 0.5, [
      { t: 0, pose: mix(wingsFolded, { thighL: [46, 0, 0], shinL: [-72, 0, 0], thighR: [46, 0, 0], shinR: [-72, 0, 0], hips: [10, 0, 0], chest: [-6, 0, 0], neckA: [-14, 0, 0], head: [10, 0, 0] }), root: [0, -0.15, 0] },
      { t: 0.16, pose: mix(wingsOut, { thighL: [-24, 0, 0], shinL: [-10, 0, 0], thighR: [-24, 0, 0], shinR: [-10, 0, 0], hips: [-12, 0, 0], chest: [8, 0, 0], neckA: [-20, 0, 0], head: [14, 0, 0], tailA: [-16, 0, 0], tailB: [-14, 0, 0], tailC: [-10, 0, 0] }), root: [0, 0.06, 0] },
      { t: 0.5, pose: mix(wingsOut, { thighL: [-6, 0, 0], shinL: [-26, 0, 0], thighR: [-6, 0, 0], shinR: [-26, 0, 0], neckA: [-8, 0, 0], head: [6, 0, 0], tailA: [-8, 0, 0], tailB: [-8, 0, 0] }), root: [0, 0, 0] },
    ], THREE.LoopOnce);

    // fall — limbs trailing, looking down
    this._clip('fall', 1.0, [
      { t: 0, pose: mix(wingsOut, { thighL: [-14, 0, 0], shinL: [-34, 0, 0], thighR: [-10, 0, 0], shinR: [-30, 0, 0], armL: [-30, 0, 0], armR: [-26, 0, 0], neckA: [6, 6, 0], head: [12, -4, 0], tailA: [-14, 4, 0], tailB: [-12, 8, 0], tailC: [-8, 10, 0], tailD: [-4, 8, 0] }) },
      { t: 0.5, pose: mix(wingsOut, { thighL: [-10, 0, 0], shinL: [-30, 0, 0], thighR: [-14, 0, 0], shinR: [-34, 0, 0], armL: [-26, 0, 0], armR: [-30, 0, 0], neckA: [6, -6, 0], head: [12, 4, 0], tailA: [-14, -4, 0], tailB: [-12, -8, 0], tailC: [-8, -10, 0], tailD: [-4, -8, 0] }) },
      { t: 1.0, pose: mix(wingsOut, { thighL: [-14, 0, 0], shinL: [-34, 0, 0], thighR: [-10, 0, 0], shinR: [-30, 0, 0], armL: [-30, 0, 0], armR: [-26, 0, 0], neckA: [6, 6, 0], head: [12, -4, 0], tailA: [-14, 4, 0], tailB: [-12, 8, 0], tailC: [-8, 10, 0], tailD: [-4, 8, 0] }) },
    ]);

    // glide — wings locked wide, subtle flex, tail as a rudder
    const glidePose = (f) => ({
      wingL1: [0, 2, 4 + f * 5], wingL2: [0, 3, -2 + f * 7], wingL3: [0, 4, -4 + f * 8], wingL4: [0, 5, -6 + f * 9],
      wingR1: [0, -2, -4 - f * 5], wingR2: [0, -3, 2 - f * 7], wingR3: [0, -4, 4 - f * 8], wingR4: [0, -5, 6 - f * 9],
      thighL: [-22, 0, 0], shinL: [-30, 0, 0], footL: [20, 0, 0],
      thighR: [-22, 0, 0], shinR: [-30, 0, 0], footR: [20, 0, 0],
      armL: [-40, 0, 0], foreL: [40, 0, 0], armR: [-40, 0, 0], foreR: [40, 0, 0],
      hips: [4, 0, 0], chest: [-4, 0, 0], neckA: [-4, 0, 0], head: [8, 0, 0],
      tailA: [-6, 0, 0], tailB: [-4, 0, 0], tailC: [-2 + f * 2, 0, 0], tailD: [f * 3, 0, 0], tailE: [f * 4, 0, 0],
    });
    this._clip('glide', 2.4, [
      { t: 0, pose: glidePose(0) },
      { t: 1.2, pose: glidePose(1) },
      { t: 2.4, pose: glidePose(0) },
    ]);

    const glideTurn = (dir) => {
      const p = glidePose(0.3);
      const s = dir;
      return mix(p, {
        hips: [4, 0, s * 12], spine1: [0, s * 4, s * 10], chest: [-4, s * 6, s * 14],
        neckA: [-4, s * 10, s * 6], head: [8, s * 12, s * 4],
        tailA: [-6, s * 8, 0], tailB: [-4, s * 12, 0], tailC: [-2, s * 16, 0], tailD: [0, s * 14, 0], tailE: [0, s * 10, 0],
        wingL1: [0, 2, 4 + s * 16], wingR1: [0, -2, -4 + s * 16],
      });
    };
    this._clip('glideTurnL', 0.5, [{ t: 0, pose: glideTurn(1) }, { t: 0.5, pose: glideTurn(1) }]);
    this._clip('glideTurnR', 0.5, [{ t: 0, pose: glideTurn(-1) }, { t: 0.5, pose: glideTurn(-1) }]);

    // flap — a real down-stroke
    const flapPose = (t) => {
      const a = Math.sin(t * Math.PI * 2);
      const b = Math.sin(t * Math.PI * 2 - 0.5);
      return {
        wingL1: [0, 4, -34 + a * 62], wingL2: [0, 6, -12 + b * 40], wingL3: [0, 8, -8 + b * 30], wingL4: [0, 10, -6 + b * 22],
        wingR1: [0, -4, 34 - a * 62], wingR2: [0, -6, 12 - b * 40], wingR3: [0, -8, 8 - b * 30], wingR4: [0, -10, 6 - b * 22],
        thighL: [-18, 0, 0], shinL: [-34, 0, 0], thighR: [-18, 0, 0], shinR: [-34, 0, 0],
        armL: [-34, 0, 0], foreL: [30, 0, 0], armR: [-34, 0, 0], foreR: [30, 0, 0],
        chest: [-a * 5, 0, 0], neckA: [-6 + a * 4, 0, 0], head: [8 - a * 3, 0, 0],
        tailA: [-8 - a * 5, 0, 0], tailB: [-6 - a * 4, 0, 0], tailC: [-4 - a * 3, 0, 0],
      };
    };
    this._clip('flap', 0.55, [
      { t: 0, pose: flapPose(0), root: [0, 0, 0] },
      { t: 0.14, pose: flapPose(0.25), root: [0, 0.03, 0] },
      { t: 0.28, pose: flapPose(0.5), root: [0, 0, 0] },
      { t: 0.42, pose: flapPose(0.75), root: [0, -0.02, 0] },
      { t: 0.55, pose: flapPose(1), root: [0, 0, 0] },
    ]);

    // land — absorb the impact
    this._clip('land', 0.42, [
      { t: 0, pose: mix(wingsOut, { thighL: [-14, 0, 0], shinL: [-20, 0, 0], thighR: [-14, 0, 0], shinR: [-20, 0, 0], neckA: [-10, 0, 0] }), root: [0, 0.02, 0] },
      { t: 0.11, pose: mix(wingsOut, { thighL: [48, 0, 0], shinL: [-76, 0, 0], footL: [28, 0, 0], thighR: [48, 0, 0], shinR: [-76, 0, 0], footR: [28, 0, 0], hips: [12, 0, 0], chest: [-10, 0, 0], neckA: [-18, 0, 0], head: [16, 0, 0], armL: [-20, 0, 0], armR: [-20, 0, 0] }), root: [0, -0.19, 0] },
      { t: 0.42, pose: mix(wingsFolded, legStand), root: [0, 0, 0] },
    ], THREE.LoopOnce);

    // flame — rear back, then thrust the head forward with the jaw open
    this._clip('flame', 0.85, [
      { t: 0, pose: mix(legStand, wingsFolded, { neckA: [-10, 0, 0], head: [6, 0, 0], jaw: [0, 0, 0] }) },
      { t: 0.18, pose: mix(legStand, wingsFolded, { neckA: [-34, 0, 0], neckB: [-20, 0, 0], neckC: [-12, 0, 0], head: [-16, 0, 0], jaw: [10, 0, 0], chest: [-8, 0, 0] }), root: [0, 0.02, 0] },
      { t: 0.34, pose: mix(legStand, wingsFolded, { neckA: [20, 0, 0], neckB: [14, 0, 0], neckC: [10, 0, 0], head: [14, 0, 0], jaw: [46, 0, 0], chest: [6, 0, 0], hips: [-4, 0, 0] }), root: [0, -0.03, 0] },
      { t: 0.62, pose: mix(legStand, wingsFolded, { neckA: [16, 0, 0], neckB: [12, 0, 0], head: [12, 0, 0], jaw: [40, 0, 0] }), root: [0, -0.02, 0] },
      { t: 0.85, pose: mix(legStand, wingsFolded, { neckA: [-6, 0, 0], head: [4, 0, 0], jaw: [2, 0, 0] }) },
    ], THREE.LoopOnce);

    // hurt — recoil
    this._clip('hurt', 0.5, [
      { t: 0, pose: mix(legStand, wingsFolded, {}) },
      { t: 0.1, pose: mix(wingsOut, { hips: [-16, 0, 0], spine1: [-12, 0, 0], chest: [-18, 0, 0], neckA: [-26, 12, 0], head: [-14, 8, 0], thighL: [30, 0, 0], shinL: [-44, 0, 0], thighR: [26, 0, 0], shinR: [-40, 0, 0], armL: [-34, 0, 0], armR: [-30, 0, 0], tailA: [-20, 10, 0], tailB: [-16, 14, 0], tailC: [-12, 16, 0] }), root: [0, -0.06, 0] },
      { t: 0.5, pose: mix(legStand, wingsFolded, {}) },
    ], THREE.LoopOnce);

    this._clip('die', 1.2, [
      { t: 0, pose: mix(legStand, wingsFolded, {}) },
      { t: 0.3, pose: mix(wingsOut, { hips: [-20, 0, 0], chest: [-24, 0, 0], neckA: [-30, 0, 0], head: [-20, 0, 0] }), root: [0, 0.1, 0] },
      { t: 1.2, pose: mix(wingsFolded, { hips: [0, 0, 78], spine1: [0, 0, 12], chest: [0, 0, 18], neckA: [12, 20, 30], head: [10, 14, 20], thighL: [40, 0, 0], shinL: [-60, 0, 0], thighR: [36, 0, 0], shinR: [-56, 0, 0], tailA: [0, 30, 0], tailB: [0, 34, 0], tailC: [0, 30, 0] }), root: [0, -0.42, 0] },
    ], THREE.LoopOnce);

    this._clip('cheer', 1.4, [
      { t: 0, pose: mix(legStand, wingsFolded, {}) },
      { t: 0.35, pose: mix(wingsOut, { hips: [-10, 0, 0], chest: [-14, 0, 0], neckA: [-24, 0, 0], head: [-18, 0, 0], jaw: [26, 0, 0], thighL: [-20, 0, 0], shinL: [-20, 0, 0], thighR: [-20, 0, 0], shinR: [-20, 0, 0], armL: [-70, 0, 0], armR: [-70, 0, 0] }), root: [0, 0.24, 0] },
      { t: 0.8, pose: mix(legStand, wingsOut, { neckA: [-8, 0, 0], jaw: [10, 0, 0] }), root: [0, 0, 0] },
      { t: 1.4, pose: mix(legStand, wingsFolded, {}) },
    ], THREE.LoopOnce);

    this._clip('swim', 1.1, [
      { t: 0, pose: mix(wingsFolded, { hips: [-6, 0, 0], chest: [-8, 0, 0], neckA: [10, 6, 0], head: [10, 0, 0], armL: [-50, 20, 0], foreL: [30, 0, 0], armR: [-10, -20, 0], foreR: [10, 0, 0], thighL: [-20, 0, 0], thighR: [-30, 0, 0], tailA: [0, 16, 0], tailB: [0, 22, 0], tailC: [0, 26, 0], tailD: [0, 22, 0], tailE: [0, 16, 0] }) },
      { t: 0.55, pose: mix(wingsFolded, { hips: [-6, 0, 0], chest: [-8, 0, 0], neckA: [10, -6, 0], head: [10, 0, 0], armL: [-10, 20, 0], foreL: [10, 0, 0], armR: [-50, -20, 0], foreR: [30, 0, 0], thighL: [-30, 0, 0], thighR: [-20, 0, 0], tailA: [0, -16, 0], tailB: [0, -22, 0], tailC: [0, -26, 0], tailD: [0, -22, 0], tailE: [0, -16, 0] }) },
      { t: 1.1, pose: mix(wingsFolded, { hips: [-6, 0, 0], chest: [-8, 0, 0], neckA: [10, 6, 0], head: [10, 0, 0], armL: [-50, 20, 0], foreL: [30, 0, 0], armR: [-10, -20, 0], foreR: [10, 0, 0], thighL: [-20, 0, 0], thighR: [-30, 0, 0], tailA: [0, 16, 0], tailB: [0, 22, 0], tailC: [0, 26, 0], tailD: [0, 22, 0], tailE: [0, 16, 0] }) },
    ]);
  }

  // ------------------------------------------------------------- playback ----

  play(name, { loop = true, fade = 0.22, speed = 1 } = {}) {
    const action = this.actions[name];
    if (!action) return;
    if (this.current === action && action.isRunning()) {
      action.timeScale = speed;
      return;
    }
    action.reset();
    action.timeScale = speed;
    action.enabled = true;
    action.setEffectiveWeight(1);
    if (this.current && this.current !== action) {
      this.current.crossFadeTo(action, fade, false);
      action.play();
    } else {
      action.fadeIn(fade).play();
    }
    this.current = action;
    this.currentName = name;
  }

  setPose(name, weight, opts) {
    if (weight > 0.5) this.play(name, opts);
  }

  headLookAt(worldPos) {
    this._headLookTarget = worldPos ? worldPos.clone() : null;
  }

  mouthWorldPosition(out = new THREE.Vector3()) {
    this.bones.jaw.updateMatrixWorld();
    return out.setFromMatrixPosition(this.bones.jaw.matrixWorld);
  }

  tint(color, amount) {
    this._tint.set(color);
    this._tintAmount = amount;
  }

  update(dt) {
    this.mixer.update(dt);

    // Breathing runs under everything as a small procedural offset.
    this._breath += dt * 1.5;
    const br = Math.sin(this._breath) * 0.5 + 0.5;
    this.bones.chest.scale.setScalar(1 + br * 0.022);
    this.bones.spine1.scale.setScalar(1 + br * 0.014);

    // Additive head-look, applied after the mixer so it layers over any clip.
    const targetW = this._headLookTarget ? 1 : 0;
    this._headLookWeight = damp(this._headLookWeight, targetW, 6, dt);
    if (this._headLookWeight > 0.001 && this._headLookTarget) {
      const head = this.bones.head;
      head.updateMatrixWorld();
      const parent = head.parent;
      const local = this._headLookTarget.clone();
      parent.updateMatrixWorld();
      parent.worldToLocal(local);
      const yaw = clamp(Math.atan2(local.x, local.z), -1.1, 1.1);
      const pitch = clamp(-Math.atan2(local.y, Math.hypot(local.x, local.z)), -0.6, 0.6);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      head.quaternion.slerp(q, this._headLookWeight);
    }

    const u = this.material.userData.tintUniform.value;
    u.set(this._tint.r, this._tint.g, this._tint.b, this._tintAmount);
    this._tintAmount = damp(this._tintAmount, 0, 7, dt);
  }

  dispose() {
    this.mesh?.geometry.dispose();
    this.material?.dispose();
    // Skeletons own a bone DataTexture — leaking one per run adds up fast.
    this.skeleton?.dispose();
    this.mixer?.uncacheRoot(this.mesh);
    this._eyeGeo?.dispose();
    this._eyeMat?.dispose();
    this._pupilGeo?.dispose();
    this._pupilMat?.dispose();
    this.mixer?.stopAllAction();
  }
}
