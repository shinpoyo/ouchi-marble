import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTOTYPE_DIR = resolve(__dirname, '..');
const ARTIFACTS_DIR = resolve(PROTOTYPE_DIR, 'playtest-artifacts');
const SCREENSHOTS_DIR = resolve(ARTIFACTS_DIR, 'screenshots-rev2');
const PORT = 4180;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

mkdirSync(SCREENSHOTS_DIR, { recursive: true });

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    const require = createRequire(import.meta.url);
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      const npxDir = join(localAppData, 'npm-cache', '_npx');
      if (existsSync(npxDir)) {
        for (const entry of readdirSync(npxDir)) {
          const candidate = join(npxDir, entry, 'node_modules', 'playwright', 'index.mjs');
          if (existsSync(candidate)) return await import(pathToFileURL(candidate).href);
          const cjs = join(npxDir, entry, 'node_modules', 'playwright', 'index.js');
          if (existsSync(cjs)) return require(cjs);
        }
      }
    }
    throw new Error('Playwright not found');
  }
}

function resolveChromiumExecutable() {
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const msPw = join(localAppData, 'ms-playwright');
    if (existsSync(msPw)) {
      const dirs = readdirSync(msPw).filter((d) => d.startsWith('chromium-')).sort().reverse();
      for (const d of dirs) {
        const exe = join(msPw, d, 'chrome-win64', 'chrome.exe');
        if (existsSync(exe)) return exe;
      }
    }
  }
  const sysChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (existsSync(sysChrome)) return sysChrome;
  return undefined;
}

function startPreviewServer() {
  return spawn(
    'cmd.exe',
    ['/c', 'npm.cmd', 'run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { cwd: PROTOTYPE_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
  );
}

function stopPreviewServer(child) {
  if (!child || child.pid == null) return;
  try {
    execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' });
  } catch {
    // ignore
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server timeout');
}

async function getState(page) {
  return await page.evaluate(() => window.__OUCHI_MARBLE_DEBUG__.getState());
}

async function waitUntil(page, predicate, timeoutMs = 20000, pollMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await getState(page);
    if (predicate(st)) return st;
    await page.waitForTimeout(pollMs);
  }
  const last = await getState(page);
  throw new Error(`waitUntil timed out. Last: ${JSON.stringify({ screen: last.screen, phase: last.phase, segIndex: last.segIndex, segT: last.segT })}`);
}

async function tapEl(page, sel) {
  const loc = page.locator(sel);
  await loc.waitFor({ state: 'visible', timeout: 5000 });
  const box = await loc.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function runSpamTest(page, url, intervalMs, maxMs, stopAtFails = 2) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await tapEl(page, '[data-testid="course-card-desk"]');
  await waitUntil(page, (s) => s.screen === 'play' && s.phase === 'running', 5000, 20);
  const start = Date.now();
  let cleared = false;
  while (Date.now() - start < maxMs) {
    const st = await getState(page);
    if (st.screen === 'goal') {
      cleared = true;
      return { cleared, preset: st.preset, metrics: st.metrics, lastFailure: st.lastFailure };
    }
    if (stopAtFails > 0 && st.metrics.failCount >= stopAtFails) {
      return { cleared: false, preset: st.preset, metrics: st.metrics, lastFailure: st.lastFailure };
    }
    if (st.phase === 'running') {
      await page.keyboard.press('Space');
    }
    await page.waitForTimeout(intervalMs);
  }
  const st = await getState(page);
  return { cleared, preset: st.preset, metrics: st.metrics, lastFailure: st.lastFailure };
}

async function run() {
  const pw = await loadPlaywright();
  const server = startPreviewServer();
  let browser = null;
  const out = {
    generatedAt: new Date().toISOString(),
    defaultPresetDetected: null,
    http404Urls: [],
    consoleErrors: [],
    pageErrors: [],
    externalRequests: [],
    instantCameraProbe: null,
    cleanSpam02sBaseline: null,
    cleanSpam02sDefault: null,
    cleanSpam045sBaseline: null,
    cleanSpam045sDefault: null,
    singleEarlyTapRecoveryDefault: null,
    doubleTapAfterNiceProbe: null,
    timingRingAndPonGlowProbe: null,
    lateEdgeTapProbe: null,
    portraitCourseNameTruncation: null,
    localStorageFallbackInBrowser: null,
  };

  function attachPageMonitors(page, label) {
    page.on('response', (res) => {
      if (res.status() >= 400) {
        out.http404Urls.push({ context: label, status: res.status(), url: res.url() });
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') out.consoleErrors.push({ context: label, text: msg.text() });
    });
    page.on('pageerror', (err) => out.pageErrors.push({ context: label, message: String(err) }));
    page.on('request', (req) => {
      const u = req.url();
      if (u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return;
      try {
        const parsed = new URL(u);
        if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
          out.externalRequests.push({ context: label, url: u });
        }
      } catch {
        out.externalRequests.push({ context: label, url: u });
      }
    });
  }

  try {
    await waitForServer(BASE_URL);
    browser = await pw.chromium.launch({
      headless: true,
      executablePath: resolveChromiumExecutable(),
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--enable-unsafe-swiftshader',
      ],
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    attachPageMonitors(page, 'probes-pc');

    // 1. Default preset check + Instant camera ("パッと") probe: side -> overview
    console.log('Probe 1: Default preset & instant camera (パッと) snap...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    const initSt = await getState(page);
    out.defaultPresetDetected = initSt.preset;

    await tapEl(page, '[data-testid="course-card-desk"]');
    await page.waitForTimeout(1000);
    await tapEl(page, '[data-testid="cam-btn-side"]');
    await page.waitForTimeout(600);
    await tapEl(page, '[data-testid="btn-cam-smooth"]'); // switch to パッと (smoothCamera=false)
    await page.waitForTimeout(100);
    const beforeInstant = await getState(page);
    await page.keyboard.press('Digit4'); // overview target on 16:9 is [0, 10.8, 21.5]
    await page.waitForTimeout(50);
    const at50ms = await getState(page);
    await page.waitForTimeout(150);
    const at200ms = await getState(page);
    await page.waitForTimeout(500);
    const at700ms = await getState(page);
    out.instantCameraProbe = {
      smoothCamera: beforeInstant.smoothCamera,
      beforePos: beforeInstant.cameraPos,
      expectedOverviewPos: [0, 10.8, 21.5],
      at50msPos: at50ms.cameraPos,
      at200msPos: at200ms.cameraPos,
      at700msPos: at700ms.cameraPos,
      distFromTargetAt50ms: Math.round(Math.hypot(at50ms.cameraPos[0], at50ms.cameraPos[1] - 10.8, at50ms.cameraPos[2] - 21.5) * 100) / 100,
      distFromTargetAt200ms: Math.round(Math.hypot(at200ms.cameraPos[0], at200ms.cameraPos[1] - 10.8, at200ms.cameraPos[2] - 21.5) * 100) / 100,
      distFromTargetAt700ms: Math.round(Math.hypot(at700ms.cameraPos[0], at700ms.cameraPos[1] - 10.8, at700ms.cameraPos[2] - 21.5) * 100) / 100,
    };

    // 2. Clean 0.2s spam: spec-baseline vs default (proposal-balanced)
    console.log('Probe 2: Clean 0.2s spam (spec-baseline vs default)...');
    out.cleanSpam02sBaseline = await runSpamTest(page, `${BASE_URL}?preset=spec-baseline`, 180, 45000, 0);
    console.log('  0.2s baseline:', { cleared: out.cleanSpam02sBaseline.cleared, fails: out.cleanSpam02sBaseline.metrics.failCount });
    out.cleanSpam02sDefault = await runSpamTest(page, BASE_URL, 180, 22000, 2);
    console.log('  0.2s default:', { cleared: out.cleanSpam02sDefault.cleared, fails: out.cleanSpam02sDefault.metrics.failCount, reason: out.cleanSpam02sDefault.lastFailure?.reason });

    // 3. Clean 0.45s spam: spec-baseline vs default (proposal-balanced)
    console.log('Probe 3: Clean 0.45s spam (spec-baseline vs default)...');
    out.cleanSpam045sBaseline = await runSpamTest(page, `${BASE_URL}?preset=spec-baseline`, 450, 45000, 0);
    console.log('  0.45s baseline:', { cleared: out.cleanSpam045sBaseline.cleared, fails: out.cleanSpam045sBaseline.metrics.failCount });
    out.cleanSpam045sDefault = await runSpamTest(page, BASE_URL, 450, 25000, 2);
    console.log('  0.45s default:', { cleared: out.cleanSpam045sDefault.cleared, fails: out.cleanSpam045sDefault.metrics.failCount, reason: out.cleanSpam045sDefault.lastFailure?.reason });

    // 4. Single early tap recovery on default preset (press early ONCE before each gimmick, recover & hit perfect)
    console.log('Probe 4: Single early tap recovery on default preset...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.screen === 'play' && s.phase === 'running', 5000, 20);
    {
      const plan = [
        { id: 'desk_g1', segIndex: 1, earlyT: 0.59 },
        { id: 'desk_g2', segIndex: 4, earlyT: 0.70 },
        { id: 'desk_g3', segIndex: 6, earlyT: 0.37 },
      ];
      const earlyDone = new Set();
      const recoverDone = new Set();
      const details = [];
      const start = Date.now();
      while (Date.now() - start < 35000) {
        const st = await getState(page);
        if (st.screen === 'goal') break;
        for (const p of plan) {
          if (!earlyDone.has(p.id) && st.phase === 'running' && st.segIndex === p.segIndex && st.segT >= p.earlyT && st.activeGimmick === null) {
            earlyDone.add(p.id);
            await page.keyboard.press('Space');
            await page.waitForTimeout(35);
            const afterEarly = await getState(page);
            details.push({
              gimmickId: p.id,
              phase: 'early_tap',
              segT: st.segT,
              judgment: afterEarly.lastJudgment?.type,
              rechargeSec: afterEarly.earlyRechargeRemainingSec,
            });
          }
          if (
            earlyDone.has(p.id) &&
            !recoverDone.has(p.id) &&
            st.phase === 'running' &&
            st.activeGimmick?.id === p.id &&
            st.earlyRechargeRemainingSec === 0 &&
            st.activeGimmick.isPerfectZone
          ) {
            recoverDone.add(p.id);
            await page.keyboard.press('Space');
            await page.waitForTimeout(35);
            const afterHit = await getState(page);
            details.push({
              gimmickId: p.id,
              phase: 'recover_tap',
              windowProgress: st.activeGimmick.windowProgress,
              judgment: afterHit.lastJudgment?.type,
            });
          }
        }
        await page.waitForTimeout(20);
      }
      const fin = await getState(page);
      out.singleEarlyTapRecoveryDefault = {
        cleared: fin.screen === 'goal',
        metrics: fin.metrics,
        details,
      };
    }

    // 5. Double-tap right after Nice! probe (both default niceExit=0.26s AND niceExit=null running-phase guard)
    console.log('Probe 5: Double-tap right after Nice! probe...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.windowProgress >= 0.12, 15000, 20);
    await page.keyboard.press('Space');
    await page.waitForTimeout(30);
    const afterNiceDefault = await getState(page);
    await page.waitForTimeout(80);
    await page.keyboard.press('Space');
    await page.waitForTimeout(35);
    const afterDoubleDefault = await getState(page);
    const bannerAfterDoubleDefault = await page.locator('[data-testid="hud-banner"]').innerText();

    // Also probe running-phase same-segment guard (with niceExitDurationSec: null)
    await page.evaluate(() => {
      window.__OUCHI_MARBLE_DEBUG__.setBalanceConfig({ niceExitDurationSec: null });
      window.__OUCHI_MARBLE_DEBUG__.startCourse('desk', 'third');
      window.__OUCHI_MARBLE_DEBUG__.seekToGimmick(0, 0.15);
    });
    await page.keyboard.press('Space');
    await page.waitForTimeout(30);
    const afterNiceNullExit = await getState(page);
    await page.waitForTimeout(80);
    await page.keyboard.press('Space');
    await page.waitForTimeout(35);
    const afterDoubleNullExit = await getState(page);
    const bannerAfterDoubleNullExit = await page.locator('[data-testid="hud-banner"]').innerText();

    out.doubleTapAfterNiceProbe = {
      defaultConfig: {
        firstJudgment: afterNiceDefault.lastJudgment?.type,
        phaseAfterFirst: afterNiceDefault.phase,
        earlyTapCountBefore: afterNiceDefault.metrics.earlyTapCount,
        earlyTapCountAfter: afterDoubleDefault.metrics.earlyTapCount,
        earlyTapIncremented: afterDoubleDefault.metrics.earlyTapCount > afterNiceDefault.metrics.earlyTapCount,
        judgmentAfterSecond: afterDoubleDefault.lastJudgment?.type,
        rechargeRemaining: afterDoubleDefault.earlyRechargeRemainingSec,
        bannerText: bannerAfterDoubleDefault,
      },
      nullExitRunningPhaseGuard: {
        firstJudgment: afterNiceNullExit.lastJudgment?.type,
        phaseAfterFirst: afterNiceNullExit.phase,
        earlyTapCountBefore: afterNiceNullExit.metrics.earlyTapCount,
        earlyTapCountAfter: afterDoubleNullExit.metrics.earlyTapCount,
        earlyTapIncremented: afterDoubleNullExit.metrics.earlyTapCount > afterNiceNullExit.metrics.earlyTapCount,
        judgmentAfterSecond: afterDoubleNullExit.lastJudgment?.type,
        rechargeRemaining: afterDoubleNullExit.earlyRechargeRemainingSec,
        bannerText: bannerAfterDoubleNullExit,
      },
    };

    // 6. 3D shrinking ring gimmickPerfectZones sync & pon button NO is-perfect-zone 2-stage glow
    console.log('Probe 6: 3D ring gimmickPerfectZones sync & pon button glow check...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.screen === 'play', 5000, 20);
    {
      const checks = [];
      const inspectAt = async (courseId, gIdx, ratio, label, takeShot = false) => {
        await page.evaluate(({ cid, idx, r }) => {
          const dbg = window.__OUCHI_MARBLE_DEBUG__;
          if (dbg.getState().courseId !== cid) {
            dbg.startCourse(cid, 'side');
          } else {
            dbg.setCamera('side', true);
          }
          dbg.seekToGimmick(idx, r);
        }, { cid: courseId, idx: gIdx, r: ratio });
        await page.waitForTimeout(40);
        const st = await getState(page);
        const dom = await page.evaluate(() => {
          const btn = document.querySelector('[data-testid="btn-pon"]');
          const cs = btn ? window.getComputedStyle(btn) : null;
          const sub = btn?.querySelector('.pon-line-sub');
          const main = btn?.querySelector('.pon-line-main');
          return {
            classList: btn ? [...btn.classList] : [],
            hasIsNow: btn?.classList.contains('is-now') ?? false,
            hasIsPerfectZone: btn?.classList.contains('is-perfect-zone') ?? false,
            boxShadow: cs?.boxShadow ?? null,
            ponSubText: sub?.textContent ?? null,
            ponSubRects: sub ? sub.getClientRects().length : null,
            ponMainText: main?.textContent ?? null,
            ponMainRects: main ? main.getClientRects().length : null,
          };
        });
        if (takeShot) {
          await page.screenshot({ path: join(SCREENSHOTS_DIR, 'pc-1280x720-probe-ring-desk-g1-perfect.png') });
        }
        checks.push({
          label,
          courseId,
          gimmickId: st.activeGimmick?.id,
          expectedZone: st.balanceConfig.gimmickPerfectZones[st.activeGimmick?.id],
          perfectStartRatio: st.activeGimmick?.perfectStartRatio,
          perfectEndRatio: st.activeGimmick?.perfectEndRatio,
          windowProgress: st.activeGimmick?.windowProgress,
          isPerfectZone: st.activeGimmick?.isPerfectZone,
          ...dom,
        });
      };

      await inspectAt('desk', 0, 0.20, 'desk_g1_before_perfect');
      await inspectAt('desk', 0, 0.55, 'desk_g1_inside_perfect', true);
      await inspectAt('desk', 0, 0.85, 'desk_g1_after_perfect_upper_bound');
      await inspectAt('desk', 2, 0.50, 'desk_g3_before_perfect');
      await inspectAt('desk', 2, 0.75, 'desk_g3_inside_perfect');
      await inspectAt('breakfast', 0, 0.50, 'bf_g1_inside_perfect');
      await inspectAt('breakfast', 0, 0.75, 'bf_g1_after_perfect_upper_bound');
      await inspectAt('bath', 2, 0.55, 'bath_g3_before_perfect');
      await inspectAt('bath', 2, 0.80, 'bath_g3_inside_perfect');

      const nonPerfShadow = checks.find((c) => c.label === 'desk_g1_before_perfect')?.boxShadow;
      const perfShadow = checks.find((c) => c.label === 'desk_g1_inside_perfect')?.boxShadow;

      out.timingRingAndPonGlowProbe = {
        allZonesMatchConfig: checks.every(
          (c) =>
            c.expectedZone &&
            Math.abs(c.perfectStartRatio - c.expectedZone[0]) < 1e-6 &&
            Math.abs(c.perfectEndRatio - c.expectedZone[1]) < 1e-6
        ),
        anyPonPerfectZoneClass: checks.some((c) => c.hasIsPerfectZone),
        boxShadowIdenticalBetweenNormalAndPerfectZone: nonPerfShadow === perfShadow,
        checks,
      };
    }

    // 7. Late-edge tap probe (0.98 < segT < 1.0): verify behavior right after triggerEndT
    console.log('Probe 7: Late-edge tap probe...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await tapEl(page, '[data-testid="course-card-desk"]');
    await page.evaluate(() => {
      window.__OUCHI_MARBLE_DEBUG__.seekToGimmick(0, 0.99);
      window.__OUCHI_MARBLE_DEBUG__.stepSimulation(0.05); // push segT just past 0.98 into (0.98, 1.0)
    });
    const beforeLate = await getState(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(30);
    const afterLate = await getState(page);
    out.lateEdgeTapProbe = {
      segIndex: beforeLate.segIndex,
      segT: beforeLate.segT,
      activeGimmickAtPress: beforeLate.activeGimmick,
      judgmentAtLateEdge: afterLate.lastJudgment,
    };

    await ctx.close();

    // 8. localStorage throwing environment test in real browser
    console.log('Probe 8: localStorage fallback test...');
    const ctxPriv = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pagePriv = await ctxPriv.newPage();
    attachPageMonitors(pagePriv, 'probes-priv');
    const privErrors = [];
    pagePriv.on('pageerror', (e) => {
      privErrors.push(String(e));
      console.error('Probe 8 pageerror:', e);
    });
    pagePriv.on('console', (m) => {
      if (m.type() === 'error') console.error('Probe 8 console.error:', m.text());
    });
    await pagePriv.addInitScript(() => {
      const thrower = () => {
        throw new DOMException('Blocked by private browsing', 'SecurityError');
      };
      Object.defineProperty(Storage.prototype, 'getItem', { value: thrower });
      Object.defineProperty(Storage.prototype, 'setItem', { value: thrower });
    });
    await pagePriv.goto(BASE_URL, { waitUntil: 'networkidle' });
    await pagePriv.waitForSelector('[data-testid="screen-title"]', { timeout: 10000 });
    await tapEl(pagePriv, '[data-testid="btn-mute"]');
    await tapEl(pagePriv, '[data-testid="course-card-desk"]');
    await pagePriv.waitForTimeout(300);
    const privSt = await getState(pagePriv);
    out.localStorageFallbackInBrowser = {
      pageErrors: privErrors,
      mutedToggledInMemory: privSt.muted === true,
      enteredPlayOk: privSt.screen === 'play',
    };
    await ctxPriv.close();

    // 9. Portrait 390x844 course name truncation check on all 3 courses
    console.log('Probe 9: Portrait 390x844 course name truncation check...');
    const ctxPort = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pagePort = await ctxPort.newPage();
    attachPageMonitors(pagePort, 'probes-portrait');
    await pagePort.goto(BASE_URL, { waitUntil: 'networkidle' });
    out.portraitCourseNameTruncation = {};
    for (const cid of ['desk', 'breakfast', 'bath']) {
      const box = await pagePort.locator(`[data-testid="course-card-${cid}"]`).boundingBox();
      await pagePort.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await pagePort.waitForSelector('[data-testid="hud-course-name"]');
      await pagePort.waitForTimeout(100);
      out.portraitCourseNameTruncation[cid] = await pagePort.evaluate(() => {
        const el = document.querySelector('[data-testid="hud-course-name"]');
        return {
          text: el?.textContent,
          scrollWidth: el?.scrollWidth,
          clientWidth: el?.clientWidth,
          truncated: (el?.scrollWidth ?? 0) > (el?.clientWidth ?? 0) + 1,
        };
      });
      const backBox = await pagePort.locator('[data-testid="btn-back"]').boundingBox();
      await pagePort.touchscreen.tap(backBox.x + backBox.width / 2, backBox.y + backBox.height / 2);
      await pagePort.waitForSelector('[data-testid="screen-title"]');
    }
    await ctxPort.close();

    const outPath = join(ARTIFACTS_DIR, 'browser-probes-rev2.json');
    writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf-8');
    console.log(`Probes Rev2 written to ${outPath}`);
    console.log(
      `Summary: http404=${out.http404Urls.length}, consoleErrors=${out.consoleErrors.length}, pageErrors=${out.pageErrors.length}, external=${out.externalRequests.length}, instantDist50ms=${out.instantCameraProbe.distFromTargetAt50ms}`
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    stopPreviewServer(server);
    console.log('Preview server stopped.');
  }
}

run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
