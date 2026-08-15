/**
 * Directional regression test for the control scheme.
 *
 * Movement is camera-relative, which means a single sign error silently swaps
 * A and D — the kind of bug that is obvious the moment you hold a key and
 * invisible in every screenshot. This asserts each key moves the player the way
 * the player expects, measured against the camera basis at the moment of input.
 *
 *   node tools/controls.mjs
 */
import { chromium } from 'playwright';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);
const url = args.url ?? 'http://localhost:5173';
const seed = Number(args.seed ?? 1234);

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${url}/?seed=${seed}&quality=low`, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.game?.running === true, null, { timeout: 90000 });
await page.waitForTimeout(1000);

/**
 * Hold one action and report displacement in the camera's basis, normalised to
 * metres per second of SIMULATED time.
 *
 * Measuring against the wall clock is wrong here: under software rendering the
 * page runs at a few frames per second, and the loop clamps dt, so the sim
 * advances far slower than real time. A correct game would still fail a
 * wall-clock distance assertion. Waiting on `game.time` makes the result
 * independent of how fast the host can render.
 */
async function probe(action) {
  return page.evaluate(async (action) => {
    const g = window.game;
    const p = g.ctx.player;
    const cam = g.engine.camera;

    // Reset to a clean, flat standing state each time.
    p.velocity.set(0, 0, 0);
    p.state = 'ground';
    await new Promise((r) => setTimeout(r, 250));

    // Freeze the camera for the duration. The rig auto-aligns behind a moving
    // player, which continuously redefines "forward" and curves the path — real
    // and desirable in play, but it corrupts a fixed-basis measurement.
    const rig = g.cameraRig;
    const lockYaw = rig.yaw;
    const origUpdate = rig.update.bind(rig);
    rig.update = (dt2, c2) => {
      origUpdate(dt2, c2);
      rig.yaw = lockYaw;
    };

    // Camera basis at the instant of input — this is the frame the player reads.
    const f = cam.getWorldDirection(new cam.position.constructor());
    f.y = 0;
    f.normalize();
    const right = new cam.position.constructor().crossVectors(f, new cam.position.constructor(0, 1, 0)).normalize();

    const start = p.position.clone();
    const simStart = g.time;
    const wallStart = performance.now();
    g.ctx.input.held.add(action);
    // Run for 0.8s of simulated time, with a generous wall-clock escape hatch.
    while (g.time - simStart < 0.8 && performance.now() - wallStart < 20000) {
      await new Promise((r) => setTimeout(r, 40));
    }
    g.ctx.input.held.delete(action);
    rig.update = origUpdate;

    const simElapsed = Math.max(1e-3, g.time - simStart);
    const d = p.position.clone().sub(start);
    d.y = 0;

    return {
      dist: d.length() / simElapsed,
      fwd: +(d.dot(f) / simElapsed).toFixed(3),
      right: +(d.dot(right) / simElapsed).toFixed(3),
      sim: +simElapsed.toFixed(2),
    };
  }, action);
}

const cases = [
  { key: 'W', action: 'up', axis: 'fwd', sign: 1, label: 'forward (away from camera)' },
  { key: 'S', action: 'down', axis: 'fwd', sign: -1, label: 'backward (toward camera)' },
  { key: 'D', action: 'right', axis: 'right', sign: 1, label: "right (screen right)" },
  { key: 'A', action: 'left', axis: 'right', sign: -1, label: 'left (screen left)' },
];

console.log('key  expected                        m/s    fwd     right   verdict');
let failures = 0;
for (const c of cases) {
  const r = await probe(c.action);
  const primary = r[c.axis];
  const other = c.axis === 'fwd' ? r.right : r.fwd;
  // The intended axis must dominate, with the correct sign, at a real speed.
  const ok = r.dist > 2.0 && Math.sign(primary) === c.sign && Math.abs(primary) > Math.abs(other);
  if (!ok) failures++;
  console.log(
    `${c.key}    ${c.label.padEnd(30)} ${r.dist.toFixed(2).padStart(5)}  ${String(r.fwd).padStart(6)}  ${String(r.right).padStart(6)}   ${ok ? 'OK' : 'FAIL'}`
  );
}

// Glide steering: D must bank and turn right, A left.
const glide = await page.evaluate(async () => {
  const g = window.game;
  const p = g.ctx.player;
  const out = {};
  for (const [name, action] of [['right', 'right'], ['left', 'left']]) {
    p.position.set(g.ctx.graph.spawn.x, g.ctx.graph.spawn.y + 60, g.ctx.graph.spawn.z);
    p.velocity.set(0, -3, 8);
    p.yaw = 0;
    p.state = 'glide';
    g.controller.turnInput = 0;
    await new Promise((r) => setTimeout(r, 120));
    const y0 = p.yaw;
    const simStart = g.time;
    const wallStart = performance.now();
    g.ctx.input.held.add(action);
    while (g.time - simStart < 0.6 && performance.now() - wallStart < 20000) {
      await new Promise((r) => setTimeout(r, 40));
    }
    g.ctx.input.held.delete(action);
    let d = p.yaw - y0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    out[name] = { yawDelta: +d.toFixed(3), roll: +g.dragon.group.rotation.z.toFixed(3) };
    p.state = 'ground';
  }
  return out;
});

// forward = (sin yaw, cos yaw); increasing yaw rotates LEFT, so a right turn
// must produce a NEGATIVE yaw delta. Banking right = positive roll about Z.
const glideRightOk = glide.right.yawDelta < -0.05 && glide.right.roll > 0.02;
const glideLeftOk = glide.left.yawDelta > 0.05 && glide.left.roll < -0.02;
if (!glideRightOk) failures++;
if (!glideLeftOk) failures++;
console.log(`\nglide D  yawDelta ${glide.right.yawDelta} (want < 0)  roll ${glide.right.roll} (want > 0)   ${glideRightOk ? 'OK' : 'FAIL'}`);
console.log(`glide A  yawDelta ${glide.left.yawDelta} (want > 0)  roll ${glide.left.roll} (want < 0)   ${glideLeftOk ? 'OK' : 'FAIL'}`);

// Mouse look: moving the mouse right must turn the view right.
// Drive a real mousemove through the real handler rather than poking the
// frame-local look buffer — that buffer is cleared every endFrame(), so writing
// it from outside tests nothing. Pointer lock is forced on because headless
// Chromium will not grant it without a user gesture.
const look = await page.evaluate(async () => {
  const g = window.game;
  const p = g.ctx.player;
  // Park the player so camera auto-align cannot fight the measurement.
  p.position.copy(g.ctx.graph.spawn);
  p.velocity.set(0, 0, 0);
  p.state = 'ground';
  await new Promise((r) => setTimeout(r, 250));

  g.ctx.input.pointerLocked = true;
  const before = g.cameraRig.yaw;
  for (let i = 0; i < 6; i++) {
    window.dispatchEvent(new MouseEvent('mousemove', { movementX: 40, movementY: 0, bubbles: true }));
    await new Promise((r) => requestAnimationFrame(r));
  }
  await new Promise((r) => setTimeout(r, 120));
  const after = g.cameraRig.yaw;
  g.ctx.input.pointerLocked = false;

  let d = after - before;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return +d.toFixed(3);
});
// Camera forward is -dir, so rig yaw DECREASING swings the view to the right.
const lookOk = look < -0.02;
if (!lookOk) failures++;
console.log(`mouse right  rigYawDelta ${look} (want < 0)   ${lookOk ? 'OK' : 'FAIL'}`);

await browser.close();
if (errors.length) console.log(`\npage errors: ${errors.slice(0, 3).join(' | ')}`);
console.log(failures === 0 ? '\nAll direction checks passed.' : `\n${failures} direction check(s) FAILED.`);
process.exitCode = failures ? 1 : 0;
