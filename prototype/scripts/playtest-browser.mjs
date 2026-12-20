import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTOTYPE_DIR = resolve(__dirname, '..');
const ARTIFACTS_DIR = resolve(PROTOTYPE_DIR, 'playtest-artifacts');
const SCREENSHOTS_DIR = resolve(ARTIFACTS_DIR, 'screenshots-rev2');
const PORT = 4179;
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
          if (existsSync(candidate)) {
            return await import(pathToFileURL(candidate).href);
          }
          const cjs = join(npxDir, entry, 'node_modules', 'playwright', 'index.js');
          if (existsSync(cjs)) {
            return require(cjs);
          }
        }
      }
    }
    throw new Error('Playwright module not found. Install playwright or set NODE_PATH.');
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
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs}ms`);
}

function startPreviewServer() {
  const isWin = process.platform === 'win32';
  const child = isWin
    ? spawn('cmd.exe', ['/c', 'npm.cmd', 'run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
        cwd: PROTOTYPE_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
        cwd: PROTOTYPE_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
  return child;
}

function stopPreviewServer(child) {
  if (!child || child.pid == null) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // already stopped
  }
}

const results = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE_URL,
  defaultPreset: null,
  consoleErrors: [],
  pageErrors: [],
  httpErrors: [],
  requestFailed: [],
  externalRequests: [],
  kanjiFindings: [],
  wordBreakFindings: [],
  ponPerfectZoneClassSeenCount: 0,
  inputChecks: { sent: 0, recognized: 0, dropped: [] },
  webglCheck: null,
  layoutAudits: [],
  replayButtonSummary: [],
  tabletOverviewCameras: {},
  screenshots: [],
  e2e: {},
  playstyles: {},
  mobilePortraitCourses: {},
};

function attachMonitors(page, contextLabel) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      results.consoleErrors.push({ context: contextLabel, text: msg.text() });
    }
  });
  page.on('pageerror', (err) => {
    results.pageErrors.push({ context: contextLabel, message: String(err) });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      results.httpErrors.push({ context: contextLabel, status: res.status(), url: res.url() });
    }
  });
  page.on('requestfailed', (req) => {
    results.requestFailed.push({
      context: contextLabel,
      url: req.url(),
      reason: req.failure()?.errorText ?? 'unknown',
    });
  });
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return;
    try {
      const parsed = new URL(u);
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        results.externalRequests.push({ context: contextLabel, url: u });
      }
    } catch {
      results.externalRequests.push({ context: contextLabel, url: u });
    }
  });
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
  throw new Error(`waitUntil timed out after ${timeoutMs}ms. Last state: ${JSON.stringify({ screen: last.screen, courseId: last.courseId, phase: last.phase, segIndex: last.segIndex, segT: last.segT, activeGimmick: last.activeGimmick?.id })}`);
}

async function snap(page, filename, description) {
  const fullPath = join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: fullPath });
  results.screenshots.push({ filename, path: fullPath, description });
  return fullPath;
}

async function recordInput(label, ok, detail = '') {
  results.inputChecks.sent += 1;
  if (ok) {
    results.inputChecks.recognized += 1;
  } else {
    results.inputChecks.dropped.push({ label, detail });
  }
}

async function tapElement(page, selector, useTouch = false) {
  const loc = page.locator(selector);
  await loc.waitFor({ state: 'visible', timeout: 5000 });
  const box = await loc.boundingBox();
  if (!box) throw new Error(`No bounding box for ${selector}`);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (useTouch) {
    await page.touchscreen.tap(cx, cy);
  } else {
    await page.mouse.click(cx, cy);
  }
}

async function tabToTestId(page, targetTestId, maxTabs = 20) {
  const trail = [];
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(30);
    const active = await page.evaluate(() => {
      const el = document.activeElement;
      return el instanceof HTMLElement ? (el.dataset.testid || el.tagName) : null;
    });
    trail.push(active);
    if (active === targetTestId) {
      return { found: true, tabs: i + 1, trail };
    }
  }
  return { found: false, tabs: maxTabs, trail };
}

async function auditLayout(page, label, viewport) {
  const audit = await page.evaluate(({ vw, vh }) => {
    const kanjiRe = /[\u4E00-\u9FFF\u3400-\u4DBF]/g;
    const bodyText = document.body.innerText || '';
    const textKanji = [...new Set(bodyText.match(kanjiRe) || [])];
    const ariaKanji = [];
    for (const el of document.querySelectorAll('[aria-label]')) {
      const val = el.getAttribute('aria-label') || '';
      const m = val.match(kanjiRe);
      if (m) ariaKanji.push({ label: val, chars: [...new Set(m)] });
    }

    const isVisible = (el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const getTextLineCount = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      // Group rects by vertical band (within 3px) to avoid double counting inline elements
      const lines = [];
      for (const r of rects) {
        if (!lines.some((y) => Math.abs(y - r.top) < 3)) {
          lines.push(r.top);
        }
      }
      return lines.length;
    };

    const wordBreakIssues = [];
    // 1. Title word spans must never wrap mid-word
    for (const tw of document.querySelectorAll('.app-title .title-word')) {
      if (!isVisible(tw)) continue;
      const lines = getTextLineCount(tw);
      if (lines > 1) {
        wordBreakIssues.push({ selector: '.title-word', text: tw.textContent?.trim(), lines });
      }
    }
    // 2. Pon button label spans must never wrap mid-word
    const ponLabel = document.querySelector('.pon-label');
    if (ponLabel && isVisible(ponLabel)) {
      const sub = ponLabel.querySelector('.pon-line-sub');
      const main = ponLabel.querySelector('.pon-line-main');
      if (sub && main) {
        const subLines = getTextLineCount(sub);
        const mainLines = getTextLineCount(main);
        if (subLines > 1) wordBreakIssues.push({ selector: '.pon-line-sub', text: sub.textContent?.trim(), lines: subLines });
        if (mainLines > 1) wordBreakIssues.push({ selector: '.pon-line-main', text: main.textContent?.trim(), lines: mainLines });
      } else {
        const lines = getTextLineCount(ponLabel);
        if (lines > 1) wordBreakIssues.push({ selector: '.pon-label', text: ponLabel.textContent?.trim(), lines });
      }
    }
    // 3. Single-phrase UI chips/buttons that must stay unbroken
    const singleLineSelectors = [
      '.hud-btn .btn-txt',
      '.hud-btn.smooth-btn',
      '.replay-badge',
      '.card-best-perfect span',
      '.card-best-time',
      '.goal-new-best-badge span',
      '.replay-bottom .goal-btn',
    ];
    for (const sel of singleLineSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisible(el)) continue;
        const lines = getTextLineCount(el);
        if (lines > 1) {
          wordBreakIssues.push({ selector: sel, text: el.textContent?.trim(), lines });
        }
      }
    }

    const ponBtnEl = document.querySelector('[data-testid="btn-pon"]');
    const ponHasPerfectZoneClass = ponBtnEl ? ponBtnEl.classList.contains('is-perfect-zone') : false;

    const buttons = [];
    for (const btn of document.querySelectorAll('button')) {
      if (!isVisible(btn)) continue;
      const r = btn.getBoundingClientRect();
      const id = btn.dataset.testid || btn.className || btn.textContent?.trim();
      const clipped = r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1;
      const isPon = btn.dataset.testid === 'btn-pon';
      // For btn-pon, check .pon-label overflow instead of decorative .pon-ripple { inset: -6px }
      const overflowTarget = isPon ? (btn.querySelector('.pon-label') || btn) : btn;
      const overflow =
        overflowTarget.scrollWidth > overflowTarget.clientWidth + 2 ||
        overflowTarget.scrollHeight > overflowTarget.clientHeight + 2;
      const minExpected = isPon ? (vh <= 480 ? 76 : 88) : 56;
      const minSizeOk = r.width >= minExpected - 0.5 && r.height >= minExpected - 0.5;
      buttons.push({
        id,
        text: (btn.textContent || '').trim().replace(/\s+/g, ' '),
        left: Math.round(r.left * 10) / 10,
        top: Math.round(r.top * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        minExpected,
        minSizeOk,
        clipped,
        overflow,
      });
    }

    const overlaps = [];
    const smallGaps = [];
    for (let i = 0; i < buttons.length; i++) {
      for (let j = i + 1; j < buttons.length; j++) {
        const a = buttons[i];
        const b = buttons[j];
        const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
        const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
        if (dx === 0 && dy === 0) {
          const ow = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oh = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ow > 1 && oh > 1) {
            overlaps.push({ a: a.id, b: b.id, overlapW: Math.round(ow), overlapH: Math.round(oh) });
          }
        } else {
          const sameRow = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
          const sameCol = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4;
          if (sameRow && dx > 0 && dx < 11.5) {
            smallGaps.push({ a: a.id, b: b.id, axis: 'x', gapPx: Math.round(dx * 10) / 10 });
          }
          if (sameCol && dy > 0 && dy < 11.5) {
            smallGaps.push({ a: a.id, b: b.id, axis: 'y', gapPx: Math.round(dy * 10) / 10 });
          }
        }
      }
    }

    const uiBoxes = [];
    const selectors = [
      '.title-logo-box',
      '.title-cam-selector',
      '.portrait-hint',
      '.hud-course-chip',
      '.hud-progress-wrap',
      '.hud-banner',
      '.goal-card',
      '.goal-new-best-badge',
      '.replay-badge',
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        uiBoxes.push({
          selector: sel,
          left: Math.round(r.left * 10) / 10,
          top: Math.round(r.top * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
          clipped: r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1,
          scrollOverflow: el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2,
        });
      }
    }

    let playViewMetrics = null;
    const hudTop = document.querySelector('.hud-top');
    const ponBtn = document.querySelector('[data-testid="btn-pon"]');
    if (hudTop && isVisible(hudTop) && ponBtn && isVisible(ponBtn)) {
      let topMaxBottom = 0;
      for (const child of hudTop.querySelectorAll('button, .hud-course-chip, .hud-progress-wrap')) {
        if (isVisible(child)) {
          topMaxBottom = Math.max(topMaxBottom, child.getBoundingClientRect().bottom);
        }
      }
      const ponRect = ponBtn.getBoundingClientRect();
      const clearHeight = Math.max(0, ponRect.top - topMaxBottom);
      playViewMetrics = {
        topHudMaxBottomPx: Math.round(topMaxBottom * 10) / 10,
        ponTopPx: Math.round(ponRect.top * 10) / 10,
        ponSizePx: `${Math.round(ponRect.width)}x${Math.round(ponRect.height)}`,
        clearHeightPx: Math.round(clearHeight * 10) / 10,
        clearHeightPct: Math.round((clearHeight / vh) * 1000) / 10,
      };
    }

    const replayAgain = buttons.find((b) => b.id === 'btn-replay-again') || null;
    const replayDone = buttons.find((b) => b.id === 'btn-replay-done') || null;
    const replayButtons =
      replayAgain && replayDone
        ? {
            againWidth: replayAgain.width,
            againHeight: replayAgain.height,
            doneWidth: replayDone.width,
            doneHeight: replayDone.height,
            gapPx: Math.round((replayDone.left - replayAgain.right) * 10) / 10,
          }
        : null;

    const portraitHintEl = document.querySelector('[data-testid="portrait-hint"]');
    const portraitHintVisible = portraitHintEl ? isVisible(portraitHintEl) : null;

    const screenEl = document.querySelector('.screen');
    const screenScrollOverflow = screenEl
      ? {
          overflowX: screenEl.scrollWidth > screenEl.clientWidth + 2,
          overflowY: screenEl.scrollHeight > screenEl.clientHeight + 2,
          scrollW: screenEl.scrollWidth,
          clientW: screenEl.clientWidth,
          scrollH: screenEl.scrollHeight,
          clientH: screenEl.clientHeight,
        }
      : null;

    return {
      textKanji,
      ariaKanji,
      wordBreakIssues,
      ponHasPerfectZoneClass,
      buttonCount: buttons.length,
      minSizeFailures: buttons.filter((b) => !b.minSizeOk),
      clippedButtons: buttons.filter((b) => b.clipped),
      overflowButtons: buttons.filter((b) => b.overflow),
      overlaps,
      smallGaps,
      clippedBoxes: uiBoxes.filter((b) => b.clipped),
      overflowBoxes: uiBoxes.filter((b) => b.scrollOverflow),
      uiBoxes,
      playViewMetrics,
      replayButtons,
      portraitHintVisible,
      screenScrollOverflow,
      buttons,
    };
  }, { vw: viewport.width, vh: viewport.height });

  if (audit.textKanji.length > 0 || audit.ariaKanji.length > 0) {
    results.kanjiFindings.push({ label, textKanji: audit.textKanji, ariaKanji: audit.ariaKanji });
  }
  if (audit.wordBreakIssues.length > 0) {
    results.wordBreakFindings.push({ label, issues: audit.wordBreakIssues });
  }
  if (audit.ponHasPerfectZoneClass) {
    results.ponPerfectZoneClassSeenCount += 1;
  }
  if (audit.replayButtons) {
    results.replayButtonSummary.push({ label, viewport, ...audit.replayButtons });
  }

  results.layoutAudits.push({ label, viewport, ...audit });
  return audit;
}

async function playCourseRealTime(page, {
  courseId,
  targetProgress = 0.62,
  aimPerfectZone = false,
  inputModes = ['space', 'canvas', 'ponBtn'],
  useTouch = false,
  cameraPlan = null,
  viewport = { width: 1280, height: 720 },
  afterNiceDoubleTap = false,
}) {
  const events = [];
  const handledGimmickKeys = new Set();
  const switchedCameraKeys = new Set();
  const startWall = Date.now();
  let doubleTapObserved = null;

  while (Date.now() - startWall < 35000) {
    const st = await getState(page);
    if (st.screen === 'goal') {
      return { cleared: true, state: st, events, doubleTapObserved };
    }
    if (st.screen !== 'play') {
      throw new Error(`Unexpected screen ${st.screen} during playCourseRealTime(${courseId})`);
    }

    if (cameraPlan) {
      for (const step of cameraPlan) {
        const key = `${step.segIndex}:${step.mode}`;
        if (!switchedCameraKeys.has(key) && st.segIndex >= step.segIndex) {
          switchedCameraKeys.add(key);
          if (step.via === 'key') {
            const keyMap = { first: 'Digit1', third: 'Digit2', side: 'Digit3', overview: 'Digit4' };
            await page.keyboard.press(keyMap[step.mode]);
          } else {
            await tapElement(page, `[data-testid="cam-btn-${step.mode}"]`, useTouch);
          }
          await page.waitForTimeout(40);
          const after = await getState(page);
          await recordInput(`camPlan:${courseId}:${step.mode}`, after.cameraMode === step.mode);
          events.push({ type: 'cam_switch', mode: step.mode, actual: after.cameraMode, segIndex: st.segIndex });
        }
      }
    }

    if (st.phase === 'running' && st.activeGimmick) {
      const g = st.activeGimmick;
      if (g.isPerfectZone) {
        const hasPerfClass = await page.evaluate(() =>
          document.querySelector('[data-testid="btn-pon"]')?.classList.contains('is-perfect-zone') ?? false
        );
        if (hasPerfClass) results.ponPerfectZoneClassSeenCount += 1;
      }

      const attemptKey = `${g.id}:${st.metrics.failCount}`;
      const readyToTap = aimPerfectZone
        ? g.isPerfectZone && g.windowProgress >= g.perfectStartRatio + 0.04
        : g.windowProgress >= targetProgress;

      if (!handledGimmickKeys.has(attemptKey) && readyToTap) {
        handledGimmickKeys.add(attemptKey);
        const idx = st.metrics.perfectCount + st.metrics.niceCount;
        const mode = inputModes[idx % inputModes.length];
        const beforeSum = st.metrics.perfectCount + st.metrics.niceCount;

        if (mode === 'space') {
          await page.keyboard.press('Space');
        } else if (mode === 'enter') {
          await page.keyboard.press('Enter');
        } else if (mode === 'ponBtn') {
          await tapElement(page, '[data-testid="btn-pon"]', useTouch);
        } else if (mode === 'canvas') {
          const cx = Math.round(viewport.width * 0.5);
          const cy = Math.round(viewport.height * 0.5);
          if (useTouch) {
            await page.touchscreen.tap(cx, cy);
          } else {
            await page.mouse.click(cx, cy);
          }
        }

        await page.waitForTimeout(40);
        const after = await getState(page);
        const afterSum = after.metrics.perfectCount + after.metrics.niceCount;
        const hit = afterSum > beforeSum;
        await recordInput(`pon:${courseId}:${g.id}:${mode}`, hit, `before=${beforeSum} after=${afterSum} windowP=${g.windowProgress}`);
        events.push({
          type: 'pon',
          gimmickId: g.id,
          mode,
          hit,
          judgment: after.lastJudgment?.type,
          windowProgress: g.windowProgress,
        });

        if (afterNiceDoubleTap && idx === 0 && after.lastJudgment?.type === 'nice') {
          await page.waitForTimeout(80);
          const beforeEarly = after.metrics.earlyTapCount;
          await page.keyboard.press('Space');
          await page.waitForTimeout(40);
          const after2 = await getState(page);
          const banner2 = await page.locator('[data-testid="hud-banner"]').innerText();
          doubleTapObserved = {
            gimmickId: g.id,
            phaseAfterNice: after.phase,
            earlyTapIncremented: after2.metrics.earlyTapCount > beforeEarly,
            judgmentAfterSecondTap: after2.lastJudgment,
            bannerAfterSecondTap: banner2,
            rechargeRemaining: after2.earlyRechargeRemainingSec,
          };
        }
      }
    }

    await page.waitForTimeout(20);
  }

  const finalState = await getState(page);
  return { cleared: false, state: finalState, events, doubleTapObserved };
}

function resolveChromiumExecutable() {
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const msPw = join(localAppData, 'ms-playwright');
    if (existsSync(msPw)) {
      const dirs = readdirSync(msPw)
        .filter((d) => d.startsWith('chromium-'))
        .sort()
        .reverse();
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

async function runSuite() {
  const pw = await loadPlaywright();
  const server = startPreviewServer();
  let browser = null;

  try {
    await waitForServer(BASE_URL);
    console.log(`Preview server ready at ${BASE_URL}`);

    const executablePath = resolveChromiumExecutable();
    console.log(`Launching Chromium: ${executablePath ?? 'playwright default'}`);
    browser = await pw.chromium.launch({
      headless: true,
      executablePath,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--enable-unsafe-swiftshader',
      ],
    });

    // =========================================================================
    // SUITE 1: PC横 (1280x720) — Full Real-Input E2E Walkthrough (New Default Preset)
    // =========================================================================
    console.log('Running Suite 1: PC 1280x720 full E2E walkthrough...');
    {
      const vp = { width: 1280, height: 720 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'pc-e2e');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(400);

      const initialSt = await getState(page);
      results.defaultPreset = initialSt.preset;

      results.webglCheck = await page.evaluate(() => {
        const c = document.querySelector('[data-testid="game-canvas"]');
        if (!c) return { ok: false, reason: 'canvas missing' };
        const r = c.getBoundingClientRect();
        return {
          ok: r.width > 0 && r.height > 0 && c.width > 0 && c.height > 0,
          cssSize: `${Math.round(r.width)}x${Math.round(r.height)}`,
          backingSize: `${c.width}x${c.height}`,
        };
      });

      const titleAudit = await auditLayout(page, 'pc-1280x720-title', vp);
      await snap(page, 'pc-1280x720-01-title.png', 'PC横(1280x720): タイトル＆へやえらび画面（Rev2）');

      // Test Title keyboard M mute toggle & Title camera selector click
      await page.keyboard.press('KeyM');
      await page.waitForTimeout(60);
      const afterMuteOn = await getState(page);
      await recordInput('title:KeyM:on', afterMuteOn.muted === true);
      await page.keyboard.press('KeyM');
      await page.waitForTimeout(60);
      const afterMuteOff = await getState(page);
      await recordInput('title:KeyM:off', afterMuteOff.muted === false);

      await tapElement(page, '[data-testid="title-cam-first"]');
      await page.waitForTimeout(60);
      const afterCam1 = await getState(page);
      await recordInput('title:cam-first', afterCam1.saveData.defaultCamera === 'first');
      await tapElement(page, '[data-testid="title-cam-third"]');
      await page.waitForTimeout(60);
      const afterCam3 = await getState(page);
      await recordInput('title:cam-third', afterCam3.saveData.defaultCamera === 'third');

      // Keyboard accessibility test on Title: Tab to course-card-desk & press Enter!
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
      const tabTitleRes = await tabToTestId(page, 'course-card-desk', 12);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(160);
      const afterTitleEnter = await getState(page);
      const titleKeyboardStarted = tabTitleRes.found && afterTitleEnter.screen === 'play' && afterTitleEnter.courseId === 'desk';
      await recordInput('title:Tab+Enter:desk', titleKeyboardStarted, JSON.stringify(tabTitleRes));
      results.e2e.titleKeyboardTabEnter = { ...tabTitleRes, startedCourse: titleKeyboardStarted };

      if (!titleKeyboardStarted) {
        await tapElement(page, '[data-testid="course-card-desk"]');
      }
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
      const deskPlayAudit = await auditLayout(page, 'pc-1280x720-play-desk', vp);

      // Capture desk pencil tunnel in うしろ (third) viewpoint first!
      const thirdTunnelSt = await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.34, 12000, 20);
      await snap(page, 'pc-1280x720-02b-desk-third-pencil-tunnel.png', 'PC横(1280x720): べんきょうづくえ うしろ視点（鉛筆トンネル構図改善確認）');

      // Switch to めせん via key 1 inside pencil tunnel
      await page.keyboard.press('Digit1');
      const tunnelState = await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.48, 8000, 20);
      await recordInput('desk:Digit1:first', tunnelState.cameraMode === 'first');
      await snap(page, 'pc-1280x720-02-desk-first-pencil-tunnel.png', 'PC横(1280x720): べんきょうづくえ めせん視点（鉛筆トンネル通過）');

      // Early tap before desk_g1 window (segT < 0.66)
      await page.keyboard.press('Space');
      await page.waitForTimeout(50);
      const earlyState = await getState(page);
      const earlyBannerText = await page.locator('[data-testid="hud-banner"]').innerText();
      await recordInput('desk:earlyTap:Space', earlyState.lastJudgment?.type === 'early' && earlyState.phase === 'running');
      await snap(page, 'pc-1280x720-03-desk-early-tap.png', 'PC横(1280x720): 早すぎタップ（もうちょっと！・非罰則継続）');

      // Deliberately do NOT tap desk_g1 in めせん -> inspect miss_arc & retry_wait camera framing!
      const missArcState = await waitUntil(page, (s) => s.phase === 'miss_arc', 10000, 15);
      await page.waitForTimeout(160);
      const missArcMid = await getState(page);
      await snap(page, 'pc-1280x720-04a-desk-first-miss-arc.png', 'PC横(1280x720): めせん軟着陸中（miss_arc 構図改善確認）');

      await waitUntil(page, (s) => s.phase === 'retry_wait', 5000, 15);
      const retryWaitStartMs = Date.now();
      const missBannerText = await page.locator('[data-testid="hud-banner"]').innerText();
      const missState = await getState(page);
      await snap(page, 'pc-1280x720-04-desk-miss-retry.png', 'PC横(1280x720): めせん未タップ軟着陸＆やさしいリトライ（おしい！ もういちど・構図改善確認）');
      const respawnState = await waitUntil(page, (s) => s.phase === 'running' && s.segIndex === 1 && s.segT < 0.5, 5000, 15);
      const retryWaitActualMs = Date.now() - retryWaitStartMs;

      // Switch to よこ via button click & capture active timing ring + audit いま ぽん！
      await tapElement(page, '[data-testid="cam-btn-side"]');
      const g1Active = await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.windowProgress >= 0.16, 12000, 15);
      await recordInput('desk:cam-btn-side', g1Active.cameraMode === 'side');
      const deskNowAudit = await auditLayout(page, 'pc-1280x720-play-desk-now', vp);
      await snap(page, 'pc-1280x720-05-desk-g1-window-side.png', 'PC横(1280x720): べんきょうづくえ よこ視点（ばねじょうぎ発光リング＆いま ぽん！2行整列）');

      // Tap desk_g1 BEFORE 0.38 (Nice!) on Run 1 so Run 1 completes with 2/3 perfect & 1 miss -> Run 2 triggers ベスト こうしん！
      await page.keyboard.press('Space');
      await page.waitForTimeout(50);
      const g1After = await getState(page);
      await recordInput('desk:g1:Space', g1After.lastJudgment?.type === 'nice' || g1After.lastJudgment?.type === 'perfect');

      // Toggle smooth -> instant (パッと), test overview (Digit4) & measure instant snap
      await tapElement(page, '[data-testid="btn-cam-smooth"]');
      await page.waitForTimeout(50);
      const afterInstant = await getState(page);
      await recordInput('desk:btn-cam-smooth:instant', afterInstant.smoothCamera === false);

      await page.keyboard.press('Digit4');
      await page.waitForTimeout(50);
      const overviewSt = await getState(page);
      const instantOverviewDist50ms = Math.round(
        Math.hypot(overviewSt.cameraPos[0], overviewSt.cameraPos[1] - 10.8, overviewSt.cameraPos[2] - 21.5) * 100
      ) / 100;
      await recordInput('desk:Digit4:overview', overviewSt.cameraMode === 'overview' && instantOverviewDist50ms === 0, `dist=${instantOverviewDist50ms}`);
      await snap(page, 'pc-1280x720-05b-desk-overview.png', 'PC横(1280x720): べんきょうづくえ パッと切替直後のぜんたい視点（0.00u即時スナップ確認）');

      await page.keyboard.press('Digit2');
      await page.waitForTimeout(50);
      const thirdSt = await getState(page);
      await recordInput('desk:Digit2:third', thirdSt.cameraMode === 'third');
      await tapElement(page, '[data-testid="btn-cam-smooth"]');

      // desk_g2 via 3D canvas tap inside isPerfectZone
      await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g2' && s.activeGimmick.isPerfectZone, 15000, 15);
      await page.mouse.click(640, 360);
      await page.waitForTimeout(50);
      const g2After = await getState(page);
      await recordInput('desk:g2:canvasTap', g2After.lastJudgment?.type === 'perfect');

      // desk_g3 via large pon button click inside isPerfectZone
      await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g3' && s.activeGimmick.isPerfectZone, 15000, 15);
      await tapElement(page, '[data-testid="btn-pon"]');
      await page.waitForTimeout(50);
      const g3After = await getState(page);
      await recordInput('desk:g3:ponBtn', g3After.lastJudgment?.type === 'perfect');

      // Goal screen (Run 1: first clear -> no ベスト こうしん！ badge)
      const deskGoal1 = await waitUntil(page, (s) => s.screen === 'goal', 10000, 30);
      await page.waitForTimeout(450);
      const run1NewBestVisible = (await page.locator('[data-testid="goal-new-best"]').count()) > 0;
      const deskGoalAudit = await auditLayout(page, 'pc-1280x720-goal-desk', vp);
      await snap(page, 'pc-1280x720-06-desk-goal.png', 'PC横(1280x720): ゴール（はなまる）画面（初回クリア）');

      // First-person Replay on desk (check button widths & controls)
      await tapElement(page, '[data-testid="btn-fp-replay"]');
      const replayStart = await waitUntil(page, (s) => s.screen === 'replay', 5000, 20);
      await page.waitForTimeout(2600);
      const replayMid = await getState(page);
      const replayPonExists = (await page.locator('[data-testid="btn-pon"]').count()) > 0;
      const replayAudit = await auditLayout(page, 'pc-1280x720-replay-desk', vp);
      await snap(page, 'pc-1280x720-07-desk-replay-first.png', 'PC横(1280x720): めせんリプレイ再生中（下部ボタン幅適正化確認）');

      await page.keyboard.press('Digit3');
      await page.waitForTimeout(60);
      const repSide = await getState(page);
      await recordInput('replay:Digit3:side', repSide.cameraMode === 'side');
      await tapElement(page, '[data-testid="cam-btn-overview"]');
      await page.waitForTimeout(60);
      const repOver = await getState(page);
      await recordInput('replay:cam-btn-overview', repOver.cameraMode === 'overview');

      await tapElement(page, '[data-testid="btn-replay-again"]');
      await page.waitForTimeout(80);
      const repRestart = await getState(page);
      await recordInput('replay:btn-replay-again', repRestart.progressRatio < 0.12);

      await tapElement(page, '[data-testid="btn-replay-done"]');
      const backToGoal = await waitUntil(page, (s) => s.screen === 'goal', 5000, 20);
      await recordInput('replay:btn-replay-done', backToGoal.screen === 'goal');

      // Goal screen Keyboard Tab + Enter -> navigate to Title via btn-select
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
      const tabGoalSelect = await tabToTestId(page, 'btn-select', 10);
      await page.keyboard.press('Enter');
      await waitUntil(page, (s) => s.screen === 'title', 5000, 20);
      await recordInput('goal:Tab+Enter:btn-select', tabGoalSelect.found);

      // Verify Title card displays ぴったんこ {n}/3 after Run 1!
      const deskClearedBadgeRun1 = await page.locator('[data-testid="cleared-badge-desk"]').isVisible();
      const deskPerfectBadgeRun1Text = await page.locator('[data-testid="card-perfect-desk"]').innerText();

      // Run 2 of desk (clean 3/3 perfect, 0 misses -> should show ベスト こうしん！ on Goal!)
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
      const deskRun2 = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
      });
      await page.waitForTimeout(450);
      const newBestBadgeVisible = await page.locator('[data-testid="goal-new-best"]').isVisible();
      const newBestBadgeText = newBestBadgeVisible
        ? await page.locator('[data-testid="goal-new-best"]').innerText()
        : null;
      const improvedPills = await page.evaluate(() =>
        [...document.querySelectorAll('.stat-pill.is-improved')].map((el) => el.dataset.testid)
      );
      const goalNewBestAudit = await auditLayout(page, 'pc-1280x720-goal-desk-new-best', vp);
      await snap(page, 'pc-1280x720-06b-desk-goal-new-best.png', 'PC横(1280x720): ゴール画面（ベスト こうしん！表示確認）');

      // Keyboard Tab + Enter on Goal screen -> btn-again
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
      const tabGoalAgain = await tabToTestId(page, 'btn-again', 10);
      await page.keyboard.press('Enter');
      const againSt = await waitUntil(page, (s) => s.screen === 'play' && s.metrics.failCount === 0, 5000, 20);
      await recordInput('goal:Tab+Enter:btn-again', tabGoalAgain.found && againSt.screen === 'play');

      // Retry via keyboard R
      await page.waitForTimeout(1100);
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(80);
      const keyRSt = await getState(page);
      await recordInput('play:KeyR', keyRSt.screen === 'play' && keyRSt.metrics.elapsedSec < 0.5);

      // Back to Title -> verify ぴったんこ 3/3 + crown!
      await tapElement(page, '[data-testid="btn-back"]');
      await waitUntil(page, (s) => s.screen === 'title', 5000, 20);
      await page.waitForTimeout(250);
      const deskPerfectRun2Text = await page.locator('[data-testid="card-perfect-desk"]').innerText();
      const deskPerfectRun2HasCrown = await page.evaluate(() =>
        document.querySelector('[data-testid="card-perfect-desk"]')?.classList.contains('is-perfect-all') ?? false
      );
      const titleClearedAudit = await auditLayout(page, 'pc-1280x720-title-cleared', vp);
      await snap(page, 'pc-1280x720-01b-title-cleared-perfect.png', 'PC横(1280x720): タイトル画面（はなまる＋ぴったんこ 3/3 王冠表示）');

      // localStorage save & reload persistence test
      await tapElement(page, '[data-testid="btn-mute"]');
      await tapElement(page, '[data-testid="title-cam-side"]');
      await page.waitForTimeout(80);
      const rawBeforeReload = await page.evaluate(() => localStorage.getItem('ouchi-marble-save-v1'));
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(250);
      const afterReloadSt = await getState(page);
      const badgeAfterReload = await page.locator('[data-testid="cleared-badge-desk"]').isVisible();
      const perfectAfterReloadText = await page.locator('[data-testid="card-perfect-desk"]').innerText();
      results.e2e.persistence = {
        rawSaved: rawBeforeReload ? JSON.parse(rawBeforeReload) : null,
        deskClearedBadgeAfterReload: badgeAfterReload,
        deskPerfectAfterReloadText: perfectAfterReloadText,
        mutedRestored: afterReloadSt.muted === true,
        defaultCameraRestored: afterReloadSt.saveData.defaultCamera === 'side',
        deskBestStarsRestored: afterReloadSt.saveData.courses.desk.bestStars === 3,
        deskBestPerfectRestored: afterReloadSt.saveData.courses.desk.bestPerfect === 3,
      };

      // Reset mute & default camera back to third for breakfast/bath walkthrough
      await tapElement(page, '[data-testid="btn-mute"]');
      await tapElement(page, '[data-testid="title-cam-third"]');

      results.e2e.desk = {
        thirdTunnelPose: {
          segT: thirdTunnelSt.segT,
          cameraPos: thirdTunnelSt.cameraPos,
          cameraLookAt: thirdTunnelSt.cameraLookAt,
        },
        tunnelFirstPerson: {
          cameraMode: tunnelState.cameraMode,
          marbleVisible: tunnelState.marbleVisible,
          cameraRollDeg: tunnelState.cameraRollDeg,
          cameraFov: tunnelState.cameraFov,
        },
        earlyTap: {
          judgment: earlyState.lastJudgment?.type,
          banner: earlyBannerText,
          phaseStayedRunning: earlyState.phase === 'running',
        },
        missRetry: {
          banner: missBannerText,
          failReason: missState.lastFailure?.reason,
          missArcCameraLookAt: missArcMid.cameraLookAt,
          retryWaitCameraLookAt: missState.cameraLookAt,
          retryWaitCameraPos: missState.cameraPos,
          retryWaitActualMs,
          respawnSegIndex: respawnState.segIndex,
          respawnSegT: respawnState.segT,
        },
        instantOverviewDist50ms,
        run1GoalMetrics: deskGoal1.metrics,
        run1NewBestVisible,
        titleAfterRun1: {
          clearedBadgeVisible: deskClearedBadgeRun1,
          perfectBadgeText: deskPerfectBadgeRun1Text,
        },
        run2GoalMetrics: deskRun2.state.metrics,
        run2NewBest: {
          visible: newBestBadgeVisible,
          text: newBestBadgeText,
          improvedPills,
        },
        titleAfterRun2: {
          perfectBadgeText: deskPerfectRun2Text,
          hasCrownClass: deskPerfectRun2HasCrown,
        },
        goalKeyboardTabEnter: {
          toTitleFound: tabGoalSelect.found,
          toAgainFound: tabGoalAgain.found,
        },
        replayControls: {
          startedInFirstPerson: replayStart.cameraMode === 'first',
          marbleHiddenInReplayFirst: replayMid.marbleVisible === false,
          ponBtnHiddenInReplay: !replayPonExists,
          switchedSideOk: repSide.cameraMode === 'side',
          switchedOverviewOk: repOver.cameraMode === 'overview',
          restartedFromBeginningOk: repRestart.progressRatio < 0.12,
          replayFrameCount: deskGoal1.metrics.replayFrameCount,
          replayButtons: replayAudit.replayButtons,
        },
        auditSummaries: {
          title: { minSize: titleAudit.minSizeFailures.length, overlaps: titleAudit.overlaps.length, wordBreaks: titleAudit.wordBreakIssues.length },
          titleCleared: { minSize: titleClearedAudit.minSizeFailures.length, overlaps: titleClearedAudit.overlaps.length, wordBreaks: titleClearedAudit.wordBreakIssues.length },
          play: { minSize: deskPlayAudit.minSizeFailures.length, overlaps: deskPlayAudit.overlaps.length, wordBreaks: deskPlayAudit.wordBreakIssues.length },
          playNow: { minSize: deskNowAudit.minSizeFailures.length, overlaps: deskNowAudit.overlaps.length, wordBreaks: deskNowAudit.wordBreakIssues.length },
          goal: { minSize: deskGoalAudit.minSizeFailures.length, overlaps: deskGoalAudit.overlaps.length, wordBreaks: deskGoalAudit.wordBreakIssues.length },
          goalNewBest: { minSize: goalNewBestAudit.minSizeFailures.length, overlaps: goalNewBestAudit.overlaps.length, wordBreaks: goalNewBestAudit.wordBreakIssues.length },
          replay: { minSize: replayAudit.minSizeFailures.length, overlaps: replayAudit.overlaps.length, wordBreaks: replayAudit.wordBreakIssues.length },
        },
      };

      // --- Course 2: breakfast + FULL End-to-End Replay Playback Check ---
      console.log('Running Suite 1b: breakfast walkthrough + full replay playback...');
      await tapElement(page, '[data-testid="course-card-breakfast"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'breakfast');

      // bf_g1 with Enter key inside isPerfectZone
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g1' && s.activeGimmick.isPerfectZone, 10000, 15);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      const bfg1After = await getState(page);
      await recordInput('breakfast:g1:Enter', bfg1After.lastJudgment?.type === 'perfect');

      // Switch to side view for bf_g2 toaster trampoline
      await tapElement(page, '[data-testid="cam-btn-side"]');
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g2' && s.activeGimmick.isPerfectZone, 12000, 15);
      await snap(page, 'pc-1280x720-08-breakfast-g2-toaster-side.png', 'PC横(1280x720): あさごはん よこ視点（トースター3Dぴったんこ金色閃光リング）');
      const stBeforeBfg2Tap = await getState(page);
      if (stBeforeBfg2Tap.activeGimmick?.id !== 'bf_g2') {
        await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g2' && s.activeGimmick.isPerfectZone, 12000, 15);
      }
      await page.mouse.click(640, 360);
      await page.waitForTimeout(50);
      const bfg2After = await getState(page);
      await recordInput('breakfast:g2:canvasTap', bfg2After.lastJudgment?.type === 'perfect' || bfg2After.lastJudgment?.type === 'nice');

      // Overview during mug spiral
      await page.keyboard.press('Digit4');
      await waitUntil(page, (s) => s.segIndex >= 4, 8000, 20);
      await page.waitForTimeout(350);
      await snap(page, 'pc-1280x720-09-breakfast-overview.png', 'PC横(1280x720): あさごはん ぜんたい視点');

      // bf_g3 via pon button inside isPerfectZone
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g3' && s.activeGimmick.isPerfectZone, 12000, 15);
      await tapElement(page, '[data-testid="btn-pon"]');
      const bfGoal = await waitUntil(page, (s) => s.screen === 'goal', 10000, 30);

      // Full end-to-end めせんリプレイ playback verification (gimmicks, star progression 0->1->2->3, goal arrival, auto return to goal!)
      await tapElement(page, '[data-testid="btn-fp-replay"]');
      const bfRepStart = await waitUntil(page, (s) => s.screen === 'replay', 5000, 15);
      const starsTimeline = [{ stars: bfRepStart.metrics.starsCollected, progressRatio: bfRepStart.progressRatio, segIndex: bfRepStart.segIndex }];
      const segmentsVisited = new Set([bfRepStart.segIndex]);
      let lastStars = bfRepStart.metrics.starsCollected;
      let maxProgressSeen = bfRepStart.progressRatio;
      let anyMarbleVisibleInFirstReplay = bfRepStart.marbleVisible;
      let capturedGimmickShot = false;
      let capturedGoalShot = false;
      const repWallStart = Date.now();
      let autoReturnedToGoal = false;

      while (Date.now() - repWallStart < 25000) {
        const st = await getState(page);
        if (st.screen === 'goal') {
          autoReturnedToGoal = true;
          break;
        }
        segmentsVisited.add(st.segIndex);
        maxProgressSeen = Math.max(maxProgressSeen, st.progressRatio);
        if (st.cameraMode === 'first' && st.marbleVisible) {
          anyMarbleVisibleInFirstReplay = true;
        }
        if (st.metrics.starsCollected !== lastStars) {
          lastStars = st.metrics.starsCollected;
          starsTimeline.push({
            stars: lastStars,
            progressRatio: st.progressRatio,
            segIndex: st.segIndex,
          });
        }
        if (!capturedGimmickShot && st.segIndex >= 3 && st.segT >= 0.25) {
          capturedGimmickShot = true;
          await snap(page, 'pc-1280x720-09b-breakfast-replay-gimmick.png', 'PC横(1280x720): あさごはん めせんリプレイ中（しかけ・スター演出再生確認）');
        }
        if (!capturedGoalShot && st.progressRatio >= 0.92) {
          capturedGoalShot = true;
          await snap(page, 'pc-1280x720-09c-breakfast-replay-goal.png', 'PC横(1280x720): あさごはん めせんリプレイ ゴール到達演出確認');
        }
        await page.waitForTimeout(35);
      }

      results.e2e.breakfast = {
        goalMetrics: bfGoal.metrics,
        fullReplayPlayback: {
          startedInFirst: bfRepStart.cameraMode === 'first',
          initialStars: bfRepStart.metrics.starsCollected,
          starsTimeline,
          reachedAll3StarsDuringReplay: starsTimeline.some((e) => e.stars === 3) && starsTimeline[0].stars === 0,
          segmentsVisited: [...segmentsVisited].sort((a, b) => a - b),
          maxProgressSeen,
          anyMarbleVisibleInFirstReplay,
          autoReturnedToGoal,
          playbackWallMs: Date.now() - repWallStart,
        },
      };

      // Transition to bath via btn-next
      await tapElement(page, '[data-testid="btn-next"]');
      const bathStart = await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'bath', 5000, 20);
      await recordInput('goal:btn-next:bath', bathStart.courseId === 'bath');

      // --- Course 3: bath ---
      console.log('Running Suite 1c: bath walkthrough + waterwheel first-person check...');
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bath_g1' && s.activeGimmick.isPerfectZone, 10000, 15);
      await page.keyboard.press('Space');
      await page.waitForTimeout(50);

      // Deliberately miss bath_g2 once to verify bath retry banner "ぽちゃん！ もどろうね" + cp_breath!
      await waitUntil(page, (s) => s.phase === 'retry_wait', 12000, 20);
      const bathMissBanner = await page.locator('[data-testid="hud-banner"]').innerText();
      await snap(page, 'pc-1280x720-10-bath-miss-splash.png', 'PC横(1280x720): おふろば 未タップ水面着地（ぽちゃん！ もどろうね）');

      // Succeed bath_g2 after respawn -> ride duck boat in third-person
      await waitUntil(page, (s) => s.phase === 'running' && s.activeGimmick?.id === 'bath_g2' && s.activeGimmick.isPerfectZone, 12000, 15);
      await page.keyboard.press('Space');
      await page.keyboard.press('Digit2');
      await waitUntil(page, (s) => s.segIndex === 3 && s.segT >= 0.35, 8000, 25);
      await snap(page, 'pc-1280x720-11-bath-duck-third.png', 'PC横(1280x720): おふろば うしろ視点（アヒルボート水面横断）');

      // bath_g3 -> switch to めせん and monitor Seg 5 (arcXY waterwheel) roll & hub framing
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bath_g3' && s.activeGimmick.isPerfectZone, 12000, 15);
      await page.keyboard.press('Space');
      await page.keyboard.press('Digit1');

      const waterwheelSamples = [];
      let capturedWheelShot = false;
      const wheelStart = Date.now();
      while (Date.now() - wheelStart < 12000) {
        const st = await getState(page);
        if (st.segIndex === 5) {
          waterwheelSamples.push({
            segT: st.segT,
            cameraRollDeg: st.cameraRollDeg,
            marbleVisible: st.marbleVisible,
            cameraPos: st.cameraPos,
            cameraLookAt: st.cameraLookAt.map((n) => Math.round(n * 100) / 100),
          });
          if (!capturedWheelShot && st.segT >= 0.42) {
            capturedWheelShot = true;
            await snap(page, 'pc-1280x720-12-bath-waterwheel-first.png', 'PC横(1280x720): おふろば めせん視点（シャワー水車上昇・ハブ遮蔽回避＆反転なし確認）');
          }
        }
        if (st.screen === 'goal') break;
        await page.waitForTimeout(35);
      }
      const bathGoal = await waitUntil(page, (s) => s.screen === 'goal', 10000, 30);
      await page.waitForTimeout(450);
      await snap(page, 'pc-1280x720-13-bath-goal.png', 'PC横(1280x720): おふろば ゴール（はなまる）画面');

      const maxWheelRollDeg = waterwheelSamples.reduce(
        (m, s) => Math.max(m, Math.abs(s.cameraRollDeg)),
        0
      );
      const anyMarbleVisibleDuringWheel = waterwheelSamples.some((s) => s.marbleVisible);
      results.e2e.bath = {
        missBanner: bathMissBanner,
        waterwheelSampleCount: waterwheelSamples.length,
        maxWheelRollDeg,
        anyMarbleVisibleDuringWheel,
        goalMetrics: bathGoal.metrics,
      };

      await ctx.close();
    }

    // =========================================================================
    // SUITE 2: Real Browser Playstyle Comparisons (PC 1280x720)
    // =========================================================================
    console.log('Running Suite 2: Real browser playstyle comparisons...');
    {
      const vp = { width: 1280, height: 720 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'pc-playstyles');

      // 2A-1: 0.2s Space spam on spec-baseline (desk)
      await page.goto(`${BASE_URL}?preset=spec-baseline`, { waitUntil: 'networkidle' });
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.phase === 'running', 5000, 20);
      {
        const start = Date.now();
        let cleared = false;
        while (Date.now() - start < 28000) {
          const st = await getState(page);
          if (st.screen === 'goal') {
            cleared = true;
            results.playstyles.spam02sBaselineDesk = { cleared, preset: st.preset, metrics: st.metrics };
            break;
          }
          await page.keyboard.press('Space');
          await page.waitForTimeout(200);
        }
        if (!cleared) {
          results.playstyles.spam02sBaselineDesk = { cleared: false, metrics: (await getState(page)).metrics };
        }
      }

      // 2A-2: 0.2s Space spam on NEW DEFAULT preset (desk)
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.phase === 'running', 5000, 20);
      {
        const start = Date.now();
        let shotTaken = false;
        let cleared = false;
        while (Date.now() - start < 12000) {
          const st = await getState(page);
          if (st.screen === 'goal') {
            cleared = true;
            break;
          }
          await page.keyboard.press('Space');
          if (!shotTaken && st.segIndex === 1 && st.segT >= 0.45) {
            shotTaken = true;
            await snap(page, 'pc-1280x720-14-default-spam-recharging.png', 'PC横(1280x720): 新既定値 連打リチャージ中（まってね・うしろ視点鉛筆トンネル確認）');
          }
          await page.waitForTimeout(200);
        }
        const st = await getState(page);
        results.playstyles.spam02sDefaultDesk = {
          cleared,
          preset: st.preset,
          metrics: st.metrics,
          lastFailure: st.lastFailure,
        };
      }

      // 2B-1: Safe Nice on spec-baseline (desk)
      await page.goto(`${BASE_URL}?preset=spec-baseline`, { waitUntil: 'networkidle' });
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play');
      const niceBase = await playCourseRealTime(page, {
        courseId: 'desk',
        targetProgress: 0.12,
        inputModes: ['space'],
      });
      results.playstyles.safeNiceBaselineDesk = {
        cleared: niceBase.cleared,
        metrics: niceBase.state.metrics,
      };

      // 2B-2: Bold Perfect on spec-baseline (desk)
      await tapElement(page, '[data-testid="btn-again"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.metrics.perfectCount === 0);
      const perfBase = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space'],
      });
      results.playstyles.boldPerfectBaselineDesk = {
        cleared: perfBase.cleared,
        metrics: perfBase.state.metrics,
      };

      // 2B-3: Safe Nice on NEW DEFAULT preset (desk) + double-tap right after Nice!
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play');
      const niceDef = await playCourseRealTime(page, {
        courseId: 'desk',
        targetProgress: 0.12,
        inputModes: ['space'],
        afterNiceDoubleTap: true,
      });
      results.playstyles.safeNiceDefaultDesk = {
        cleared: niceDef.cleared,
        preset: niceDef.state.preset,
        metrics: niceDef.state.metrics,
        doubleTapAfterNiceProbe: niceDef.doubleTapObserved,
      };

      // 2B-4: Bold Perfect on NEW DEFAULT preset (desk) -> verify time advantage!
      await tapElement(page, '[data-testid="btn-again"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.metrics.perfectCount === 0);
      const perfDef = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space'],
      });
      results.playstyles.boldPerfectDefaultDesk = {
        cleared: perfDef.cleared,
        preset: perfDef.state.preset,
        metrics: perfDef.state.metrics,
      };

      // 2C: Camera switching during run on NEW DEFAULT preset
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play');
      const withCamSwitch = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        cameraPlan: [
          { segIndex: 1, mode: 'first', via: 'key' },
          { segIndex: 3, mode: 'side', via: 'btn' },
          { segIndex: 5, mode: 'overview', via: 'key' },
          { segIndex: 6, mode: 'third', via: 'btn' },
        ],
      });
      results.playstyles.withCameraSwitchingDefaultDesk = {
        cleared: withCamSwitch.cleared,
        preset: withCamSwitch.state.preset,
        metrics: withCamSwitch.state.metrics,
      };

      await ctx.close();
    }

    // =========================================================================
    // SUITE 3: タブレット横 (1024x768) — 4:3 Overview Framing & Layout Audit
    // =========================================================================
    console.log('Running Suite 3: Tablet 1024x768...');
    {
      const vp = { width: 1024, height: 768 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'tablet-1024x768');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(350);
      await auditLayout(page, 'tablet-1024x768-title', vp);
      await snap(page, 'tablet-1024x768-01-title.png', 'タブレット横(1024x768): タイトル画面');

      // Capture 4:3 overview of all 3 courses (wait 600ms so smooth camera fully settles)
      for (const [idx, cid] of ['desk', 'breakfast', 'bath'].entries()) {
        await tapElement(page, `[data-testid="course-card-${cid}"]`);
        await waitUntil(page, (s) => s.screen === 'play' && s.courseId === cid);
        await tapElement(page, '[data-testid="cam-btn-overview"]');
        await page.waitForTimeout(600);
        const ovSt = await getState(page);
        results.tabletOverviewCameras[cid] = {
          cameraPos: ovSt.cameraPos,
          cameraLookAt: ovSt.cameraLookAt,
          cameraFov: ovSt.cameraFov,
        };
        await snap(page, `tablet-1024x768-0${idx + 2}-${cid}-overview.png`, `タブレット横(1024x768): ${cid} ぜんたい視点（4:3 スタート〜ゴール全体収納確認）`);
        if (cid === 'desk') {
          await tapElement(page, '[data-testid="cam-btn-third"]');
          await page.waitForTimeout(350);
          await auditLayout(page, 'tablet-1024x768-play-desk', vp);
          await snap(page, 'tablet-1024x768-05-desk-play-third.png', 'タブレット横(1024x768): べんきょうづくえ プレイ中HUD');
          await playCourseRealTime(page, {
            courseId: 'desk',
            aimPerfectZone: true,
            inputModes: ['ponBtn', 'canvas', 'ponBtn'],
            viewport: vp,
          });
          await page.waitForTimeout(450);
          await auditLayout(page, 'tablet-1024x768-goal', vp);
          await snap(page, 'tablet-1024x768-06-goal.png', 'タブレット横(1024x768): ゴール画面');
          await tapElement(page, '[data-testid="btn-fp-replay"]');
          await waitUntil(page, (s) => s.screen === 'replay');
          await page.waitForTimeout(1200);
          await auditLayout(page, 'tablet-1024x768-replay', vp);
          await snap(page, 'tablet-1024x768-07-replay.png', 'タブレット横(1024x768): リプレイ画面（下部ボタン幅確認）');
          await tapElement(page, '[data-testid="btn-replay-done"]');
          await waitUntil(page, (s) => s.screen === 'goal');
          await tapElement(page, '[data-testid="btn-select"]');
          await waitUntil(page, (s) => s.screen === 'title');
        } else {
          await tapElement(page, '[data-testid="btn-back"]');
          await waitUntil(page, (s) => s.screen === 'title');
        }
      }

      await ctx.close();
    }

    // =========================================================================
    // SUITE 4: スマホ横 (844x390, touch) — Compact HUD & Side-view Timing Rings
    // =========================================================================
    console.log('Running Suite 4: Mobile Landscape 844x390...');
    {
      const vp = { width: 844, height: 390 };
      const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      attachMonitors(page, 'mobile-land-844x390');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(350);
      await auditLayout(page, 'mobile-land-844x390-title', vp);
      await snap(page, 'mobile-land-844x390-01-title.png', 'スマホ横(844x390): タイトル画面');

      // Desk g1 side view timing ring (during isPerfectZone!)
      await tapElement(page, '[data-testid="course-card-desk"]', true);
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
      await tapElement(page, '[data-testid="cam-btn-side"]', true);
      await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.isPerfectZone, 12000, 15);
      await auditLayout(page, 'mobile-land-844x390-play-desk', vp);
      await snap(page, 'mobile-land-844x390-02-desk-g1-side.png', 'スマホ横(844x390): べんきょうづくえ よこ視点（3D金色閃光リング＆いま ぽん！2行整列）');
      await tapElement(page, '[data-testid="btn-back"]', true);
      await waitUntil(page, (s) => s.screen === 'title');

      // Breakfast g2 toaster side view timing ring
      await tapElement(page, '[data-testid="course-card-breakfast"]', true);
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'breakfast');
      await tapElement(page, '[data-testid="cam-btn-side"]', true);
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g1' && s.activeGimmick.isPerfectZone, 10000, 15);
      await tapElement(page, '[data-testid="btn-pon"]', true);
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g2' && s.activeGimmick.isPerfectZone, 12000, 15);
      await auditLayout(page, 'mobile-land-844x390-play-breakfast', vp);
      await snap(page, 'mobile-land-844x390-03-breakfast-g2-side.png', 'スマホ横(844x390): あさごはん よこ視点（トースター発光リング）');
      await tapElement(page, '[data-testid="btn-back"]', true);
      await waitUntil(page, (s) => s.screen === 'title');

      // Bath g3 waterwheel side view timing ring + finish to Goal & Replay
      await tapElement(page, '[data-testid="course-card-bath"]', true);
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'bath');
      await tapElement(page, '[data-testid="cam-btn-side"]', true);
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bath_g1' && s.activeGimmick.isPerfectZone, 10000, 15);
      await tapElement(page, '[data-testid="btn-pon"]', true);
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bath_g2' && s.activeGimmick.isPerfectZone, 12000, 15);
      await page.touchscreen.tap(422, 195);
      await waitUntil(page, (s) => s.activeGimmick?.id === 'bath_g3' && s.activeGimmick.isPerfectZone, 12000, 15);
      await snap(page, 'mobile-land-844x390-04-bath-g3-side.png', 'スマホ横(844x390): おふろば よこ視点（シャワー水車発光リング）');
      await playCourseRealTime(page, {
        courseId: 'bath',
        aimPerfectZone: true,
        inputModes: ['ponBtn'],
        useTouch: true,
        viewport: vp,
      });
      await page.waitForTimeout(450);
      await auditLayout(page, 'mobile-land-844x390-goal', vp);
      await snap(page, 'mobile-land-844x390-05-goal.png', 'スマホ横(844x390): ゴール画面');

      await tapElement(page, '[data-testid="btn-fp-replay"]', true);
      await waitUntil(page, (s) => s.screen === 'replay');
      await page.waitForTimeout(1200);
      await auditLayout(page, 'mobile-land-844x390-replay', vp);
      await snap(page, 'mobile-land-844x390-06-replay.png', 'スマホ横(844x390): リプレイ画面（下部ボタン幅確認）');

      await ctx.close();
    }

    // =========================================================================
    // SUITE 5: スマホ縦 (390x844, touch) — Full 3-Course Touch Completion & Audit
    // =========================================================================
    console.log('Running Suite 5: Mobile Portrait 390x844 (all 3 courses touch)...');
    {
      const vp = { width: 390, height: 844 };
      const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      attachMonitors(page, 'mobile-port-390x844');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(350);
      await auditLayout(page, 'mobile-port-390x844-title', vp);
      await snap(page, 'mobile-port-390x844-01-title.png', 'スマホ縦(390x844): タイトル画面（語中改行ゼロ・横向きヒント表示）');

      for (const cid of ['desk', 'breakfast', 'bath']) {
        await tapElement(page, `[data-testid="course-card-${cid}"]`, true);
        await waitUntil(page, (s) => s.screen === 'play' && s.courseId === cid);
        await page.waitForTimeout(400);
        await auditLayout(page, `mobile-port-390x844-play-${cid}`, vp);

        if (cid === 'desk') {
          await snap(page, 'mobile-port-390x844-02-desk-play-third.png', 'スマホ縦(390x844): べんきょうづくえ プレイ中（うしろ視点・縦FOV拡大）');
        }

        const run = await playCourseRealTime(page, {
          courseId: cid,
          aimPerfectZone: true,
          inputModes: ['ponBtn', 'canvas', 'ponBtn'],
          useTouch: true,
          viewport: vp,
          cameraPlan: cid === 'desk' ? [{ segIndex: 1, mode: 'first', via: 'btn' }] : null,
        });

        if (cid === 'desk') {
          await page.waitForTimeout(450);
          await auditLayout(page, 'mobile-port-390x844-goal-desk', vp);
          await snap(page, 'mobile-port-390x844-04-desk-goal.png', 'スマホ縦(390x844): ゴール画面');
        }

        await tapElement(page, '[data-testid="btn-fp-replay"]', true);
        const rep = await waitUntil(page, (s) => s.screen === 'replay');
        await page.waitForTimeout(cid === 'desk' ? 2200 : 700);
        if (cid === 'desk') {
          await auditLayout(page, 'mobile-port-390x844-replay-desk', vp);
          await snap(page, 'mobile-port-390x844-05-desk-replay.png', 'スマホ縦(390x844): めせんリプレイ再生中');
        }
        await tapElement(page, '[data-testid="btn-replay-done"]', true);
        await waitUntil(page, (s) => s.screen === 'goal');
        await tapElement(page, '[data-testid="btn-select"]', true);
        await waitUntil(page, (s) => s.screen === 'title');

        results.mobilePortraitCourses[cid] = {
          cleared: run.cleared,
          stars: run.state.metrics.starsCollected,
          perfect: run.state.metrics.perfectCount,
          cleanRunTimeSec: run.state.metrics.cleanRunTimeSec,
          replayStartedInFirst: rep.cameraMode === 'first',
        };
      }

      // Also audit Title cleared card with ぴったんこ 3/3 on mobile portrait!
      await auditLayout(page, 'mobile-port-390x844-title-cleared', vp);

      // Capture mobile portrait first-person inside pencil tunnel on desk
      await tapElement(page, '[data-testid="course-card-desk"]', true);
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
      await tapElement(page, '[data-testid="cam-btn-first"]', true);
      const portFirst = await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.25);
      await snap(page, 'mobile-port-390x844-03-desk-play-first.png', 'スマホ縦(390x844): べんきょうづくえ めせん視点（縦FOV拡大確認）');
      results.mobilePortraitCourses.deskFirstFov = portFirst.cameraFov;

      await ctx.close();
    }

    const outPath = join(ARTIFACTS_DIR, 'browser-results-rev2.json');
    writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
    console.log(`Browser playtest Rev2 complete! Results written to ${outPath}`);
    console.log(
      `Summary: defaultPreset=${results.defaultPreset}, consoleErrors=${results.consoleErrors.length}, pageErrors=${results.pageErrors.length}, httpErrors=${results.httpErrors.length}, externalRequests=${results.externalRequests.length}, kanjiFindings=${results.kanjiFindings.length}, wordBreakFindings=${results.wordBreakFindings.length}, ponPerfectZoneSeen=${results.ponPerfectZoneClassSeenCount}, inputs=${results.inputChecks.recognized}/${results.inputChecks.sent}, screenshots=${results.screenshots.length}`
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    stopPreviewServer(server);
    console.log('Preview server stopped.');
  }
}

runSuite().catch((err) => {
  console.error('Playtest browser script failed:', err);
  process.exitCode = 1;
});
