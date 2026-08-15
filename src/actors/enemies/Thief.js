/**
 * Thief — the one that runs.
 *
 * Silhouette brief: the exact inverse of the gnorc. Tall, spindly, top-light,
 * all legs and elbows, with a ridiculous turban and long curl-toed slippers.
 * It holds the stolen gem straight up over its head so you can see what you are
 * chasing from the far side of the island, and the raised arm plus the turban
 * makes an unmistakable lollipop outline in motion.
 */
import * as THREE from 'three';
import { Rig, SkinBuilder, SLOT, g, loftY, loftZ, tube, blob, boxFlat, plate, spike } from './Rig.js';

const V = (v) => g(v * 0.5);
const P = (x, y, z) => new THREE.Vector3(x, y, z);
const DARKC = new THREE.Color(0.03, 0.028, 0.035);
const TOOTH = new THREE.Color(0.62, 0.6, 0.54);

const SPEC = [
  ['root', null, [0, 0, 0]],
  ['hips', 'root', [0, 0.74, 0]],
  ['spine', 'hips', [0, 0.18, 0.01]],
  ['chest', 'spine', [0, 0.2, 0]],
  ['neck', 'chest', [0, 0.12, 0.01]],
  ['head', 'neck', [0, 0.11, 0.02]],
  ['jaw', 'head', [0, -0.06, 0.05]],
  ['turban', 'head', [0, 0.12, -0.01]],
  ['plume', 'turban', [0, 0.11, -0.03]],
  ['armL', 'chest', [0.17, 0.06, 0]],
  ['foreL', 'armL', [0.07, -0.25, 0.01]],
  ['handL', 'foreL', [0.03, -0.23, 0.01]],
  ['armR', 'chest', [-0.17, 0.06, 0]],
  ['foreR', 'armR', [-0.07, -0.25, 0.01]],
  ['handR', 'foreR', [-0.03, -0.23, 0.01]],
  ['gem', 'handR', [0, -0.12, 0.02]],
  ['thighL', 'hips', [0.115, -0.05, 0]],
  ['shinL', 'thighL', [0.005, -0.33, 0]],
  ['footL', 'shinL', [0, -0.31, 0.02]],
  ['thighR', 'hips', [-0.115, -0.05, 0]],
  ['shinR', 'thighR', [-0.005, -0.33, 0]],
  ['footR', 'shinR', [0, -0.31, 0.02]],
  ['sash', 'hips', [0, -0.02, -0.16]],
];

export function buildThief() {
  const rig = new Rig(SPEC);
  const B = new SkinBuilder();

  const wTorso = rig.grouped(['hips', 'spine', 'chest', 'neck'], 2.4, 2);
  const wHead = rig.fixed('head');
  const wJaw = rig.fixed('jaw');
  const wTurban = rig.fixed('turban');
  const wPlume = rig.grouped(['plume', 'turban'], 2.2, 2);
  const wSash = rig.grouped(['sash', 'hips'], 2.2, 2);

  // -------------------------------------------------------------- torso ----
  // Narrow chest, pinched waist, baggy pantaloons flaring at the hips.
  loftY(
    B,
    [
      { y: 0.62, rx: 0.19, rz: 0.17, exp: 0.72 },
      { y: 0.72, rx: 0.185, rz: 0.16 },
      { y: 0.82, rx: 0.135, rz: 0.115 },
      { y: 0.94, rx: 0.155, rz: 0.125 },
      { y: 1.06, rx: 0.185, rz: 0.135 },
      { y: 1.15, rx: 0.175, rz: 0.125 },
      { y: 1.21, rx: 0.09, rz: 0.08 },
    ],
    {
      sides: 12,
      exp: 0.75,
      slot: SLOT.cloth,
      weights: wTorso,
      color: (t, c, p) => V(p.y < 0.85 ? 0.8 : 1.1 + t * 0.2),
    }
  );

  // Open vest over the chest — a second, brighter cloth layer.
  for (const s of [1, -1]) {
    plate(B, {
      corners: [
        P(0.03 * s, 1.19, 0.11),
        P(0.18 * s, 1.13, 0.06),
        P(0.16 * s, 0.9, 0.06),
        P(0.05 * s, 0.9, 0.12),
      ],
      thickness: 0.024,
      slot: SLOT.metal,
      weights: wTorso,
      color: V(1.15),
    });
  }
  // Waist sash with a hanging tail.
  loftY(
    B,
    [
      { y: 0.8, rx: 0.15, rz: 0.13 },
      { y: 0.86, rx: 0.165, rz: 0.14 },
      { y: 0.9, rx: 0.145, rz: 0.125 },
    ],
    { sides: 10, exp: 0.8, slot: SLOT.metal, weights: wTorso, color: () => V(0.95), capStart: false, capEnd: false }
  );
  plate(B, {
    corners: [P(-0.07, 0.87, -0.13), P(0.07, 0.87, -0.13), P(0.06, 0.55, -0.2), P(-0.06, 0.55, -0.2)],
    thickness: 0.018,
    slot: SLOT.metal,
    weights: wSash,
    color: V(1.05),
  });

  // --------------------------------------------------------------- legs ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wLeg = rig.grouped([`thigh${sfx}`, `shin${sfx}`, `foot${sfx}`, 'hips'], 2.8, 2);
    tube(B, {
      path: [rig.p(`thigh${sfx}`).setY(0.7), rig.p(`shin${sfx}`), rig.p(`foot${sfx}`).add(P(0, 0.03, 0))],
      rings: 7,
      sides: 7,
      profile: (t) => (t < 0.42 ? 0.105 - t * 0.09 : 0.048 + (1 - t) * 0.012),
      slot: SLOT.cloth,
      weights: wLeg,
      color: (t) => V(t < 0.4 ? 0.78 : 1.0),
      capStart: true,
      capEnd: false,
    });
    // Curl-toed slipper.
    const wFoot = rig.fixed(`foot${sfx}`);
    const fx = 0.115 * s;
    tube(B, {
      path: [
        P(fx, 0.05, -0.08),
        P(fx, 0.04, 0.04),
        P(fx, 0.035, 0.16),
        P(fx, 0.07, 0.24),
        P(fx, 0.13, 0.22),
      ],
      rings: 7,
      sides: 7,
      profile: (t) => [0.056 - t * 0.03, 0.05 - t * 0.028],
      slot: SLOT.metal,
      weights: wFoot,
      color: (t) => V(0.9 + t * 0.3),
      capStart: true,
      capEnd: true,
    });
  }

  // --------------------------------------------------------------- arms ----
  for (const s of [1, -1]) {
    const sfx = s > 0 ? 'L' : 'R';
    const wArm = rig.grouped([`arm${sfx}`, `fore${sfx}`, `hand${sfx}`, 'chest'], 2.8, 2);
    tube(B, {
      path: [rig.p(`arm${sfx}`), rig.p(`fore${sfx}`), rig.p(`hand${sfx}`)],
      rings: 6,
      sides: 6,
      profile: (t) => 0.055 - t * 0.014,
      slot: SLOT.skin,
      weights: wArm,
      color: (t) => V(0.92 + t * 0.14),
      capStart: true,
    });
    // Puffed sleeve at the shoulder.
    blob(B, {
      center: rig.p(`arm${sfx}`).add(P(0.01 * s, 0.0, 0)),
      radius: [0.085, 0.09, 0.085],
      segU: 8,
      segV: 5,
      slot: SLOT.cloth,
      weights: wArm,
      color: () => V(1.12),
    });
    blob(B, {
      center: rig.p(`hand${sfx}`).add(P(0, -0.03, 0.01)),
      radius: [0.055, 0.062, 0.058],
      segU: 7,
      segV: 5,
      slot: SLOT.skin,
      weights: rig.fixed(`hand${sfx}`),
      color: () => V(1.1),
    });
  }

  // --------------------------------------------------------------- head ----
  const hy = 1.32;
  loftZ(
    B,
    [
      { z: -0.1, hw: 0.065, top: 0.07, bot: 0.07, cy: hy },
      { z: -0.04, hw: 0.1, top: 0.1, bot: 0.095, cy: hy },
      { z: 0.03, hw: 0.105, top: 0.1, bot: 0.09, cy: hy },
      { z: 0.09, hw: 0.088, top: 0.08, bot: 0.078, cy: hy - 0.006 },
      { z: 0.13, hw: 0.055, top: 0.05, bot: 0.055, cy: hy - 0.012 },
    ],
    { sides: 10, exp: 0.68, slot: SLOT.skin, weights: wHead, color: (t) => V(0.95 + t * 0.18) }
  );
  // The nose does most of the character work.
  tube(B, {
    path: [P(0, hy + 0.02, 0.07), P(0, hy - 0.005, 0.16), P(0.0, hy - 0.05, 0.21)],
    rings: 5,
    sides: 6,
    profile: (t) => 0.043 - t * 0.024,
    slot: SLOT.skin,
    weights: wHead,
    color: (t) => V(1.05 + t * 0.25),
    capStart: false,
    capEnd: true,
  });
  // Eyes: wide, close-set, shifty.
  for (const s of [1, -1]) {
    blob(B, {
      center: P(0.045 * s, hy + 0.035, 0.085),
      radius: [0.036, 0.04, 0.03],
      segU: 7,
      segV: 5,
      slot: SLOT.none,
      weights: wHead,
      color: () => DARKC,
    });
    blob(B, {
      center: P(0.048 * s, hy + 0.04, 0.108),
      radius: [0.024, 0.026, 0.016],
      segU: 6,
      segV: 4,
      slot: SLOT.glowA,
      weights: wHead,
      color: () => V(1.35),
    });
    // Big pointed ear.
    plate(B, {
      corners: [
        P(0.095 * s, hy + 0.05, 0.0),
        P(0.2 * s, hy + 0.13, -0.05),
        P(0.19 * s, hy + 0.0, -0.08),
        P(0.1 * s, hy - 0.04, -0.01),
      ],
      thickness: 0.016,
      slot: SLOT.skin,
      weights: wHead,
      color: V(1.2),
    });
  }
  // Grin: a dark slot with two visible teeth.
  boxFlat(B, {
    center: P(0, hy - 0.075, 0.105),
    size: [0.11, 0.032, 0.045],
    slot: SLOT.none,
    weights: wJaw,
    color: DARKC,
  });
  for (const s of [1, -1]) {
    boxFlat(B, {
      center: P(0.028 * s, hy - 0.068, 0.122),
      size: [0.026, 0.03, 0.02],
      slot: SLOT.none,
      weights: wJaw,
      color: TOOTH,
    });
  }

  // ------------------------------------------------------------- turban ----
  const ty = 1.45;
  for (let i = 0; i < 3; i++) {
    const y = ty + i * 0.055;
    const r = 0.155 - i * 0.03;
    loftY(
      B,
      [
        { y: y - 0.035, rx: r * 0.85, rz: r * 0.8 },
        { y, rx: r, rz: r * 0.94 },
        { y: y + 0.035, rx: r * 0.82, rz: r * 0.78 },
      ],
      {
        sides: 11,
        exp: 0.85,
        slot: SLOT.cloth,
        weights: wTurban,
        color: () => V(1.05 + i * 0.14),
        capStart: i === 0,
        capEnd: i === 2,
      }
    );
  }
  // Jewel on the front of the turban.
  blob(B, {
    center: P(0, ty + 0.01, 0.15),
    radius: [0.045, 0.05, 0.035],
    segU: 6,
    segV: 4,
    slot: SLOT.glowB,
    weights: wTurban,
    color: () => V(1.25),
  });
  // Feather plume.
  plate(B, {
    corners: [P(-0.012, ty + 0.11, -0.03), P(0.012, ty + 0.11, -0.03), P(0.05, ty + 0.36, -0.16), P(-0.02, ty + 0.34, -0.15)],
    thickness: 0.012,
    slot: SLOT.metal,
    weights: wPlume,
    color: V(1.3),
  });

  // ---------------------------------------------------------------- gem ----
  // Held overhead. This is the thing the player is chasing, so it glows hard.
  const gp = rig.p('gem');
  blob(B, {
    center: gp,
    radius: [0.085, 0.13, 0.085],
    segU: 6,
    segV: 4,
    slot: SLOT.glowB,
    weights: rig.fixed('gem'),
    color: (u, v) => V(1.05 + Math.abs(v - 0.5) * 0.8),
    deform: (p, dir, u, v) => {
      // Facet it: snap the ring radius so it reads as a cut gem, not a bead.
      const k = 0.78 + 0.32 * Math.abs(Math.cos(u * Math.PI * 3));
      p.x = gp.x + (p.x - gp.x) * k;
      p.z = gp.z + (p.z - gp.z) * k;
    },
  });

  return { rig, geometry: B.toGeometry(), clips: clips(rig), meta: META };
}

export const META = {
  kind: 'thief',
  height: 1.85,
  radius: 0.45,
  hitHeight: 0.9,
  eyeHeight: 1.32,
  groundOffset: 0,
  scale: 1,
};

// ------------------------------------------------------------------ clips ----

function clips(rig) {
  const mix = (...o) => Object.assign({}, ...o);
  // The stolen gem stays overhead in every pose — that is the read.
  const hold = {
    armR: [-16, 0, -168], foreR: [0, 0, 4], handR: [0, 0, 0],
  };
  const stand = mix(hold, {
    thighL: [2, 0, -3], shinL: [-6, 0, 0], footL: [4, 0, 0],
    thighR: [2, 0, 3], shinR: [-6, 0, 0], footR: [4, 0, 0],
    armL: [-8, 0, 16], foreL: [-24, 0, 12],
  });

  const out = {};

  // idle — shifty. Weight on one hip, head darting, gem twirling.
  const idlePose = (ph) => {
    const s = Math.sin(ph);
    const q = Math.sin(ph * 3);
    return mix(stand, {
      hips: [0, s * 4, s * 3],
      spine: [-2, -s * 3, -s * 2],
      chest: [2, s * 5, -s * 2],
      neck: [-2, -s * 10, 0],
      head: [q * 3, -s * 16, s * 3],
      turban: [0, s * 6, -s * 4],
      plume: [q * 6, 0, s * 10],
      armR: [-16 + q * 3, 0, -168],
      handR: [0, s * 40, 0],
      armL: [-8 + s * 6, 0, 16],
      thighL: [2, 0, -3 + s * 2],
      thighR: [2, 0, 3 + s * 2],
    });
  };
  out.idle = rig.clip('idle', 2.4, [
    { t: 0, pose: idlePose(0), pos: { root: [0, 0, 0] } },
    { t: 0.6, pose: idlePose(Math.PI * 0.5), pos: { root: [0, 0.014, 0] } },
    { t: 1.2, pose: idlePose(Math.PI), pos: { root: [0, 0, 0] } },
    { t: 1.8, pose: idlePose(Math.PI * 1.5), pos: { root: [0, 0.014, 0] } },
    { t: 2.4, pose: idlePose(Math.PI * 2), pos: { root: [0, 0, 0] } },
  ]);

  const gait = (name, dur, amp, lean, bob, sway) => {
    const keys = [];
    const N = 8;
    for (let i = 0; i <= N; i++) {
      const ph = (i / N) * Math.PI * 2;
      const s = Math.sin(ph);
      keys.push({
        t: (i / N) * dur,
        pose: mix(hold, {
          hips: [lean * 0.3, s * 10, s * 4],
          spine: [-lean * 0.5, -s * 5, -s * 3],
          chest: [-lean, s * 7, -s * 3],
          neck: [lean * 0.6, -s * 6, 0],
          head: [-lean * 0.5, -s * 5, s * 3],
          turban: [0, 0, -s * 6],
          plume: [-lean * 0.6, 0, s * 16],
          thighL: [amp * s + 4, 0, -4],
          shinL: [-10 - Math.max(0, Math.sin(ph + 1.5)) * amp * 1.25, 0, 0],
          footL: [6 + s * amp * 0.35, 0, 0],
          thighR: [-amp * s + 4, 0, 4],
          shinR: [-10 - Math.max(0, Math.sin(ph + Math.PI + 1.5)) * amp * 1.25, 0, 0],
          footR: [6 - s * amp * 0.35, 0, 0],
          armL: [-sway * s - 8, 0, 18],
          foreL: [-30, 0, 14],
          armR: [-16 - Math.abs(s) * 6, 0, -168],
          sash: [-lean * 0.4, s * 12, 0],
        }),
        pos: { root: [0, Math.abs(Math.sin(ph)) * bob, 0] },
      });
    }
    return rig.clip(name, dur, keys);
  };
  out.walk = gait('walk', 0.9, 26, 3, 0.03, 20);
  // flee — the signature. Knees to the chest, body thrown forward, plume streaming.
  out.flee = gait('flee', 0.42, 56, 22, 0.075, 44);
  out.run = out.flee;

  // alert — a full startle: leap, gem clutched tighter, then a crouch to bolt.
  out.alert = rig.clip(
    'alert',
    0.6,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.1,
        pose: mix(hold, {
          hips: [-10, 0, 0], spine: [-8, 0, 0], chest: [-14, 0, 0], neck: [16, 0, 0], head: [10, 0, 0],
          turban: [-16, 0, 0], plume: [-30, 0, 0],
          armL: [-64, 0, 76], foreL: [-40, 0, 30], armR: [-30, 0, -178],
          thighL: [-30, 0, -18], shinL: [-14, 0, 0], thighR: [-30, 0, 18], shinR: [-14, 0, 0],
        }),
        pos: { root: [0, 0.24, 0] },
      },
      {
        t: 0.3,
        pose: mix(hold, {
          hips: [12, 0, 0], spine: [8, 0, 0], chest: [10, 0, 0], neck: [-8, 0, 0], head: [-6, 0, 0],
          turban: [12, 0, 0], plume: [26, 0, 0],
          armL: [-30, 0, 40], armR: [-6, 0, -160],
          thighL: [40, 0, -10], shinL: [-56, 0, 0], thighR: [40, 0, 10], shinR: [-56, 0, 0],
        }),
        pos: { root: [0, -0.14, 0] },
      },
      {
        t: 0.6,
        pose: mix(hold, {
          spine: [-14, 0, 0], chest: [-12, 0, 0], neck: [14, 0, 0], head: [8, -20, 0], plume: [-14, 0, 0],
          armL: [-20, 0, 26], thighL: [26, 0, -6], shinL: [-34, 0, 0], thighR: [16, 0, 6], shinR: [-24, 0, 0],
        }),
        pos: { root: [0, -0.06, 0] },
      },
    ],
    THREE.LoopOnce
  );

  // attack — it does not fight, it taunts. Blows a raspberry and waggles the gem.
  out.attack = rig.clip(
    'attack',
    0.7,
    [
      { t: 0, pose: mix(stand, {}) },
      {
        t: 0.2,
        pose: mix(stand, {
          spine: [-10, 0, 0], chest: [-10, 0, 0], neck: [18, 0, 0], head: [16, 0, 0], jaw: [30, 0, 0],
          armL: [-40, 0, 30], foreL: [-100, 0, 20], armR: [-40, 0, -186], handR: [0, 60, 0],
          thighL: [-14, 0, -8], thighR: [10, 0, 8],
        }),
        pos: { root: [0, 0.03, 0] },
      },
      {
        t: 0.42,
        pose: mix(stand, {
          spine: [6, 0, 0], chest: [8, 0, 0], neck: [-6, 0, 0], head: [-8, 0, 0], jaw: [16, 0, 0],
          armL: [-34, 0, 22], foreL: [-92, 0, 16], armR: [-4, 0, -150], handR: [0, -60, 0],
          thighL: [8, 0, -8], thighR: [-10, 0, 8],
        }),
        pos: { root: [0, -0.03, 0] },
      },
      { t: 0.7, pose: mix(stand, {}) },
    ],
    THREE.LoopOnce
  );

  out.hurt = rig.clip(
    'hurt',
    0.36,
    [
      { t: 0, pose: mix(stand, {}) },
      {
        t: 0.09,
        pose: mix(hold, {
          hips: [18, 0, 0], spine: [16, 0, 0], chest: [22, 0, 0], neck: [-26, 0, 0], head: [-20, 0, 0],
          turban: [-24, 0, 0], plume: [-46, 0, 0],
          armL: [-80, 0, 56], armR: [-40, 0, -186],
          thighL: [-26, 0, -14], thighR: [-22, 0, 14],
        }),
        pos: { root: [0, 0.06, 0] },
      },
      { t: 0.36, pose: mix(stand, {}) },
    ],
    THREE.LoopOnce
  );

  // die — caught. Flails, throws the gem up, folds like a deckchair.
  out.die = rig.clip(
    'die',
    0.9,
    [
      { t: 0, pose: mix(stand, {}), pos: { root: [0, 0, 0] } },
      {
        t: 0.12,
        pose: mix(hold, {
          hips: [22, 0, 0], spine: [18, 0, 0], chest: [26, 0, 0], neck: [-30, 0, 0], head: [-24, 0, 0], jaw: [40, 0, 0],
          turban: [-30, 0, 0], plume: [-60, 0, 0],
          armL: [-120, 0, 60], armR: [-70, 0, -200],
          thighL: [-40, 0, -20], thighR: [-36, 0, 20],
        }),
        pos: { root: [0, 0.26, 0] },
      },
      {
        t: 0.36,
        pose: {
          hips: [40, 90, 0], spine: [16, 0, 0], chest: [20, 0, 0], neck: [-20, 0, 0], head: [-16, 30, 0], jaw: [30, 0, 0],
          turban: [-20, 0, 20], plume: [-40, 0, 40],
          armL: [-140, 0, 70], armR: [-120, 0, -210],
          thighL: [-70, 0, -26], shinL: [-30, 0, 0], thighR: [-66, 0, 26], shinR: [-30, 0, 0],
        },
        pos: { root: [0, 0.1, 0] },
      },
      {
        t: 0.9,
        pose: {
          hips: [86, 140, 0], spine: [-16, 0, 0], chest: [-14, 0, 0], neck: [-20, 20, 0], head: [-16, 16, 0], jaw: [14, 0, 0],
          turban: [-10, 0, 30], plume: [-20, 0, 60],
          armL: [-70, 0, 100], foreL: [-30, 0, 40], armR: [-50, 0, -150], foreR: [-30, 0, -30],
          thighL: [-84, 0, -34], shinL: [-56, 0, 0], thighR: [-78, 0, 34], shinR: [-60, 0, 0],
        },
        pos: { root: [0, -0.1, 0] },
      },
    ],
    THREE.LoopOnce
  );

  out.taunt = out.attack;
  return out;
}
