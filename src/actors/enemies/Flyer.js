/**
 * Flyer — the thing that owns the sky above the island.
 *
 * Silhouette brief: read entirely against the sky, from below, in motion. So it
 * is almost all wing: a 2.4 m membrane span on a small pinched body, with a long
 * segmented tail and a lit stinger trailing behind. The body is deliberately
 * tiny so that the wing shape — and the moment it folds them for a dive — is the
 * only thing the player has to track.
 *
 * Its root bone is the body centre, not the feet: the AI drives altitude.
 */
import * as THREE from 'three';
import { Rig, SkinBuilder, SLOT, g, emitGrid, loftZ, tube, blob, plate, spike } from './Rig.js';

const V = (v) => g(v * 0.5);
const P = (x, y, z) => new THREE.Vector3(x, y, z);
const DARKC = new THREE.Color(0.03, 0.025, 0.035);
const FANG = new THREE.Color(0.6, 0.58, 0.55);

const SPEC = [
  ['root', null, [0, 0, 0]],
  ['neck', 'root', [0, 0.05, 0.18]],
  ['head', 'neck', [0, 0.0, 0.14]],
  ['jaw', 'head', [0, -0.05, 0.04]],
  ['abdA', 'root', [0, -0.03, -0.22]],
  ['abdB', 'abdA', [0, -0.03, -0.2]],
  ['sting', 'abdB', [0, -0.03, -0.17]],
  ['wingL1', 'root', [0.13, 0.12, 0.02]],
  ['wingL2', 'wingL1', [0.44, 0.09, -0.05]],
  ['wingL3', 'wingL2', [0.42, -0.01, -0.09]],
  ['wingR1', 'root', [-0.13, 0.12, 0.02]],
  ['wingR2', 'wingR1', [-0.44, 0.09, -0.05]],
  ['wingR3', 'wingR2', [-0.42, -0.01, -0.09]],
  ['legL', 'root', [0.1, -0.13, 0.05]],
  ['footL', 'legL', [0.03, -0.16, 0.03]],
  ['legR', 'root', [-0.1, -0.13, 0.05]],
  ['footR', 'legR', [-0.03, -0.16, 0.03]],
];

export function buildFlyer() {
  const rig = new Rig(SPEC);
  const B = new SkinBuilder();

  const wBody = rig.grouped(['root', 'neck', 'abdA'], 2.4, 2);
  const wHead = rig.fixed('head');
  const wJaw = rig.fixed('jaw');
  const wTail = rig.grouped(['abdA', 'abdB', 'sting'], 2.6, 2);

  // -------------------------------------------------------------- thorax ----
  loftZ(
    B,
    [
      { z: -0.24, hw: 0.06, top: 0.05, bot: 0.05 },
      { z: -0.14, hw: 0.13, top: 0.12, bot: 0.11 },
      { z: -0.02, hw: 0.17, top: 0.16, bot: 0.14 },
      { z: 0.1, hw: 0.15, top: 0.14, bot: 0.12 },
      { z: 0.2, hw: 0.1, top: 0.09, bot: 0.08 },
    ],
    { sides: 10, exp: 0.72, slot: SLOT.skin, weights: wBody, color: (t, c, p) => V(0.82 + (p.y + 0.16) * 0.7) }
  );
  // Chest fur ruff — breaks the pod shape and catches the rim light.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const r = 0.17;
    spike(B, {
      base: P(Math.cos(a) * r, Math.sin(a) * r * 0.9, -0.02),
      tip: P(Math.cos(a) * (r + 0.09), Math.sin(a) * (r + 0.08) * 0.9, -0.12),
      radius: 0.045,
      sides: 4,
      slot: SLOT.cloth,
      weights: wBody,
      color: (t) => V(1.0 + t * 0.35),
    });
  }

  // ------------------------------------------------------------ abdomen ----
  tube(B, {
    path: [P(0, -0.02, -0.16), rig.p('abdA'), rig.p('abdB'), rig.p('sting')],
    rings: 8,
    sides: 8,
    profile: (t) => [0.125 * (1 - t * 0.82), 0.115 * (1 - t * 0.84)],
    slot: SLOT.cloth,
    weights: wTail,
    color: (t) => V(0.8 + (Math.sin(t * 14) > 0 ? 0.42 : 0)),
    capStart: false,
  });
  // Stinger.
  spike(B, {
    base: rig.p('sting').add(P(0, 0, 0.01)),
    tip: rig.p('sting').add(P(0, -0.03, -0.24)),
    radius: 0.038,
    sides: 6,
    slot: SLOT.glowB,
    weights: rig.fixed('sting'),
    color: (t) => V(0.8 + t * 0.9),
  });

  // --------------------------------------------------------------- head ----
  const hz = 0.32;
  loftZ(
    B,
    [
      { z: hz - 0.09, hw: 0.075, top: 0.07, bot: 0.06, cy: 0.05 },
      { z: hz - 0.02, hw: 0.11, top: 0.1, bot: 0.08, cy: 0.05 },
      { z: hz + 0.06, hw: 0.095, top: 0.08, bot: 0.075, cy: 0.045 },
      { z: hz + 0.13, hw: 0.055, top: 0.045, bot: 0.05, cy: 0.035 },
    ],
    { sides: 9, exp: 0.66, slot: SLOT.skin, weights: wHead, color: (t) => V(1.0 + t * 0.2) }
  );
  // Two enormous eyes — the whole face.
  for (const s of [1, -1]) {
    blob(B, {
      center: P(0.072 * s, 0.075, hz + 0.02),
      radius: [0.062, 0.066, 0.055],
      segU: 8,
      segV: 6,
      slot: SLOT.none,
      weights: wHead,
      color: () => DARKC,
    });
    blob(B, {
      center: P(0.078 * s, 0.078, hz + 0.055),
      radius: [0.042, 0.046, 0.03],
      segU: 7,
      segV: 5,
      slot: SLOT.glowA,
      weights: wHead,
      color: (u, v) => V(1.0 + (1 - v) * 0.55),
    });
    // Swept-back ear cone.
    spike(B, {
      base: P(0.07 * s, 0.11, hz - 0.05),
      tip: P(0.19 * s, 0.3, hz - 0.2),
      radius: 0.05,
      sides: 5,
      bend: P(0.02 * s, -0.04, 0),
      slot: SLOT.skin,
      weights: wHead,
      color: (t) => V(1.15 + t * 0.3),
    });
  }
  // Jaw with fangs.
  loftZ(
    B,
    [
      { z: hz - 0.03, hw: 0.075, top: 0.02, bot: 0.045, cy: -0.02 },
      { z: hz + 0.06, hw: 0.07, top: 0.02, bot: 0.04, cy: -0.025 },
      { z: hz + 0.12, hw: 0.04, top: 0.015, bot: 0.03, cy: -0.03 },
    ],
    { sides: 8, exp: 0.6, slot: SLOT.skin, weights: wJaw, color: () => V(0.78) }
  );
  for (const s of [1, -1]) {
    spike(B, {
      base: P(0.05 * s, -0.005, hz + 0.09),
      tip: P(0.055 * s, -0.09, hz + 0.11),
      radius: 0.022,
      sides: 4,
      slot: SLOT.none,
      weights: wHead,
      color: () => FANG,
    });
  }

  // --------------------------------------------------------------- legs ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wLeg = rig.grouped([`leg${sfx}`, `foot${sfx}`, 'root'], 2.6, 2);
    tube(B, {
      path: [rig.p(`leg${sfx}`).add(P(0, 0.06, 0)), rig.p(`leg${sfx}`), rig.p(`foot${sfx}`)],
      rings: 5,
      sides: 5,
      profile: (t) => 0.038 - t * 0.014,
      slot: SLOT.skin,
      weights: wLeg,
      color: () => V(0.8),
      capStart: false,
    });
    for (let i = -1; i <= 1; i++) {
      spike(B, {
        base: rig.p(`foot${sfx}`),
        tip: rig.p(`foot${sfx}`).add(P(i * 0.05, -0.07, 0.06 - Math.abs(i) * 0.04)),
        radius: 0.018,
        sides: 4,
        slot: SLOT.none,
        weights: rig.fixed(`foot${sfx}`),
        color: () => FANG,
      });
    }
  }

  // -------------------------------------------------------------- wings ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const w1 = rig.p(`wing${sfx}1`);
    const w2 = rig.p(`wing${sfx}2`);
    const w3 = rig.p(`wing${sfx}3`);
    const wWing = rig.grouped([`wing${sfx}1`, `wing${sfx}2`, `wing${sfx}3`, 'root'], 2.2, 2);

    // Leading-edge spar plus two finger spars fanning to the trailing edge.
    tube(B, {
      path: [w1, w2, w3],
      rings: 7,
      sides: 5,
      profile: (t) => 0.05 - t * 0.03,
      slot: SLOT.skin,
      weights: wWing,
      color: (t) => V(0.72 + t * 0.2),
      capStart: true,
      capEnd: true,
    });

    // Membrane: a 4x4 sheet from the shoulder to the tips, scalloped at the back.
    const spanPts = [
      P(0.02 * s, 0.06, -0.06),
      w1.clone(),
      w2.clone(),
      w3.clone(),
      w3.clone().add(P(0.14 * s, -0.03, -0.05)),
    ];
    const trail = [
      P(0.05 * s, -0.04, -0.3),
      w1.clone().add(P(0.02 * s, -0.06, -0.46)),
      w2.clone().add(P(0.0, -0.05, -0.52)),
      w3.clone().add(P(-0.02 * s, -0.02, -0.34)),
      w3.clone().add(P(0.12 * s, -0.03, -0.12)),
    ];
    const grid = [];
    for (let r = 0; r < spanPts.length; r++) {
      const row = [];
      for (let c = 0; c < 4; c++) {
        const t = c / 3;
        const p = spanPts[r].clone().lerp(trail[r], t);
        // Sag the membrane between the spars so it never looks like paper.
        p.y -= Math.sin(t * Math.PI) * 0.035 * (0.4 + r * 0.2);
        row.push(p);
      }
      grid.push(row);
    }
    emitGrid(B, grid, {
      wrap: false,
      slot: SLOT.cloth,
      weights: wWing,
      color: (rt, ct) => V(0.62 + rt * 0.4 + ct * 0.34),
      flip: s < 0,
    });

    // Claw hook at the wing elbow — the classic bat read.
    spike(B, {
      base: w2.clone(),
      tip: w2.clone().add(P(0.06 * s, 0.14, 0.05)),
      radius: 0.028,
      sides: 4,
      slot: SLOT.none,
      weights: rig.fixed(`wing${sfx}2`),
      color: () => FANG,
    });
  }

  return { rig, geometry: B.toGeometry(), clips: clips(rig), meta: META };
}

export const META = {
  kind: 'flyer',
  height: 0.6,
  radius: 0.7,
  hitHeight: 0,
  eyeHeight: 0.08,
  groundOffset: 0,
  scale: 1,
};

// ------------------------------------------------------------------ clips ----

function clips(rig) {
  const mix = (...o) => Object.assign({}, ...o);

  const tuck = {
    legL: [-42, 0, -16], footL: [-56, 0, 0],
    legR: [-42, 0, 16], footR: [-56, 0, 0],
  };
  const tailPose = (a, b) => ({ abdA: [a, 0, 0], abdB: [b, 0, 0], sting: [b * 1.4, 0, 0] });

  // f in [0,1] through one wingbeat.
  const beat = (f, amp, sweep) => {
    const a = Math.sin(f * Math.PI * 2);
    const b = Math.sin(f * Math.PI * 2 - 0.7);
    const c = Math.sin(f * Math.PI * 2 - 1.3);
    return {
      wingL1: [0, sweep, -8 + a * amp],
      wingL2: [0, sweep * 0.6, 6 + b * amp * 0.8],
      wingL3: [0, sweep * 0.4, 10 + c * amp * 0.6],
      wingR1: [0, -sweep, 8 - a * amp],
      wingR2: [0, -sweep * 0.6, -6 - b * amp * 0.8],
      wingR3: [0, -sweep * 0.4, -10 - c * amp * 0.6],
    };
  };

  const flapClip = (name, dur, amp, sweep, bob, extra = {}) => {
    const keys = [];
    const N = 6;
    for (let i = 0; i <= N; i++) {
      const f = i / N;
      const a = Math.sin(f * Math.PI * 2);
      keys.push({
        t: f * dur,
        pose: mix(tuck, beat(f, amp, sweep), tailPose(-6 - a * 8, -4 - a * 10), {
          root: [a * 4, 0, 0],
          neck: [-a * 5, 0, 0],
          head: [a * 4, 0, 0],
          ...extra,
        }),
        pos: { root: [0, a * bob, 0] },
      });
    }
    return rig.clip(name, dur, keys);
  };

  const out = {};
  // idle == a lazy circling flap.
  out.idle = flapClip('idle', 1.05, 34, 6, 0.05);
  out.walk = flapClip('walk', 0.72, 44, 2, 0.045);
  out.hover = flapClip('hover', 0.4, 26, 22, 0.02);
  out.run = out.walk;

  // alert — a hard stall: wings thrown wide, body reared, jaws open. A screech pose.
  out.alert = rig.clip(
    'alert',
    0.7,
    [
      { t: 0, pose: mix(tuck, beat(0.2, 30, 6), tailPose(-8, -6)), pos: { root: [0, 0, 0] } },
      {
        t: 0.14,
        pose: mix(tuck, tailPose(-34, -30), {
          wingL1: [0, -16, -54], wingL2: [0, -10, -30], wingL3: [0, -6, -18],
          wingR1: [0, 16, 54], wingR2: [0, 10, 30], wingR3: [0, 6, 18],
          root: [-26, 0, 0], neck: [22, 0, 0], head: [18, 0, 0], jaw: [46, 0, 0],
          legL: [-10, 0, -30], legR: [-10, 0, 30],
        }),
        pos: { root: [0, 0.16, 0] },
      },
      {
        t: 0.4,
        pose: mix(tuck, tailPose(-20, -16), {
          wingL1: [0, -6, 22], wingL2: [0, -4, 26], wingL3: [0, -2, 20],
          wingR1: [0, 6, -22], wingR2: [0, 4, -26], wingR3: [0, 2, -20],
          root: [-8, 0, 0], neck: [10, 0, 0], head: [10, 0, 0], jaw: [28, 0, 0],
        }),
        pos: { root: [0, -0.06, 0] },
      },
      { t: 0.7, pose: mix(tuck, beat(0.1, 30, 8), tailPose(-10, -8), { jaw: [8, 0, 0] }), pos: { root: [0, 0, 0] } },
    ],
    THREE.LoopOnce
  );

  // dive — wings swept hard back into a delta, body pitched down, stinger lined up.
  out.dive = rig.clip(
    'dive',
    0.5,
    [
      {
        t: 0,
        pose: mix({
          wingL1: [0, 46, -14], wingL2: [0, 74, 8], wingL3: [0, 62, 12],
          wingR1: [0, -46, 14], wingR2: [0, -74, -8], wingR3: [0, -62, -12],
          legL: [-56, 0, -10], footL: [-60, 0, 0], legR: [-56, 0, 10], footR: [-60, 0, 0],
          root: [16, 0, 0], neck: [-6, 0, 0], head: [-8, 0, 0], jaw: [24, 0, 0],
        }, tailPose(10, 14)),
      },
      {
        t: 0.25,
        pose: mix({
          wingL1: [0, 50, -8], wingL2: [0, 78, 12], wingL3: [0, 66, 16],
          wingR1: [0, -50, 8], wingR2: [0, -78, -12], wingR3: [0, -66, -16],
          legL: [-56, 0, -10], footL: [-60, 0, 0], legR: [-56, 0, 10], footR: [-60, 0, 0],
          root: [20, 0, 0], neck: [-8, 0, 0], head: [-10, 0, 0], jaw: [34, 0, 0],
        }, tailPose(14, 18)),
      },
      {
        t: 0.5,
        pose: mix({
          wingL1: [0, 46, -14], wingL2: [0, 74, 8], wingL3: [0, 62, 12],
          wingR1: [0, -46, 14], wingR2: [0, -74, -8], wingR3: [0, -62, -12],
          legL: [-56, 0, -10], footL: [-60, 0, 0], legR: [-56, 0, 10], footR: [-60, 0, 0],
          root: [16, 0, 0], neck: [-6, 0, 0], head: [-8, 0, 0], jaw: [24, 0, 0],
        }, tailPose(10, 14)),
      },
    ]
  );

  // attack — the pass: snap the jaws and whip the stinger under the body.
  out.attack = rig.clip(
    'attack',
    0.55,
    [
      { t: 0, pose: mix(tuck, beat(0.3, 30, 30), tailPose(-10, -8)) },
      {
        t: 0.16,
        pose: mix(tailPose(-46, -50), {
          wingL1: [0, 20, -40], wingL2: [0, 30, -14], wingL3: [0, 22, -8],
          wingR1: [0, -20, 40], wingR2: [0, -30, 14], wingR3: [0, -22, 8],
          root: [-14, 0, 0], neck: [26, 0, 0], head: [20, 0, 0], jaw: [52, 0, 0],
          legL: [-16, 0, -34], footL: [-30, 0, 0], legR: [-16, 0, 34], footR: [-30, 0, 0],
        }),
        pos: { root: [0, 0.05, 0] },
      },
      {
        t: 0.3,
        pose: mix(tailPose(52, 48), {
          wingL1: [0, 34, 30], wingL2: [0, 40, 20], wingL3: [0, 30, 14],
          wingR1: [0, -34, -30], wingR2: [0, -40, -20], wingR3: [0, -30, -14],
          root: [18, 0, 0], neck: [-10, 0, 0], head: [-6, 0, 0], jaw: [10, 0, 0],
          legL: [-40, 0, -14], footL: [-54, 0, 0], legR: [-40, 0, 14], footR: [-54, 0, 0],
        }),
        pos: { root: [0, -0.04, 0] },
      },
      { t: 0.55, pose: mix(tuck, beat(0.6, 30, 14), tailPose(-8, -6), { jaw: [6, 0, 0] }) },
    ],
    THREE.LoopOnce
  );

  out.hurt = rig.clip(
    'hurt',
    0.34,
    [
      { t: 0, pose: mix(tuck, beat(0.25, 30, 6), tailPose(-8, -6)) },
      {
        t: 0.09,
        pose: mix(tuck, tailPose(-46, -44), {
          wingL1: [0, -26, -66], wingL2: [0, -18, -40], wingL3: [0, -10, -26],
          wingR1: [0, 26, 66], wingR2: [0, 18, 40], wingR3: [0, 10, 26],
          root: [-30, 12, 0], neck: [26, -10, 0], head: [22, -8, 0], jaw: [40, 0, 0],
        }),
        pos: { root: [0, 0.07, 0] },
      },
      { t: 0.34, pose: mix(tuck, beat(0.55, 30, 6), tailPose(-8, -6)) },
    ],
    THREE.LoopOnce
  );

  // die — wings crumple, the body tumbles nose-over-tail.
  out.die = rig.clip(
    'die',
    1.0,
    [
      { t: 0, pose: mix(tuck, beat(0.25, 30, 6), tailPose(-8, -6)), pos: { root: [0, 0, 0] } },
      {
        t: 0.16,
        pose: mix(tailPose(-56, -60), {
          wingL1: [0, -34, -80], wingL2: [0, -26, -54], wingL3: [0, -14, -34],
          wingR1: [0, 34, 80], wingR2: [0, 26, 54], wingR3: [0, 14, 34],
          root: [-40, 0, 0], neck: [34, 0, 0], head: [26, 0, 0], jaw: [50, 0, 0],
          legL: [10, 0, -40], legR: [10, 0, 40],
        }),
        pos: { root: [0, 0.14, 0] },
      },
      {
        t: 1.0,
        pose: mix(tailPose(40, 52), {
          wingL1: [0, 70, 66], wingL2: [0, 96, 50], wingL3: [0, 80, 40],
          wingR1: [0, -70, -66], wingR2: [0, -96, -50], wingR3: [0, -80, -40],
          root: [60, 0, 40], neck: [-30, 0, 0], head: [-20, 0, 0], jaw: [18, 0, 0],
          legL: [-20, 0, -50], footL: [-40, 0, 0], legR: [-20, 0, 50], footR: [-40, 0, 0],
        }),
        pos: { root: [0, -0.1, 0] },
      },
    ],
    THREE.LoopOnce
  );

  out.taunt = out.alert;
  return out;
}
