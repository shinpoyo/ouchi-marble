import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTOTYPE_DIR = resolve(__dirname, '..');
const ARTIFACTS_DIR = resolve(PROTOTYPE_DIR, 'playtest-artifacts');
const SCREENSHOTS_DIR = resolve(ARTIFACTS_DIR, 'screenshots-rev4');
const PORT = 4184;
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
    // already stopped
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server timeout at ${url}`);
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
  throw new Error(
    `waitUntil timed out. Last: ${JSON.stringify({ screen: last.screen, phase: last.phase, segIndex: last.segIndex, segT: last.segT, physicsEngine: last.physicsEngine })}`
  );
}

async function tapEl(page, sel, useTouch = false) {
  const loc = page.locator(sel);
  await loc.waitFor({ state: 'visible', timeout: 5000 });
  const box = await loc.boundingBox();
  if (!box) throw new Error(`No boundingBox for ${sel}`);
  if (useTouch) {
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
}

async function runSpamTest(page, url, intervalMs, maxMs, stopAtFails = 2) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="screen-title"]');
  await tapEl(page, '[data-testid="course-card-desk"]');
  await waitUntil(page, (s) => s.screen === 'play' && s.phase === 'running', 6000, 20);
  const start = Date.now();
  let cleared = false;
  while (Date.now() - start < maxMs) {
    const st = await getState(page);
    if (st.screen === 'goal') {
      cleared = true;
      return {
        cleared,
        physicsEngine: st.physicsEngine,
        preset: st.preset,
        stuckRecoveryCount: st.stuckRecoveryCount,
        metrics: st.metrics,
        lastFailure: st.lastFailure,
      };
    }
    if (stopAtFails > 0 && st.metrics.failCount >= stopAtFails) {
      return {
        cleared: false,
        physicsEngine: st.physicsEngine,
        preset: st.preset,
        stuckRecoveryCount: st.stuckRecoveryCount,
        metrics: st.metrics,
        lastFailure: st.lastFailure,
      };
    }
    if (st.phase === 'running') {
      await page.keyboard.press('Space');
    }
    await page.waitForTimeout(intervalMs);
  }
  const st = await getState(page);
  return {
    cleared,
    physicsEngine: st.physicsEngine,
    preset: st.preset,
    stuckRecoveryCount: st.stuckRecoveryCount,
    metrics: st.metrics,
    lastFailure: st.lastFailure,
  };
}

async function playCourseDesk(page, { aimPerfectZone = false, targetProgress = 0.12 }) {
  const handled = new Set();
  const start = Date.now();
  let maxSpeed = 0;
  let maxAngularSpeed = 0;
  while (Date.now() - start < 40000) {
    const st = await getState(page);
    maxSpeed = Math.max(maxSpeed, st.marbleSpeed || 0);
    maxAngularSpeed = Math.max(maxAngularSpeed, st.marbleAngularSpeed || 0);
    if (st.screen === 'goal') {
      return {
        cleared: true,
        physicsEngine: st.physicsEngine,
        stuckRecoveryCount: st.stuckRecoveryCount,
        collisionCount: st.collisionCount,
        maxSpeed: Math.round(maxSpeed * 1000) / 1000,
        maxAngularSpeed: Math.round(maxAngularSpeed * 1000) / 1000,
        metrics: st.metrics,
      };
    }
    if (st.phase === 'running' && st.activeGimmick) {
      const g = st.activeGimmick;
      const key = `${g.id}:${st.metrics.failCount}`;
      const ready = aimPerfectZone
        ? g.isPerfectZone && g.windowProgress >= g.perfectStartRatio + 0.04
        : g.windowProgress >= targetProgress;
      if (!handled.has(key) && ready) {
        handled.add(key);
        await page.keyboard.press('Space');
        await page.waitForTimeout(40);
      }
    }
    await page.waitForTimeout(20);
  }
  const fin = await getState(page);
  return {
    cleared: false,
    physicsEngine: fin.physicsEngine,
    stuckRecoveryCount: fin.stuckRecoveryCount,
    collisionCount: fin.collisionCount,
    maxSpeed: Math.round(maxSpeed * 1000) / 1000,
    maxAngularSpeed: Math.round(maxAngularSpeed * 1000) / 1000,
    metrics: fin.metrics,
  };
}

async function inspectViewportDomAndCanvas(page) {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const canvas = document.querySelector('[data-testid="game-canvas"]');
    const cRect = canvas ? canvas.getBoundingClientRect() : null;
    const camGroup = document.querySelector('.hud-cam-group');
    const camParentClass = camGroup?.parentElement?.className ?? null;
    const ponBtn = document.querySelector('[data-testid="btn-pon"]');
    const ponRect = ponBtn ? ponBtn.getBoundingClientRect() : null;
    const camRect = camGroup ? camGroup.getBoundingClientRect() : null;

    const isVisible = (el) => {
      const s = window.getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const buttons = [];
    for (const btn of document.querySelectorAll('button')) {
      if (!isVisible(btn)) continue;
      const r = btn.getBoundingClientRect();
      const clipped = r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1;
      const minSizeOk = r.width >= 55.5 && r.height >= 55.5;
      buttons.push({
        id: btn.dataset.testid || btn.className,
        left: Math.round(r.left * 10) / 10,
        top: Math.round(r.top * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        clipped,
        minSizeOk,
      });
    }

    let overlaps = 0;
    let smallGaps = 0;
    for (let i = 0; i < buttons.length; i++) {
      for (let j = i + 1; j < buttons.length; j++) {
        const a = buttons[i];
        const b = buttons[j];
        const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
        const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.top));
        if (dx === 0 && dy === 0) {
          const ow = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oh = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ow > 1 && oh > 1) overlaps += 1;
        } else {
          const sameRow = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
          const sameCol = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4;
          if ((sameRow && dx > 0 && dx < 11.5) || (sameCol && dy > 0 && dy < 11.5)) smallGaps += 1;
        }
      }
    }

    const st = window.__OUCHI_MARBLE_DEBUG__.getState();
    return {
      viewport: `${vw}x${vh}`,
      physicsEngine: st.physicsEngine,
      devicePixelRatio: window.devicePixelRatio,
      pointerCoarse: window.matchMedia('(pointer: coarse)').matches,
      canvasCssW: cRect ? Math.round(cRect.width) : 0,
      canvasCssH: cRect ? Math.round(cRect.height) : 0,
      canvasBackingW: canvas?.width ?? 0,
      canvasBackingH: canvas?.height ?? 0,
      effectiveDprX: cRect && cRect.width > 0 ? Math.round((canvas.width / cRect.width) * 1000) / 1000 : 0,
      effectiveDprY: cRect && cRect.height > 0 ? Math.round((canvas.height / cRect.height) * 1000) / 1000 : 0,
      camParentClass,
      camRect: camRect
        ? { left: Math.round(camRect.left), top: Math.round(camRect.top), right: Math.round(camRect.right), bottom: Math.round(camRect.bottom) }
        : null,
      ponRect: ponRect
        ? { left: Math.round(ponRect.left), top: Math.round(ponRect.top), right: Math.round(ponRect.right), bottom: Math.round(ponRect.bottom) }
        : null,
      cameraFov: st.cameraFov,
      cameraRollDeg: st.cameraRollDeg,
      clippedCount: buttons.filter((b) => b.clipped).length,
      minSizeFailCount: buttons.filter((b) => !b.minSizeOk).length,
      overlaps,
      smallGaps,
    };
  });
}

async function run() {
  const pw = await loadPlaywright();
  const server = startPreviewServer();
  let browser = null;

  const out = {
    generatedAt: new Date().toISOString(),
    physicsEngineDetected: null,
    defaultPresetDetected: null,
    defaultMarbleCountDetected: null,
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
    perfectTimeAdvantageProbe: null,
    timingRingAndPonGlowProbe: null,
    localStorageFallbackAndMarblePersist: null,
    tapRippleProbe: null,
    rotationResizeProbe: null,
    multiTouchGuardProbe: null,
    dprClampProbe: null,
    mobileCourseNameTruncation: null,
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
    console.log(`Preview server ready at ${BASE_URL}`);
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

    // =========================================================================
    // PART A: Core & Physics Non-Regression Probes on PC 1280x720
    // =========================================================================
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    attachPageMonitors(page, 'probes-pc');

    console.log('Probe 1: Rapier engine, default preset/marbleCount & instant camera (パッと) snap...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="screen-title"]');
    const initSt = await getState(page);
    out.physicsEngineDetected = initSt.physicsEngine;
    out.defaultPresetDetected = initSt.preset;
    out.defaultMarbleCountDetected = initSt.marbleCount;

    await tapEl(page, '[data-testid="course-card-desk"]');
    await page.waitForTimeout(900);
    await tapEl(page, '[data-testid="cam-btn-side"]');
    await page.waitForTimeout(550);
    await tapEl(page, '[data-testid="btn-cam-smooth"]');
    await page.waitForTimeout(80);
    const beforeInstant = await getState(page);
    await page.keyboard.press('Digit4');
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
      distFromTargetAt50ms: Math.round(Math.hypot(at50ms.cameraPos[0], at50ms.cameraPos[1] - 10.8, at50ms.cameraPos[2] - 21.5) * 100) / 100,
      distFromTargetAt200ms: Math.round(Math.hypot(at200ms.cameraPos[0], at200ms.cameraPos[1] - 10.8, at200ms.cameraPos[2] - 21.5) * 100) / 100,
      distFromTargetAt700ms: Math.round(Math.hypot(at700ms.cameraPos[0], at700ms.cameraPos[1] - 10.8, at700ms.cameraPos[2] - 21.5) * 100) / 100,
    };

    console.log('Probe 2: Clean 0.2s & 0.45s spam (spec-baseline vs default)...');
    out.cleanSpam02sBaseline = await runSpamTest(page, `${BASE_URL}?preset=spec-baseline`, 180, 48000, 0);
    out.cleanSpam02sDefault = await runSpamTest(page, BASE_URL, 180, 26000, 2);
    out.cleanSpam045sBaseline = await runSpamTest(page, `${BASE_URL}?preset=spec-baseline`, 450, 48000, 0);
    out.cleanSpam045sDefault = await runSpamTest(page, BASE_URL, 450, 28000, 2);

    console.log('Probe 3: Single early tap recovery on default preset (Rapier physics)...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="screen-title"]');
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.screen === 'play' && s.phase === 'running', 6000, 20);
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
      while (Date.now() - start < 40000) {
        const st = await getState(page);
        if (st.screen === 'goal') break;
        for (const p of plan) {
          if (!earlyDone.has(p.id) && st.phase === 'running' && st.segIndex === p.segIndex && st.segT >= p.earlyT && st.activeGimmick === null) {
            earlyDone.add(p.id);
            await page.keyboard.press('Space');
            await page.waitForTimeout(35);
            const afterEarly = await getState(page);
            details.push({ gimmickId: p.id, phase: 'early_tap', judgment: afterEarly.lastJudgment?.type, rechargeSec: afterEarly.earlyRechargeRemainingSec });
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
            details.push({ gimmickId: p.id, phase: 'recover_tap', judgment: afterHit.lastJudgment?.type });
          }
        }
        await page.waitForTimeout(20);
      }
      const fin = await getState(page);
      out.singleEarlyTapRecoveryDefault = {
        cleared: fin.screen === 'goal',
        physicsEngine: fin.physicsEngine,
        stuckRecoveryCount: fin.stuckRecoveryCount,
        metrics: fin.metrics,
        details,
      };
    }

    console.log('Probe 4: Double-tap right after Nice! probe...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="screen-title"]');
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.windowProgress >= 0.12, 18000, 20);
    await page.keyboard.press('Space');
    await page.waitForTimeout(30);
    const afterNiceDefault = await getState(page);
    await page.waitForTimeout(80);
    await page.keyboard.press('Space');
    await page.waitForTimeout(35);
    const afterDoubleDefault = await getState(page);
    const bannerAfterDoubleDefault = await page.locator('[data-testid="hud-banner"]').innerText();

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
        earlyTapIncremented: afterDoubleDefault.metrics.earlyTapCount > afterNiceDefault.metrics.earlyTapCount,
        judgmentAfterSecond: afterDoubleDefault.lastJudgment?.type,
        rechargeRemaining: afterDoubleDefault.earlyRechargeRemainingSec,
        bannerText: bannerAfterDoubleDefault,
      },
      nullExitRunningPhaseGuard: {
        firstJudgment: afterNiceNullExit.lastJudgment?.type,
        earlyTapIncremented: afterDoubleNullExit.metrics.earlyTapCount > afterNiceNullExit.metrics.earlyTapCount,
        judgmentAfterSecond: afterDoubleNullExit.lastJudgment?.type,
        rechargeRemaining: afterDoubleNullExit.earlyRechargeRemainingSec,
        bannerText: bannerAfterDoubleNullExit,
      },
    };

    console.log('Probe 5: Perfect time advantage probe (safe Nice vs bold Perfect on default)...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="screen-title"]');
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.screen === 'play');
    const niceRun = await playCourseDesk(page, { aimPerfectZone: false, targetProgress: 0.12 });
    await tapEl(page, '[data-testid="btn-again"]');
    await waitUntil(page, (s) => s.screen === 'play' && s.metrics.perfectCount === 0);
    const perfRun = await playCourseDesk(page, { aimPerfectZone: true });
    out.perfectTimeAdvantageProbe = {
      safeNice: niceRun,
      boldPerfect: perfRun,
      deltaSec: Math.round((perfRun.metrics.cleanRunTimeSec - niceRun.metrics.cleanRunTimeSec) * 100) / 100,
    };

    console.log('Probe 6: 3D ring gimmickPerfectZones sync & pon button single-stage glow...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="screen-title"]');
    await tapEl(page, '[data-testid="course-card-desk"]');
    await waitUntil(page, (s) => s.screen === 'play');
    {
      const checks = [];
      for (const [cid, idx, r, label] of [
        ['desk', 0, 0.2, 'desk_g1_before'],
        ['desk', 0, 0.55, 'desk_g1_perfect'],
        ['desk', 0, 0.85, 'desk_g1_after'],
        ['breakfast', 0, 0.5, 'bf_g1_perfect'],
        ['bath', 2, 0.8, 'bath_g3_perfect'],
      ]) {
        await page.evaluate(({ c, i, ratio }) => {
          const dbg = window.__OUCHI_MARBLE_DEBUG__;
          if (dbg.getState().courseId !== c) dbg.startCourse(c, 'side');
          else dbg.setCamera('side', true);
          dbg.seekToGimmick(i, ratio);
        }, { c: cid, i: idx, ratio: r });
        await page.waitForTimeout(35);
        const st = await getState(page);
        const dom = await page.evaluate(() => {
          const btn = document.querySelector('[data-testid="btn-pon"]');
          return {
            hasIsPerfectZone: btn?.classList.contains('is-perfect-zone') ?? false,
            boxShadow: btn ? window.getComputedStyle(btn).boxShadow : null,
          };
        });
        checks.push({
          label,
          gimmickId: st.activeGimmick?.id,
          expectedZone: st.balanceConfig.gimmickPerfectZones[st.activeGimmick?.id],
          perfectStartRatio: st.activeGimmick?.perfectStartRatio,
          perfectEndRatio: st.activeGimmick?.perfectEndRatio,
          isPerfectZone: st.activeGimmick?.isPerfectZone,
          ...dom,
        });
      }
      out.timingRingAndPonGlowProbe = {
        allZonesMatchConfig: checks.every(
          (c) =>
            c.expectedZone &&
            Math.abs(c.perfectStartRatio - c.expectedZone[0]) < 1e-6 &&
            Math.abs(c.perfectEndRatio - c.expectedZone[1]) < 1e-6
        ),
        anyPonPerfectZoneClass: checks.some((c) => c.hasIsPerfectZone),
        boxShadowIdentical: checks[0].boxShadow === checks[1].boxShadow,
        checks,
      };
    }

    // Probe 7a: marbleCount=3 persistence across reload
    console.log('Probe 7: marbleCount persistence & localStorage throwing environment fallback...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="btn-marble-count"]');
    await tapEl(page, '[data-testid="btn-marble-count"]');
    await page.waitForTimeout(100);
    const beforeReloadSt = await getState(page);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="btn-marble-count"]');
    const afterReloadSt = await getState(page);
    const afterReloadBtnText = (await page.locator('[data-testid="btn-marble-count"]').innerText()).trim();
    await ctx.close();

    // Probe 7b: localStorage throwing environment fallback
    {
      const ctxPriv = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const pagePriv = await ctxPriv.newPage();
      attachPageMonitors(pagePriv, 'probes-priv');
      const privErrors = [];
      pagePriv.on('pageerror', (e) => privErrors.push(String(e)));
      await pagePriv.addInitScript(() => {
        const thrower = () => {
          throw new DOMException('Blocked by private browsing', 'SecurityError');
        };
        Object.defineProperty(Storage.prototype, 'getItem', { value: thrower });
        Object.defineProperty(Storage.prototype, 'setItem', { value: thrower });
      });
      await pagePriv.goto(BASE_URL, { waitUntil: 'networkidle' });
      await pagePriv.waitForSelector('[data-testid="screen-title"]');
      await tapEl(pagePriv, '[data-testid="btn-mute"]');
      await tapEl(pagePriv, '[data-testid="btn-marble-count"]');
      await tapEl(pagePriv, '[data-testid="course-card-desk"]');
      await pagePriv.waitForTimeout(250);
      const privSt = await getState(pagePriv);
      out.localStorageFallbackAndMarblePersist = {
        marbleCountSetTo3: beforeReloadSt.marbleCount === 3,
        marbleCountPersistedAfterReload: afterReloadSt.marbleCount === 3 && afterReloadBtnText === '3こ',
        privPageErrors: privErrors,
        privMutedToggledInMemory: privSt.muted === true,
        privMarbleCountToggledInMemory: privSt.marbleCount === 3,
        privEnteredPlayOk: privSt.screen === 'play',
      };
      await ctxPriv.close();
    }

    // =========================================================================
    // PART B: Mobile Optimization Non-Regression Probes
    // =========================================================================

    // Probe 8: Canvas arbitrary-position touch ripple DOM display & cleanup
    console.log('Probe 8: Canvas touch ripple DOM display & cleanup...');
    {
      const rippleResults = {};
      for (const cfg of [
        { name: 'portrait_390x844', vp: { width: 390, height: 844 }, tapPt: { x: 195, y: 360 } },
        { name: 'landscape_844x390', vp: { width: 844, height: 390 }, tapPt: { x: 422, y: 190 } },
      ]) {
        const mCtx = await browser.newContext({
          viewport: cfg.vp,
          hasTouch: true,
          isMobile: true,
        });
        const mPage = await mCtx.newPage();
        attachPageMonitors(mPage, `probe-ripple-${cfg.name}`);
        await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
        await mPage.waitForSelector('[data-testid="screen-title"]');
        await tapEl(mPage, '[data-testid="course-card-desk"]', true);
        await waitUntil(mPage, (s) => s.screen === 'play' && s.phase === 'running', 6000, 20);

        await mPage.evaluate(() => {
          window.__RIPPLE_LOG__ = [];
          const layer = document.querySelector('.tap-ripple-layer');
          if (!layer) return;
          const obs = new MutationObserver((muts) => {
            for (const m of muts) {
              for (const node of m.addedNodes) {
                if (node instanceof HTMLElement && node.classList.contains('canvas-tap-ripple')) {
                  window.__RIPPLE_LOG__.push({
                    className: node.className,
                    left: node.style.left,
                    top: node.style.top,
                    ts: performance.now(),
                  });
                }
              }
            }
          });
          obs.observe(layer, { childList: true });
        });

        await mPage.touchscreen.tap(cfg.tapPt.x, cfg.tapPt.y);
        await mPage.waitForTimeout(30);
        const earlyImmediateCount = await mPage.locator('.tap-ripple-layer .canvas-tap-ripple').count();
        if (cfg.name === 'portrait_390x844') {
          await mPage.screenshot({ path: join(SCREENSHOTS_DIR, 'probe-mobile-port-390x844-tap-ripple-early.png') });
        }
        await mPage.waitForTimeout(550);
        const afterCleanupCount1 = await mPage.locator('.tap-ripple-layer .canvas-tap-ripple').count();

        await mPage.evaluate(() => {
          window.__OUCHI_MARBLE_DEBUG__.seekToGimmick(0, 0.55);
        });
        await mPage.waitForTimeout(30);
        const perfectPt = { x: Math.round(cfg.vp.width * 0.35), y: Math.round(cfg.vp.height * 0.45) };
        await mPage.touchscreen.tap(perfectPt.x, perfectPt.y);
        await mPage.waitForTimeout(30);
        const perfectImmediateCount = await mPage.locator('.tap-ripple-layer .canvas-tap-ripple').count();
        if (cfg.name === 'landscape_844x390') {
          await mPage.screenshot({ path: join(SCREENSHOTS_DIR, 'probe-mobile-land-844x390-tap-ripple-perfect.png') });
        }
        await mPage.waitForTimeout(550);
        const afterCleanupCount2 = await mPage.locator('.tap-ripple-layer .canvas-tap-ripple').count();

        const rippleLog = await mPage.evaluate(() => window.__RIPPLE_LOG__);
        rippleResults[cfg.name] = {
          earlyTapPt: cfg.tapPt,
          perfectTapPt: perfectPt,
          earlyImmediateCount,
          afterCleanupCount1,
          perfectImmediateCount,
          afterCleanupCount2,
          recordedRipples: rippleLog,
          earlyCoordsMatch:
            rippleLog[0] != null &&
            Math.abs(parseFloat(rippleLog[0].left) - cfg.tapPt.x) <= 2 &&
            Math.abs(parseFloat(rippleLog[0].top) - cfg.tapPt.y) <= 2,
          perfectOrNiceToneCorrect: rippleLog.some((r) => r.className.includes('tone-perfect') || r.className.includes('tone-nice')),
          earlyToneCorrect: rippleLog.some((r) => r.className.includes('tone-early')),
          zeroLeakAfterAnimation: afterCleanupCount1 === 0 && afterCleanupCount2 === 0,
        };
        await mCtx.close();
      }
      out.tapRippleProbe = rippleResults;
    }

    // Probe 9: Portrait <-> Landscape Rotation/Resize DOM relocation & 3D canvas tracking
    console.log('Probe 9: Rotation/Resize DOM relocation & 3D canvas tracking...');
    {
      const rCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
      });
      const rPage = await rCtx.newPage();
      attachPageMonitors(rPage, 'probe-rotation');
      await rPage.goto(BASE_URL, { waitUntil: 'networkidle' });
      await rPage.waitForSelector('[data-testid="screen-title"]');
      await tapEl(rPage, '[data-testid="course-card-desk"]', true);
      await waitUntil(rPage, (s) => s.screen === 'play' && s.phase === 'running', 6000, 20);
      await tapEl(rPage, '[data-testid="cam-btn-overview"]', true);
      await rPage.waitForTimeout(350);

      const playSteps = [];
      const sequence = [
        { label: 'play_port_390x844', w: 390, h: 844, expectCamParent: 'hud-bottom', snapName: 'probe-rotate-01-play-390x844.png' },
        { label: 'play_land_844x390', w: 844, h: 390, expectCamParent: 'hud-bottom', snapName: 'probe-rotate-02-play-844x390.png' },
        { label: 'play_pc_1280x720', w: 1280, h: 720, expectCamParent: 'hud-top', snapName: null },
        { label: 'play_port_375x667', w: 375, h: 667, expectCamParent: 'hud-bottom', snapName: null },
        { label: 'play_land_667x375', w: 667, h: 375, expectCamParent: 'hud-bottom', snapName: 'probe-rotate-03-play-667x375.png' },
      ];

      for (const step of sequence) {
        await rPage.setViewportSize({ width: step.w, height: step.h });
        await rPage.evaluate(() => {
          window.dispatchEvent(new Event('orientationchange'));
        });
        await rPage.waitForTimeout(420);
        const snapInfo = await inspectViewportDomAndCanvas(rPage);
        if (step.snapName) {
          await rPage.screenshot({ path: join(SCREENSHOTS_DIR, step.snapName) });
        }
        playSteps.push({
          ...step,
          ...snapInfo,
          camParentMatchesExpected: snapInfo.camParentClass === step.expectCamParent,
          canvasMatchesViewport: snapInfo.canvasCssW === step.w && snapInfo.canvasCssH === step.h,
          dprClampedLe175: snapInfo.effectiveDprX <= 1.76 && snapInfo.effectiveDprY <= 1.76,
        });
      }

      // Replay rotation test
      await rPage.setViewportSize({ width: 390, height: 844 });
      await rPage.waitForTimeout(250);
      for (const idx of [0, 1, 2]) {
        await rPage.evaluate((i) => {
          window.__OUCHI_MARBLE_DEBUG__.seekToGimmick(i, 0.55);
          window.__OUCHI_MARBLE_DEBUG__.triggerPon();
        }, idx);
        await rPage.waitForTimeout(100);
      }
      await rPage.evaluate(() => {
        window.__OUCHI_MARBLE_DEBUG__.stepSimulation(8);
      });
      await waitUntil(rPage, (s) => s.screen === 'goal', 10000, 30);
      await tapEl(rPage, '[data-testid="btn-fp-replay"]', true);
      await waitUntil(rPage, (s) => s.screen === 'replay', 5000, 20);

      const replaySteps = [];
      for (const step of [
        { label: 'replay_port_390x844', w: 390, h: 844, expectCamParent: 'replay-bottom' },
        { label: 'replay_land_844x390', w: 844, h: 390, expectCamParent: 'replay-bottom' },
        { label: 'replay_pc_1280x720', w: 1280, h: 720, expectCamParent: 'hud-top-right replay-top-right' },
        { label: 'replay_land_667x375', w: 667, h: 375, expectCamParent: 'replay-bottom' },
      ]) {
        await rPage.setViewportSize({ width: step.w, height: step.h });
        await rPage.evaluate(() => {
          window.dispatchEvent(new Event('orientationchange'));
        });
        await rPage.waitForTimeout(420);
        const snapInfo = await inspectViewportDomAndCanvas(rPage);
        replaySteps.push({
          ...step,
          ...snapInfo,
          camParentMatchesExpected: snapInfo.camParentClass === step.expectCamParent,
          canvasMatchesViewport: snapInfo.canvasCssW === step.w && snapInfo.canvasCssH === step.h,
        });
      }

      out.rotationResizeProbe = {
        allPlayStepsPass: playSteps.every(
          (s) =>
            s.camParentMatchesExpected &&
            s.canvasMatchesViewport &&
            s.clippedCount === 0 &&
            s.minSizeFailCount === 0 &&
            s.overlaps === 0 &&
            s.smallGaps === 0 &&
            s.dprClampedLe175
        ),
        allReplayStepsPass: replaySteps.every(
          (s) =>
            s.camParentMatchesExpected &&
            s.canvasMatchesViewport &&
            s.clippedCount === 0 &&
            s.minSizeFailCount === 0 &&
            s.overlaps === 0 &&
            s.smallGaps === 0
        ),
        playSteps,
        replaySteps,
      };
      await rCtx.close();
    }

    // Probe 10: Multi-touch duplicate prevention (canvas, btn-mute, btn-pon, btn-marble-count)
    console.log('Probe 10: Multi-touch duplicate prevention...');
    {
      const mtCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const mtPage = await mtCtx.newPage();
      attachPageMonitors(mtPage, 'probe-multitouch');
      await mtPage.goto(BASE_URL, { waitUntil: 'networkidle' });
      await mtPage.waitForSelector('[data-testid="btn-marble-count"]');

      // 10a. Simultaneous 2 fingers on btn-marble-count (must toggle 1 -> 3 ONCE, not back to 1)
      const btnMarbleMulti = await mtPage.evaluate(async () => {
        const btn = document.querySelector('[data-testid="btn-marble-count"]');
        const r = btn.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const before = window.__OUCHI_MARBLE_DEBUG__.getState().marbleCount;
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 401, pointerType: 'touch', clientX: cx - 5, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 402, pointerType: 'touch', clientX: cx + 5, clientY: cy }));
        const after2Fingers = window.__OUCHI_MARBLE_DEBUG__.getState().marbleCount;
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 401, pointerType: 'touch', clientX: cx - 5, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 402, pointerType: 'touch', clientX: cx + 5, clientY: cy }));
        await new Promise((res) => setTimeout(res, 90));
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 403, pointerType: 'touch', clientX: cx, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 403, pointerType: 'touch', clientX: cx, clientY: cy }));
        const afterSecondTap = window.__OUCHI_MARBLE_DEBUG__.getState().marbleCount;
        return { before, after2Fingers, afterSecondTap };
      });

      await tapEl(mtPage, '[data-testid="course-card-desk"]', true);
      await waitUntil(mtPage, (s) => s.screen === 'play' && s.phase === 'running', 6000, 20);

      // 10b. Simultaneous 2 fingers on canvas
      const canvasMulti = await mtPage.evaluate(async () => {
        const canvas = document.querySelector('[data-testid="game-canvas"]');
        const layer = document.querySelector('.tap-ripple-layer');
        let rippleCreated = 0;
        const obs = new MutationObserver((muts) => {
          for (const m of muts) {
            for (const n of m.addedNodes) {
              if (n instanceof HTMLElement && n.classList.contains('canvas-tap-ripple')) rippleCreated += 1;
            }
          }
        });
        obs.observe(layer, { childList: true });

        const before = window.__OUCHI_MARBLE_DEBUG__.getState().metrics.earlyTapCount;
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 101, pointerType: 'touch', clientX: 140, clientY: 340 }));
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 102, pointerType: 'touch', clientX: 250, clientY: 360 }));
        const during = window.__OUCHI_MARBLE_DEBUG__.getState().metrics.earlyTapCount;
        canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 101, pointerType: 'touch', clientX: 140, clientY: 340 }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 102, pointerType: 'touch', clientX: 250, clientY: 360 }));

        await new Promise((r) => setTimeout(r, 15));
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 103, pointerType: 'touch', clientX: 180, clientY: 350 }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 103, pointerType: 'touch', clientX: 180, clientY: 350 }));
        const afterDebounce = window.__OUCHI_MARBLE_DEBUG__.getState().metrics.earlyTapCount;

        await new Promise((r) => setTimeout(r, 420));
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 104, pointerType: 'touch', clientX: 195, clientY: 350 }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 104, pointerType: 'touch', clientX: 195, clientY: 350 }));
        const afterRecovery = window.__OUCHI_MARBLE_DEBUG__.getState().metrics.earlyTapCount;
        obs.disconnect();

        return {
          before,
          deltaAfterSimultaneous2Fingers: during - before,
          deltaAfterRapidWithin55ms: afterDebounce - before,
          deltaAfterRecoveryTap: afterRecovery - afterDebounce,
          rippleCreatedDuringSimultaneousAndRecovery: rippleCreated,
        };
      });

      // 10c. Simultaneous 2 fingers on btn-mute
      const btnMuteMulti = await mtPage.evaluate(async () => {
        const btn = document.querySelector('[data-testid="btn-mute"]');
        const r = btn.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const mutedBefore = window.__OUCHI_MARBLE_DEBUG__.getState().muted;
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 201, pointerType: 'touch', clientX: cx - 5, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 202, pointerType: 'touch', clientX: cx + 5, clientY: cy }));
        const mutedAfter2Fingers = window.__OUCHI_MARBLE_DEBUG__.getState().muted;
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 201, pointerType: 'touch', clientX: cx - 5, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 202, pointerType: 'touch', clientX: cx + 5, clientY: cy }));
        await new Promise((r) => setTimeout(r, 90));
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 203, pointerType: 'touch', clientX: cx, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 203, pointerType: 'touch', clientX: cx, clientY: cy }));
        const mutedAfterSecondTap = window.__OUCHI_MARBLE_DEBUG__.getState().muted;
        return { mutedBefore, mutedAfter2Fingers, mutedAfterSecondTap };
      });

      // 10d. Simultaneous 2 fingers on btn-pon
      await mtPage.waitForTimeout(450);
      const btnPonMulti = await mtPage.evaluate(() => {
        const btn = document.querySelector('[data-testid="btn-pon"]');
        const r = btn.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const before = window.__OUCHI_MARBLE_DEBUG__.getState().metrics.earlyTapCount;
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 301, pointerType: 'touch', clientX: cx - 8, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 302, pointerType: 'touch', clientX: cx + 8, clientY: cy }));
        const after = window.__OUCHI_MARBLE_DEBUG__.getState().metrics.earlyTapCount;
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 301, pointerType: 'touch', clientX: cx - 8, clientY: cy }));
        btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 302, pointerType: 'touch', clientX: cx + 8, clientY: cy }));
        return { deltaAfterSimultaneous2Fingers: after - before };
      });

      out.multiTouchGuardProbe = {
        btnMarbleMulti,
        canvasMulti,
        btnMuteMulti,
        btnPonMulti,
        allPassed:
          btnMarbleMulti.before === 1 &&
          btnMarbleMulti.after2Fingers === 3 &&
          btnMarbleMulti.afterSecondTap === 1 &&
          canvasMulti.deltaAfterSimultaneous2Fingers === 1 &&
          canvasMulti.deltaAfterRapidWithin55ms === 1 &&
          canvasMulti.deltaAfterRecoveryTap === 1 &&
          btnMuteMulti.mutedBefore === false &&
          btnMuteMulti.mutedAfter2Fingers === true &&
          btnMuteMulti.mutedAfterSecondTap === false &&
          btnPonMulti.deltaAfterSimultaneous2Fingers === 1,
      };
      await mtCtx.close();
    }

    // Probe 11: DPR clamp <= 1.75 on mobile (deviceScaleFactor=3) vs <= 2.0 on PC
    console.log('Probe 11: DPR clamp verification (mobile <= 1.75 vs PC <= 2.0)...');
    {
      const dprChecks = [];
      const cases = [
        { name: 'mobile_port_390x844_dpr3', vp: { width: 390, height: 844 }, hasTouch: true, isMobile: true, dsf: 3, maxAllowed: 1.75 },
        { name: 'mobile_port_375x667_dpr3', vp: { width: 375, height: 667 }, hasTouch: true, isMobile: true, dsf: 3, maxAllowed: 1.75 },
        { name: 'mobile_land_844x390_dpr3', vp: { width: 844, height: 390 }, hasTouch: true, isMobile: true, dsf: 3, maxAllowed: 1.75 },
        { name: 'mobile_land_667x375_dpr3', vp: { width: 667, height: 375 }, hasTouch: true, isMobile: true, dsf: 3, maxAllowed: 1.75 },
        { name: 'pc_1280x720_dpr3', vp: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, dsf: 3, maxAllowed: 2.0 },
      ];
      for (const c of cases) {
        const dCtx = await browser.newContext({
          viewport: c.vp,
          hasTouch: c.hasTouch,
          isMobile: c.isMobile,
          deviceScaleFactor: c.dsf,
        });
        const dPage = await dCtx.newPage();
        attachPageMonitors(dPage, `probe-dpr-${c.name}`);
        await dPage.goto(BASE_URL, { waitUntil: 'networkidle' });
        await dPage.waitForSelector('[data-testid="screen-title"]');
        await dPage.waitForTimeout(150);
        const info = await inspectViewportDomAndCanvas(dPage);
        dprChecks.push({
          name: c.name,
          requestedDsf: c.dsf,
          windowDpr: info.devicePixelRatio,
          pointerCoarse: info.pointerCoarse,
          canvasCss: `${info.canvasCssW}x${info.canvasCssH}`,
          canvasBacking: `${info.canvasBackingW}x${info.canvasBackingH}`,
          effectiveDprX: info.effectiveDprX,
          effectiveDprY: info.effectiveDprY,
          maxAllowed: c.maxAllowed,
          pass: info.effectiveDprX <= c.maxAllowed + 0.01 && info.effectiveDprY <= c.maxAllowed + 0.01,
        });
        await dCtx.close();
      }
      out.dprClampProbe = {
        allPassed: dprChecks.every((x) => x.pass),
        checks: dprChecks,
      };
    }

    // Probe 12: Course name truncation across all 4 mobile viewports x 3 courses
    console.log('Probe 12: Course name truncation check across all 4 mobile viewports...');
    {
      const trunc = {};
      for (const cfg of [
        { name: 'port_390x844', vp: { width: 390, height: 844 } },
        { name: 'port_375x667', vp: { width: 375, height: 667 } },
        { name: 'land_844x390', vp: { width: 844, height: 390 } },
        { name: 'land_667x375', vp: { width: 667, height: 375 } },
      ]) {
        const tCtx = await browser.newContext({ viewport: cfg.vp, hasTouch: true, isMobile: true });
        const tPage = await tCtx.newPage();
        attachPageMonitors(tPage, `probe-trunc-${cfg.name}`);
        await tPage.goto(BASE_URL, { waitUntil: 'networkidle' });
        await tPage.waitForSelector('[data-testid="screen-title"]');
        trunc[cfg.name] = {};
        for (const cid of ['desk', 'breakfast', 'bath']) {
          await tapEl(tPage, `[data-testid="course-card-${cid}"]`, true);
          await tPage.waitForSelector('[data-testid="hud-course-name"]');
          await tPage.waitForTimeout(80);
          trunc[cfg.name][cid] = await tPage.evaluate(() => {
            const el = document.querySelector('[data-testid="hud-course-name"]');
            return {
              text: el?.textContent,
              scrollWidth: el?.scrollWidth,
              clientWidth: el?.clientWidth,
              truncated: (el?.scrollWidth ?? 0) > (el?.clientWidth ?? 0) + 1,
            };
          });
          await tapEl(tPage, '[data-testid="btn-back"]', true);
          await tPage.waitForSelector('[data-testid="screen-title"]');
        }
        await tCtx.close();
      }
      out.mobileCourseNameTruncation = trunc;
    }

    const outPath = join(ARTIFACTS_DIR, 'browser-probes-rev4.json');
    writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf-8');
    console.log(`Probes Rev4 written to ${outPath}`);
    console.log(
      `Summary: engine=${out.physicsEngineDetected}, defaultMarble=${out.defaultMarbleCountDetected}, http404=${out.http404Urls.length}, consoleErrors=${out.consoleErrors.length}, pageErrors=${out.pageErrors.length}, external=${out.externalRequests.length}, instantDist50ms=${out.instantCameraProbe.distFromTargetAt50ms}, spam02DefCleared=${out.cleanSpam02sDefault.cleared}, spam045DefCleared=${out.cleanSpam045sDefault.cleared}, earlyRecCleared=${out.singleEarlyTapRecoveryDefault.cleared}, niceDoubleEarly=${out.doubleTapAfterNiceProbe.defaultConfig.earlyTapIncremented}/${out.doubleTapAfterNiceProbe.nullExitRunningPhaseGuard.earlyTapIncremented}, perfDeltaSec=${out.perfectTimeAdvantageProbe.deltaSec}, ripplePass=${Object.values(out.tapRippleProbe).every((r) => r.earlyImmediateCount > 0 && r.zeroLeakAfterAnimation && r.earlyCoordsMatch)}, rotationPass=${out.rotationResizeProbe.allPlayStepsPass && out.rotationResizeProbe.allReplayStepsPass}, multiTouchPass=${out.multiTouchGuardProbe.allPassed}, dprPass=${out.dprClampProbe.allPassed}`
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
