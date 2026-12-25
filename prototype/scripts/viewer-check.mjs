// Run after `npm run build`. Plays a whole run on six screen sizes and saves pictures.
// Playwright is only needed by this check: set PLAYWRIGHT_MODULE and CHROME_BIN if it is installed elsewhere.
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const output = resolve('playtest-artifacts/screenshots-rev11');
mkdirSync(output, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 4185 } });
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, args: ['--enable-unsafe-swiftshader'] });
const errors = [];

/** Seconds since the start of the intro, with the view to choose first. */
const scenes = {
  desk: [[1, 'third', 'gate'], [2.5, , 'domino'], [3.8, , 'opens'], [11.2, , 'chimes'], [15.4, 'first', 'spiral'], [21.4, 'side', 'gears'],
    [24.1, 'third', 'seesaw'], [29.0, 'overview', 'overview'], [34.8, 'third', 'balltrack'], [48.2, , 'pendulum'], [51.9, , 'jackbox'], [53.4, , 'can']],
  breakfast: [[1, 'third', 'gate'], [2.6, , 'gears'], [5.9, , 'jackbox'], [7.2, , 'toast'], [12.4, , 'domino'], [18.2, , 'balltrack'],
    [27.5, 'first', 'chimes'], [33.5, 'side', 'pendulum'], [37.2, 'overview', 'overview'], [44.8, 'third', 'knife'], [50.1, , 'seesaw'], [51.0, , 'can']],
  bath: [[1, 'third', 'gate'], [2.6, , 'bucket'], [5.7, , 'seesaw'], [7.3, , 'fountains'], [15.5, 'first', 'spiral'], [23.2, 'side', 'gears'],
    [29.0, 'overview', 'overview'], [32.4, 'third', 'pendulum'], [36.0, , 'boat'], [40.6, , 'shower'], [43.4, , 'lift'], [45.2, , 'can']],
};

async function play([width, height], i) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
  const tag = width + 'x' + height;
  const report = msg => errors.push(tag + ' ' + msg);
  page.on('pageerror', e => report(e.message));
  page.on('console', m => { if (m.type() === 'error') report(m.text()); });
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByTestId('screen-title').waitFor();

  const shot = async name => {
    await page.screenshot({ path: resolve(output, width + '-' + name + '.png') });
    const issues = await page.evaluate(() => {
      const visible = Array.from(document.querySelectorAll('button')).filter(e => e.offsetWidth);
      const out = [];
      for (const [i, e] of visible.entries()) {
        const a = e.getBoundingClientRect();
        if (a.x < -1 || a.y < -1 || a.right > innerWidth + 1 || a.bottom > innerHeight + 1)
          out.push(e.dataset.testid + ' offscreen');
        for (const other of visible.slice(i + 1)) {
          const b = other.getBoundingClientRect();
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
            out.push(e.dataset.testid + ' overlaps ' + other.dataset.testid);
        }
      }
      if (/ぽん！|ぴったんこ|ナイス！|てんすう|ノーミス|まってね/.test(document.body.innerText)) out.push('Unexpected timing UI');
      if (/[\u4E00-\u9FFF]/.test(document.body.innerText)) out.push('Kanji on screen');
      return out;
    });
    for (const issue of issues) report(name + ' ' + issue);
  };
  const tap = id => page.getByTestId(id).tap({ timeout: 5000 });
  /** Advance the run to a moment. The page does not run by itself any more after `hold`. */
  const until = seconds => page.evaluate(seconds => {
    const debug = window.__OUCHI_MARBLE_DEBUG__;
    const left = seconds - debug.getState().metrics.elapsedSec;
    if (left > 0.01) debug.stepSimulation(left);
    return debug.getState();
  }, seconds);
  const hold = () => page.evaluate(() => { window.requestAnimationFrame = () => 0; });

  await shot('title');
  const id = ['desk', 'breakfast', 'bath'][i % 3], count = i < 3 ? 1 : 3;
  if (count === 3) await tap('btn-marble-count');
  await tap('course-card-' + id);
  // The run goes on by itself, whatever is touched.
  await page.waitForFunction(() => window.__OUCHI_MARBLE_DEBUG__.getState().metrics.elapsedSec > 0.2, null, { timeout: 15000 });
  await hold();
  assert.equal(await page.getByTestId('btn-pon').count(), 0);
  await page.touchscreen.tap(width / 2, height / 2);
  await page.keyboard.press('Space');

  for (const [seconds, mode, name] of scenes[id]) {
    if (mode) await tap('cam-btn-' + mode);
    const now = await until(seconds);
    if (mode) assert.equal(now.cameraMode, mode);
    assert.equal(now.marbleCount, count);
    await shot(name);
  }
  const goal = await until(75);
  assert.equal(goal.screen, 'goal');
  assert.equal(goal.stuckRecoveryCount, 0);
  assert.equal(goal.metrics.starsCollected, 3);
  assert.equal(goal.saveData.courses[id].cleared, true);
  await shot('goal');

  await tap('btn-fp-replay');
  assert.equal((await until(9)).screen, 'replay');
  await shot('replay');
  const again = await until(75);
  assert.equal(again.screen, 'goal');
  assert.equal(again.metrics.cleanRunTimeSec, goal.metrics.cleanRunTimeSec, 'the replay is the same run');
  await tap('btn-next');
  assert.notEqual((await until(1)).courseId, id);
  await tap('btn-back');
  await shot('return');
  console.log(tag, id, count, goal.metrics.cleanRunTimeSec + ' s');
  await page.close();
}

const sizes = [[844, 390], [375, 667], [1280, 720], [667, 375], [390, 844], [1024, 768]];
try {
  await Promise.all([0, 1, 2].map(async lane => {
    for (const i of [lane, lane + 3]) await play(sizes[i], i);
  }));
  assert.deepEqual(errors, []);
  console.log('No errors, no overlapping buttons.');
} finally {
  await browser.close();
  server.httpServer.close();
}
