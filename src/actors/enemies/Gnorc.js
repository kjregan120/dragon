/**
 * Gnorc — the stumpy comic grunt.
 *
 * Silhouette brief: everything below the belt is heavy and everything above it
 * is small and mean. Pot belly, tiny sunken head, jutting underbite with tusks,
 * skinny arms, comically oversized feet, and a club it holds like a lollipop.
 * At fifty metres you should read "short, wide, bottom-heavy, carrying a stick".
 */
import * as THREE from 'three';
import { Rig, SkinBuilder, SLOT, g, loftY, loftZ, tube, blob, boxFlat, plate, spike } from './Rig.js';

const V = (v) => g(v * 0.5);
const P = (x, y, z) => new THREE.Vector3(x, y, z);
const IVORY = new THREE.Color(0.58, 0.55, 0.44);
const SOCKET = new THREE.Color(0.035, 0.03, 0.035);

// Faces +Z. Root sits between the feet, on the ground.
const SPEC = [
  ['root', null, [0, 0, 0]],
  ['hips', 'root', [0, 0.5, 0]],
  ['belly', 'hips', [0, 0.15, 0.03]],
  ['chest', 'belly', [0, 0.24, -0.03]],
  ['neck', 'chest', [0, 0.14, 0.02]],
  ['head', 'neck', [0, 0.1, 0.01]],
  ['jaw', 'head', [0, -0.08, 0.05]],
  ['armL', 'chest', [0.3, 0.05, 0]],
  ['foreL', 'armL', [0.17, -0.17, 0.02]],
  ['handL', 'foreL', [0.11, -0.15, 0.02]],
  ['armR', 'chest', [-0.3, 0.05, 0]],
  ['foreR', 'armR', [-0.17, -0.17, 0.02]],
  ['handR', 'foreR', [-0.11, -0.15, 0.02]],
  ['thighL', 'hips', [0.17, -0.07, 0]],
  ['shinL', 'thighL', [0.01, -0.21, 0]],
  ['footL', 'shinL', [0, -0.18, 0.03]],
  ['thighR', 'hips', [-0.17, -0.07, 0]],
  ['shinR', 'thighR', [-0.01, -0.21, 0]],
  ['footR', 'shinR', [0, -0.18, 0.03]],
  ['club', 'handR', [-0.03, 0.0, 0.06]],
];

export function buildGnorc() {
  const rig = new Rig(SPEC);
  const B = new SkinBuilder();

  const wTorso = rig.grouped(['hips', 'belly', 'chest', 'neck'], 2.4, 2);
  const wHead = rig.fixed('head');
  const wJaw = rig.fixed('jaw');
  const wHips = rig.fixed('hips');
  const wClub = rig.fixed('club');

  // ---------------------------------------------------------------- body ----
  loftY(
    B,
    [
      { y: 0.33, rx: 0.19, rz: 0.16, cz: 0.0, exp: 0.6 },
      { y: 0.44, rx: 0.27, rz: 0.23, cz: 0.01 },
      { y: 0.56, rx: 0.325, rz: 0.28, cz: 0.03 },
      { y: 0.67, rx: 0.335, rz: 0.29, cz: 0.045 },
      { y: 0.78, rx: 0.305, rz: 0.25, cz: 0.025 },
      { y: 0.88, rx: 0.295, rz: 0.225, cz: 0.0 },
      { y: 0.97, rx: 0.26, rz: 0.195, cz: -0.01 },
      { y: 1.035, rx: 0.135, rz: 0.125, cz: 0.005 },
    ],
    {
      sides: 14,
      exp: 0.66,
      slot: SLOT.skin,
      weights: wTorso,
      color: (t, c, p) => V(0.78 + t * 0.34 + (p.z > 0 ? 0.08 : 0)),
    }
  );

  // Belly plate — a lighter underside, the classic cartoon read.
  loftY(
    B,
    [
      { y: 0.42, rx: 0.16, rz: 0.06, cz: 0.2 },
      { y: 0.56, rx: 0.2, rz: 0.07, cz: 0.245 },
      { y: 0.68, rx: 0.2, rz: 0.07, cz: 0.255 },
      { y: 0.79, rx: 0.155, rz: 0.06, cz: 0.225 },
    ],
    { sides: 10, exp: 0.8, slot: SLOT.skin, weights: wTorso, color: () => V(1.32), capStart: false, capEnd: false }
  );

  // ---------------------------------------------------------------- belt ----
  loftY(
    B,
    [
      { y: 0.685, rx: 0.335, rz: 0.29, cz: 0.045 },
      { y: 0.735, rx: 0.35, rz: 0.305, cz: 0.045 },
      { y: 0.775, rx: 0.325, rz: 0.275, cz: 0.04 },
    ],
    { sides: 14, exp: 0.66, slot: SLOT.cloth, weights: wTorso, color: () => V(1.0), capStart: false, capEnd: false }
  );
  boxFlat(B, {
    center: P(0, 0.735, 0.335),
    size: [0.15, 0.13, 0.07],
    slot: SLOT.metal,
    weights: wTorso,
    color: V(1.15),
  });

  // Loincloth, front and back.
  for (const s of [1, -1]) {
    plate(B, {
      corners: [
        P(-0.13, 0.72, 0.3 * s),
        P(0.13, 0.72, 0.3 * s),
        P(0.11, 0.38, 0.26 * s),
        P(-0.11, 0.38, 0.26 * s),
      ],
      thickness: 0.02,
      slot: SLOT.cloth,
      weights: wHips,
      color: V(0.85),
    });
  }

  // ---------------------------------------------------------------- legs ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wLeg = rig.grouped([`thigh${sfx}`, `shin${sfx}`, `foot${sfx}`, 'hips'], 2.6, 2);
    tube(B, {
      path: [
        rig.p(`thigh${sfx}`).setY(0.47),
        rig.p(`shin${sfx}`),
        rig.p(`foot${sfx}`).add(P(0, 0.02, -0.01)),
      ],
      rings: 6,
      sides: 8,
      profile: (t) => [0.145 - t * 0.045, 0.135 - t * 0.04],
      slot: SLOT.skin,
      weights: wLeg,
      color: (t) => V(0.82 + t * 0.12),
      capStart: true,
      capEnd: true,
    });
    // Big flat feet with three blunt claws.
    const wFoot = rig.fixed(`foot${sfx}`);
    boxFlat(B, {
      center: P(0.185 * s, 0.05, 0.085),
      size: [0.235, 0.1, 0.36],
      taper: 0.86,
      slot: SLOT.skin,
      weights: wFoot,
      color: V(0.7),
    });
    for (let i = -1; i <= 1; i++) {
      spike(B, {
        base: P(0.185 * s + i * 0.075, 0.045, 0.24),
        tip: P(0.185 * s + i * 0.085, 0.035, 0.33),
        radius: 0.032,
        sides: 5,
        slot: SLOT.none,
        weights: wFoot,
        color: () => IVORY,
      });
    }
  }

  // ---------------------------------------------------------------- arms ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wArm = rig.grouped([`arm${sfx}`, `fore${sfx}`, `hand${sfx}`, 'chest'], 2.6, 2);
    blob(B, {
      center: rig.p(`arm${sfx}`).add(P(0.02 * s, 0.03, 0)),
      radius: [0.125, 0.115, 0.115],
      segU: 8,
      segV: 6,
      slot: SLOT.skin,
      weights: wArm,
      color: () => V(0.98),
    });
    tube(B, {
      path: [rig.p(`arm${sfx}`), rig.p(`fore${sfx}`), rig.p(`hand${sfx}`)],
      rings: 6,
      sides: 7,
      profile: (t) => 0.088 - t * 0.02,
      slot: SLOT.skin,
      weights: wArm,
      color: (t) => V(0.88 + t * 0.1),
      capStart: true,
    });
    blob(B, {
      center: rig.p(`hand${sfx}`).add(P(0.02 * s, -0.03, 0.01)),
      radius: [0.105, 0.1, 0.11],
      segU: 8,
      segV: 6,
      slot: SLOT.skin,
      weights: rig.fixed(`hand${sfx}`),
      color: () => V(1.05),
    });
  }

  // ---------------------------------------------------------------- head ----
  const hy = 1.15;
  loftZ(
    B,
    [
      { z: -0.15, hw: 0.09, top: 0.08, bot: 0.08, cy: hy - 0.01 },
      { z: -0.08, hw: 0.175, top: 0.145, bot: 0.125, cy: hy },
      { z: 0.01, hw: 0.2, top: 0.155, bot: 0.135, cy: hy },
      { z: 0.1, hw: 0.18, top: 0.12, bot: 0.13, cy: hy - 0.012 },
      { z: 0.18, hw: 0.125, top: 0.075, bot: 0.11, cy: hy - 0.03 },
      { z: 0.235, hw: 0.075, top: 0.045, bot: 0.075, cy: hy - 0.045 },
    ],
    {
      sides: 12,
      exp: 0.62,
      slot: SLOT.skin,
      weights: wHead,
      color: (t, c, p) => V(0.9 + (p.y - hy) * 0.9),
    }
  );

  // Brow ridge — the whole scowl lives here.
  boxFlat(B, {
    center: P(0, hy + 0.075, 0.115),
    size: [0.33, 0.075, 0.13],
    rot: new THREE.Euler(-0.34, 0, 0),
    taper: 0.85,
    slot: SLOT.skin,
    weights: wHead,
    color: V(0.62),
  });

  // Eyes: a dark socket with a hot pinprick inside.
  for (const s of [1, -1]) {
    blob(B, {
      center: P(0.078 * s, hy + 0.015, 0.155),
      radius: [0.05, 0.045, 0.035],
      segU: 7,
      segV: 5,
      slot: SLOT.none,
      weights: wHead,
      color: () => SOCKET,
    });
    blob(B, {
      center: P(0.082 * s, hy + 0.018, 0.182),
      radius: [0.028, 0.03, 0.02],
      segU: 6,
      segV: 4,
      slot: SLOT.glowA,
      weights: wHead,
      color: () => V(1.3),
    });
  }

  // Snout ridge + nostrils.
  boxFlat(B, {
    center: P(0, hy - 0.045, 0.215),
    size: [0.11, 0.07, 0.09],
    slot: SLOT.skin,
    weights: wHead,
    color: V(1.12),
  });

  // Ears — wide flappy triangles swept back.
  for (const s of [1, -1]) {
    plate(B, {
      corners: [
        P(0.17 * s, hy + 0.04, 0.0),
        P(0.34 * s, hy + 0.12, -0.09),
        P(0.36 * s, hy - 0.02, -0.14),
        P(0.18 * s, hy - 0.06, -0.02),
      ],
      thickness: 0.022,
      slot: SLOT.skin,
      weights: wHead,
      color: V(1.18),
    });
  }

  // Cranial horn — a single back-swept nub that breaks the round skull.
  spike(B, {
    base: P(0, hy + 0.11, -0.05),
    tip: P(0, hy + 0.28, -0.16),
    radius: 0.055,
    sides: 6,
    slot: SLOT.metal,
    weights: wHead,
    color: (t) => V(0.9 + t * 0.4),
  });

  // ----------------------------------------------------------------- jaw ----
  const jy = 1.07;
  loftZ(
    B,
    [
      { z: -0.02, hw: 0.15, top: 0.05, bot: 0.055, cy: jy },
      { z: 0.1, hw: 0.165, top: 0.05, bot: 0.06, cy: jy - 0.005 },
      { z: 0.2, hw: 0.15, top: 0.045, bot: 0.05, cy: jy - 0.015 },
      { z: 0.265, hw: 0.09, top: 0.035, bot: 0.035, cy: jy - 0.025 },
    ],
    { sides: 10, exp: 0.55, slot: SLOT.skin, weights: wJaw, color: (t) => V(1.05 + t * 0.1) }
  );
  // Tusks curling up out of the underbite.
  for (const s of [1, -1]) {
    spike(B, {
      base: P(0.115 * s, jy + 0.02, 0.185),
      tip: P(0.135 * s, jy + 0.2, 0.155),
      radius: 0.038,
      sides: 5,
      bend: P(0.02 * s, 0, -0.04),
      slot: SLOT.none,
      weights: wJaw,
      color: () => IVORY,
    });
  }
  // Little bottom teeth.
  for (let i = -1; i <= 1; i++) {
    if (i === 0) continue;
    spike(B, {
      base: P(i * 0.05, jy + 0.03, 0.235),
      tip: P(i * 0.05, jy + 0.09, 0.225),
      radius: 0.02,
      sides: 4,
      slot: SLOT.none,
      weights: wJaw,
      color: () => IVORY,
    });
  }

  // ---------------------------------------------------------------- club ----
  const cb = rig.p('club');
  tube(B, {
    path: [
      cb.clone().add(P(0, -0.12, -0.04)),
      cb.clone().add(P(0, 0.08, 0.02)),
      cb.clone().add(P(0, 0.3, 0.08)),
      cb.clone().add(P(0, 0.44, 0.12)),
    ],
    rings: 7,
    sides: 7,
    profile: (t) => 0.036 + Math.pow(t, 2.4) * 0.085,
    slot: SLOT.cloth,
    weights: wClub,
    color: (t) => V(0.72 + t * 0.2),
    capStart: true,
    capEnd: true,
  });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    boxFlat(B, {
      center: cb.clone().add(P(Math.cos(a) * 0.095, 0.34, 0.09 + Math.sin(a) * 0.09)),
      size: [0.06, 0.06, 0.06],
      rot: new THREE.Euler(0.3, a, 0.2),
      slot: SLOT.metal,
      weights: wClub,
      color: V(1.2),
    });
  }

  return { rig, geometry: B.toGeometry(), clips: clips(rig), meta: META };
}

export const META = {
  kind: 'gnorc',
  height: 1.5,
  radius: 0.55,
  hitHeight: 0.8,
  eyeHeight: 1.2,
  groundOffset: 0,
  scale: 1,
};

// ------------------------------------------------------------------ clips ----

function clips(rig) {
  const stand = {
    thighL: [4, 0, -7], shinL: [-8, 0, 0], footL: [6, 0, 0],
    thighR: [4, 0, 7], shinR: [-8, 0, 0], footR: [6, 0, 0],
    armL: [-6, 0, 34], foreL: [-14, 0, 22], handL: [0, 0, 10],
    armR: [-6, 0, -34], foreR: [-14, 0, -22], handR: [0, 0, -10],
    club: [-22, 0, 0],
  };
  const mix = (...o) => Object.assign({}, ...o);

  const out = {};

  // idle — belly breathing, weight rocking side to side, jaw chewing.
  const idlePose = (ph) => {
    const s = Math.sin(ph);
    const b = Math.sin(ph * 2);
    return mix(stand, {
      hips: [0, s * 3, s * 4],
      belly: [b * 2.5, 0, -s * 2],
      chest: [-4 - b * 2, s * 3, -s * 2],
      neck: [6, -s * 4, 0],
      head: [-2 + b * 2, -s * 6, s * 2],
      jaw: [Math.max(0, Math.sin(ph * 1.5)) * 9, 0, 0],
      armL: [-6 + s * 4, 0, 34 - s * 4],
      armR: [-6 - s * 4, 0, -34 - s * 4],
      club: [-22 + b * 8, 0, 0],
      thighL: [4, 0, -7 + s * 2],
      thighR: [4, 0, 7 + s * 2],
    });
  };
  out.idle = rig.clip('idle', 3.0, [
    { t: 0, pose: idlePose(0), pos: { root: [0, 0, 0] } },
    { t: 0.75, pose: idlePose(Math.PI * 0.5), pos: { root: [0, 0.012, 0] } },
    { t: 1.5, pose: idlePose(Math.PI), pos: { root: [0, 0, 0] } },
    { t: 2.25, pose: idlePose(Math.PI * 1.5), pos: { root: [0, 0.012, 0] } },
    { t: 3.0, pose: idlePose(Math.PI * 2), pos: { root: [0, 0, 0] } },
  ]);

  // walk / run — a heavy waddle. Hips roll, the belly lags, arms swing wide.
  const gait = (name, dur, amp, lean, bob, swing) => {
    const keys = [];
    const N = 8;
    for (let i = 0; i <= N; i++) {
      const ph = (i / N) * Math.PI * 2;
      const s = Math.sin(ph);
      const c = Math.cos(ph);
      keys.push({
        t: (i / N) * dur,
        pose: {
          hips: [lean * 0.4, s * 8, s * 9],
          belly: [-lean * 0.3, -s * 4, -s * 4],
          chest: [-lean, s * 6, -s * 5],
          neck: [lean * 0.8 + 6, -s * 5, 0],
          head: [-4, -s * 4, s * 3],
          jaw: [3 + Math.abs(s) * 4, 0, 0],
          thighL: [amp * s + 6, 0, -8],
          shinL: [-14 - Math.max(0, Math.sin(ph + 1.4)) * amp * 0.9, 0, 0],
          footL: [8 + s * amp * 0.3, 0, 0],
          thighR: [-amp * s + 6, 0, 8],
          shinR: [-14 - Math.max(0, Math.sin(ph + Math.PI + 1.4)) * amp * 0.9, 0, 0],
          footR: [8 - s * amp * 0.3, 0, 0],
          armL: [-swing * s - 6, 0, 30 + Math.abs(s) * 8],
          foreL: [-16, 0, 20],
          armR: [swing * s - 6, 0, -30 - Math.abs(s) * 8],
          foreR: [-16, 0, -20],
          club: [-24 + c * 12, 0, 0],
        },
        pos: { root: [0, Math.abs(Math.sin(ph)) * bob, 0] },
      });
    }
    return rig.clip(name, dur, keys);
  };
  out.walk = gait('walk', 1.0, 26, 4, 0.035, 16);
  out.run = gait('run', 0.62, 40, 13, 0.06, 30);

  // alert — a proper cartoon double-take: pop up, freeze, then drop into a crouch.
  out.alert = rig.clip(
    'alert',
    0.85,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.11,
        pose: mix(stand, {
          hips: [-14, 0, 0], belly: [-6, 0, 0], chest: [-16, 0, 0], neck: [22, 0, 0], head: [14, 0, 0], jaw: [34, 0, 0],
          armL: [-40, 0, 62], foreL: [-30, 0, 40], armR: [-40, 0, -62], foreR: [-30, 0, -40],
          thighL: [-16, 0, -12], shinL: [-4, 0, 0], thighR: [-16, 0, 12], shinR: [-4, 0, 0],
          club: [-70, 0, 0],
        }),
        pos: { root: [0, 0.16, 0] },
        scale: { belly: [0.9, 1.16, 0.9] },
      },
      {
        t: 0.32,
        pose: mix(stand, {
          hips: [6, 0, 0], chest: [-6, 0, 0], neck: [12, 0, 0], head: [6, 0, 0], jaw: [22, 0, 0],
          armL: [-24, 0, 50], armR: [-24, 0, -50], thighL: [22, 0, -10], shinL: [-32, 0, 0],
          thighR: [22, 0, 10], shinR: [-32, 0, 0], club: [-52, 0, 0],
        }),
        pos: { root: [0, -0.1, 0] },
        scale: { belly: [1.08, 0.94, 1.08] },
      },
      {
        t: 0.85,
        pose: mix(stand, {
          chest: [-8, 0, 0], neck: [10, 0, 0], head: [4, 0, 0], jaw: [12, 0, 0],
          armL: [-16, 0, 44], armR: [-16, 0, -44], thighL: [12, 0, -9], shinL: [-20, 0, 0],
          thighR: [12, 0, 9], shinR: [-20, 0, 0], club: [-46, 0, 0],
        }),
        pos: { root: [0, -0.03, 0] },
      },
    ],
    THREE.LoopOnce
  );

  // attack — wind the club back over the shoulder, then a full-body horizontal swing.
  out.attack = rig.clip(
    'attack',
    0.78,
    [
      { t: 0, pose: mix(stand, { chest: [-6, 0, 0], neck: [8, 0, 0] }), pos: { root: [0, 0, 0] } },
      {
        t: 0.24,
        pose: mix(stand, {
          hips: [0, -26, 0], belly: [0, -10, 0], chest: [-10, -30, 0], neck: [12, 16, 0], head: [4, 20, 0], jaw: [26, 0, 0],
          armR: [-48, -20, -96], foreR: [-40, 0, -50], handR: [0, 0, -20], club: [-96, 0, 0],
          armL: [-10, 0, 26], thighL: [10, 0, -8], shinL: [-18, 0, 0], thighR: [10, 0, 8], shinR: [-18, 0, 0],
        }),
        pos: { root: [0, -0.07, 0] },
      },
      {
        t: 0.4,
        pose: mix(stand, {
          hips: [0, 34, 0], belly: [0, 14, 0], chest: [-4, 40, 0], neck: [8, -20, 0], head: [8, -18, 0], jaw: [40, 0, 0],
          armR: [-70, 34, -20], foreR: [-14, 0, -6], handR: [0, 0, 0], club: [-8, 0, 0],
          armL: [-26, 0, 74], thighL: [-8, 0, -14], thighR: [26, 0, 14], shinR: [-30, 0, 0],
        }),
        pos: { root: [0, 0.02, 0] },
      },
      {
        t: 0.56,
        pose: mix(stand, {
          hips: [0, 40, 0], chest: [4, 46, 0], neck: [4, -24, 0], head: [10, -20, 0], jaw: [18, 0, 0],
          armR: [-40, 40, -14], club: [6, 0, 0], armL: [-16, 0, 60], thighL: [-6, 0, -14], thighR: [22, 0, 14],
        }),
        pos: { root: [0, -0.04, 0] },
      },
      { t: 0.78, pose: mix(stand, { chest: [-8, 8, 0], neck: [10, -4, 0], jaw: [8, 0, 0] }), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  // hurt — snap backwards, arms up, tusks to the sky.
  out.hurt = rig.clip(
    'hurt',
    0.42,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.1,
        pose: mix(stand, {
          hips: [24, 0, 0], belly: [12, 0, 0], chest: [26, 0, 0], neck: [-24, 0, 0], head: [-22, 0, 0], jaw: [40, 0, 0],
          armL: [-70, 0, 40], foreL: [-40, 0, 20], armR: [-70, 0, -40], foreR: [-40, 0, -20],
          thighL: [-20, 0, -14], thighR: [-20, 0, 14], club: [-90, 0, 0],
        }),
        pos: { root: [0, 0.05, 0] },
        scale: { belly: [1.14, 0.86, 1.14] },
      },
      { t: 0.42, pose: mix(stand, { chest: [-4, 0, 0], jaw: [6, 0, 0] }), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  // die — spin on the spot, wobble, then topple onto the back with the legs up.
  out.die = rig.clip(
    'die',
    0.95,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.14,
        pose: mix(stand, {
          hips: [-10, 60, 0], chest: [-14, 90, 0], neck: [16, -40, 0], head: [10, -30, 0], jaw: [46, 0, 0],
          armL: [-80, 0, 70], armR: [-80, 0, -70], club: [-110, 0, 0],
          thighL: [-14, 0, -18], thighR: [-14, 0, 18],
        }),
        pos: { root: [0, 0.2, 0] },
      },
      {
        t: 0.38,
        pose: {
          hips: [26, 200, 0], chest: [20, 150, 0], neck: [-20, -60, 0], head: [-14, -40, 0], jaw: [40, 0, 0],
          armL: [-100, 0, 90], armR: [-100, 0, -90], club: [-120, 0, 0],
          thighL: [-34, 0, -24], shinL: [-10, 0, 0], thighR: [-34, 0, 24], shinR: [-10, 0, 0],
        },
        pos: { root: [0, 0.1, 0] },
      },
      {
        t: 0.95,
        pose: {
          hips: [88, 240, 0], belly: [-14, 0, 0], chest: [-16, 0, 0], neck: [-26, 20, 0], head: [-18, 14, 0], jaw: [20, 0, 0],
          armL: [-56, 0, 84], foreL: [-20, 0, 30], armR: [-56, 0, -84], foreR: [-20, 0, -30],
          thighL: [-70, 0, -30], shinL: [-40, 0, 0], thighR: [-64, 0, 30], shinR: [-46, 0, 0],
          club: [-40, 0, 0],
        },
        pos: { root: [0, -0.06, 0] },
      },
    ],
    THREE.LoopOnce
  );

  // taunt — chest thump and a club wave. Personality filler between patrols.
  out.taunt = rig.clip(
    'taunt',
    1.3,
    [
      { t: 0, pose: mix(stand, {}) },
      {
        t: 0.3,
        pose: mix(stand, {
          chest: [-16, 0, 0], neck: [18, 0, 0], head: [8, 0, 0], jaw: [44, 0, 0],
          armL: [-52, 0, 20], foreL: [-70, 0, 30], armR: [-70, 0, -50], club: [-118, 0, 0],
        }),
        pos: { root: [0, 0.05, 0] },
        scale: { belly: [1.12, 0.94, 1.12] },
      },
      {
        t: 0.52,
        pose: mix(stand, {
          chest: [8, 0, 0], neck: [-6, 0, 0], head: [-4, 0, 0], jaw: [16, 0, 0],
          armL: [-30, 0, 8], foreL: [-90, 0, 14], armR: [-30, 0, -70], club: [-60, 0, 0],
        }),
        pos: { root: [0, -0.04, 0] },
        scale: { belly: [0.94, 1.08, 0.94] },
      },
      {
        t: 0.85,
        pose: mix(stand, {
          chest: [-10, 0, 0], neck: [12, 0, 0], jaw: [36, 0, 0],
          armL: [-46, 0, 18], foreL: [-70, 0, 26], armR: [-80, 0, -46], club: [-126, 0, 0],
        }),
        pos: { root: [0, 0.03, 0] },
      },
      { t: 1.3, pose: mix(stand, { jaw: [6, 0, 0] }), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  return out;
}
