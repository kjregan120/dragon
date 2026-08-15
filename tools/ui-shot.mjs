/**
 * HUD capture. The WebGL screenshot path in shot.mjs reads the canvas directly,
 * which by definition cannot see the DOM overlay — so the interface needs its
 * own harness that goes through the compositor.
 *
 *   node tools/ui-shot.mjs --out=shots/ui --screens=live,pause,win
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);
const url = args.url ?? 'http://localhost:5173';
const seed = Number(args.seed ?? 1234);
const outDir = path.resolve(args.out ?? 'shots/ui');
const screens = String(args.screens ?? 'live,pause,win').split(',');
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 900);

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(`${url}/?seed=${seed}&quality=low`, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.game?.running === true, null, { timeout: 90000 });
await page.waitForTimeout(1500);

// Stop the render loop AND take the WebGL canvas out of the compositing tree.
// Chromium's screenshot path stalls indefinitely while a live GL surface is
// present under SwiftShader; the HUD is pure DOM, so hiding the canvas costs
// nothing and makes capture reliable. A flat backdrop stands in for the scene
// so contrast and legibility are still judgeable.
await page.evaluate(() => {
  const g = window.game;
  g.paused = true;
  if (g._raf) cancelAnimationFrame(g._raf);
  g._raf = null;
  const c = document.getElementById('game');
  if (c) c.style.display = 'none';
  document.body.style.background =
    'linear-gradient(160deg, #5fa8dd 0%, #86c96a 55%, #3f6b33 100%)';
});
await page.waitForTimeout(400);

const shoot = async (name) => {
  const f = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: f, timeout: 60000, animations: 'disabled' });
  console.log('shot:', f);
};

for (const s of screens) {
  if (s === 'live') {
    await page.evaluate(() => {
      const g = window.game;
      g.hud.showScreen('none');
      g.hud.setEggs(2, g.ctx.graph.eggTotal);
      g.hud.setHealth(3, 4);
      g.hud.setLives(2);
      g.hud._gemsShown = 428;
      g.hud.q('[data-gems]').textContent = '428';
      g.hud.setObjective(`${g.ctx.graph.name} — 2/${g.ctx.graph.eggTotal} dragon eggs`);
      g.hud.toast('Sunhaven Fields', 'crest');
      g.hud.toast('Dragon egg recovered', 'egg');
      // Draw the compass against live egg positions.
      g.hud.compass(
        g.ctx.collectibles.eggs
          .filter((e) => !e.taken)
          .slice(0, 4)
          .map((e) => ({ position: e.holder.position, color: e.locked ? '#c76bff' : '#f2c14a' }))
      );
    });
  } else if (s === 'pause') {
    await page.evaluate(() => {
      window.game.hud.showScreen('pause', { title: 'Paused', sub: 'Catch your breath.' });
    });
  } else if (s === 'win') {
    await page.evaluate(() => {
      window.game.hud.showScreen('win', {
        eyebrow: 'Realm restored',
        title: window.game.ctx.graph.name,
        sub: 'Every egg recovered. The portal takes you onward.',
        stats: { eggs: 6, gems: 1284, time: 271 },
      });
    });
  } else if (s === 'loading') {
    await page.evaluate(() => {
      window.game.hud.showScreen('loading', { title: window.game.ctx.graph.name });
      window.game.hud.setLoadingProgress(0.62, 'Growing the wilds');
    });
  }
  await page.waitForTimeout(700);
  await shoot(s);
}

await browser.close();
if (errors.length) {
  console.error('\nerrors:');
  for (const e of errors.slice(0, 8)) console.error(' - ' + e.slice(0, 240));
  process.exitCode = 1;
}
