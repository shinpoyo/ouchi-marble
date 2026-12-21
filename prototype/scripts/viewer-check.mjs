// Run after npm run build. Playwright is only needed by this smoke test.
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const output = resolve('playtest-artifacts/screenshots-rev8');
mkdirSync(output, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 4185 } });
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, args: ['--enable-unsafe-swiftshader'] });
const errors = [];
const sizes = [[844,390],[375,667],[1280,720],[667,375],[390,844],[1024,768]];
try {
  for (const [i, [width,height]] of sizes.entries()) {
    const page = await browser.newPage({ viewport: { width,height }, hasTouch: true });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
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
          for (const other of visible.slice(i+1)) {
            const b = other.getBoundingClientRect();
            if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
              out.push(e.dataset.testid + ' overlaps ' + other.dataset.testid);
          }
        }
        if (/ぽん！|ぴったんこ|ナイス！|てんすう|ノーミス|まってね/.test(document.body.innerText))
          out.push('Unexpected timing UI');
        return out;
      });
      errors.push(...issues.map(msg => width + '-' + name + ' ' + msg));
    };
    const tap = id => page.getByTestId(id).tap({ timeout: 5000 });
    const step = sec => page.evaluate(sec => {
      const debug = window.__OUCHI_MARBLE_DEBUG__;
      debug.stepSimulation(sec);
      return debug.getState();
    }, sec);
    await shot('title');
    const id = ['desk','breakfast','bath'][i % 3];
    if (i >= 3) await tap('btn-marble-count');
    await tap('course-card-' + id);
    assert.equal(await page.getByTestId('btn-pon').count(), 0);
    await page.touchscreen.tap(width / 2, height / 2);
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await step(0.85);
    await shot('chain');
    await step(0.41);
    await shot('transfer');
    await step(0.27);
    await shot('start');
    await step(0.25);
    await shot('release');
    for (const mode of ['overview','third','first','side']) {
      await tap('cam-btn-' + mode);
      const state = await step(mode === 'third' ? 8 : 3);
      assert.equal(state.cameraMode, mode);
      assert.equal(state.marbleCount, i < 3 ? 1 : 3);
      await shot(mode);
    }
    await tap('cam-btn-third');
    await step(10);
    await shot('descent');
    if (id === 'bath') {
      await step(6);
      await shot('ferry');
      await step(4.2);
      await shot('lift');
    }
    const goal = await step(36);
    assert.equal(goal.screen,'goal');
    assert.equal(goal.stuckRecoveryCount, 0);
    assert.equal(goal.saveData.courses[id].cleared, true);
    await shot('goal');
    await tap('btn-fp-replay');
    assert.equal((await step(5)).screen,'replay');
    await shot('replay');
    assert.equal((await step(60)).screen,'goal');
    await tap('btn-next');
    assert.notEqual((await step(1)).courseId, id);
    await tap('btn-back');
    await shot('return');
    console.log(width, height, id, goal.metrics.elapsedSec, errors.length);
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.httpServer.close();
}
