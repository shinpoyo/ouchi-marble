import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTOTYPE_DIR = resolve(__dirname, '..');
const ARTIFACTS_DIR = resolve(PROTOTYPE_DIR, 'playtest-artifacts');
const SCREENSHOTS_DIR = resolve(ARTIFACTS_DIR, 'screenshots-rev4');
const PORT = 4183;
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
    throw new Error('Playwright module not found.');
  }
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
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server timeout at ${url}`);
}

const results = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE_URL,
  physicsEngine: null,
  defaultPreset: null,
  defaultMarbleCount: null,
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
  pulseGapChecks: [],
  overviewFramingChecks: [],
  screenshots: [],
  suites: {
    pc1280x720: {},
    pc1280x720ThreeMarble: {},
    tablet1024x768: {},
    mobileLand844x390: {},
    mobileLand667x375: {},
    mobilePort390x844: {},
    mobilePort375x667: {},
  },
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

async function waitUntil(page, predicate, timeoutMs = 22000, pollMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await getState(page);
    if (predicate(st)) return st;
    await page.waitForTimeout(pollMs);
  }
  const last = await getState(page);
  throw new Error(
    `waitUntil timed out after ${timeoutMs}ms. Last: ${JSON.stringify({ screen: last.screen, courseId: last.courseId, phase: last.phase, segIndex: last.segIndex, segT: last.segT, activeGimmick: last.activeGimmick?.id, marbleCount: last.marbleCount })}`
  );
}

async function snap(page, filename, description) {
  const fullPath = join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: fullPath });
  results.screenshots.push({ filename, path: fullPath, description });
  return fullPath;
}

function recordInput(label, ok, detail = '') {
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

async function tabToTestId(page, targetTestId, maxTabs = 25) {
  const trail = [];
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(30);
    const active = await page.evaluate(() => {
      const el = document.activeElement;
      return el instanceof HTMLElement ? el.dataset.testid || el.tagName : null;
    });
    trail.push(active);
    if (active === targetTestId) {
      return { found: true, tabs: i + 1, trail };
    }
  }
  return { found: false, tabs: maxTabs, trail };
}

async function checkOverviewFraming(page, label, courseId, viewport) {
  const check = await page.evaluate(({ cid, vw, vh }) => {
    const dbg = window.__OUCHI_MARBLE_DEBUG__;
    const st = dbg.getState();
    const course = dbg.getCourses()[cid];
    const startPt = course.segments[0].from;
    const goalPt = course.goalCanPos;

    const eye = st.cameraPos;
    const target = st.cameraLookAt;
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const cross = (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const norm = (v) => {
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      return [v[0] / l, v[1] / l, v[2] / l];
    };

    const zAxis = norm(sub(eye, target));
    const xAxis = norm(cross([0, 1, 0], zAxis));
    const yAxis = cross(zAxis, xAxis);
    const aspect = vw / Math.max(vh, 1);
    const f = 1 / Math.tan(((st.cameraFov * Math.PI) / 180) * 0.5);

    const project = (pt) => {
      const rel = sub(pt, eye);
      const vx = dot(rel, xAxis);
      const vy = dot(rel, yAxis);
      const vz = dot(rel, zAxis);
      const depth = -vz;
      if (depth <= 0.01) return { ndcX: 99, ndcY: 99, pxX: -999, pxY: -999, inside: false };
      const ndcX = (vx * (f / aspect)) / depth;
      const ndcY = (vy * f) / depth;
      const pxX = Math.round(((ndcX + 1) * 0.5) * vw * 10) / 10;
      const pxY = Math.round(((1 - ndcY) * 0.5) * vh * 10) / 10;
      return {
        ndcX: Math.round(ndcX * 1000) / 1000,
        ndcY: Math.round(ndcY * 1000) / 1000,
        pxX,
        pxY,
        inside: Math.abs(ndcX) <= 0.98 && Math.abs(ndcY) <= 0.98,
      };
    };

    const startProj = project(startPt);
    const goalProj = project(goalPt);
    const goalCanEdgeRight = project([goalPt[0] + 0.75, goalPt[1] + 0.6, goalPt[2]]);
    const startEdgeLeft = project([startPt[0] - 0.6, startPt[1], startPt[2]]);

    return {
      courseId: cid,
      cameraMode: st.cameraMode,
      cameraPos: st.cameraPos,
      cameraLookAt: st.cameraLookAt.map((n) => Math.round(n * 100) / 100),
      cameraFov: st.cameraFov,
      cameraRollDeg: st.cameraRollDeg,
      startProj,
      startEdgeLeft,
      goalProj,
      goalCanEdgeRight,
      bothInsideViewport:
        startProj.inside && goalProj.inside && startEdgeLeft.inside && goalCanEdgeRight.inside,
    };
  }, { cid: courseId, vw: viewport.width, vh: viewport.height });

  results.overviewFramingChecks.push({ label, viewport: `${viewport.width}x${viewport.height}`, ...check });
  return check;
}

/**
 * Sample vertical gap between btn-pon (.is-now pulse) and the 4-camera row below it
 * across a full animation cycle on portrait viewports.
 */
async function measurePortraitPulseGap(page, label) {
  const samples = [];
  for (let i = 0; i < 14; i++) {
    const s = await page.evaluate(() => {
      const pon = document.querySelector('[data-testid="btn-pon"]');
      const camGroup = document.querySelector('.hud-cam-group');
      if (!pon || !camGroup) return null;
      const pr = pon.getBoundingClientRect();
      const camBtns = [...camGroup.querySelectorAll('button')];
      let minGap = Infinity;
      for (const b of camBtns) {
        const br = b.getBoundingClientRect();
        minGap = Math.min(minGap, br.top - pr.bottom);
      }
      return {
        isNow: pon.classList.contains('is-now'),
        ponHeight: Math.round(pr.height * 10) / 10,
        gapPx: Math.round(minGap * 10) / 10,
      };
    });
    if (s && s.isNow) samples.push(s);
    await page.waitForTimeout(55);
  }
  const minGapPx = samples.length > 0 ? Math.min(...samples.map((s) => s.gapPx)) : null;
  const maxPonHeightPx = samples.length > 0 ? Math.max(...samples.map((s) => s.ponHeight)) : null;
  const entry = {
    label,
    sampleCount: samples.length,
    minGapPx,
    maxPonHeightPx,
    passGe12px: minGapPx !== null && minGapPx >= 11.5,
  };
  results.pulseGapChecks.push(entry);
  return entry;
}

async function auditLayout(page, label, viewport, layoutMode) {
  const audit = await page.evaluate(({ vw, vh, mode }) => {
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

    const countRectLines = (rects) => {
      const lines = [];
      for (const r of rects) {
        if (r.width <= 0.5 || r.height <= 0.5) continue;
        if (!lines.some((y) => Math.abs(y - r.top) < 3)) {
          lines.push(r.top);
        }
      }
      return lines.length;
    };

    const getTextLineCount = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return countRectLines([...range.getClientRects()]);
    };

    const wordBreakIssues = [];
    const checkedTokenNodes = new Set();
    const checkMidWordOnElement = (el, selLabel) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (checkedTokenNodes.has(node)) continue;
        checkedTokenNodes.add(node);
        const raw = node.nodeValue || '';
        const tokenRe = /\S+/g;
        let m;
        while ((m = tokenRe.exec(raw)) !== null) {
          const range = document.createRange();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          const lines = countRectLines([...range.getClientRects()]);
          if (lines > 1) {
            wordBreakIssues.push({ selector: selLabel, token: m[0], lines });
          }
        }
      }
    };

    const uiRoot = document.getElementById('ui-root');
    if (uiRoot) {
      for (const el of uiRoot.querySelectorAll('h1, p, button, span, div')) {
        if (!isVisible(el)) continue;
        const hasDirectText = [...el.childNodes].some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim().length > 0
        );
        if (hasDirectText) {
          checkMidWordOnElement(el, el.dataset.testid || el.className || el.tagName);
        }
      }
    }

    const singleLineSelectors = [
      '.app-title .title-word',
      '.pon-line-sub',
      '.pon-line-main',
      '.hud-btn .btn-txt',
      '.hud-btn.smooth-btn',
      '.hud-btn.marble-count-btn .btn-txt',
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
          wordBreakIssues.push({ selector: sel, token: el.textContent?.trim(), lines, rule: 'singleLine' });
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
      const overflowTarget = isPon ? btn.querySelector('.pon-label') || btn : btn;
      const overflow =
        overflowTarget.scrollWidth > overflowTarget.clientWidth + 2 ||
        overflowTarget.scrollHeight > overflowTarget.clientHeight + 2;
      const minExpected = isPon ? (mode === 'mobile-land' ? 76 : 88) : 56;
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
        offsetWidth: btn.offsetWidth,
        offsetHeight: btn.offsetHeight,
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
        const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.top));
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

    let structure = null;
    const screenPlay = document.querySelector('[data-testid="screen-play"]');
    const screenReplay = document.querySelector('[data-testid="screen-replay"]');

    if (screenPlay && isVisible(screenPlay)) {
      const hudTop = screenPlay.querySelector('.hud-top');
      const hudBottom = screenPlay.querySelector('.hud-bottom');
      const camGroup = screenPlay.querySelector('.hud-cam-group');
      const ponBtn = screenPlay.querySelector('[data-testid="btn-pon"]');
      const progWrap = screenPlay.querySelector('.hud-progress-wrap');
      const backBtn = screenPlay.querySelector('[data-testid="btn-back"]');
      const utilGroup = screenPlay.querySelector('.hud-util-group');

      let topMaxBottom = 0;
      const topRowTops = [];
      for (const child of hudTop.children) {
        if (!isVisible(child)) continue;
        const cr = child.getBoundingClientRect();
        topMaxBottom = Math.max(topMaxBottom, cr.bottom);
        if (!topRowTops.some((y) => Math.abs(y - cr.top) < 16)) {
          topRowTops.push(cr.top);
        }
      }

      const ponRect = ponBtn.getBoundingClientRect();
      const camRect = camGroup.getBoundingClientRect();
      const camInBottom = camGroup.parentElement === hudBottom;
      const camBtnRects = [...camGroup.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
      const camButtonsSingleRow =
        camBtnRects.length === 4 &&
        Math.max(...camBtnRects.map((r) => r.top)) - Math.min(...camBtnRects.map((r) => r.top)) < 6;

      const bottomDockTop = camInBottom ? Math.min(ponRect.top, camRect.top) : ponRect.top;
      const clearHeightPx = Math.max(0, bottomDockTop - topMaxBottom);
      const clearHeightPct = Math.round((clearHeightPx / vh) * 1000) / 10;

      const dualThumbLeftRight =
        camInBottom && camButtonsSingleRow && camRect.right <= ponRect.left - 11.5 && camRect.left < vw * 0.25 && ponRect.right > vw * 0.75;

      const progRect = progWrap.getBoundingClientRect();
      const backRect = backBtn.getBoundingClientRect();
      const utilRect = utilGroup.getBoundingClientRect();
      const portraitTopTwoRows =
        Math.abs(backRect.top - utilRect.top) < 10 && progRect.top >= Math.max(backRect.bottom, utilRect.bottom) - 1;
      const portraitBottomThumbZone =
        camInBottom && camButtonsSingleRow && ponRect.bottom <= camRect.top - 11.5;

      structure = {
        screen: 'play',
        topHudRowCount: topRowTops.length,
        topHudMaxBottomPx: Math.round(topMaxBottom * 10) / 10,
        bottomDockMinTopPx: Math.round(bottomDockTop * 10) / 10,
        clearHeightPx: Math.round(clearHeightPx * 10) / 10,
        clearHeightPct,
        ponSizePx: `${Math.round(ponRect.width)}x${Math.round(ponRect.height)}`,
        camParentClass: camGroup.parentElement?.className ?? null,
        camInBottom,
        camButtonsSingleRow,
        dualThumbLeftRight,
        portraitTopTwoRows,
        portraitBottomThumbZone,
      };
    } else if (screenReplay && isVisible(screenReplay)) {
      const hudTop = screenReplay.querySelector('.hud-top');
      const replayBottom = screenReplay.querySelector('.replay-bottom');
      const camGroup = screenReplay.querySelector('.hud-cam-group');
      const actions = screenReplay.querySelector('.replay-actions');
      const topMaxBottom = Math.max(
        ...[...hudTop.children].filter(isVisible).map((c) => c.getBoundingClientRect().bottom)
      );
      const camRect = camGroup.getBoundingClientRect();
      const actRect = actions.getBoundingClientRect();
      const camInBottom = camGroup.parentElement === replayBottom;
      const bottomMinTop = camInBottom ? Math.min(camRect.top, actRect.top) : actRect.top;
      const clearHeightPx = Math.max(0, bottomMinTop - topMaxBottom);
      const clearHeightPct = Math.round((clearHeightPx / vh) * 1000) / 10;

      const againBtn = buttons.find((b) => b.id === 'btn-replay-again');
      const doneBtn = buttons.find((b) => b.id === 'btn-replay-done');

      structure = {
        screen: 'replay',
        topHudMaxBottomPx: Math.round(topMaxBottom * 10) / 10,
        clearHeightPct,
        camParentClass: camGroup.parentElement?.className ?? null,
        camInBottom,
        landscapeBottomSplitOk: camInBottom && camRect.right <= actRect.left - 11.5,
        portraitBottomStackedOk: camInBottom && actRect.bottom <= camRect.top - 11.5,
        replayAgainSize: againBtn ? `${againBtn.width}x${againBtn.height}` : null,
        replayDoneSize: doneBtn ? `${doneBtn.width}x${doneBtn.height}` : null,
      };
    }

    const portraitHintEl = document.querySelector('[data-testid="portrait-hint"]');
    const portraitHintVisible = portraitHintEl ? isVisible(portraitHintEl) : null;
    const marbleCountBtn = buttons.find((b) => b.id === 'btn-marble-count') ?? null;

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
      marbleCountBtn,
      minSizeFailures: buttons.filter((b) => !b.minSizeOk),
      clippedButtons: buttons.filter((b) => b.clipped),
      overflowButtons: buttons.filter((b) => b.overflow),
      overlaps,
      smallGaps,
      clippedBoxes: uiBoxes.filter((b) => b.clipped),
      overflowBoxes: uiBoxes.filter((b) => b.scrollOverflow),
      structure,
      portraitHintVisible,
      screenScrollOverflow,
      buttons,
    };
  }, { vw: viewport.width, vh: viewport.height, mode: layoutMode });

  if (audit.textKanji.length > 0 || audit.ariaKanji.length > 0) {
    results.kanjiFindings.push({ label, textKanji: audit.textKanji, ariaKanji: audit.ariaKanji });
  }
  if (audit.wordBreakIssues.length > 0) {
    results.wordBreakFindings.push({ label, issues: audit.wordBreakIssues });
  }
  if (audit.ponHasPerfectZoneClass) {
    results.ponPerfectZoneClassSeenCount += 1;
  }

  results.layoutAudits.push({ label, viewport: `${viewport.width}x${viewport.height}`, layoutMode, ...audit });
  return audit;
}

/**
 * Real-time playable course run with full Rapier 3D physics telemetry sampling
 * and optional mid-run screenshot hooks (e.g. for bumpers & 3-marble visuals).
 */
async function playCourseRealTime(page, {
  courseId,
  aimPerfectZone = true,
  targetProgress = 0.62,
  inputModes = ['ponBtn', 'canvas', 'ponBtn'],
  useTouch = false,
  cameraPlan = null,
  snapPlan = null,
  viewport = { width: 1280, height: 720 },
}) {
  const handledGimmickKeys = new Set();
  const switchedCameraKeys = new Set();
  const capturedSnapKeys = new Set();
  const rollSamples = [];
  let maxSpeed = 0;
  let maxAngularSpeed = 0;
  let maxCollisionCount = 0;
  let maxMarbleCollisionCount = 0;
  let observedGrounded = false;
  let observedAirborne = false;
  let initialQuat = null;
  let quatChanged = false;
  let lastPhysicsEngine = null;
  const startWall = Date.now();

  while (Date.now() - startWall < 42000) {
    const st = await getState(page);
    lastPhysicsEngine = st.physicsEngine;
    if (st.phase === 'running' || st.phase === 'gimmick_exit' || st.phase === 'goal_delay') {
      maxSpeed = Math.max(maxSpeed, st.marbleSpeed || 0);
      maxAngularSpeed = Math.max(maxAngularSpeed, st.marbleAngularSpeed || 0);
      maxCollisionCount = Math.max(maxCollisionCount, st.collisionCount || 0);
      maxMarbleCollisionCount = Math.max(maxMarbleCollisionCount, st.marbleCollisionCount || 0);
      if (st.marbleGrounded) observedGrounded = true;
      else observedAirborne = true;
      if (!initialQuat && st.marbleQuat) {
        initialQuat = [...st.marbleQuat];
      } else if (initialQuat && st.marbleQuat) {
        const diff =
          Math.abs(st.marbleQuat[0] - initialQuat[0]) +
          Math.abs(st.marbleQuat[1] - initialQuat[1]) +
          Math.abs(st.marbleQuat[2] - initialQuat[2]) +
          Math.abs(st.marbleQuat[3] - initialQuat[3]);
        if (diff > 0.05) quatChanged = true;
      }
    }

    if (st.screen === 'goal') {
      const courseGoalPos = await page.evaluate((cid) => window.__OUCHI_MARBLE_DEBUG__.getCourses()[cid].goalCanPos, courseId);
      const finalCanHorizDist = Math.round(
        Math.hypot(st.marblePos[0] - courseGoalPos[0], st.marblePos[2] - courseGoalPos[2]) * 1000
      ) / 1000;
      const maxRollDeg = rollSamples.reduce((m, r) => Math.max(m, Math.abs(r)), 0);
      return {
        cleared: true,
        state: st,
        maxRollDeg,
        rollSampleCount: rollSamples.length,
        physics: {
          physicsEngine: lastPhysicsEngine,
          marbleCount: st.marbleCount,
          maxSpeed: Math.round(maxSpeed * 1000) / 1000,
          maxAngularSpeed: Math.round(maxAngularSpeed * 1000) / 1000,
          quatChanged,
          observedGrounded,
          observedAirborne,
          collisionCount: Math.max(maxCollisionCount, st.collisionCount || 0),
          marbleCollisionCount: Math.max(maxMarbleCollisionCount, st.marbleCollisionCount || 0),
          stuckRecoveryCount: st.stuckRecoveryCount,
          finalMarblePos: st.marblePos.map((v) => Math.round(v * 1000) / 1000),
          finalCanHorizDist,
        },
      };
    }
    if (st.screen !== 'play') {
      throw new Error(`Unexpected screen ${st.screen} during playCourseRealTime(${courseId})`);
    }
    rollSamples.push(st.cameraRollDeg);

    if (cameraPlan) {
      for (const step of cameraPlan) {
        const key = `${step.segIndex}:${step.segT ?? 0}:${step.mode}`;
        if (!switchedCameraKeys.has(key) && st.segIndex >= step.segIndex && (step.segT == null || st.segIndex > step.segIndex || st.segT >= step.segT)) {
          switchedCameraKeys.add(key);
          if (step.via === 'key') {
            const keyMap = { first: 'Digit1', third: 'Digit2', side: 'Digit3', overview: 'Digit4' };
            await page.keyboard.press(keyMap[step.mode]);
          } else {
            await tapElement(page, `[data-testid="cam-btn-${step.mode}"]`, useTouch);
          }
          await page.waitForTimeout(45);
          const after = await getState(page);
          recordInput(`camPlan:${courseId}:${step.mode}`, after.cameraMode === step.mode);
        }
      }
    }

    if (snapPlan) {
      for (const sp of snapPlan) {
        if (
          !capturedSnapKeys.has(sp.filename) &&
          st.phase === 'running' &&
          st.segIndex === sp.segIndex &&
          st.segT >= sp.segT
        ) {
          capturedSnapKeys.add(sp.filename);
          await snap(page, sp.filename, sp.description);
        }
      }
    }

    if (st.phase === 'running' && st.activeGimmick) {
      const g = st.activeGimmick;
      if (g.isPerfectZone) {
        const hasPerfClass = await page.evaluate(
          () => document.querySelector('[data-testid="btn-pon"]')?.classList.contains('is-perfect-zone') ?? false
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
          const cy = Math.round(viewport.height * 0.48);
          if (useTouch) {
            await page.touchscreen.tap(cx, cy);
          } else {
            await page.mouse.click(cx, cy);
          }
        }
        await page.waitForTimeout(45);
        const after = await getState(page);
        const afterSum = after.metrics.perfectCount + after.metrics.niceCount;
        recordInput(`pon:${courseId}:${g.id}:${mode}`, afterSum > beforeSum, `before=${beforeSum} after=${afterSum}`);
      }
    }

    await page.waitForTimeout(20);
  }
  const finalState = await getState(page);
  return {
    cleared: false,
    state: finalState,
    maxRollDeg: 0,
    rollSampleCount: rollSamples.length,
    physics: {
      physicsEngine: lastPhysicsEngine,
      marbleCount: finalState.marbleCount,
      maxSpeed: Math.round(maxSpeed * 1000) / 1000,
      maxAngularSpeed: Math.round(maxAngularSpeed * 1000) / 1000,
      quatChanged,
      observedGrounded,
      observedAirborne,
      collisionCount: Math.max(maxCollisionCount, finalState.collisionCount || 0),
      marbleCollisionCount: Math.max(maxMarbleCollisionCount, finalState.marbleCollisionCount || 0),
      stuckRecoveryCount: finalState.stuckRecoveryCount,
    },
  };
}

/**
 * Audit title screen in both 1こ (default) and 3こ (after tapping btn-marble-count),
 * then restore back to 1こ so subsequent tests start cleanly.
 */
async function auditTitleWithMarbleCountToggle(page, prefix, vp, layoutMode, useTouch) {
  await page.waitForTimeout(250);
  const title1Audit = await auditLayout(page, `${prefix}-title-1marble`, vp, layoutMode);
  await snap(page, `${prefix}-01-title.png`, `${prefix}: タイトル画面（1こ既定・btn-marble-count含む）`);

  await tapElement(page, '[data-testid="btn-marble-count"]', useTouch);
  await page.waitForTimeout(220);
  const st3 = await getState(page);
  recordInput(`${prefix}:title:btn-marble-count->3`, st3.marbleCount === 3, `got=${st3.marbleCount}`);
  const title3Audit = await auditLayout(page, `${prefix}-title-3marble`, vp, layoutMode);

  // Restore back to 1こ
  await tapElement(page, '[data-testid="btn-marble-count"]', useTouch);
  await page.waitForTimeout(220);
  const st1 = await getState(page);
  recordInput(`${prefix}:title:btn-marble-count->1`, st1.marbleCount === 1, `got=${st1.marbleCount}`);
  return { title1Audit, title3Audit };
}

async function runMobileLandscapeSuite(browser, { suiteKey, prefix, vp, testThreeMarble = false }) {
  console.log(`Running ${suiteKey} (${vp.width}x${vp.height}, touch)...`);
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  attachMonitors(page, suiteKey);

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="screen-title"]');
  const { title1Audit, title3Audit } = await auditTitleWithMarbleCountToggle(page, prefix, vp, 'mobile-land', true);

  // Desk: side view timing ring + overview check
  await tapElement(page, '[data-testid="course-card-desk"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.isPerfectZone, 14000, 15);
  const deskSideAudit = await auditLayout(page, `${prefix}-play-desk-side`, vp, 'mobile-land');
  await snap(page, `${prefix}-02-desk-g1-side.png`, `スマホ横(${vp.width}x${vp.height}): べんきょうづくえ よこ視点（上部スリム1行＋下部両手親指ドック＆発光リング）`);

  await tapElement(page, '[data-testid="cam-btn-overview"]', true);
  await page.waitForTimeout(450);
  const deskOv = await checkOverviewFraming(page, `${prefix}-desk-overview`, 'desk', vp);
  await snap(page, `${prefix}-03-desk-overview.png`, `スマホ横(${vp.width}x${vp.height}): べんきょうづくえ ぜんたい視点`);

  await tapElement(page, '[data-testid="btn-back"]', true);
  await waitUntil(page, (s) => s.screen === 'title');

  // Breakfast: side view timing ring + audit
  await tapElement(page, '[data-testid="course-card-breakfast"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'breakfast');
  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g1' && s.activeGimmick.isPerfectZone, 12000, 15);
  await tapElement(page, '[data-testid="btn-pon"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g2' && s.activeGimmick.isPerfectZone, 14000, 15);
  const bfSideAudit = await auditLayout(page, `${prefix}-play-breakfast-side`, vp, 'mobile-land');
  await snap(page, `${prefix}-04-breakfast-g2-side.png`, `スマホ横(${vp.width}x${vp.height}): あさごはん よこ視点（トースター発光リング）`);
  await tapElement(page, '[data-testid="btn-back"]', true);
  await waitUntil(page, (s) => s.screen === 'title');

  // Bath: Run 1 (Nice) -> Goal, Run 2 (Perfect) -> Goal (ベスト こうしん！) + Replay + おわり non-ghost-click
  await tapElement(page, '[data-testid="course-card-bath"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'bath');
  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  const bathRun1 = await playCourseRealTime(page, {
    courseId: 'bath',
    aimPerfectZone: false,
    targetProgress: 0.14,
    inputModes: ['ponBtn', 'canvas', 'ponBtn'],
    useTouch: true,
    viewport: vp,
  });
  await page.waitForTimeout(420);
  const goalAudit1 = await auditLayout(page, `${prefix}-goal-first`, vp, 'mobile-land');
  await snap(page, `${prefix}-05-bath-goal.png`, `スマホ横(${vp.width}x${vp.height}): ゴール画面（初回）`);

  await tapElement(page, '[data-testid="btn-again"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.metrics.perfectCount === 0);
  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  const bathRun2 = await playCourseRealTime(page, {
    courseId: 'bath',
    aimPerfectZone: true,
    inputModes: ['ponBtn', 'canvas', 'ponBtn'],
    useTouch: true,
    viewport: vp,
  });
  await page.waitForTimeout(420);
  const newBestVisible = await page.locator('[data-testid="goal-new-best"]').isVisible();
  const goalNewBestAudit = await auditLayout(page, `${prefix}-goal-new-best`, vp, 'mobile-land');
  await snap(page, `${prefix}-06-bath-goal-new-best.png`, `スマホ横(${vp.width}x${vp.height}): ゴール画面（ベスト こうしん！バッジ込み）`);

  await tapElement(page, '[data-testid="btn-fp-replay"]', true);
  await waitUntil(page, (s) => s.screen === 'replay');
  await page.waitForTimeout(1000);
  const replayAudit = await auditLayout(page, `${prefix}-replay`, vp, 'mobile-land');
  await snap(page, `${prefix}-07-replay.png`, `スマホ横(${vp.width}x${vp.height}): めせんリプレイ画面（下部左4視点・右操作2ボタン）`);

  await tapElement(page, '[data-testid="btn-replay-done"]', true);
  await page.waitForTimeout(300);
  const afterRepDoneLand = await getState(page);
  const replayDoneGhostClickThrough = afterRepDoneLand.screen !== 'goal';
  recordInput(
    `${prefix}:replay:btn-replay-done:noGhostClickThrough`,
    !replayDoneGhostClickThrough,
    `screen=${afterRepDoneLand.screen}`
  );
  if (!replayDoneGhostClickThrough) {
    await tapElement(page, '[data-testid="btn-select"]', true);
    await waitUntil(page, (s) => s.screen === 'title');
  }
  await page.waitForTimeout(260);
  const titleClearedAudit = await auditLayout(page, `${prefix}-title-cleared`, vp, 'mobile-land');

  // Optional 3-marble mobile landscape run (on 844x390)
  let threeMarbleMobileRun = null;
  if (testThreeMarble) {
    await tapElement(page, '[data-testid="btn-marble-count"]', true);
    await page.waitForTimeout(220);
    await tapElement(page, '[data-testid="course-card-desk"]', true);
    await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk' && s.marbleCount === 3);
    const run3 = await playCourseRealTime(page, {
      courseId: 'desk',
      aimPerfectZone: true,
      inputModes: ['ponBtn', 'canvas', 'ponBtn'],
      useTouch: true,
      viewport: vp,
      snapPlan: [
        {
          segIndex: 0,
          segT: 0.34,
          filename: `${prefix}-08-desk-3marble-bumpers.png`,
          description: `スマホ横(${vp.width}x${vp.height}): 3こモード べんきょうづくえ（色違い3玉＋押しピンバンパー）`,
        },
      ],
    });
    threeMarbleMobileRun = {
      cleared: run3.cleared,
      physics: run3.physics,
      stars: run3.state.metrics.starsCollected,
    };
  }

  results.suites[suiteKey] = {
    viewport: `${vp.width}x${vp.height}`,
    deskOverviewFraming: deskOv,
    bathRun1Cleared: bathRun1.cleared,
    bathRun1Physics: bathRun1.physics,
    bathRun2Cleared: bathRun2.cleared,
    bathRun2Physics: bathRun2.physics,
    newBestVisible,
    replayDoneGhostClickThrough,
    clearHeightPctDesk: deskSideAudit.structure?.clearHeightPct,
    clearHeightPctBreakfast: bfSideAudit.structure?.clearHeightPct,
    deskPlayStructure: deskSideAudit.structure,
    replayStructure: replayAudit.structure,
    title1MarbleBtn: title1Audit.marbleCountBtn,
    title3MarbleBtn: title3Audit.marbleCountBtn,
    titleScrollOverflow: title1Audit.screenScrollOverflow,
    title3ScrollOverflow: title3Audit.screenScrollOverflow,
    titleClearedScrollOverflow: titleClearedAudit.screenScrollOverflow,
    goalScrollOverflow: goalAudit1.screenScrollOverflow,
    goalNewBestScrollOverflow: goalNewBestAudit.screenScrollOverflow,
    threeMarbleMobileRun,
  };

  await ctx.close();
}

async function runMobilePortraitSuite(browser, { suiteKey, prefix, vp }) {
  console.log(`Running ${suiteKey} (${vp.width}x${vp.height}, touch, all 3 courses + 4 cameras)...`);
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  attachMonitors(page, suiteKey);

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="screen-title"]');
  const { title1Audit, title3Audit } = await auditTitleWithMarbleCountToggle(page, prefix, vp, 'mobile-port', true);

  // 1. Overview framing on ALL 3 courses (start -> goal can)
  const overviewChecks = {};
  for (const [idx, cid] of ['desk', 'breakfast', 'bath'].entries()) {
    await tapElement(page, `[data-testid="course-card-${cid}"]`, true);
    await waitUntil(page, (s) => s.screen === 'play' && s.courseId === cid);
    await tapElement(page, '[data-testid="cam-btn-overview"]', true);
    await page.waitForTimeout(550);
    const ovCheck = await checkOverviewFraming(page, `${prefix}-${cid}-overview`, cid, vp);
    overviewChecks[cid] = ovCheck;
    await snap(page, `${prefix}-0${idx + 2}-${cid}-overview.png`, `スマホ縦(${vp.width}x${vp.height}): ${cid} ぜんたい視点（スタート〜ゴール空き缶収容確認）`);
    await tapElement(page, '[data-testid="btn-back"]', true);
    await waitUntil(page, (s) => s.screen === 'title');
  }

  // 2. Capture うしろ / めせん / よこ on desk + measure pulse gap during is-now
  await tapElement(page, '[data-testid="course-card-desk"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
  await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.25, 12000, 20);
  const thirdSt = await getState(page);
  const playThirdAudit = await auditLayout(page, `${prefix}-play-desk-third`, vp, 'mobile-port');
  await snap(page, `${prefix}-05-desk-third.png`, `スマホ縦(${vp.width}x${vp.height}): べんきょうづくえ うしろ視点（上部2段＋下部片手親指ゾーン）`);

  await tapElement(page, '[data-testid="cam-btn-first"]', true);
  await page.waitForTimeout(350);
  const firstSt = await getState(page);
  await snap(page, `${prefix}-06-desk-first.png`, `スマホ縦(${vp.width}x${vp.height}): べんきょうづくえ めせん視点（ロール角0°・縦FOV拡大）`);

  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  await page.waitForTimeout(220); // Wait out :active scale animation on cam-btn-side!
  await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.windowProgress >= 0.15, 14000, 15);
  const pulseGap = await measurePortraitPulseGap(page, `${prefix}-desk-g1-is-now-pulse`);
  // Ensure still on desk_g1 or seek to perfect zone cleanly for layout audit + visual capture
  const sideStNow = await getState(page);
  if (!sideStNow.activeGimmick || sideStNow.activeGimmick.id !== 'desk_g1') {
    await page.evaluate(() => {
      window.__OUCHI_MARBLE_DEBUG__.seekToGimmick(0, 0.55);
    });
    await page.waitForTimeout(60);
  }
  const sideSt = await getState(page);
  await auditLayout(page, `${prefix}-play-desk-side-now`, vp, 'mobile-port');
  await snap(page, `${prefix}-07-desk-side-ring.png`, `スマホ縦(${vp.width}x${vp.height}): べんきょうづくえ よこ視点（発光リング＆is-now鼓動時ギャップ確認）`);
  await tapElement(page, '[data-testid="btn-back"]', true);
  await waitUntil(page, (s) => s.screen === 'title');

  // 3. Full 3-course real-touch completion + bath waterwheel first-person roll check + Goal (normal & new-best) + Replay + ghost-click check
  const courseRuns = {};
  let bathWheelMaxRoll = 0;
  let bathWheelSamples = 0;
  let goalNewBestVisible = false;

  for (const cid of ['desk', 'breakfast', 'bath']) {
    await tapElement(page, `[data-testid="course-card-${cid}"]`, true);
    await waitUntil(page, (s) => s.screen === 'play' && s.courseId === cid);
    await page.waitForTimeout(250);
    await auditLayout(page, `${prefix}-play-${cid}`, vp, 'mobile-port');

    if (cid === 'desk') {
      const r1 = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: false,
        targetProgress: 0.14,
        inputModes: ['ponBtn', 'canvas', 'ponBtn'],
        useTouch: true,
        viewport: vp,
      });
      await page.waitForTimeout(420);
      await auditLayout(page, `${prefix}-goal-desk-first`, vp, 'mobile-port');
      await snap(page, `${prefix}-08-desk-goal.png`, `スマホ縦(${vp.width}x${vp.height}): ゴール画面（初回）`);

      await tapElement(page, '[data-testid="btn-again"]', true);
      await waitUntil(page, (s) => s.screen === 'play' && s.metrics.perfectCount === 0);
      const r2 = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['ponBtn', 'canvas', 'ponBtn'],
        useTouch: true,
        viewport: vp,
        cameraPlan: [{ segIndex: 1, mode: 'first', via: 'btn' }],
      });
      await page.waitForTimeout(420);
      goalNewBestVisible = await page.locator('[data-testid="goal-new-best"]').isVisible();
      await auditLayout(page, `${prefix}-goal-desk-new-best`, vp, 'mobile-port');
      await snap(page, `${prefix}-09-desk-goal-new-best.png`, `スマホ縦(${vp.width}x${vp.height}): ゴール画面（ベスト こうしん！込み）`);

      await tapElement(page, '[data-testid="btn-fp-replay"]', true);
      const rep = await waitUntil(page, (s) => s.screen === 'replay');
      await page.waitForTimeout(1600);
      await auditLayout(page, `${prefix}-replay-desk`, vp, 'mobile-port');
      await snap(page, `${prefix}-10-desk-replay.png`, `スマホ縦(${vp.width}x${vp.height}): めせんリプレイ画面（上部1行＋下部片手親指ゾーン）`);

      // Critical Rev3.1 non-regression: tapping btn-replay-done on 375x667 must land on Goal (no ghost click through to btn-select!)
      await tapElement(page, '[data-testid="btn-replay-done"]', true);
      await page.waitForTimeout(320);
      const afterRepDonePort = await getState(page);
      const replayDoneGhostClickThrough = afterRepDonePort.screen !== 'goal';
      recordInput(
        `${prefix}:replay:btn-replay-done:noGhostClickThrough`,
        !replayDoneGhostClickThrough,
        `Expected screen=goal, got screen=${afterRepDonePort.screen}`
      );
      if (!replayDoneGhostClickThrough) {
        await tapElement(page, '[data-testid="btn-select"]', true);
        await waitUntil(page, (s) => s.screen === 'title');
      }

      courseRuns[cid] = {
        run1Cleared: r1.cleared,
        run2Cleared: r2.cleared,
        physics: r2.physics,
        stars: r2.state.metrics.starsCollected,
        perfect: r2.state.metrics.perfectCount,
        cleanRunTimeSec: r2.state.metrics.cleanRunTimeSec,
        maxRollDeg: Math.max(r1.maxRollDeg, r2.maxRollDeg),
        replayStartedInFirst: rep.cameraMode === 'first',
        replayDoneGhostClickThrough,
      };
    } else if (cid === 'breakfast') {
      const r = await playCourseRealTime(page, {
        courseId: 'breakfast',
        aimPerfectZone: true,
        inputModes: ['ponBtn', 'canvas', 'ponBtn'],
        useTouch: true,
        viewport: vp,
        cameraPlan: [{ segIndex: 2, mode: 'side', via: 'btn' }],
      });
      await page.waitForTimeout(350);
      await tapElement(page, '[data-testid="btn-select"]', true);
      await waitUntil(page, (s) => s.screen === 'title');
      courseRuns[cid] = {
        cleared: r.cleared,
        physics: r.physics,
        stars: r.state.metrics.starsCollected,
        perfect: r.state.metrics.perfectCount,
        cleanRunTimeSec: r.state.metrics.cleanRunTimeSec,
        maxRollDeg: r.maxRollDeg,
      };
    } else {
      const r = await playCourseRealTime(page, {
        courseId: 'bath',
        aimPerfectZone: true,
        inputModes: ['ponBtn', 'canvas', 'ponBtn'],
        useTouch: true,
        viewport: vp,
        cameraPlan: [{ segIndex: 4, mode: 'first', via: 'btn' }],
      });
      bathWheelMaxRoll = r.maxRollDeg;
      bathWheelSamples = r.rollSampleCount;
      await page.waitForTimeout(350);
      await tapElement(page, '[data-testid="btn-select"]', true);
      await waitUntil(page, (s) => s.screen === 'title');
      courseRuns[cid] = {
        cleared: r.cleared,
        physics: r.physics,
        stars: r.state.metrics.starsCollected,
        perfect: r.state.metrics.perfectCount,
        cleanRunTimeSec: r.state.metrics.cleanRunTimeSec,
        maxRollDeg: r.maxRollDeg,
      };
    }
  }

  await page.waitForTimeout(260);
  const titleClearedAudit = await auditLayout(page, `${prefix}-title-cleared`, vp, 'mobile-port');

  results.suites[suiteKey] = {
    viewport: `${vp.width}x${vp.height}`,
    portraitHintVisible: title1Audit.portraitHintVisible,
    title1MarbleBtn: title1Audit.marbleCountBtn,
    title3MarbleBtn: title3Audit.marbleCountBtn,
    overviewChecks,
    pulseGap,
    cameraRollChecks: {
      deskThirdRollDeg: thirdSt.cameraRollDeg,
      deskFirstRollDeg: firstSt.cameraRollDeg,
      deskFirstFov: firstSt.cameraFov,
      deskFirstMarbleHidden: firstSt.marbleVisible === false,
      deskSideRollDeg: sideSt.cameraRollDeg,
      bathMaxRollDeg: bathWheelMaxRoll,
      bathRollSamples: bathWheelSamples,
    },
    playStructure: playThirdAudit.structure,
    goalNewBestVisible,
    courseRuns,
    titleScrollOverflow: title1Audit.screenScrollOverflow,
    title3ScrollOverflow: title3Audit.screenScrollOverflow,
    titleClearedScrollOverflow: titleClearedAudit.screenScrollOverflow,
  };

  await ctx.close();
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
    // SUITE 1: PC横 (1280x720) — 1こ (既定) Full 3-Course Physics E2E + Miss Drop + Replay
    // =========================================================================
    console.log('Running Suite 1: PC 1280x720 1-marble & 3-marble Rapier 3D E2E...');
    {
      const vp = { width: 1280, height: 720 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'pc-1280x720');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(350);

      const st0 = await getState(page);
      results.physicsEngine = st0.physicsEngine;
      results.defaultPreset = st0.preset;
      results.defaultMarbleCount = st0.marbleCount;
      results.webglCheck = await page.evaluate(() => {
        const c = document.querySelector('[data-testid="game-canvas"]');
        if (!c) return { ok: false };
        const r = c.getBoundingClientRect();
        return {
          ok: r.width > 0 && r.height > 0 && c.width > 0 && c.height > 0,
          cssSize: `${Math.round(r.width)}x${Math.round(r.height)}`,
          backingSize: `${c.width}x${c.height}`,
        };
      });

      const pcTitle1Audit = await auditLayout(page, 'pc-1280x720-title-1marble', vp, 'desktop');
      await snap(page, 'pc-1280x720-01-title-1marble.png', 'PC横(1280x720): タイトル画面（1こ既定・btn-marble-count確認）');

      // Keyboard Tab + Enter to start desk (1こ)
      const tabTitle = await tabToTestId(page, 'course-card-desk', 14);
      await page.keyboard.press('Enter');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
      recordInput('pc:title:Tab+Enter', tabTitle.found);

      const pcPlayAudit = await auditLayout(page, 'pc-1280x720-play-desk', vp, 'desktop');
      await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.34, 14000, 20);
      await snap(page, 'pc-1280x720-02-desk-third-tunnel.png', 'PC横(1280x720): べんきょうづくえ うしろ視点（鉛筆トンネル）');

      // Early tap & deliberate miss -> real physics drop (miss_arc) -> catcher landing (retry_wait) -> 0.50s recovery
      await page.keyboard.press('Space');
      await page.waitForTimeout(60);
      const earlySt = await getState(page);
      recordInput('pc:desk:earlyTap', earlySt.lastJudgment?.type === 'early');

      await tapElement(page, '[data-testid="cam-btn-side"]');
      await waitUntil(page, (s) => s.phase === 'miss_arc', 12000, 15);
      const missArcSt = await getState(page);
      await snap(page, 'pc-1280x720-03-desk-miss-physics-drop.png', 'PC横(1280x720): 未タップ物理落下中（miss_arc→受け皿へ落下）');

      await waitUntil(page, (s) => s.phase === 'retry_wait', 8000, 15);
      const retryStart = Date.now();
      const missLandedSt = await getState(page);
      const missBanner = await page.locator('[data-testid="hud-banner"]').innerText();
      await snap(page, 'pc-1280x720-04-desk-miss-catcher-retry.png', 'PC横(1280x720): 受け皿着地＆やさしいリトライ（おしい！ もういちど）');

      await waitUntil(page, (s) => s.phase === 'running' && s.segIndex === 1 && s.segT < 0.5, 5000, 15);
      const retryWaitActualMs = Date.now() - retryStart;

      // Side view ring + complete desk (1こ)
      await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.isPerfectZone, 14000, 15);
      await auditLayout(page, 'pc-1280x720-play-desk-now', vp, 'desktop');
      await snap(page, 'pc-1280x720-05-desk-g1-side.png', 'PC横(1280x720): べんきょうづくえ よこ視点（発光リング＆いま ぽん！）');
      const deskRun = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
      });
      await page.waitForTimeout(420);
      await auditLayout(page, 'pc-1280x720-goal-desk', vp, 'desktop');
      await snap(page, 'pc-1280x720-06-desk-goal.png', 'PC横(1280x720): べんきょうづくえ ゴール画面（1こ）');

      // Breakfast (1こ) + Full end-to-end めせんリプレイ playback verification
      await tapElement(page, '[data-testid="btn-next"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'breakfast');
      const bfRun = await playCourseRealTime(page, {
        courseId: 'breakfast',
        aimPerfectZone: true,
        inputModes: ['enter', 'canvas', 'ponBtn'],
        viewport: vp,
      });
      await page.waitForTimeout(420);

      await tapElement(page, '[data-testid="btn-fp-replay"]');
      const bfRepStart = await waitUntil(page, (s) => s.screen === 'replay', 5000, 15);
      await auditLayout(page, 'pc-1280x720-replay-breakfast', vp, 'desktop');
      const starsTimeline = [{ stars: bfRepStart.metrics.starsCollected, segIndex: bfRepStart.segIndex }];
      let lastStars = bfRepStart.metrics.starsCollected;
      let anyMarbleVisibleInFirstReplay = bfRepStart.marbleVisible;
      let shotMid = false;
      let shotGoal = false;
      let autoReturnedToGoal = false;
      const repWallStart = Date.now();
      while (Date.now() - repWallStart < 30000) {
        const st = await getState(page);
        if (st.screen === 'goal') {
          autoReturnedToGoal = true;
          break;
        }
        if (st.cameraMode === 'first' && st.marbleVisible) anyMarbleVisibleInFirstReplay = true;
        if (st.metrics.starsCollected !== lastStars) {
          lastStars = st.metrics.starsCollected;
          starsTimeline.push({ stars: lastStars, segIndex: st.segIndex });
        }
        if (!shotMid && st.segIndex >= 3 && st.segT >= 0.25) {
          shotMid = true;
          await snap(page, 'pc-1280x720-07-breakfast-replay-mid.png', 'PC横(1280x720): あさごはん めせんリプレイ通し演出再生中');
        }
        if (!shotGoal && st.progressRatio >= 0.92) {
          shotGoal = true;
          await snap(page, 'pc-1280x720-08-breakfast-replay-goal.png', 'PC横(1280x720): あさごはん めせんリプレイ ゴール到達演出');
        }
        await page.waitForTimeout(35);
      }

      // Bath (1こ): deliberate miss (ぽちゃん！ もどろうね) -> recovery -> waterwheel first-person roll check -> goal
      await tapElement(page, '[data-testid="btn-next"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'bath');
      // Deliberate miss on bath_g1 to confirm bath retry banner & physics catcher recovery
      await waitUntil(page, (s) => s.phase === 'retry_wait', 14000, 15);
      const bathRetryStart = Date.now();
      const bathMissBanner = await page.locator('[data-testid="hud-banner"]').innerText();
      await waitUntil(page, (s) => s.phase === 'running' && s.segIndex === 0 && s.segT < 0.6, 5000, 15);
      const bathRetryWaitMs = Date.now() - bathRetryStart;

      const bathRun = await playCourseRealTime(page, {
        courseId: 'bath',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
        cameraPlan: [{ segIndex: 4, mode: 'first', via: 'key' }],
      });
      await page.waitForTimeout(400);

      results.suites.pc1280x720 = {
        title1MarbleBtn: pcTitle1Audit.marbleCountBtn,
        playStructure: pcPlayAudit.structure,
        deskMiss: {
          observedMissArc: missArcSt.phase === 'miss_arc',
          missArcSpeed: missArcSt.marbleSpeed,
          landedPos: missLandedSt.marblePos.map((v) => Math.round(v * 1000) / 1000),
          missBanner,
          retryWaitActualMs,
        },
        deskCleared: deskRun.cleared,
        deskPhysics: deskRun.physics,
        deskMetrics: deskRun.state.metrics,
        breakfastCleared: bfRun.cleared,
        breakfastPhysics: bfRun.physics,
        breakfastMetrics: bfRun.state.metrics,
        bathMiss: {
          bathMissBanner,
          bathRetryWaitMs,
        },
        bathCleared: bathRun.cleared,
        bathPhysics: bathRun.physics,
        bathMaxRollDeg: bathRun.maxRollDeg,
        bathMetrics: bathRun.state.metrics,
        fullReplayPlayback: {
          startedInFirst: bfRepStart.cameraMode === 'first',
          starsTimeline,
          reachedAll3Stars: starsTimeline[0].stars === 0 && starsTimeline.some((e) => e.stars === 3),
          anyMarbleVisibleInFirstReplay,
          autoReturnedToGoal,
          playbackWallMs: Date.now() - repWallStart,
        },
      };

      // =========================================================================
      // SUITE 1B: PC横 (1280x720) — 3こモード (btn-marble-count切替) 全3コース完走＆バンパー＆衝突確認
      // =========================================================================
      console.log('Running Suite 1B: PC 1280x720 3-marble mode (all 3 courses + bumpers + marble collisions)...');
      await tapElement(page, '[data-testid="btn-select"]');
      await waitUntil(page, (s) => s.screen === 'title');
      await page.waitForTimeout(250);

      // Click btn-marble-count -> 3こ
      await tapElement(page, '[data-testid="btn-marble-count"]');
      await page.waitForTimeout(240);
      const st3Mode = await getState(page);
      const btnMarble3Info = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="btn-marble-count"]');
        return {
          text: el?.textContent?.trim(),
          hasMultiClass: el?.classList.contains('is-multi') ?? false,
          ariaLabel: el?.getAttribute('aria-label'),
        };
      });
      recordInput('pc:title:btn-marble-count->3', st3Mode.marbleCount === 3 && btnMarble3Info.hasMultiClass);
      const pcTitle3Audit = await auditLayout(page, 'pc-1280x720-title-3marble', vp, 'desktop');
      await snap(page, 'pc-1280x720-09-title-3marble.png', 'PC横(1280x720): タイトル画面（3こモード選択状態＆はなまるバッジ）');

      // 3こ - desk (押しピンバンパー赤・青・黄 + 色違い3玉)
      await tapElement(page, '[data-testid="course-card-desk"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk' && s.marbleCount === 3);
      const desk3Run = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
        cameraPlan: [
          { segIndex: 0, segT: 0.05, mode: 'third', via: 'key' },
          { segIndex: 4, segT: 0.15, mode: 'side', via: 'key' },
        ],
        snapPlan: [
          {
            segIndex: 0,
            segT: 0.28,
            filename: 'pc-1280x720-10-desk-3marble-pushpins-third.png',
            description: 'PC横(1280x720): 3こモード べんきょうづくえ うしろ視点（色違い3玉＆押しピンバンパー赤青）',
          },
          {
            segIndex: 4,
            segT: 0.25,
            filename: 'pc-1280x720-11-desk-3marble-pushpin-side.png',
            description: 'PC横(1280x720): 3こモード べんきょうづくえ よこ視点（色違い3玉＆黄押しピンバンパー）',
          },
        ],
      });
      await page.waitForTimeout(420);

      // 3こモードのめせんリプレイ確認
      await tapElement(page, '[data-testid="btn-fp-replay"]');
      const desk3Rep = await waitUntil(page, (s) => s.screen === 'replay', 5000, 15);
      await page.waitForTimeout(1600);
      await snap(page, 'pc-1280x720-12-desk-3marble-replay.png', 'PC横(1280x720): 3こモード めせんリプレイ（仲間玉＆バンパー走行再生）');
      await tapElement(page, '[data-testid="btn-replay-done"]');
      await waitUntil(page, (s) => s.screen === 'goal');

      // 3こ - breakfast (角砂糖バンパー + 色違い3玉)
      await tapElement(page, '[data-testid="btn-next"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'breakfast' && s.marbleCount === 3);
      const bf3Run = await playCourseRealTime(page, {
        courseId: 'breakfast',
        aimPerfectZone: true,
        inputModes: ['enter', 'canvas', 'ponBtn'],
        viewport: vp,
        cameraPlan: [
          { segIndex: 0, segT: 0.02, mode: 'third', via: 'key' },
          { segIndex: 2, segT: 0.05, mode: 'side', via: 'key' },
        ],
        snapPlan: [
          {
            segIndex: 0,
            segT: 0.28,
            filename: 'pc-1280x720-13-breakfast-3marble-sugar-third.png',
            description: 'PC横(1280x720): 3こモード あさごはん うしろ視点（色違い3玉＆角砂糖バンパー）',
          },
          {
            segIndex: 2,
            segT: 0.22,
            filename: 'pc-1280x720-14-breakfast-3marble-sugar-side.png',
            description: 'PC横(1280x720): 3こモード あさごはん よこ視点（色違い3玉＆角砂糖バンパー2）',
          },
        ],
      });
      await page.waitForTimeout(420);

      // 3こ - bath (あわ玉バンパー + 色違い3玉 + 水車ロール0.00°)
      await tapElement(page, '[data-testid="btn-next"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'bath' && s.marbleCount === 3);
      const bath3Run = await playCourseRealTime(page, {
        courseId: 'bath',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
        cameraPlan: [
          { segIndex: 0, segT: 0.02, mode: 'third', via: 'key' },
          { segIndex: 4, segT: 0.1, mode: 'first', via: 'key' },
          { segIndex: 6, segT: 0.1, mode: 'side', via: 'key' },
        ],
        snapPlan: [
          {
            segIndex: 0,
            segT: 0.26,
            filename: 'pc-1280x720-15-bath-3marble-foam-third.png',
            description: 'PC横(1280x720): 3こモード おふろば うしろ視点（色違い3玉＆あわ玉バンパー）',
          },
          {
            segIndex: 6,
            segT: 0.36,
            filename: 'pc-1280x720-16-bath-3marble-foam-side.png',
            description: 'PC横(1280x720): 3こモード おふろば よこ視点（シャンプースライダー色違い3玉＆あわ玉バンパー）',
          },
        ],
      });
      await page.waitForTimeout(420);

      results.suites.pc1280x720ThreeMarble = {
        btnMarble3Info,
        title3MarbleBtn: pcTitle3Audit.marbleCountBtn,
        desk: {
          cleared: desk3Run.cleared,
          physics: desk3Run.physics,
          stars: desk3Run.state.metrics.starsCollected,
          cleanRunTimeSec: desk3Run.state.metrics.cleanRunTimeSec,
          replayStartedInFirst: desk3Rep.cameraMode === 'first',
        },
        breakfast: {
          cleared: bf3Run.cleared,
          physics: bf3Run.physics,
          stars: bf3Run.state.metrics.starsCollected,
          cleanRunTimeSec: bf3Run.state.metrics.cleanRunTimeSec,
        },
        bath: {
          cleared: bath3Run.cleared,
          physics: bath3Run.physics,
          stars: bath3Run.state.metrics.starsCollected,
          cleanRunTimeSec: bath3Run.state.metrics.cleanRunTimeSec,
          maxRollDeg: bath3Run.maxRollDeg,
        },
      };
      await ctx.close();
    }

    // =========================================================================
    // SUITE 2: タブレット横 (1024x768) — 4:3 Overview Framing Non-Regression + btn-marble-count
    // =========================================================================
    console.log('Running Suite 2: Tablet 1024x768 (4:3 overview 3-course check)...');
    {
      const vp = { width: 1024, height: 768 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'tablet-1024x768');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      const { title1Audit, title3Audit } = await auditTitleWithMarbleCountToggle(page, 'tablet-1024x768', vp, 'desktop', false);

      const overviewChecks = {};
      for (const [idx, cid] of ['desk', 'breakfast', 'bath'].entries()) {
        await tapElement(page, `[data-testid="course-card-${cid}"]`);
        await waitUntil(page, (s) => s.screen === 'play' && s.courseId === cid);
        await tapElement(page, '[data-testid="cam-btn-overview"]');
        await page.waitForTimeout(600);
        overviewChecks[cid] = await checkOverviewFraming(page, `tablet-1024x768-${cid}-overview`, cid, vp);
        await snap(
          page,
          `tablet-1024x768-0${idx + 2}-${cid}-overview.png`,
          `タブレット横(1024x768): ${cid} ぜんたい視点（4:3 スタート〜ゴール空き缶収容非退行確認）`
        );
        if (cid === 'desk') {
          await tapElement(page, '[data-testid="cam-btn-third"]');
          await page.waitForTimeout(350);
          const tabPlayAudit = await auditLayout(page, 'tablet-1024x768-play-desk', vp, 'desktop');
          await snap(page, 'tablet-1024x768-05-desk-play-third.png', 'タブレット横(1024x768): べんきょうづくえ プレイ中HUD');
          const tabDeskRun = await playCourseRealTime(page, {
            courseId: 'desk',
            aimPerfectZone: true,
            inputModes: ['ponBtn', 'canvas', 'ponBtn'],
            viewport: vp,
          });
          await page.waitForTimeout(420);
          await auditLayout(page, 'tablet-1024x768-goal', vp, 'desktop');
          await snap(page, 'tablet-1024x768-06-goal.png', 'タブレット横(1024x768): ゴール画面');
          await tapElement(page, '[data-testid="btn-fp-replay"]');
          await waitUntil(page, (s) => s.screen === 'replay');
          await page.waitForTimeout(1000);
          await auditLayout(page, 'tablet-1024x768-replay', vp, 'desktop');
          await snap(page, 'tablet-1024x768-07-replay.png', 'タブレット横(1024x768): リプレイ画面');
          await tapElement(page, '[data-testid="btn-replay-done"]');
          await waitUntil(page, (s) => s.screen === 'goal');
          await tapElement(page, '[data-testid="btn-select"]');
          await waitUntil(page, (s) => s.screen === 'title');
          results.suites.tablet1024x768.playStructure = tabPlayAudit.structure;
          results.suites.tablet1024x768.deskPhysics = tabDeskRun.physics;
        } else {
          await tapElement(page, '[data-testid="btn-back"]');
          await waitUntil(page, (s) => s.screen === 'title');
        }
      }
      results.suites.tablet1024x768.title1MarbleBtn = title1Audit.marbleCountBtn;
      results.suites.tablet1024x768.title3MarbleBtn = title3Audit.marbleCountBtn;
      results.suites.tablet1024x768.overviewChecks = overviewChecks;
      await ctx.close();
    }

    // =========================================================================
    // SUITE 3: スマホ横 (844x390, touch) + 3こモード完走確認
    // =========================================================================
    await runMobileLandscapeSuite(browser, {
      suiteKey: 'mobileLand844x390',
      prefix: 'mobile-land-844x390',
      vp: { width: 844, height: 390 },
      testThreeMarble: true,
    });

    // =========================================================================
    // SUITE 4: 小型スマホ横 (667x375, iPhone SE landscape, touch)
    // =========================================================================
    await runMobileLandscapeSuite(browser, {
      suiteKey: 'mobileLand667x375',
      prefix: 'mobile-land-667x375',
      vp: { width: 667, height: 375 },
      testThreeMarble: false,
    });

    // =========================================================================
    // SUITE 5: スマホ縦 (390x844, touch)
    // =========================================================================
    await runMobilePortraitSuite(browser, {
      suiteKey: 'mobilePort390x844',
      prefix: 'mobile-port-390x844',
      vp: { width: 390, height: 844 },
    });

    // =========================================================================
    // SUITE 6: 小型スマホ縦 (375x667, iPhone SE portrait, touch)
    // =========================================================================
    await runMobilePortraitSuite(browser, {
      suiteKey: 'mobilePort375x667',
      prefix: 'mobile-port-375x667',
      vp: { width: 375, height: 667 },
    });

    const outPath = join(ARTIFACTS_DIR, 'browser-results-rev4.json');
    writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
    console.log(`Browser playtest Rev4 complete! Results written to ${outPath}`);

    const totalMinSizeFails = results.layoutAudits.reduce((s, a) => s + a.minSizeFailures.length, 0);
    const totalOverlaps = results.layoutAudits.reduce((s, a) => s + a.overlaps.length, 0);
    const totalSmallGaps = results.layoutAudits.reduce((s, a) => s + a.smallGaps.length, 0);
    const totalClippedBtns = results.layoutAudits.reduce((s, a) => s + a.clippedButtons.length, 0);
    const totalOverflowBtns = results.layoutAudits.reduce((s, a) => s + a.overflowButtons.length, 0);
    const totalClippedBoxes = results.layoutAudits.reduce((s, a) => s + a.clippedBoxes.length, 0);
    const totalScrollOverflows = results.layoutAudits.filter(
      (a) => a.screenScrollOverflow?.overflowX || a.screenScrollOverflow?.overflowY
    ).length;

    console.log(
      `Summary: engine=${results.physicsEngine}, audits=${results.layoutAudits.length}, screenshots=${results.screenshots.length}, consoleErrors=${results.consoleErrors.length}, pageErrors=${results.pageErrors.length}, httpErrors=${results.httpErrors.length}, external=${results.externalRequests.length}, kanji=${results.kanjiFindings.length}, wordBreaks=${results.wordBreakFindings.length}, minSizeFails=${totalMinSizeFails}, overlaps=${totalOverlaps}, smallGaps=${totalSmallGaps}, clippedBtns=${totalClippedBtns}, overflowBtns=${totalOverflowBtns}, clippedBoxes=${totalClippedBoxes}, scrollOverflows=${totalScrollOverflows}, inputs=${results.inputChecks.recognized}/${results.inputChecks.sent}`
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    stopPreviewServer(server);
    console.log('Preview server stopped.');
  }
}

runSuite().catch((err) => {
  console.error('Playtest browser Rev4 script failed:', err);
  process.exitCode = 1;
});
