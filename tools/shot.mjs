/**
 * Deterministic screenshot harness.
 *
 * Boots the game in headless Chromium at a fixed seed, lets it settle, then
 * freezes the sim and places the camera at a set of named poses so that shots
 * are directly comparable across iterations. This is the eye for the review
 * loop — if a change is supposed to look better, it has to show up here.
 *
 *   node tools/shot.mjs --seed=1234 --out=shots/base --poses=hero,wide,dragon
 *   node tools/shot.mjs --list-poses
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);

const POSES = {
  // Over-the-shoulder gameplay framing at the spawn point.
  hero: { kind: 'follow', dist: 8.5, height: 3.4, yaw: 0.6, pitch: -0.16 },
  // Low, wide, sun-facing — the "box art" shot.
  cinematic: { kind: 'follow', dist: 6.0, height: 1.5, yaw: 2.4, pitch: 0.06, fov: 48 },
  // Close on the dragon to judge the model and animation.
  dragon: { kind: 'follow', dist: 3.2, height: 1.5, yaw: 2.2, pitch: -0.05, fov: 40 },
  // Head-on portrait.
  portrait: { kind: 'follow', dist: 2.6, height: 1.3, yaw: 0.0, pitch: -0.02, fov: 38 },
  // Whole-realm establishing shot from above and to the side.
  wide: { kind: 'orbit-world', elevation: 0.34, azimuth: 0.9, zoom: 1.15, fov: 55 },
  // Same, tighter, showing island silhouettes against the sky.
  skyline: { kind: 'orbit-world', elevation: 0.08, azimuth: 2.1, zoom: 0.85, fov: 45 },
  // Looking down over an island edge into the void.
  edge: { kind: 'island-edge', index: 1, fov: 62 },
  // Mid-glide over a gap between two islands.
  glide: { kind: 'glide', fov: 76 },
  // Framed on the largest enemy encounter.
  enemy: { kind: 'poi', what: 'enemy', dist: 9, height: 4.2, fov: 55 },
  // The portal.
  portal: { kind: 'poi', what: 'portal', dist: 12, height: 5, fov: 58 },
  // Ground-level detail: props, terrain texture, shadow quality.
  detail: { kind: 'follow', dist: 4.5, height: 0.9, yaw: 1.2, pitch: 0.12, fov: 50 },
};

if (args['list-poses']) {
  console.log(Object.keys(POSES).join('\n'));
  process.exit(0);
}

const seed = Number(args.seed ?? 20260814);
const outDir = path.resolve(args.out ?? 'shots/latest');
const poseNames = String(args.poses ?? 'hero,dragon,wide,glide,detail')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 900);
const settle = Number(args.settle ?? 2.2);
const url = args.url ?? 'http://localhost:5173';
const quality = args.quality ?? 'high';

const unknown = poseNames.filter((p) => !POSES[p]);
if (unknown.length) {
  console.error(`Unknown pose(s): ${unknown.join(', ')}\nAvailable: ${Object.keys(POSES).join(', ')}`);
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

// Wait for generation to finish.
try {
  await page.waitForFunction(() => window.game && window.game.running === true, null, { timeout: 90000 });
} catch (err) {
  const shot = path.join(outDir, '_FAILED_boot.png');
  await page.screenshot({ path: shot, timeout: 15000 }).catch(() => {});
  console.error('Game never reached running=true. Console errors:\n' + consoleErrors.join('\n---\n'));
  console.error(`Wrote ${shot}`);
  await browser.close();
  process.exit(1);
}

const info = await page.evaluate(() => ({
  seed: window.game.seed,
  realm: window.game.ctx.graph.name,
  islands: window.game.ctx.graph.islands.length,
  biomes: [...new Set(window.game.ctx.graph.islands.map((i) => i.biome))],
  eggs: window.game.ctx.graph.eggTotal,
  enemies: window.game.ctx.enemies.list.length,
  gems: window.game.ctx.collectibles.gems.length,
  triangles: window.game.engine.renderer.info.render.triangles,
  drawCalls: window.game.engine.renderer.info.render.calls,
}));
console.log(JSON.stringify(info, null, 2));

// Let animations, lighting blends and particle systems reach a steady state.
await page.waitForTimeout(settle * 1000);

// Measure frame time over a short window while the sim is live.
const perf = await page.evaluate(async () => {
  const samples = [];
  let last = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    const tick = () => {
      const now = performance.now();
      samples.push(now - last);
      last = now;
      if (++n < 90) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  samples.sort((a, b) => a - b);
  return {
    medianMs: +samples[Math.floor(samples.length / 2)].toFixed(2),
    p95Ms: +samples[Math.floor(samples.length * 0.95)].toFixed(2),
    ...(window.game.engine.stats ?? {}),
  };
});
console.log('perf', JSON.stringify(perf));

/** Freeze the sim and place the camera. Runs inside the page. */
const applyPose = async (pose) => {
  await page.evaluate(
    ({ pose }) => {
      const g = window.game;
      const THREE = g.engine.camera.constructor.prototype.constructor;
      const ctx = g.ctx;
      const cam = g.engine.camera;
      const player = ctx.player;
      g.paused = true;

      const V = (x, y, z) => new cam.position.constructor(x, y, z);
      const look = V(0, 0, 0);
      let pos = V(0, 0, 0);

      if (pose.kind === 'follow') {
        const p = player.position;
        const yaw = player.yaw + Math.PI + (pose.yaw ?? 0);
        const cp = Math.cos(pose.pitch ?? 0);
        pos = V(
          p.x + Math.sin(yaw) * cp * pose.dist,
          p.y + pose.height,
          p.z + Math.cos(yaw) * cp * pose.dist
        );
        look.set(p.x, p.y + 1.0, p.z);
      } else if (pose.kind === 'orbit-world') {
        const b = ctx.graph.bounds;
        const c = V((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
        const r = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * (pose.zoom ?? 1);
        const el = pose.elevation ?? 0.3;
        const az = pose.azimuth ?? 0;
        pos = V(
          c.x + Math.sin(az) * Math.cos(el) * r,
          c.y + Math.sin(el) * r + 20,
          c.z + Math.cos(az) * Math.cos(el) * r
        );
        look.copy(c);
      } else if (pose.kind === 'island-edge') {
        const isl = ctx.terrain.islands[Math.min(pose.index ?? 1, ctx.terrain.islands.length - 1)];
        const a = 1.1;
        const r = isl.radius * 1.15;
        pos = V(isl.center.x + Math.cos(a) * r, isl.topY + 16, isl.center.z + Math.sin(a) * r);
        look.set(isl.center.x, isl.center.y - 10, isl.center.z);
      } else if (pose.kind === 'glide') {
        // Drop the player into a glide over the widest gap on the critical path.
        let best = null;
        for (const l of ctx.graph.links) if (!best || l.span > best.span) best = l;
        const mid = best
          ? V((best.from.x + best.to.x) / 2, (best.from.y + best.to.y) / 2 + 16, (best.from.z + best.to.z) / 2)
          : V(player.position.x, player.position.y + 18, player.position.z);
        player.position.copy(mid);
        player.state = 'glide';
        player.velocity.set(0, -3, 8);
        player.yaw = best ? Math.atan2(best.to.x - best.from.x, best.to.z - best.from.z) : 0;
        player.forward.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
        g.dragon.group.position.copy(mid);
        g.dragon.group.rotation.y = player.yaw;
        g.dragon.play('glide', { fade: 0 });
        const yaw = player.yaw + Math.PI + 0.5;
        pos = V(mid.x + Math.sin(yaw) * 11, mid.y + 3.6, mid.z + Math.cos(yaw) * 11);
        look.set(mid.x, mid.y + 0.5, mid.z);
      } else if (pose.kind === 'poi') {
        let p;
        if (pose.what === 'portal') p = ctx.graph.portal.pos;
        else {
          const alive = ctx.enemies.list.filter((e) => e.alive);
          p = alive.length ? alive[0].position : ctx.graph.spawn;
        }
        const a = 0.8;
        pos = V(p.x + Math.sin(a) * pose.dist, p.y + pose.height, p.z + Math.cos(a) * pose.dist);
        look.set(p.x, p.y + 1.2, p.z);
      }

      cam.position.copy(pos);
      if (pose.fov) {
        cam.fov = pose.fov;
        cam.updateProjectionMatrix();
      }
      cam.lookAt(look);
      cam.updateMatrixWorld(true);
      g.engine.focusShadows(player.position, 60);
    },
    { pose }
  );

  // Render a few frames so post-processing history (SMAA, bloom) settles.
  //
  // The sim is paused, so camera-following subsystems (sky dome, cloud sea,
  // horizon rings, ambient FX) would otherwise stay parked wherever the player
  // left them and the shot would show the back of the skybox. Tick the world
  // and FX explicitly against the posed camera before each render.
  await page.evaluate(async () => {
    const g = window.game;
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      try {
        g.world?.update(1 / 60, g.ctx);
        g.fx?.update(1 / 60, g.ctx);
      } catch (err) {
        console.error('pose tick failed', err);
      }
      g.engine.render(1 / 60);
    }
  });
  await page.waitForTimeout(120);
};

/**
 * Read pixels straight off the WebGL canvas rather than going through
 * page.screenshot. The compositor path stalls indefinitely under SwiftShader,
 * and this also guarantees the captured frame is exactly the one we posed.
 */
const capture = async () => {
  const dataUrl = await page.evaluate(() => {
    window.game.engine.render(1 / 60);
    return window.game.canvas.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
};

const written = [];
for (const name of poseNames) {
  await applyPose(POSES[name]);
  const file = path.join(outDir, `${name}.png`);
  await writeFile(file, await capture());
  written.push(file);
  console.log(`shot: ${file}`);
  // Unpause briefly so the next pose starts from a live sim.
  await page.evaluate(() => {
    window.game.paused = false;
    window.game._lastT = performance.now();
  });
  await page.waitForTimeout(160);
}

await writeFile(
  path.join(outDir, 'meta.json'),
  JSON.stringify({ seed, url: target, info, perf, poses: poseNames, consoleErrors }, null, 2)
);

await browser.close();

if (consoleErrors.length) {
  console.error(`\n${consoleErrors.length} console error(s):`);
  for (const e of consoleErrors.slice(0, 12)) console.error(' - ' + e);
  process.exitCode = 3;
} else {
  console.log(`\nOK — ${written.length} shots in ${outDir}`);
}
