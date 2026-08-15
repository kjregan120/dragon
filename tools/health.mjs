/**
 * Integration health check across many seeds.
 *
 * Screenshots tell you whether the game is pretty. This tells you whether it is
 * playable — which, for a procedural level generator, is the thing most likely
 * to break silently. A seed that generates an uncrossable gap ships a game the
 * player literally cannot finish, and no still image would ever show it.
 *
 *   node tools/health.mjs                 # 8 seeds
 *   node tools/health.mjs --seeds=1,2,3
 *   node tools/health.mjs --count=25 --quiet
 */
import { chromium } from 'playwright';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);

const url = args.url ?? 'http://localhost:5173';
const count = Number(args.count ?? 8);
const seeds = args.seeds
  ? String(args.seeds).split(',').map(Number)
  : Array.from({ length: count }, (_, i) => 1000 + i * 7919);

// Must match src/play/Controller.js.
const PHYS = { GLIDE_SPEED: 10.5, GLIDE_FALL: 3.1, JUMP_VELOCITY: 10.2, GRAVITY: 26 };

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

const results = [];
let hardFailures = 0;

for (const seed of seeds) {
  const consoleErrors = [];
  const onConsole = (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  };
  const onPageError = (e) => consoleErrors.push(`pageerror: ${e.message}`);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);

  const row = { seed, ok: true, problems: [] };
  try {
    await page.goto(`${url}/?seed=${seed}&quality=high`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.game?.running === true, null, { timeout: 90000 });
    await page.waitForTimeout(1200);

    const probe = await page.evaluate((PHYS) => {
      const g = window.game;
      const ctx = g.ctx;
      const world = ctx.world;
      const graph = ctx.graph;
      const problems = [];

      // --- spawn is on solid, gentle ground ---
      const sg = world.sampleGround(graph.spawn.x, graph.spawn.z);
      if (!sg) problems.push('spawn is over the void');
      else if (sg.slope > 0.6) problems.push(`spawn slope ${sg.slope.toFixed(2)} rad is too steep`);

      // --- spawn is not underwater ---
      const surf = world.water?.surfaceAt?.(graph.spawn.x, graph.spawn.z);
      if (surf != null && sg && surf > sg.y + 0.4) problems.push('spawn is submerged');

      // --- every mission site sits on real ground ---
      for (let i = 0; i < graph.eggSites.length; i++) {
        const s = graph.eggSites[i];
        const gg = world.sampleGround(s.pos.x, s.pos.z);
        if (!gg) problems.push(`egg ${i} is over the void`);
        else if (Math.abs(gg.y - s.pos.y) > 1.5) problems.push(`egg ${i} floats ${(s.pos.y - gg.y).toFixed(1)}m off the ground`);
      }
      const pg = world.sampleGround(graph.portal.pos.x, graph.portal.pos.z);
      if (!pg) problems.push('portal is over the void');

      // --- enemies are standing on their islands, not in the air ---
      let floatingEnemies = 0;
      for (const e of ctx.enemies.list) {
        const eg = world.sampleGround(e.position.x, e.position.z);
        if (!eg) floatingEnemies++;
        else if (e.position.y - eg.y > 4 && e.kind !== 'flyer') floatingEnemies++;
      }
      if (floatingEnemies > 0) problems.push(`${floatingEnemies}/${ctx.enemies.list.length} enemies not grounded`);

      // --- collectibles reachable ---
      let floatingGems = 0;
      for (const gem of ctx.collectibles.gems) {
        const gp = gem.pos ?? gem.mesh?.position;
        if (!gp) continue;
        const gg = world.sampleGround(gp.x, gp.z);
        if (!gg) floatingGems++;
        else if (gp.y - gg.y > 6) floatingGems++;
      }
      if (floatingGems > 0) problems.push(`${floatingGems}/${ctx.collectibles.gems.length} gems unreachable`);

      // --- every crossing is actually crossable ---
      // Either a walkable surface spans it, an updraft lifts you, or the height
      // difference gives you enough glide range to clear the span.
      const uncrossable = [];
      for (const link of graph.links) {
        const span = link.span;
        const a = world.sampleGround(link.from.x, link.from.z);
        const b = world.sampleGround(link.to.x, link.to.z);
        if (!a || !b) { uncrossable.push(`${link.a}->${link.b}: endpoint over void`); continue; }

        // Walk the span; if ground/platform is continuous we're fine.
        let continuous = true;
        const STEPS = Math.max(8, Math.ceil(span / 2));
        for (let i = 1; i < STEPS; i++) {
          const t = i / STEPS;
          const x = link.from.x + (link.to.x - link.from.x) * t;
          const z = link.from.z + (link.to.z - link.from.z) * t;
          if (!world.sampleGround(x, z)) { continuous = false; break; }
        }
        if (continuous) continue;

        const hasUpdraft = world.updrafts.some(
          (u) => Math.hypot(u.x - link.from.x, u.z - link.from.z) < u.r + 6 ||
                 Math.hypot(u.x - link.to.x, u.z - link.to.z) < u.r + 6
        );
        if (hasUpdraft) continue;

        // Glide budget: jump apex plus the drop to the far side.
        const apex = (PHYS.JUMP_VELOCITY * PHYS.JUMP_VELOCITY) / (2 * PHYS.GRAVITY);
        const drop = a.y + apex - b.y;
        const reach = Math.max(0, drop) * (PHYS.GLIDE_SPEED / PHYS.GLIDE_FALL);
        if (reach < span) {
          uncrossable.push(`${link.a}->${link.b} (${link.type}): span ${span.toFixed(0)}m, glide reach ${reach.toFixed(0)}m`);
        }
      }
      if (uncrossable.length) problems.push(`uncrossable: ${uncrossable.join('; ')}`);

      return {
        problems,
        realm: graph.name,
        islands: graph.islands.length,
        biomes: [...new Set(graph.islands.map((i) => i.biome))].length,
        eggs: graph.eggTotal,
        enemies: ctx.enemies.list.length,
        gems: ctx.collectibles.gems.length,
        links: graph.links.map((l) => l.type),
      };
    }, PHYS);

    Object.assign(row, probe);
    row.problems = probe.problems;

    // --- simulate a short run and check nothing explodes ---
    const sim = await page.evaluate(async () => {
      const g = window.game;
      const p = g.ctx.player;
      const start = p.position.clone();
      // Hold forward for 2.5s of SIMULATED time. Wall-clock would be wrong:
      // software rendering runs at a few fps here and the loop clamps dt, so a
      // perfectly healthy build would appear frozen.
      const simStart = g.time;
      const wallStart = performance.now();
      g.ctx.input.held.add('up');
      while (g.time - simStart < 2.5 && performance.now() - wallStart < 45000) {
        await new Promise((r) => setTimeout(r, 50));
      }
      g.ctx.input.held.delete('up');
      await new Promise((r) => setTimeout(r, 300));
      return {
        simSeconds: +(g.time - simStart).toFixed(2),
        moved: p.position.distanceTo(start),
        nan: !Number.isFinite(p.position.x) || !Number.isFinite(p.position.y) || !Number.isFinite(p.position.z),
        y: p.position.y,
        killPlane: g.ctx.graph.killPlaneY,
        state: p.state,
        camInsideTerrain: (() => {
          const c = g.engine.camera.position;
          const gr = g.ctx.world.sampleGround(c.x, c.z);
          return gr ? c.y < gr.y - 0.5 : false;
        })(),
      };
    });
    row.sim = sim;
    if (sim.nan) row.problems.push('player position became NaN');
    if (sim.simSeconds < 1.5) {
      row.problems.push(`sim only advanced ${sim.simSeconds}s — host too slow to judge movement`);
    } else if (sim.moved / sim.simSeconds < 2.0) {
      row.problems.push(
        `player barely moved (${(sim.moved / sim.simSeconds).toFixed(2)} m/s over ${sim.simSeconds}s sim) holding forward`
      );
    }
    if (sim.y < sim.killPlane) row.problems.push('player fell out of the world while walking forward');
    if (sim.camInsideTerrain) row.problems.push('camera ended up inside terrain');

    row.perf = await page.evaluate(() => window.game.engine.stats ?? {});
  } catch (err) {
    row.ok = false;
    row.problems.push(`EXCEPTION: ${err.message.split('\n')[0]}`);
  }

  page.off('console', onConsole);
  page.off('pageerror', onPageError);
  row.consoleErrors = consoleErrors.slice(0, 6);
  if (consoleErrors.length) row.problems.push(`${consoleErrors.length} console error(s)`);
  row.ok = row.problems.length === 0;
  if (!row.ok) hardFailures++;
  results.push(row);

  const tag = row.ok ? 'PASS' : 'FAIL';
  console.log(`[${tag}] seed ${seed} — ${row.realm ?? '?'} · ${row.islands ?? '?'} islands · ${row.eggs ?? '?'} eggs · ${row.enemies ?? '?'} enemies · ${row.perf?.drawCalls ?? '?'} calls · ${row.perf?.triangles ?? '?'} tris`);
  for (const p of row.problems) console.log(`        ! ${p}`);
  for (const e of row.consoleErrors) console.log(`        > ${e.slice(0, 160)}`);
}

// ---------------------------------------------------------------- restarts --
// Every restart throws away an entire realm and builds a new one. If any module
// forgets to dispose its GPU resources, geometry/texture counts ratchet up and
// a long session eventually dies. Cheap to check, painful to discover later.
if (!args['no-restart']) {
  const N = Number(args.restarts ?? 4);
  console.log(`\nRestart leak check (${N} realms)…`);
  const leakErrors = [];
  page.on('pageerror', (e) => leakErrors.push(e.message));
  await page.goto(`${url}/?seed=4242&quality=high`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.game?.running === true, null, { timeout: 90000 });

  const samples = [];
  for (let i = 0; i < N; i++) {
    const s = await page.evaluate(async (idx) => {
      await window.game.startRun(90000 + idx * 1237);
      await new Promise((r) => setTimeout(r, 600));
      const m = window.game.engine.renderer.info.memory;
      return {
        realm: window.game.ctx.graph.name,
        geometries: m.geometries,
        textures: m.textures,
        programs: window.game.engine.renderer.info.programs?.length ?? 0,
      };
    }, i);
    samples.push(s);
    console.log(`  run ${i + 1}: ${s.realm} — geo ${s.geometries}, tex ${s.textures}, prog ${s.programs}`);
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  const geoGrowth = last.geometries - first.geometries;
  const texGrowth = last.textures - first.textures;
  // Some drift is normal (different realms have different content); runaway is not.
  if (geoGrowth > first.geometries * 0.6 + 40) {
    console.log(`  ! geometry leak: ${first.geometries} -> ${last.geometries}`);
    hardFailures++;
  }
  if (texGrowth > first.textures * 0.6 + 20) {
    console.log(`  ! texture leak: ${first.textures} -> ${last.textures}`);
    hardFailures++;
  }
  const uniqueRealms = new Set(samples.map((s) => s.realm)).size;
  if (uniqueRealms < 2) {
    console.log(`  ! restarts are not regenerating the world (${uniqueRealms} unique realm names)`);
    hardFailures++;
  }
  if (leakErrors.length) {
    console.log(`  ! ${leakErrors.length} error(s) during restart: ${leakErrors[0]?.slice(0, 160)}`);
    hardFailures++;
  }
  if (!hardFailures) console.log('  restarts clean');
}

await browser.close();

console.log(`\n${results.length - Math.min(hardFailures, results.length)}/${results.length} seeds healthy${hardFailures ? ` · ${hardFailures} total failure(s)` : ''}`);
if (hardFailures) process.exitCode = 1;
