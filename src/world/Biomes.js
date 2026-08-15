/**
 * Art direction, centralised.
 *
 * Every visual subsystem (sky, terrain, props, water, fx, audio mood) reads its
 * colours from here so that an island reads as one coherent place. Colours are
 * authored in sRGB hex; three.js colour management converts to linear.
 *
 * Design rules these palettes follow (lifted from the classic Spyro look):
 *  - Shadows are never grey. They carry the complement of the sun.
 *  - Ground and foliage are separated by hue, not just value.
 *  - Sky horizon is warmer and lighter than zenith; fog matches the horizon so
 *    distant geometry dissolves into the sky instead of into a grey wall.
 *  - Exactly one high-chroma accent per biome, reserved for readable gameplay
 *    objects (crystals, portals, gems) so the player's eye tracks them.
 */

export const BIOMES = {
  sunhaven: {
    id: 'sunhaven',
    name: 'Sunhaven Fields',
    mood: 'bright, pastoral, golden hour',
    ground: { base: 0x6ea63a, mid: 0x87c14a, peak: 0xa8d95e, cliff: 0xa8875c, sand: 0xd8c48a },
    foliage: {
      canopyA: 0x4e9130,
      canopyB: 0x6bb03f,
      canopyC: 0x89c655,
      trunk: 0x6b4a2f,
      grass: 0x7fbc45,
      flowerA: 0xf2d34a,
      flowerB: 0xe8657f,
    },
    rock: { base: 0x9a8468, accent: 0xb9a382 },
    sky: {
      zenith: 0x2e72c8,
      horizon: 0xa9d4f2,
      ground: 0x7d9a68,
      sunTint: 0xffe3ad,
      cloudLit: 0xfff6e6,
      cloudShadow: 0x9fb6cf,
    },
    sun: { color: 0xfff0cf, intensity: 3.4, elevation: 38, azimuth: 130 },
    ambient: { sky: 0xa9d4f2, ground: 0x5d7a3c, intensity: 1.15 },
    fog: { color: 0xa9d4f2, density: 0.0022 },
    water: { shallow: 0x6fd4d8, deep: 0x1d7fa8, foam: 0xeafcff },
    accent: 0x6be8ff,
    props: { tree: 4, bush: 3, rock: 2, flower: 4, ruin: 1, crystal: 1, mushroom: 0, totem: 1 },
    enemies: { gnorc: 4, thief: 1, brute: 1, flyer: 2, turret: 1 },
    audio: { scale: 'lydian', root: 'D', tempo: 104, warmth: 0.8 },
  },

  emberfall: {
    id: 'emberfall',
    name: 'Emberfall Woods',
    mood: 'autumn, low warm sun, drifting leaves',
    ground: { base: 0x8a6a34, mid: 0xa8823f, peak: 0xc59c4d, cliff: 0x8c6746, sand: 0xd2ae72 },
    foliage: {
      canopyA: 0xc4562a,
      canopyB: 0xe08b2c,
      canopyC: 0xf0b444,
      trunk: 0x4f3624,
      grass: 0x9a8a3c,
      flowerA: 0xf5c542,
      flowerB: 0xc23b32,
    },
    rock: { base: 0x8c7561, accent: 0xa89179 },
    sky: {
      zenith: 0x3a6fa8,
      horizon: 0xf2c98d,
      ground: 0x8a6a44,
      sunTint: 0xffcf8a,
      cloudLit: 0xffe8cc,
      cloudShadow: 0xb99a90,
    },
    sun: { color: 0xffcb8f, intensity: 3.1, elevation: 22, azimuth: 250 },
    ambient: { sky: 0xf2c98d, ground: 0x7a4f2c, intensity: 1.05 },
    fog: { color: 0xefc48c, density: 0.0031 },
    water: { shallow: 0x63b6b0, deep: 0x235f70, foam: 0xf0fbf8 },
    accent: 0xffb03a,
    props: { tree: 5, bush: 2, rock: 2, flower: 2, ruin: 2, crystal: 1, mushroom: 2, totem: 1 },
    enemies: { gnorc: 3, thief: 2, brute: 2, flyer: 2, turret: 1 },
    audio: { scale: 'dorian', root: 'A', tempo: 92, warmth: 0.9 },
  },

  duskmere: {
    id: 'duskmere',
    name: 'Duskmere Hollow',
    mood: 'twilight, fireflies, magenta rim light',
    ground: { base: 0x3d3a63, mid: 0x4e4a7c, peak: 0x655f96, cliff: 0x484063, sand: 0x7c6f9c },
    foliage: {
      canopyA: 0x2f4a6b,
      canopyB: 0x3d6285,
      canopyC: 0x53809c,
      trunk: 0x2c2540,
      grass: 0x3f5c72,
      flowerA: 0xc86ce0,
      flowerB: 0x62e0d0,
    },
    rock: { base: 0x4a4462, accent: 0x655d80 },
    sky: {
      zenith: 0x141a3d,
      horizon: 0x8e4a86,
      ground: 0x2a2440,
      sunTint: 0xffa8c8,
      cloudLit: 0xd7a0c8,
      cloudShadow: 0x453560,
    },
    sun: { color: 0xffb0cd, intensity: 1.9, elevation: 8, azimuth: 285 },
    ambient: { sky: 0x5a4a8c, ground: 0x241f3a, intensity: 1.3 },
    fog: { color: 0x59376b, density: 0.0042 },
    water: { shallow: 0x5b8fc4, deep: 0x1c2a5c, foam: 0xc8dcf5 },
    accent: 0xb46bff,
    props: { tree: 3, bush: 2, rock: 3, flower: 3, ruin: 3, crystal: 4, mushroom: 4, totem: 2 },
    enemies: { gnorc: 2, thief: 2, brute: 2, flyer: 4, turret: 2 },
    audio: { scale: 'aeolian', root: 'F', tempo: 78, warmth: 0.4 },
  },

  frostspire: {
    id: 'frostspire',
    name: 'Frostspire Reach',
    mood: 'cold clear alpine, blue shadows, sparkling snow',
    ground: { base: 0xd8e6f2, mid: 0xeaf3fb, peak: 0xffffff, cliff: 0x7f93ad, sand: 0xc3d4e4 },
    foliage: {
      canopyA: 0x2f5c50,
      canopyB: 0x3d7462,
      canopyC: 0x548c73,
      trunk: 0x40382f,
      grass: 0x8fb0a8,
      flowerA: 0xbfe6ff,
      flowerB: 0xe8f4ff,
    },
    rock: { base: 0x74879f, accent: 0x93a6bd },
    sky: {
      zenith: 0x1e5aa8,
      horizon: 0xcfe4f5,
      ground: 0xa8bdd2,
      sunTint: 0xeaf2ff,
      cloudLit: 0xffffff,
      cloudShadow: 0xa9bdd4,
    },
    sun: { color: 0xe6f0ff, intensity: 3.6, elevation: 30, azimuth: 60 },
    ambient: { sky: 0xcfe4f5, ground: 0x8296ae, intensity: 1.35 },
    fog: { color: 0xcfe4f5, density: 0.0036 },
    water: { shallow: 0x8fe3ea, deep: 0x1f6a94, foam: 0xffffff },
    accent: 0x5fd8ff,
    props: { tree: 3, bush: 1, rock: 4, flower: 1, ruin: 2, crystal: 4, mushroom: 0, totem: 2 },
    enemies: { gnorc: 3, thief: 1, brute: 3, flyer: 2, turret: 2 },
    audio: { scale: 'ionian', root: 'E', tempo: 88, warmth: 0.25 },
  },

  cinderpeak: {
    id: 'cinderpeak',
    name: 'Cinderpeak Forge',
    mood: 'volcanic, ash sky, lava bounce light',
    ground: { base: 0x33282c, mid: 0x453539, peak: 0x5a4348, cliff: 0x2a2024, sand: 0x6b5148 },
    foliage: {
      canopyA: 0x4a3a2c,
      canopyB: 0x5e4a34,
      canopyC: 0x75603f,
      trunk: 0x241b18,
      grass: 0x54452f,
      flowerA: 0xff7a2a,
      flowerB: 0xffc247,
    },
    rock: { base: 0x2e2428, accent: 0x4c3a3a },
    sky: {
      zenith: 0x2a1622,
      horizon: 0xc2542a,
      ground: 0x1c1216,
      sunTint: 0xffb45e,
      cloudLit: 0xe08a4a,
      cloudShadow: 0x4a2a2c,
    },
    sun: { color: 0xffa657, intensity: 2.4, elevation: 14, azimuth: 200 },
    ambient: { sky: 0xa8492a, ground: 0x3d1f18, intensity: 1.5 },
    fog: { color: 0x7a3524, density: 0.005 },
    water: { shallow: 0xff9a3c, deep: 0xc22f14, foam: 0xffd08a },
    accent: 0xff6a1e,
    props: { tree: 1, bush: 1, rock: 5, flower: 1, ruin: 3, crystal: 3, mushroom: 1, totem: 3 },
    enemies: { gnorc: 2, thief: 1, brute: 4, flyer: 3, turret: 3 },
    audio: { scale: 'phrygian', root: 'C', tempo: 116, warmth: 0.95 },
  },

  verdant: {
    id: 'verdant',
    name: 'Verdant Sanctum',
    mood: 'lush jungle, dappled light, jade water',
    ground: { base: 0x3f6b33, mid: 0x51873c, peak: 0x6ba24b, cliff: 0x7d7250, sand: 0xcfc088 },
    foliage: {
      canopyA: 0x1f5c38,
      canopyB: 0x2f7a45, canopyC: 0x45a05a,
      trunk: 0x5a432c,
      grass: 0x4f9440,
      flowerA: 0xff5fa2,
      flowerB: 0xffd447,
    },
    rock: { base: 0x6f7a5e, accent: 0x8b9578 },
    sky: {
      zenith: 0x1f78a8,
      horizon: 0xb8ead0,
      ground: 0x4f7a4a,
      sunTint: 0xf2ffd8,
      cloudLit: 0xf4fff2,
      cloudShadow: 0x8fb8ae,
    },
    sun: { color: 0xf6ffd6, intensity: 3.2, elevation: 55, azimuth: 100 },
    ambient: { sky: 0xb8ead0, ground: 0x2f5c30, intensity: 1.2 },
    fog: { color: 0xa8dfc6, density: 0.0034 },
    water: { shallow: 0x5fe0bd, deep: 0x0f6d70, foam: 0xe6fff6 },
    accent: 0x3affc0,
    props: { tree: 6, bush: 4, rock: 2, flower: 4, ruin: 3, crystal: 1, mushroom: 3, totem: 2 },
    enemies: { gnorc: 3, thief: 2, brute: 2, flyer: 3, turret: 1 },
    audio: { scale: 'mixolydian', root: 'G', tempo: 100, warmth: 0.7 },
  },

  arcanum: {
    id: 'arcanum',
    name: 'Arcanum Drift',
    mood: 'weightless magic void, floating runes, violet and cyan',
    ground: { base: 0x453277, mid: 0x57408f, peak: 0x6d55ad, cliff: 0x3a2a63, sand: 0x8b76c4 },
    foliage: {
      canopyA: 0x3f2f8c,
      canopyB: 0x5744b0,
      canopyC: 0x7a63d4,
      trunk: 0x2c2050,
      grass: 0x5b4aa0,
      flowerA: 0x5fe8ff,
      flowerB: 0xff6be0,
    },
    rock: { base: 0x3d2f66, accent: 0x5c4a8f },
    sky: {
      zenith: 0x0d0a2a,
      horizon: 0x6a3ec4,
      ground: 0x160f38,
      sunTint: 0xd0b0ff,
      cloudLit: 0xb08fff,
      cloudShadow: 0x2e1f5c,
    },
    sun: { color: 0xcbb0ff, intensity: 2.2, elevation: 45, azimuth: 320 },
    ambient: { sky: 0x6a4ac4, ground: 0x1e1442, intensity: 1.45 },
    fog: { color: 0x3d2277, density: 0.0038 },
    water: { shallow: 0x8f7cff, deep: 0x2a1f7a, foam: 0xdcd0ff },
    accent: 0x00e5ff,
    props: { tree: 2, bush: 1, rock: 3, flower: 2, ruin: 4, crystal: 5, mushroom: 2, totem: 4 },
    enemies: { gnorc: 1, thief: 2, brute: 2, flyer: 5, turret: 3 },
    audio: { scale: 'lydian', root: 'B', tempo: 84, warmth: 0.3 },
  },
};

export const BIOME_IDS = Object.keys(BIOMES);

export function getBiome(id) {
  return BIOMES[id] || BIOMES.sunhaven;
}

/**
 * Choose the biome set for one run. The first island is always a bright,
 * readable biome so the player's first thirty seconds are legible; later
 * islands are drawn without repeats until the pool is exhausted.
 */
export function pickBiomeSequence(rng, count) {
  const openers = ['sunhaven', 'verdant', 'emberfall'];
  const first = rng.pick(openers);
  const rest = rng.shuffle(BIOME_IDS.filter((b) => b !== first));
  const out = [first];
  let i = 0;
  while (out.length < count) {
    out.push(rest[i % rest.length]);
    i++;
  }
  return out;
}

/** Gem colours are global — they must read identically in every biome. */
export const GEM_TIERS = [
  { value: 1, color: 0xf24a5c, name: 'red', scale: 0.55 },
  { value: 2, color: 0x4ad2f2, name: 'blue', scale: 0.65 },
  { value: 5, color: 0x4af28a, name: 'green', scale: 0.75 },
  { value: 10, color: 0xf2c14a, name: 'gold', scale: 0.9 },
  { value: 25, color: 0xc76bff, name: 'violet', scale: 1.1 },
];
