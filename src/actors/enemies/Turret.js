/**
 * Turret — the rooted gun.
 *
 * Silhouette brief: it must not read as a person, because it cannot walk and the
 * player needs to know that before they commit to a dodge. So: a squat chitin
 * mortar clamped to the rock by four root-claws, with a swivelling head made of
 * overlapping plates, a wide muzzle ringed by four petals, and a core down the
 * throat that visibly charges before it spits. Two-thirds of its height is base;
 * only the head moves, and it tracks you.
 */
import * as THREE from 'three';
import { Rig, SkinBuilder, SLOT, g, loftY, loftZ, tube, blob, boxFlat, plate, spike } from './Rig.js';

const V = (v) => g(v * 0.5);
const P = (x, y, z) => new THREE.Vector3(x, y, z);
const DARKC = new THREE.Color(0.028, 0.026, 0.03);

const SPEC = [
  ['root', null, [0, 0, 0]],
  ['base', 'root', [0, 0.2, 0]],
  ['yaw', 'base', [0, 0.36, 0]],
  ['pitch', 'yaw', [0, 0.14, 0.01]],
  ['muzzle', 'pitch', [0, 0.0, 0.24]],
  ['petalA', 'muzzle', [0, 0.13, 0.06]],
  ['petalB', 'muzzle', [0, -0.13, 0.06]],
  ['petalC', 'muzzle', [0.13, 0, 0.06]],
  ['petalD', 'muzzle', [-0.13, 0, 0.06]],
  ['clawA', 'base', [0.34, -0.14, 0.24]],
  ['clawB', 'base', [-0.34, -0.14, 0.24]],
  ['clawC', 'base', [0.34, -0.14, -0.24]],
  ['clawD', 'base', [-0.34, -0.14, -0.24]],
];

export function buildTurret() {
  const rig = new Rig(SPEC);
  const B = new SkinBuilder();

  const wBase = rig.fixed('base');
  const wYaw = rig.fixed('yaw');
  const wPitch = rig.grouped(['pitch', 'muzzle'], 2.4, 2);
  const wMuzzle = rig.fixed('muzzle');

  // --------------------------------------------------------------- base ----
  // A wide, low, ribbed shell. Heaviest thing on the island; it isn't going anywhere.
  loftY(
    B,
    [
      { y: 0.0, rx: 0.5, rz: 0.46, exp: 0.5 },
      { y: 0.1, rx: 0.54, rz: 0.5, exp: 0.52 },
      { y: 0.24, rx: 0.5, rz: 0.46, exp: 0.56 },
      { y: 0.36, rx: 0.4, rz: 0.37, exp: 0.62 },
      { y: 0.46, rx: 0.33, rz: 0.31, exp: 0.68 },
      { y: 0.54, rx: 0.28, rz: 0.27, exp: 0.72 },
    ],
    {
      sides: 14,
      exp: 0.6,
      slot: SLOT.metal,
      weights: wBase,
      color: (t, c) => V(0.66 + t * 0.4 + (Math.sin(c * Math.PI * 14) > 0 ? 0.14 : 0)),
      capStart: true,
      capEnd: false,
    }
  );
  // Glowing seam where the shell splits.
  loftY(
    B,
    [
      { y: 0.29, rx: 0.475, rz: 0.44, exp: 0.56 },
      { y: 0.325, rx: 0.478, rz: 0.442, exp: 0.56 },
    ],
    { sides: 14, exp: 0.6, slot: SLOT.glowB, weights: wBase, color: () => V(0.85), capStart: false, capEnd: false }
  );

  // Four root-claws gripping the ground. These sell "anchored".
  const clawDirs = [
    ['clawA', 1, 1],
    ['clawB', -1, 1],
    ['clawC', 1, -1],
    ['clawD', -1, -1],
  ];
  for (const [name, sx, sz] of clawDirs) {
    const c = rig.p(name);
    const wClaw = rig.fixed(name);
    tube(B, {
      path: [
        c.clone().add(P(-0.1 * sx, 0.16, -0.08 * sz)),
        c.clone().add(P(0.02 * sx, 0.06, 0.02 * sz)),
        c.clone().add(P(0.14 * sx, -0.1, 0.12 * sz)),
        c.clone().add(P(0.24 * sx, -0.19, 0.2 * sz)),
      ],
      rings: 6,
      sides: 6,
      profile: (t) => 0.105 - t * 0.07,
      slot: SLOT.metal,
      weights: wClaw,
      color: (t) => V(0.8 + t * 0.35),
      capStart: false,
      capEnd: true,
    });
    for (let i = -1; i <= 1; i += 2) {
      spike(B, {
        base: c.clone().add(P(0.2 * sx, -0.17, 0.16 * sz)),
        tip: c.clone().add(P((0.3 + i * 0.04) * sx, -0.22, (0.3 - i * 0.06) * sz)),
        radius: 0.032,
        sides: 4,
        slot: SLOT.metal,
        weights: wClaw,
        color: (t) => V(1.1 + t * 0.4),
      });
    }
  }

  // --------------------------------------------------------------- neck ----
  // Soft segmented column, the one vulnerable-looking part.
  loftY(
    B,
    [
      { y: 0.5, rx: 0.24, rz: 0.23 },
      { y: 0.56, rx: 0.2, rz: 0.19 },
      { y: 0.62, rx: 0.215, rz: 0.2 },
      { y: 0.68, rx: 0.19, rz: 0.18 },
    ],
    { sides: 10, exp: 0.8, slot: SLOT.skin, weights: rig.grouped(['base', 'yaw'], 2.4, 2), color: (t) => V(0.9 + t * 0.2), capStart: false, capEnd: false }
  );

  // ---------------------------------------------------------- swivel head ----
  const yy = 0.56;
  // Housing: overlapping plates that read as armour rather than a helmet.
  loftZ(
    B,
    [
      { z: -0.22, hw: 0.16, top: 0.14, bot: 0.13, cy: yy + 0.12 },
      { z: -0.1, hw: 0.24, top: 0.21, bot: 0.19, cy: yy + 0.13 },
      { z: 0.04, hw: 0.25, top: 0.22, bot: 0.2, cy: yy + 0.14 },
      { z: 0.16, hw: 0.2, top: 0.18, bot: 0.16, cy: yy + 0.14 },
      { z: 0.24, hw: 0.16, top: 0.15, bot: 0.13, cy: yy + 0.14 },
    ],
    { sides: 12, exp: 0.55, slot: SLOT.metal, weights: wPitch, color: (t, c, p) => V(0.86 + (p.y - yy) * 0.9) }
  );
  // Dorsal ridge plates.
  for (let i = 0; i < 3; i++) {
    boxFlat(B, {
      center: P(0, yy + 0.33 - i * 0.02, -0.14 + i * 0.13),
      size: [0.3 - i * 0.05, 0.06, 0.12],
      rot: new THREE.Euler(0.22 - i * 0.1, 0, 0),
      taper: 0.7,
      slot: SLOT.metal,
      weights: wPitch,
      color: V(1.25 - i * 0.08),
    });
  }
  // A single big eye on the side of the housing, so you can see where it looks.
  for (const s of [1, -1]) {
    blob(B, {
      center: P(0.21 * s, yy + 0.17, -0.02),
      radius: [0.06, 0.075, 0.075],
      segU: 8,
      segV: 6,
      slot: SLOT.none,
      weights: wPitch,
      color: () => DARKC,
    });
    blob(B, {
      center: P(0.235 * s, yy + 0.175, 0.0),
      radius: [0.04, 0.05, 0.05],
      segU: 7,
      segV: 5,
      slot: SLOT.glowA,
      weights: wPitch,
      color: (u, v) => V(0.95 + (1 - v) * 0.5),
    });
  }

  // ------------------------------------------------------------- muzzle ----
  const mz = rig.p('muzzle');
  loftZ(
    B,
    [
      { z: mz.z - 0.06, hw: 0.16, top: 0.15, bot: 0.14, cy: mz.y + 0.14 },
      { z: mz.z + 0.04, hw: 0.185, top: 0.175, bot: 0.16, cy: mz.y + 0.14 },
      { z: mz.z + 0.1, hw: 0.175, top: 0.165, bot: 0.155, cy: mz.y + 0.14 },
    ],
    { sides: 12, exp: 0.7, slot: SLOT.metal, weights: wMuzzle, color: (t) => V(1.05 + t * 0.25), capStart: false, capEnd: false }
  );
  // The throat: dark ring with the core burning at the bottom of it.
  loftZ(
    B,
    [
      { z: mz.z - 0.02, hw: 0.125, top: 0.12, bot: 0.115, cy: mz.y + 0.14 },
      { z: mz.z + 0.1, hw: 0.135, top: 0.13, bot: 0.125, cy: mz.y + 0.14 },
    ],
    { sides: 12, exp: 0.85, slot: SLOT.none, weights: wMuzzle, color: () => DARKC, capStart: false, capEnd: false, flip: true }
  );
  blob(B, {
    center: P(0, mz.y + 0.14, mz.z - 0.06),
    radius: [0.11, 0.11, 0.07],
    segU: 10,
    segV: 6,
    slot: SLOT.glowB,
    weights: wMuzzle,
    color: (u, v) => V(0.9 + Math.abs(v - 0.5) * 0.9),
  });

  // Four petals around the muzzle — they snap open when it charges.
  const petals = [
    ['petalA', P(0, 1, 0), P(1, 0, 0)],
    ['petalB', P(0, -1, 0), P(1, 0, 0)],
    ['petalC', P(1, 0, 0), P(0, 1, 0)],
    ['petalD', P(-1, 0, 0), P(0, 1, 0)],
  ];
  for (const [name, dir, side] of petals) {
    const pp = rig.p(name);
    const w = rig.fixed(name);
    const a = pp.clone().addScaledVector(side, 0.11).addScaledVector(dir, -0.02);
    const b = pp.clone().addScaledVector(side, -0.11).addScaledVector(dir, -0.02);
    const c = b.clone().addScaledVector(side, 0.03).addScaledVector(dir, 0.09).add(P(0, 0, 0.12));
    const d = a.clone().addScaledVector(side, -0.03).addScaledVector(dir, 0.09).add(P(0, 0, 0.12));
    plate(B, { corners: [a, b, c, d], thickness: 0.035, slot: SLOT.metal, weights: w, color: V(1.2) });
    spike(B, {
      base: c.clone().lerp(d, 0.5),
      tip: c.clone().lerp(d, 0.5).addScaledVector(dir, 0.05).add(P(0, 0, 0.1)),
      radius: 0.035,
      sides: 4,
      slot: SLOT.metal,
      weights: w,
      color: (t) => V(1.15 + t * 0.4),
    });
  }

  return { rig, geometry: B.toGeometry(), clips: clips(rig), meta: META };
}

export const META = {
  kind: 'turret',
  height: 1.25,
  radius: 0.75,
  hitHeight: 0.55,
  eyeHeight: 0.9,
  groundOffset: 0,
  scale: 1,
  stationary: true,
};

// ------------------------------------------------------------------ clips ----

function clips(rig) {
  const mix = (...o) => Object.assign({}, ...o);
  const closed = {
    petalA: [22, 0, 0], petalB: [-22, 0, 0], petalC: [0, -22, 0], petalD: [0, 22, 0],
  };
  const open = {
    petalA: [-46, 0, 0], petalB: [46, 0, 0], petalC: [0, 46, 0], petalD: [0, -46, 0],
  };
  const half = {
    petalA: [-14, 0, 0], petalB: [14, 0, 0], petalC: [0, 14, 0], petalD: [0, -14, 0],
  };
  const claws = (t) => ({
    clawA: [t, 0, 0], clawB: [t, 0, 0], clawC: [-t, 0, 0], clawD: [-t, 0, 0],
  });

  const out = {};

  // idle — dormant. Slow shell breathing, petals barely twitching, head drifting.
  const idlePose = (ph) => {
    const s = Math.sin(ph);
    return mix(closed, claws(s * 2), {
      base: [0, s * 3, 0],
      yaw: [0, s * 9, 0],
      pitch: [4 + s * 3, 0, 0],
      petalA: [22 + s * 5, 0, 0], petalB: [-22 - s * 5, 0, 0],
      petalC: [0, -22 - s * 5, 0], petalD: [0, 22 + s * 5, 0],
    });
  };
  out.idle = rig.clip('idle', 4.4, [
    { t: 0, pose: idlePose(0), pos: { base: [0, 0, 0] } },
    { t: 1.1, pose: idlePose(Math.PI * 0.5), pos: { base: [0, -0.02, 0] } },
    { t: 2.2, pose: idlePose(Math.PI), pos: { base: [0, 0, 0] } },
    { t: 3.3, pose: idlePose(Math.PI * 1.5), pos: { base: [0, -0.015, 0] } },
    { t: 4.4, pose: idlePose(Math.PI * 2), pos: { base: [0, 0, 0] } },
  ]);

  // "walk" — it cannot walk. It shifts its grip and resettles. Kept so the
  // generic locomotion path in the AI has something legal to ask for.
  out.walk = rig.clip('walk', 1.6, [
    { t: 0, pose: mix(closed, claws(0), { base: [0, 0, 0], pitch: [4, 0, 0] }), pos: { base: [0, 0, 0] } },
    { t: 0.4, pose: mix(closed, claws(14), { base: [2, 6, 0], pitch: [2, 0, 0] }), pos: { base: [0, 0.03, 0] } },
    { t: 0.8, pose: mix(closed, claws(-4), { base: [-2, 0, 0], pitch: [6, 0, 0] }), pos: { base: [0, -0.02, 0] } },
    { t: 1.2, pose: mix(closed, claws(12), { base: [1, -6, 0], pitch: [3, 0, 0] }), pos: { base: [0, 0.02, 0] } },
    { t: 1.6, pose: mix(closed, claws(0), { base: [0, 0, 0], pitch: [4, 0, 0] }), pos: { base: [0, 0, 0] } },
  ]);

  // alert — the shell heaves up on its claws, petals snap open, head locks on.
  out.alert = rig.clip(
    'alert',
    0.62,
    [
      { t: 0, pose: mix(closed, claws(0), { pitch: [4, 0, 0] }), pos: { base: [0, 0, 0] } },
      {
        t: 0.12,
        pose: mix(open, claws(-18), { base: [-8, 0, 0], pitch: [-16, 0, 0] }),
        pos: { base: [0, 0.13, 0] },
        scale: { base: [1.06, 1.1, 1.06] },
      },
      {
        t: 0.32,
        pose: mix(half, claws(8), { base: [4, 0, 0], pitch: [10, 0, 0] }),
        pos: { base: [0, -0.03, 0] },
        scale: { base: [1.02, 0.97, 1.02] },
      },
      { t: 0.62, pose: mix(half, claws(0), { pitch: [2, 0, 0] }), pos: { base: [0, 0.02, 0] }, scale: { base: 1 } },
    ],
    THREE.LoopOnce
  );

  // attack — the charge-up telegraph. Head rears, throat swells, petals bloom.
  out.attack = rig.clip(
    'attack',
    0.85,
    [
      { t: 0, pose: mix(half, claws(0), { pitch: [2, 0, 0] }), pos: { base: [0, 0, 0] }, scale: { muzzle: 1 } },
      {
        t: 0.3,
        pose: mix(half, claws(-6), { base: [-4, 0, 0], pitch: [-14, 0, 0] }),
        pos: { base: [0, 0.05, 0] },
        scale: { muzzle: [1.14, 1.14, 0.9] },
      },
      {
        t: 0.62,
        pose: mix(open, claws(-14), { base: [-8, 0, 0], pitch: [-20, 0, 0] }),
        pos: { base: [0, 0.08, 0] },
        scale: { muzzle: [1.3, 1.3, 0.82] },
      },
      {
        t: 0.85,
        pose: mix(open, claws(-16), { base: [-9, 0, 0], pitch: [-22, 0, 0] }),
        pos: { base: [0, 0.09, 0] },
        scale: { muzzle: [1.34, 1.34, 0.8] },
      },
    ],
    THREE.LoopOnce
  );

  // fire — the discharge. Everything slams backwards, then resets.
  out.fire = rig.clip(
    'fire',
    0.5,
    [
      {
        t: 0,
        pose: mix(open, claws(-16), { base: [-9, 0, 0], pitch: [-22, 0, 0] }),
        pos: { base: [0, 0.09, 0] },
        scale: { muzzle: [1.34, 1.34, 0.8] },
      },
      {
        t: 0.07,
        pose: mix(open, claws(24), { base: [16, 0, 0], pitch: [26, 0, 0] }),
        pos: { base: [0, -0.1, 0], muzzle: [0, 0, -0.09] },
        scale: { muzzle: [0.82, 0.82, 1.24], base: [1.1, 0.9, 1.1] },
      },
      {
        t: 0.24,
        pose: mix(half, claws(6), { base: [2, 0, 0], pitch: [8, 0, 0] }),
        pos: { base: [0, 0.02, 0], muzzle: [0, 0, 0.01] },
        scale: { muzzle: [1.04, 1.04, 0.98], base: [0.98, 1.03, 0.98] },
      },
      {
        t: 0.5,
        pose: mix(half, claws(0), { pitch: [2, 0, 0] }),
        pos: { base: [0, 0, 0], muzzle: [0, 0, 0] },
        scale: { muzzle: 1, base: 1 },
      },
    ],
    THREE.LoopOnce
  );

  out.hurt = rig.clip(
    'hurt',
    0.36,
    [
      { t: 0, pose: mix(half, claws(0), { pitch: [2, 0, 0] }), pos: { base: [0, 0, 0] }, scale: { base: 1 } },
      {
        t: 0.08,
        pose: mix(closed, claws(26), { base: [18, 0, 0], yaw: [0, 12, 0], pitch: [22, 0, 0] }),
        pos: { base: [0, -0.09, 0] },
        scale: { base: [1.14, 0.84, 1.14], muzzle: [0.85, 0.85, 1.1] },
      },
      { t: 0.36, pose: mix(half, claws(0), { pitch: [2, 0, 0] }), pos: { base: [0, 0, 0] }, scale: { base: 1, muzzle: 1 } },
    ],
    THREE.LoopOnce
  );

  // die — the claws let go, the shell sags, the head hangs and the core goes out.
  out.die = rig.clip(
    'die',
    1.1,
    [
      { t: 0, pose: mix(half, claws(0), { pitch: [2, 0, 0] }), pos: { base: [0, 0, 0] }, scale: { base: 1 } },
      {
        t: 0.16,
        pose: mix(open, claws(-30), { base: [-14, 0, 0], pitch: [-30, 0, 0] }),
        pos: { base: [0, 0.16, 0] },
        scale: { base: [1.12, 1.14, 1.12], muzzle: [1.3, 1.3, 1.2] },
      },
      {
        t: 0.44,
        pose: mix(closed, claws(48), { base: [26, 22, 0], yaw: [0, -30, 0], pitch: [40, 0, 0] }),
        pos: { base: [0, -0.14, 0] },
        scale: { base: [1.2, 0.72, 1.2], muzzle: [0.8, 0.8, 0.9] },
      },
      {
        t: 1.1,
        pose: mix(closed, claws(70), { base: [40, 34, 14], yaw: [0, -48, 0], pitch: [62, 0, 0] }),
        pos: { base: [0, -0.24, 0] },
        scale: { base: [1.24, 0.5, 1.24], muzzle: [0.7, 0.7, 0.8] },
      },
    ],
    THREE.LoopOnce
  );

  out.taunt = out.alert;
  return out;
}
