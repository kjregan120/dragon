/**
 * VFX screenshot harness.
 *
 * tools/shot.mjs poses a *world*; nothing it does makes a particle appear. This
 * drives the FX layer directly instead: it pauses the sim, sets up a scenario
 * (fire the breath, land hard, kill an enemy, force a biome's ambient motes),
 * then hand-steps `fx.update()` a fixed number of times so the captured frame
 * is exactly N milliseconds into the effect and byte-identical between runs.
 *
 *   node tools/fx-shot.mjs --seed=1234 --out=shots/fx/i1
 *   node tools/fx-shot.mjs --scenes=flame,flame-long --width=1600 --height=900
 *   node tools/fx-shot.mjs --list
 *
 * Writes one PNG per scene plus `_sheet.png`, a labelled contact sheet of all
 * of them, which is the fastest way to judge the whole layer at once.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);

/**
 * A scene is: an init snippet, an optional per-substep snippet, how many
 * 1/60 s steps of `fx.update` to run, and where to put the camera.
 * All snippets run in the page with (g, ctx, p) in scope.
 */
const SCENES = {
  flame: {
    desc: 'breath — 0.55s in',
    init: `ctx.events.emit('player:flame', { on: true, origin: __mouth(), dir: p.forward.clone() });`,
    steps: 33,
    cam: { at: 'p.position', dist: 5.0, height: 1.5, yaw: 2.0, pitch: -0.02, fov: 52 },
  },
  'flame-long': {
    desc: 'breath — 1.6s, smoke built up',
    init: `ctx.events.emit('player:flame', { on: true, origin: __mouth(), dir: p.forward.clone() });`,
    steps: 96,
    cam: { at: 'p.position', dist: 7.5, height: 2.4, yaw: 2.3, pitch: -0.10, fov: 58 },
  },
  'flame-front': {
    desc: 'breath — down the barrel',
    init: `ctx.events.emit('player:flame', { on: true, origin: __mouth(), dir: p.forward.clone() });`,
    steps: 45,
    cam: { at: 'p.position', dist: 6.5, height: 1.1, yaw: 3.14, pitch: 0.02, fov: 46 },
  },
  land: {
    desc: 'hard landing dust',
    init: `ctx.events.emit('player:land', { position: p.position.clone(), speed: 24, biome: p.biome });`,
    steps: 16,
    cam: { at: 'p.position', dist: 5.5, height: 1.2, yaw: 1.6, pitch: 0.05, fov: 55 },
  },
  charge: {
    desc: 'charge scuff + speed lines',
    init: `
      p.state = 'charge';
      ctx.events.emit('player:charge', { on: true });
      p.velocity.set(p.forward.x * 15, 0, p.forward.z * 15);
    `,
    step: `
      p.position.addScaledVector(p.velocity, dt);
      const gr = ctx.world.sampleGround(p.position.x, p.position.z);
      if (gr) p.position.y = gr.y;
      g.dragon.group.position.copy(p.position);
    `,
    steps: 40,
    cam: { at: 'p.position', dist: 6.5, height: 1.6, yaw: 2.1, pitch: -0.02, fov: 60 },
  },
  glide: {
    desc: 'wingtip vortices',
    init: `
      p.position.y += 14;
      p.state = 'glide';
      ctx.events.emit('player:glide', { on: true });
      p.velocity.set(p.forward.x * 13, -2.2, p.forward.z * 13);
    `,
    step: `
      p.position.addScaledVector(p.velocity, dt);
      g.dragon.group.position.copy(p.position);
    `,
    steps: 55,
    cam: { at: 'p.position', dist: 8.0, height: 1.6, yaw: 2.4, pitch: -0.03, fov: 62 },
  },
  gem: {
    desc: 'gem pickup burst',
    init: `
      for (let i = 0; i < 3; i++) {
        const q = p.position.clone().add(new p.position.constructor((i-1)*1.6, 0.8, 0));
        ctx.events.emit('gem:collect', { value: 1, position: q, tier: i * 2 });
      }
    `,
    steps: 14,
    cam: { at: 'p.position', dist: 4.6, height: 1.5, yaw: 1.9, pitch: -0.06, fov: 50 },
  },
  egg: {
    desc: 'dragon egg pickup',
    init: `ctx.events.emit('egg:collect', { index: 0, position: p.position.clone().setY(p.position.y + 0.9) });`,
    steps: 26,
    cam: { at: 'p.position', dist: 5.4, height: 1.8, yaw: 1.9, pitch: -0.06, fov: 52 },
  },
  death: {
    desc: 'enemy death poof',
    init: `
      const e = ctx.enemies.list.find(x => x.alive) || { position: p.position.clone().setY(p.position.y+0.6) };
      g.__t = e.position.clone();
      ctx.events.emit('enemy:die', { enemy: e, kind: 'gnorc', position: e.position.clone() });
    `,
    steps: 22,
    cam: { at: 'g.__t', dist: 5.2, height: 1.8, yaw: 1.4, pitch: -0.08, fov: 52 },
  },
  hit: {
    desc: 'enemy hit sparks',
    init: `
      const e = ctx.enemies.list.find(x => x.alive) || { position: p.position.clone().setY(p.position.y+0.6) };
      g.__t = e.position.clone();
      ctx.events.emit('enemy:hit', { enemy: e, kind: 'flame', position: e.position.clone() });
    `,
    steps: 8,
    cam: { at: 'g.__t', dist: 3.6, height: 1.4, yaw: 1.4, pitch: -0.05, fov: 46 },
  },
  hurt: {
    desc: 'player hurt flash',
    init: `ctx.events.emit('player:hurt', { position: p.position.clone().setY(p.position.y + 0.8) });`,
    steps: 7,
    cam: { at: 'p.position', dist: 5.0, height: 1.6, yaw: 1.9, pitch: -0.05, fov: 55 },
  },
  respawn: {
    desc: 'respawn implosion',
    init: `ctx.events.emit('player:respawn', { position: p.position.clone() });`,
    steps: 26,
    cam: { at: 'p.position', dist: 7.0, height: 2.4, yaw: 1.9, pitch: -0.12, fov: 58 },
  },
  trail: {
    desc: 'comet trail on a moving object',
    init: `
      g.__tr = new (g.dragon.group.constructor)();
      g.__tr.position.copy(p.position).add(new p.position.constructor(-8, 2.5, 0));
      ctx.engine.scene.add(g.__tr);
      g.__t = p.position.clone().add(new p.position.constructor(0, 2.5, 0));
      ctx.fx.trail(g.__tr, ctx.fx._biome().accent, true);
    `,
    step: `g.__tr.position.x += 16 * dt; g.__tr.updateMatrixWorld(true);`,
    steps: 60,
    cam: { at: 'g.__t', dist: 11, height: 2.0, yaw: 1.57, pitch: -0.02, fov: 60 },
  },
  updraft: {
    desc: 'updraft column',
    init: `
      const u = ctx.world.updrafts && ctx.world.updrafts[0];
      if (u) g.__t = new p.position.constructor(u.x, (u.baseY + u.topY) * 0.5, u.z);
      else { ctx.fx.updraft(p.position.clone(), 3, 22); g.__t = p.position.clone().setY(p.position.y + 10); }
    `,
    steps: 150,
    cam: { at: 'g.__t', dist: 22, height: 2, yaw: 1.0, pitch: 0.0, fov: 60 },
  },
};

// Ambient mote scenes, one per biome, all built from the same template.
for (const id of ['verdant', 'cinderpeak', 'frostspire', 'duskmere', 'arcanum', 'emberfall', 'sunhaven']) {
  SCENES['amb-' + id] = {
    desc: `ambient motes — ${id}`,
    biome: id,
    steps: 620,
    ambient: true,
    cam: { at: 'p.position', dist: 7, height: 2.0, yaw: 1.9, pitch: -0.04, fov: 62 },
  };
}

if (args.list) {
  for (const [k, v] of Object.entries(SCENES)) console.log(`${k.padEnd(16)} ${v.desc}`);
  process.exit(0);
}

const seed = Number(args.seed ?? 1234);
const outDir = path.resolve(args.out ?? 'shots/fx/latest');
const width = Number(args.width ?? 1280);
const height = Number(args.height ?? 720);
const url = args.url ?? 'http://localhost:5173';
const quality = args.quality ?? 'high';
const sceneNames = String(args.scenes ?? Object.keys(SCENES).join(','))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const unknown = sceneNames.filter((s) => !SCENES[s]);
if (unknown.length) {
  console.error(`Unknown scene(s): ${unknown.join(', ')}`);
  process.exit(2);
}

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--disable-frame-rate-limit',
    '--hide-scrollbars',
  ],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });

const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}\n${e.stack ?? ''}`));

const target = `${url}/?seed=${seed}&quality=${quality}&capture=1`;
console.log(`> ${target}`);
await page.goto(target, { waitUntil: 'load', timeout: 60000 });

try {
  await page.waitForFunction(() => window.game && window.game.running === true, null, { timeout: 90000 });
} catch {
  await page.screenshot({ path: path.join(outDir, '_FAILED_boot.png') }).catch(() => {});
  console.error('Game never booted. Console:\n' + consoleErrors.join('\n---\n'));
  await browser.close();
  process.exit(1);
}

await page.waitForTimeout(1400);

// Measure with the sim live and the breath going, which is the worst case.
const perf = await page.evaluate(async () => {
  const ctx = window.game.ctx;
  ctx.events.emit('player:flame', { on: true, origin: ctx.player.position.clone(), dir: ctx.player.forward.clone() });
  const samples = [];
  let last = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const tick = () => {
      const now = performance.now();
      samples.push(now - last);
      last = now;
      if (++n < 110) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  ctx.fx._flame.on = false;
  samples.sort((a, b) => a - b);
  return {
    medianMs: +samples[Math.floor(samples.length / 2)].toFixed(2),
    p95Ms: +samples[Math.floor(samples.length * 0.95)].toFixed(2),
    drawCalls: window.game.engine.stats?.drawCalls,
    triangles: window.game.engine.stats?.triangles,
    fx: window.game.ctx.fx.stats,
  };
});
console.log('perf(with flame active)', JSON.stringify(perf));

/** Reset the world between scenes so effects never bleed into each other. */
const resetScene = async () => {
  await page.evaluate(() => {
    const g = window.game;
    const ctx = g.ctx;
    g.paused = true;
    ctx.fx._flame.on = false;
    ctx.fx._charge.on = false;
    ctx.fx._glide.on = false;
    ctx.fx._trails.length = 0;
    ctx.fx.shake.amount = 0;
    ctx.fx.shake.time = 0;
    if (g.__tr) { ctx.engine.scene.remove(g.__tr); g.__tr = null; }
    // Age every live particle out by jumping the pool clock well past any life.
    ctx.fx.time += 60;
    ctx.fx.addPool.flush(ctx.fx.time, ctx.engine.scene.fog.color, ctx.engine.scene.fog.density);
    ctx.fx.alphaPool.flush(ctx.fx.time, ctx.engine.scene.fog.color, ctx.engine.scene.fog.density);
    // Put the player back on his feet at spawn.
    ctx.controller.respawn(ctx.graph.spawn);
    ctx.player.velocity.set(0, 0, 0);
    ctx.player.state = 'ground';
    g.dragon.group.position.copy(ctx.player.position);
  });
};

const runScene = async (name) => {
  const s = SCENES[name];
  await resetScene();

  if (s.biome) {
    await page.evaluate(async (id) => {
      const M = await import('/src/world/Biomes.js');
      const b = M.BIOMES[id];
      window.game.ctx.player.biome = b;
      window.game.engine.applyBiomeLighting(b, true);
      window.game.ctx.world.sky?.setBiome?.(b, true);
      window.game.ctx.fx.ambient.setBiome(b);
      window.game.ctx.fx.ambient._fade = 1;
    }, s.biome);
  }

  await page.evaluate(
    ({ init, step, steps, cam, ambient }) => {
      const g = window.game;
      const ctx = g.ctx;
      const p = ctx.player;
      const V = p.position.constructor;
      g.paused = true;

      // Flame origin helper, since the mouth lives on the dragon rig.
      window.__mouth = () => {
        const o = new V();
        if (ctx.dragon?.mouthWorldPosition) ctx.dragon.mouthWorldPosition(o);
        else o.copy(p.position).addScaledVector(p.forward, 0.9).setY(p.position.y + 0.9);
        return o;
      };

      if (init) new Function('g', 'ctx', 'p', init)(g, ctx, p);

      // Camera first: ambient motes spawn relative to it.
      const at = new Function('g', 'ctx', 'p', 'return (' + cam.at + ');')(g, ctx, p);
      const camera = ctx.engine.camera;
      const yaw = p.yaw + Math.PI + (cam.yaw ?? 0);
      const cp = Math.cos(cam.pitch ?? 0);
      camera.position.set(
        at.x + Math.sin(yaw) * cp * cam.dist,
        at.y + cam.height,
        at.z + Math.cos(yaw) * cp * cam.dist
      );
      camera.fov = cam.fov ?? 58;
      camera.updateProjectionMatrix();
      camera.lookAt(at.x, at.y + 0.9, at.z);
      camera.updateMatrixWorld(true);

      // For ambient scenes the field has to fill the whole slab before it
      // looks like weather, so step long and cheap with no other systems.
      const dt = ambient ? 1 / 30 : 1 / 60;
      const fStep = step ? new Function('g', 'ctx', 'p', 'i', 'dt', step) : null;
      for (let i = 0; i < steps; i++) {
        if (fStep) fStep(g, ctx, p, i, dt);
        ctx.fx.update(dt, ctx);
      }
      ctx.engine.focusShadows(p.position, 60);
    },
    { init: s.init ?? '', step: s.step ?? '', steps: s.steps, cam: s.cam, ambient: !!s.ambient }
  );

  const dataUrl = await page.evaluate(() => {
    window.game.engine.render(1 / 60);
    window.game.engine.render(1 / 60);
    return window.game.canvas.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
};

// Build a labelled contact sheet inside the page as we go — reading one grid
// is far faster than opening twenty PNGs.
await page.evaluate(
  ({ n, w, h }) => {
    const cols = Math.min(4, n);
    const rows = Math.ceil(n / cols);
    const cw = 520;
    const ch = Math.round((cw * h) / w);
    const c = document.createElement('canvas');
    c.width = cols * cw;
    c.height = rows * (ch + 22);
    const x = c.getContext('2d');
    x.fillStyle = '#101418';
    x.fillRect(0, 0, c.width, c.height);
    window.__sheet = { c, x, cols, cw, ch, i: 0 };
  },
  { n: sceneNames.length, w: width, h: height }
);

const written = [];
for (const name of sceneNames) {
  const png = await runScene(name);
  const file = path.join(outDir, `${name}.png`);
  await writeFile(file, png);
  written.push(file);
  await page.evaluate((label) => {
    const s = window.__sheet;
    const col = s.i % s.cols;
    const row = (s.i / s.cols) | 0;
    const ox = col * s.cw;
    const oy = row * (s.ch + 22);
    s.x.drawImage(window.game.canvas, ox, oy + 22, s.cw, s.ch);
    s.x.fillStyle = '#0b0e11';
    s.x.fillRect(ox, oy, s.cw, 22);
    s.x.fillStyle = '#e8eef5';
    s.x.font = '600 14px system-ui, sans-serif';
    s.x.fillText(label, ox + 8, oy + 16);
    s.i++;
  }, `${name} — ${SCENES[name].desc}`);
  console.log(`shot: ${file}`);
}

const sheet = await page.evaluate(() => window.__sheet.c.toDataURL('image/png'));
const sheetFile = path.join(outDir, '_sheet.png');
await writeFile(sheetFile, Buffer.from(sheet.slice(sheet.indexOf(',') + 1), 'base64'));
console.log(`sheet: ${sheetFile}`);

await writeFile(
  path.join(outDir, 'meta.json'),
  JSON.stringify({ seed, url: target, perf, scenes: sceneNames, consoleErrors }, null, 2)
);

await browser.close();

if (consoleErrors.length) {
  console.error(`\n${consoleErrors.length} console error(s):`);
  for (const e of consoleErrors.slice(0, 12)) console.error(' - ' + e);
  process.exitCode = 3;
} else {
  console.log(`\nOK — ${written.length} scenes in ${outDir}`);
}
