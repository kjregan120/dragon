/**
 * Brute — the armoured wall.
 *
 * Silhouette brief: a walking anvil. Pauldrons wider than the hips, a slab of
 * a chest plate, no visible neck, a helmet with a single glowing visor slit,
 * and fists the size of its own head. The plating has to read as *plating* —
 * hard flat facets with dark gaps between them and forge-glow leaking out — so
 * the player learns at a glance that ramming this one is a mistake.
 */
import * as THREE from 'three';
import { Rig, SkinBuilder, SLOT, g, loftY, loftZ, tube, blob, boxFlat, plate, spike } from './Rig.js';

const V = (v) => g(v * 0.5);
const P = (x, y, z) => new THREE.Vector3(x, y, z);
const GAP = new THREE.Color(0.025, 0.023, 0.026);

const SPEC = [
  ['root', null, [0, 0, 0]],
  ['hips', 'root', [0, 1.0, 0]],
  ['spine', 'hips', [0, 0.2, 0.01]],
  ['chest', 'spine', [0, 0.26, -0.01]],
  ['neck', 'chest', [0, 0.14, 0.0]],
  ['head', 'neck', [0, 0.08, 0.03]],
  ['shoulderL', 'chest', [0.4, 0.14, 0]],
  ['armL', 'shoulderL', [0.16, -0.14, 0]],
  ['foreL', 'armL', [0.08, -0.32, 0.01]],
  ['handL', 'foreL', [0.03, -0.28, 0.02]],
  ['shoulderR', 'chest', [-0.4, 0.14, 0]],
  ['armR', 'shoulderR', [-0.16, -0.14, 0]],
  ['foreR', 'armR', [-0.08, -0.32, 0.01]],
  ['handR', 'foreR', [-0.03, -0.28, 0.02]],
  ['thighL', 'hips', [0.235, -0.1, 0]],
  ['shinL', 'thighL', [0.01, -0.42, 0]],
  ['footL', 'shinL', [0, -0.38, 0.05]],
  ['thighR', 'hips', [-0.235, -0.1, 0]],
  ['shinR', 'thighR', [-0.01, -0.42, 0]],
  ['footR', 'shinR', [0, -0.38, 0.05]],
  ['stackL', 'chest', [0.16, 0.16, -0.24]],
  ['stackR', 'chest', [-0.16, 0.16, -0.24]],
];

export function buildBrute() {
  const rig = new Rig(SPEC);
  const B = new SkinBuilder();

  const wTorso = rig.grouped(['hips', 'spine', 'chest', 'neck'], 2.4, 2);
  const wChest = rig.fixed('chest');
  const wHips = rig.fixed('hips');
  const wHead = rig.fixed('head');

  // -------------------------------------------------------------- torso ----
  // Under-body: dark hide, mostly hidden. It only shows in the plate gaps.
  loftY(
    B,
    [
      { y: 0.86, rx: 0.28, rz: 0.24, exp: 0.6 },
      { y: 1.0, rx: 0.33, rz: 0.27 },
      { y: 1.18, rx: 0.34, rz: 0.28 },
      { y: 1.36, rx: 0.4, rz: 0.3 },
      { y: 1.5, rx: 0.42, rz: 0.3 },
      { y: 1.6, rx: 0.34, rz: 0.26 },
      { y: 1.68, rx: 0.19, rz: 0.18 },
    ],
    {
      sides: 12,
      exp: 0.6,
      slot: SLOT.skin,
      weights: wTorso,
      color: (t, c, p) => V(0.6 + t * 0.3),
    }
  );

  // Forge glow bleeding through the seam between the ribs.
  loftY(
    B,
    [
      { y: 1.2, rx: 0.3, rz: 0.05, cz: 0.26 },
      { y: 1.28, rx: 0.32, rz: 0.05, cz: 0.27 },
      { y: 1.35, rx: 0.3, rz: 0.05, cz: 0.26 },
    ],
    { sides: 8, exp: 0.9, slot: SLOT.glowB, weights: wTorso, color: () => V(1.0), capStart: false, capEnd: false }
  );

  // --------------------------------------------------------- chest plate ----
  // Three stacked facets so the light breaks across the front.
  const chestFacets = [
    { c: P(0, 1.55, 0.2), s: [0.66, 0.2, 0.3], rx: 0.34, v: 1.24 },
    { c: P(0, 1.38, 0.28), s: [0.72, 0.24, 0.28], rx: 0.1, v: 1.1 },
    { c: P(0, 1.17, 0.26), s: [0.66, 0.24, 0.26], rx: -0.16, v: 0.96 },
  ];
  for (const f of chestFacets) {
    boxFlat(B, {
      center: f.c,
      size: f.s,
      rot: new THREE.Euler(f.rx, 0, 0),
      taper: 0.94,
      slot: SLOT.metal,
      weights: wChest,
      color: V(f.v),
    });
  }
  // Back plate + two exhaust stacks.
  boxFlat(B, {
    center: P(0, 1.36, -0.26),
    size: [0.6, 0.5, 0.2],
    rot: new THREE.Euler(-0.08, 0, 0),
    taper: 1.06,
    slot: SLOT.metal,
    weights: wChest,
    color: V(0.86),
  });
  for (const s of [1, -1]) {
    const st = rig.p(s > 0 ? 'stackL' : 'stackR');
    tube(B, {
      path: [st.clone().add(P(0, -0.06, 0)), st.clone().add(P(0.02 * s, 0.22, -0.05)), st.clone().add(P(0.03 * s, 0.34, -0.08))],
      rings: 5,
      sides: 6,
      profile: (t) => 0.062 - t * 0.014,
      slot: SLOT.metal,
      weights: rig.fixed(s > 0 ? 'stackL' : 'stackR'),
      color: (t) => V(0.72 + t * 0.2),
      capStart: true,
      capEnd: false,
    });
    blob(B, {
      center: st.clone().add(P(0.03 * s, 0.35, -0.08)),
      radius: [0.05, 0.02, 0.05],
      segU: 6,
      segV: 3,
      slot: SLOT.glowA,
      weights: rig.fixed(s > 0 ? 'stackL' : 'stackR'),
      color: () => V(1.1),
    });
  }

  // ---------------------------------------------------------- pauldrons ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wSh = rig.fixed(`shoulder${sfx}`);
    const sp = rig.p(`shoulder${sfx}`);
    // Two overlapping lames plus a spike ridge.
    boxFlat(B, {
      center: sp.clone().add(P(0.02 * s, 0.06, 0)),
      size: [0.44, 0.26, 0.48],
      rot: new THREE.Euler(0, 0, -0.3 * s),
      taper: 0.72,
      slot: SLOT.metal,
      weights: wSh,
      color: V(1.3),
    });
    boxFlat(B, {
      center: sp.clone().add(P(0.06 * s, -0.14, 0)),
      size: [0.4, 0.18, 0.44],
      rot: new THREE.Euler(0, 0, -0.42 * s),
      taper: 0.86,
      slot: SLOT.metal,
      weights: wSh,
      color: V(1.02),
    });
    for (let i = -1; i <= 1; i++) {
      spike(B, {
        base: sp.clone().add(P(0.12 * s, 0.14, i * 0.15)),
        tip: sp.clone().add(P(0.34 * s, 0.26, i * 0.17)),
        radius: 0.052,
        sides: 5,
        slot: SLOT.metal,
        weights: wSh,
        color: (t) => V(1.1 + t * 0.5),
      });
    }
  }

  // --------------------------------------------------------------- arms ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wArm = rig.grouped([`arm${sfx}`, `fore${sfx}`, `hand${sfx}`, `shoulder${sfx}`], 2.6, 2);
    tube(B, {
      path: [rig.p(`arm${sfx}`), rig.p(`fore${sfx}`), rig.p(`hand${sfx}`).add(P(0, 0.04, 0))],
      rings: 6,
      sides: 7,
      profile: (t) => 0.135 - t * 0.02,
      slot: SLOT.skin,
      weights: wArm,
      color: (t) => V(0.7 + t * 0.12),
      capStart: true,
    });
    // Banded vambrace.
    for (let i = 0; i < 2; i++) {
      const p = rig.p(`fore${sfx}`).lerp(rig.p(`hand${sfx}`), i * 0.5);
      boxFlat(B, {
        center: p.clone().add(P(0, -0.02, 0)),
        size: [0.28, 0.13, 0.28],
        rot: new THREE.Euler(0, 0, -0.1 * s),
        slot: SLOT.metal,
        weights: wArm,
        color: V(0.9 + i * 0.24),
      });
    }
    // Gauntlet fist — deliberately oversized.
    const hp = rig.p(`hand${sfx}`);
    const wHand = rig.fixed(`hand${sfx}`);
    boxFlat(B, {
      center: hp.clone().add(P(0.01 * s, -0.1, 0.02)),
      size: [0.3, 0.29, 0.34],
      rot: new THREE.Euler(0.12, 0, -0.08 * s),
      taper: 1.1,
      slot: SLOT.metal,
      weights: wHand,
      color: V(1.18),
    });
    for (let i = -1; i <= 1; i++) {
      spike(B, {
        base: hp.clone().add(P(i * 0.09 * s, -0.06, 0.15)),
        tip: hp.clone().add(P(i * 0.1 * s, -0.02, 0.29)),
        radius: 0.04,
        sides: 5,
        slot: SLOT.metal,
        weights: wHand,
        color: (t) => V(1.2 + t * 0.4),
      });
    }
  }

  // --------------------------------------------------------------- legs ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wLeg = rig.grouped([`thigh${sfx}`, `shin${sfx}`, `foot${sfx}`, 'hips'], 2.8, 2);
    tube(B, {
      path: [rig.p(`thigh${sfx}`).setY(0.94), rig.p(`shin${sfx}`), rig.p(`foot${sfx}`).add(P(0, 0.04, -0.02))],
      rings: 6,
      sides: 8,
      profile: (t) => [0.185 - t * 0.055, 0.175 - t * 0.05],
      slot: SLOT.skin,
      weights: wLeg,
      color: (t) => V(0.66 + t * 0.14),
      capStart: true,
      capEnd: false,
    });
    // Thigh cop + greave.
    boxFlat(B, {
      center: rig.p(`thigh${sfx}`).add(P(0.02 * s, -0.14, 0.06)),
      size: [0.36, 0.3, 0.34],
      rot: new THREE.Euler(0.1, 0, -0.06 * s),
      taper: 0.82,
      slot: SLOT.metal,
      weights: rig.fixed(`thigh${sfx}`),
      color: V(0.98),
    });
    boxFlat(B, {
      center: rig.p(`shin${sfx}`).add(P(0, -0.14, 0.05)),
      size: [0.3, 0.3, 0.3],
      rot: new THREE.Euler(-0.06, 0, 0),
      taper: 1.06,
      slot: SLOT.metal,
      weights: rig.fixed(`shin${sfx}`),
      color: V(1.14),
    });
    // Slab foot.
    boxFlat(B, {
      center: P(0.245 * s, 0.075, 0.09),
      size: [0.32, 0.15, 0.46],
      taper: 0.9,
      slot: SLOT.metal,
      weights: rig.fixed(`foot${sfx}`),
      color: V(0.84),
    });
  }

  // --------------------------------------------------------------- head ----
  // Tiny. Almost entirely helmet, one glowing slit, jammed between the pauldrons.
  const hy = 1.72;
  loftZ(
    B,
    [
      { z: -0.12, hw: 0.11, top: 0.1, bot: 0.09, cy: hy },
      { z: -0.03, hw: 0.16, top: 0.14, bot: 0.12, cy: hy },
      { z: 0.07, hw: 0.155, top: 0.13, bot: 0.13, cy: hy - 0.01 },
      { z: 0.16, hw: 0.115, top: 0.08, bot: 0.11, cy: hy - 0.03 },
    ],
    { sides: 10, exp: 0.5, slot: SLOT.metal, weights: wHead, color: (t, c, p) => V(0.9 + (p.y - hy) * 1.1) }
  );
  // Visor slit.
  boxFlat(B, {
    center: P(0, hy + 0.015, 0.15),
    size: [0.26, 0.05, 0.07],
    slot: SLOT.glowA,
    weights: wHead,
    color: V(1.2),
  });
  boxFlat(B, {
    center: P(0, hy - 0.055, 0.145),
    size: [0.24, 0.09, 0.07],
    slot: SLOT.none,
    weights: wHead,
    color: GAP,
  });
  // Crest.
  plate(B, {
    corners: [P(-0.018, hy + 0.13, -0.1), P(0.018, hy + 0.13, -0.1), P(0.018, hy + 0.3, 0.02), P(-0.018, hy + 0.3, 0.02)],
    thickness: 0.05,
    slot: SLOT.metal,
    weights: wHead,
    color: V(1.35),
  });
  // Two horns off the helmet, swept forward — the charge-bounce warning.
  for (const s of [1, -1]) {
    spike(B, {
      base: P(0.13 * s, hy + 0.06, -0.02),
      tip: P(0.3 * s, hy + 0.12, 0.2),
      radius: 0.05,
      sides: 5,
      bend: P(0, -0.06, 0.04),
      slot: SLOT.metal,
      weights: wHead,
      color: (t) => V(1.05 + t * 0.5),
    });
  }

  // Hip skirt of overlapping tassets, so the legs read as separate from the torso.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    boxFlat(B, {
      center: P(Math.sin(a) * 0.3, 0.94, Math.cos(a) * 0.26),
      size: [0.24, 0.3, 0.12],
      rot: new THREE.Euler(0.1, a, 0),
      taper: 1.2,
      slot: SLOT.metal,
      weights: wHips,
      color: V(0.78 + (i % 2) * 0.2),
    });
  }

  return { rig, geometry: B.toGeometry(), clips: clips(rig), meta: META };
}

export const META = {
  kind: 'brute',
  height: 2.15,
  radius: 0.85,
  hitHeight: 1.2,
  eyeHeight: 1.72,
  groundOffset: 0,
  scale: 1,
};

// ------------------------------------------------------------------ clips ----

function clips(rig) {
  const mix = (...o) => Object.assign({}, ...o);
  const stand = {
    thighL: [4, 0, -6], shinL: [-8, 0, 0], footL: [5, 0, 0],
    thighR: [4, 0, 6], shinR: [-8, 0, 0], footR: [5, 0, 0],
    shoulderL: [0, 0, 6], armL: [-6, 0, 16], foreL: [-22, 0, 10],
    shoulderR: [0, 0, -6], armR: [-6, 0, -16], foreR: [-22, 0, -10],
    neck: [6, 0, 0], head: [-4, 0, 0],
  };
  const out = {};

  // idle — slow bellows breathing, plates settling, occasional shoulder roll.
  const idlePose = (ph) => {
    const s = Math.sin(ph);
    return mix(stand, {
      hips: [0, s * 1.5, s * 1.5],
      spine: [-s * 1.5, 0, 0],
      chest: [-3 + s * 2.5, s * 2, 0],
      neck: [6 - s * 2, -s * 3, 0],
      head: [-4 + s * 2, -s * 5, 0],
      shoulderL: [-s * 4, 0, 6 + s * 5],
      shoulderR: [-s * 4, 0, -6 - s * 5],
      armL: [-6 + s * 3, 0, 16], armR: [-6 + s * 3, 0, -16],
      stackL: [s * 4, 0, 0], stackR: [-s * 4, 0, 0],
    });
  };
  out.idle = rig.clip('idle', 4.0, [
    { t: 0, pose: idlePose(0), pos: { root: [0, 0, 0] } },
    { t: 1.0, pose: idlePose(Math.PI * 0.5), pos: { root: [0, 0.014, 0] } },
    { t: 2.0, pose: idlePose(Math.PI), pos: { root: [0, 0, 0] } },
    { t: 3.0, pose: idlePose(Math.PI * 1.5), pos: { root: [0, 0.01, 0] } },
    { t: 4.0, pose: idlePose(Math.PI * 2), pos: { root: [0, 0, 0] } },
  ]);

  // walk — slow, planted, whole body rocks. Every footfall should feel like weight.
  const gait = (name, dur, amp, lean, bob) => {
    const keys = [];
    const N = 8;
    for (let i = 0; i <= N; i++) {
      const ph = (i / N) * Math.PI * 2;
      const s = Math.sin(ph);
      // Sharp landing: the body drops on each plant rather than riding a sine.
      const plant = Math.pow(Math.abs(Math.cos(ph)), 3);
      keys.push({
        t: (i / N) * dur,
        pose: mix(stand, {
          hips: [lean * 0.3, s * 6, s * 7],
          spine: [-lean * 0.4, -s * 3, -s * 4],
          chest: [-lean, s * 5, -s * 4],
          neck: [6, -s * 3, 0],
          head: [-4, -s * 3, s * 2],
          thighL: [amp * s + 6, 0, -7],
          shinL: [-12 - Math.max(0, Math.sin(ph + 1.3)) * amp * 0.8, 0, 0],
          footL: [6 + s * amp * 0.3, 0, 0],
          thighR: [-amp * s + 6, 0, 7],
          shinR: [-12 - Math.max(0, Math.sin(ph + Math.PI + 1.3)) * amp * 0.8, 0, 0],
          footR: [6 - s * amp * 0.3, 0, 0],
          shoulderL: [-s * 6, 0, 8], armL: [-s * 12 - 6, 0, 18], foreL: [-26, 0, 12],
          shoulderR: [s * 6, 0, -8], armR: [s * 12 - 6, 0, -18], foreR: [-26, 0, -12],
        }),
        pos: { root: [0, bob * (1 - plant) - 0.02 * plant, 0] },
      });
    }
    return rig.clip(name, dur, keys);
  };
  out.walk = gait('walk', 1.5, 22, 4, 0.05);
  out.run = gait('run', 0.95, 32, 12, 0.07);

  // alert — no startle. It squares up, cranks the visor toward you, vents flare.
  out.alert = rig.clip(
    'alert',
    1.0,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.3,
        pose: mix(stand, {
          spine: [4, 0, 0], chest: [6, 0, 0], neck: [-2, 0, 0], head: [-14, 0, 0],
          shoulderL: [-14, 0, 20], armL: [-16, 0, 26], shoulderR: [-14, 0, -20], armR: [-16, 0, -26],
          thighL: [8, 0, -10], thighR: [8, 0, 10],
        }),
        pos: { root: [0, 0.06, 0] },
      },
      {
        t: 0.62,
        pose: mix(stand, {
          hips: [-6, 0, 0], spine: [-8, 0, 0], chest: [-12, 0, 0], neck: [10, 0, 0], head: [4, 0, 0],
          shoulderL: [-4, 0, 26], armL: [-22, 0, 40], foreL: [-56, 0, 20],
          shoulderR: [-4, 0, -26], armR: [-22, 0, -40], foreR: [-56, 0, -20],
          thighL: [16, 0, -14], shinL: [-24, 0, 0], thighR: [16, 0, 14], shinR: [-24, 0, 0],
        }),
        pos: { root: [0, -0.1, 0] },
      },
      {
        t: 1.0,
        pose: mix(stand, {
          chest: [-6, 0, 0], neck: [8, 0, 0], head: [0, 0, 0],
          shoulderL: [0, 0, 18], armL: [-14, 0, 30], foreL: [-46, 0, 16],
          shoulderR: [0, 0, -18], armR: [-14, 0, -30], foreR: [-46, 0, -16],
          thighL: [12, 0, -12], shinL: [-18, 0, 0], thighR: [12, 0, 12], shinR: [-18, 0, 0],
        }),
        pos: { root: [0, -0.05, 0] },
      },
    ],
    THREE.LoopOnce
  );

  // attack — a slow overhand double-hammer. Enormous telegraph, then it lands.
  out.attack = rig.clip(
    'attack',
    1.25,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.45,
        pose: mix(stand, {
          hips: [8, 0, 0], spine: [10, 0, 0], chest: [16, 0, 0], neck: [-14, 0, 0], head: [-18, 0, 0],
          shoulderL: [-40, 0, 40], armL: [-130, 0, 30], foreL: [-40, 0, 10],
          shoulderR: [-40, 0, -40], armR: [-130, 0, -30], foreR: [-40, 0, -10],
          thighL: [-8, 0, -12], thighR: [-8, 0, 12],
        }),
        pos: { root: [0, 0.1, 0] },
      },
      {
        t: 0.62,
        pose: mix(stand, {
          hips: [-16, 0, 0], spine: [-14, 0, 0], chest: [-24, 0, 0], neck: [22, 0, 0], head: [16, 0, 0],
          shoulderL: [26, 0, 10], armL: [40, 0, 8], foreL: [-20, 0, 4],
          shoulderR: [26, 0, -10], armR: [40, 0, -8], foreR: [-20, 0, -4],
          thighL: [30, 0, -16], shinL: [-44, 0, 0], thighR: [30, 0, 16], shinR: [-44, 0, 0],
        }),
        pos: { root: [0, -0.24, 0] },
      },
      {
        t: 0.78,
        pose: mix(stand, {
          hips: [-12, 0, 0], chest: [-18, 0, 0], neck: [18, 0, 0], head: [10, 0, 0],
          shoulderL: [20, 0, 12], armL: [30, 0, 12], shoulderR: [20, 0, -12], armR: [30, 0, -12],
          thighL: [26, 0, -16], shinL: [-38, 0, 0], thighR: [26, 0, 16], shinR: [-38, 0, 0],
        }),
        pos: { root: [0, -0.18, 0] },
      },
      { t: 1.25, pose: mix(stand, { chest: [-4, 0, 0] }), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  // stomp — a leap and a ground-slam shockwave. The area denial move.
  out.stomp = rig.clip(
    'stomp',
    1.1,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.28,
        pose: mix(stand, {
          hips: [14, 0, 0], spine: [10, 0, 0], chest: [12, 0, 0], neck: [-10, 0, 0], head: [-16, 0, 0],
          shoulderL: [-30, 0, 46], armL: [-60, 0, 50], shoulderR: [-30, 0, -46], armR: [-60, 0, -50],
          thighL: [46, 0, -18], shinL: [-70, 0, 0], thighR: [46, 0, 18], shinR: [-70, 0, 0],
        }),
        pos: { root: [0, -0.26, 0] },
      },
      {
        t: 0.46,
        pose: mix(stand, {
          hips: [-8, 0, 0], chest: [-14, 0, 0], neck: [14, 0, 0], head: [8, 0, 0],
          shoulderL: [-16, 0, 60], armL: [-90, 0, 60], shoulderR: [-16, 0, -60], armR: [-90, 0, -60],
          thighL: [-20, 0, -10], shinL: [-16, 0, 0], thighR: [-20, 0, 10], shinR: [-16, 0, 0],
        }),
        pos: { root: [0, 0.62, 0] },
      },
      {
        t: 0.62,
        pose: mix(stand, {
          hips: [-18, 0, 0], spine: [-14, 0, 0], chest: [-26, 0, 0], neck: [24, 0, 0], head: [18, 0, 0],
          shoulderL: [30, 0, 6], armL: [50, 0, 6], foreL: [-16, 0, 4],
          shoulderR: [30, 0, -6], armR: [50, 0, -6], foreR: [-16, 0, -4],
          thighL: [42, 0, -20], shinL: [-58, 0, 0], footL: [16, 0, 0],
          thighR: [42, 0, 20], shinR: [-58, 0, 0], footR: [16, 0, 0],
        }),
        pos: { root: [0, -0.32, 0] },
      },
      { t: 1.1, pose: mix(stand, { chest: [-6, 0, 0], neck: [10, 0, 0] }), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  // hurt — barely flinches. A plate-rattling shudder, one step back.
  out.hurt = rig.clip(
    'hurt',
    0.42,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.1,
        pose: mix(stand, {
          hips: [10, 0, 0], spine: [8, 0, 0], chest: [14, 0, 0], neck: [-14, 0, 0], head: [-10, 0, 0],
          shoulderL: [-16, 0, 26], armL: [-30, 0, 34], shoulderR: [-16, 0, -26], armR: [-30, 0, -34],
          thighL: [-14, 0, -12], thighR: [-10, 0, 12],
        }),
        pos: { root: [0, 0.02, 0] },
      },
      { t: 0.42, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  // die — the armour gives out. It drops to one knee, then face-plants.
  out.die = rig.clip(
    'die',
    1.35,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.2,
        pose: mix(stand, {
          hips: [12, 0, 0], chest: [18, 0, 0], neck: [-18, 0, 0], head: [-22, 0, 0],
          shoulderL: [-34, 0, 40], armL: [-70, 0, 46], shoulderR: [-34, 0, -40], armR: [-70, 0, -46],
        }),
        pos: { root: [0, 0.04, 0] },
      },
      {
        t: 0.58,
        pose: {
          hips: [22, 12, 0], spine: [14, 0, 0], chest: [18, 0, 0], neck: [-6, 0, 0], head: [-16, 0, 0],
          shoulderL: [10, 0, 20], armL: [30, 0, 14], foreL: [-30, 0, 8],
          shoulderR: [10, 0, -20], armR: [30, 0, -14], foreR: [-30, 0, -8],
          thighL: [84, 0, -14], shinL: [-96, 0, 0], footL: [30, 0, 0],
          thighR: [16, 0, 16], shinR: [-30, 0, 0], footR: [10, 0, 0],
        },
        pos: { root: [0, -0.44, 0] },
      },
      {
        t: 1.35,
        pose: {
          hips: [-74, 20, 0], spine: [10, 0, 0], chest: [14, 0, 0], neck: [-20, 0, 0], head: [-24, 0, 0],
          shoulderL: [30, 0, 60], armL: [40, 0, 40], foreL: [-20, 0, 20],
          shoulderR: [30, 0, -60], armR: [40, 0, -40], foreR: [-20, 0, -20],
          thighL: [70, 0, -20], shinL: [-40, 0, 0], thighR: [64, 0, 20], shinR: [-36, 0, 0],
        },
        pos: { root: [0, -0.78, 0] },
      },
    ],
    THREE.LoopOnce
  );

  out.taunt = out.alert;
  return out;
}
