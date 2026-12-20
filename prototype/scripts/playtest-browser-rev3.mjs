import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTOTYPE_DIR = resolve(__dirname, '..');
const ARTIFACTS_DIR = resolve(PROTOTYPE_DIR, 'playtest-artifacts');
const SCREENSHOTS_DIR = resolve(ARTIFACTS_DIR, 'screenshots-rev3');
const PORT = 4181;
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
  overviewFramingChecks: [],
  screenshots: [],
  suites: {
    pc1280x720: {},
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

async function waitUntil(page, predicate, timeoutMs = 20000, pollMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await getState(page);
    if (predicate(st)) return st;
    await page.waitForTimeout(pollMs);
  }
  const last = await getState(page);
  throw new Error(
    `waitUntil timed out after ${timeoutMs}ms. Last: ${JSON.stringify({ screen: last.screen, courseId: last.courseId, phase: last.phase, segIndex: last.segIndex, segT: last.segT, activeGimmick: last.activeGimmick?.id })}`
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

async function tabToTestId(page, targetTestId, maxTabs = 20) {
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

/**
 * Project 3D course start & goalCanPos into normalized device coordinates [-1, 1]
 * using the live camera pose, FOV, and viewport aspect.
 */
async function checkOverviewFraming(page, label, courseId, viewport) {
  const check = await page.evaluate(({ cid, vw, vh }) => {
    const dbg = window.__OUCHI_MARBLE_DEBUG__;
    const st = dbg.getState();
    const course = dbg.getCourses()[cid];
    const startPt = course.segments[0].from;
    const goalPt = course.goalCanPos;

    // Build right-handed view matrix matching THREE.PerspectiveCamera.lookAt with up=(0,1,0)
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
      const vz = dot(rel, zAxis); // negative when in front of camera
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

    // Check mid-word wrapping across ALL visible text nodes inside UI elements!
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
        // Only inspect elements with direct non-whitespace text children
        const hasDirectText = [...el.childNodes].some(
          (n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim().length > 0
        );
        if (hasDirectText) {
          checkMidWordOnElement(el, el.dataset.testid || el.className || el.tagName);
        }
      }
    }

    // Explicit single-line invariants
    const singleLineSelectors = [
      '.app-title .title-word',
      '.pon-line-sub',
      '.pon-line-main',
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

    // Play & Replay structural layout metrics (Rev3 mobile optimization assertions!)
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

      // Central clear 3D sight area: from bottom of top HUD to top of bottom controls
      const bottomDockTop = camInBottom ? Math.min(ponRect.top, camRect.top) : ponRect.top;
      const clearHeightPx = Math.max(0, bottomDockTop - topMaxBottom);
      const clearHeightPct = Math.round((clearHeightPx / vh) * 1000) / 10;

      // Landscape dual-thumb dock check: left=4 cameras, right=pon
      const dualThumbLeftRight =
        camInBottom && camButtonsSingleRow && camRect.right <= ponRect.left - 11.5 && camRect.left < vw * 0.25 && ponRect.right > vw * 0.75;

      // Portrait one-hand thumb zone check: top 2 rows (progress wrap on row 2), bottom pon above 4-cam single row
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

async function playCourseRealTime(page, {
  courseId,
  aimPerfectZone = true,
  targetProgress = 0.62,
  inputModes = ['ponBtn', 'canvas', 'ponBtn'],
  useTouch = false,
  cameraPlan = null,
  viewport = { width: 1280, height: 720 },
}) {
  const handledGimmickKeys = new Set();
  const switchedCameraKeys = new Set();
  const rollSamples = [];
  const startWall = Date.now();

  while (Date.now() - startWall < 38000) {
    const st = await getState(page);
    if (st.screen === 'goal') {
      const maxRollDeg = rollSamples.reduce((m, r) => Math.max(m, Math.abs(r)), 0);
      return { cleared: true, state: st, maxRollDeg, rollSampleCount: rollSamples.length };
    }
    if (st.screen !== 'play') {
      throw new Error(`Unexpected screen ${st.screen} during playCourseRealTime(${courseId})`);
    }
    rollSamples.push(st.cameraRollDeg);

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
          await page.waitForTimeout(45);
          const after = await getState(page);
          recordInput(`camPlan:${courseId}:${step.mode}`, after.cameraMode === step.mode);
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
          // Tap open central 3D area safely away from top HUD & bottom thumb dock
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
  return { cleared: false, state: finalState, maxRollDeg: 0, rollSampleCount: rollSamples.length };
}

async function runMobileLandscapeSuite(browser, { suiteKey, prefix, vp }) {
  console.log(`Running ${suiteKey} (${vp.width}x${vp.height}, touch)...`);
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  attachMonitors(page, suiteKey);

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="screen-title"]');
  await page.waitForTimeout(350);
  const titleAudit = await auditLayout(page, `${prefix}-title`, vp, 'mobile-land');
  await snap(page, `${prefix}-01-title.png`, `スマホ横(${vp.width}x${vp.height}): タイトル画面`);

  // Desk: side view timing ring + overview check
  await tapElement(page, '[data-testid="course-card-desk"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.isPerfectZone, 12000, 15);
  const deskSideAudit = await auditLayout(page, `${prefix}-play-desk-side`, vp, 'mobile-land');
  await snap(page, `${prefix}-02-desk-g1-side.png`, `スマホ横(${vp.width}x${vp.height}): べんきょうづくえ よこ視点（上部スリム1行＋下部両手親指ドック＆発光リング）`);

  await tapElement(page, '[data-testid="cam-btn-overview"]', true);
  await page.waitForTimeout(450);
  const deskOv = await checkOverviewFraming(page, `${prefix}-desk-overview`, 'desk', vp);
  await snap(page, `${prefix}-03-desk-overview.png`, `スマホ横(${vp.width}x${vp.height}): べんきょうづくえ ぜんたい視点`);

  // Run 1 (nice on g1 -> finish desk so Run 2 can trigger ベスト こうしん！ on Goal!)
  await tapElement(page, '[data-testid="btn-back"]', true);
  await waitUntil(page, (s) => s.screen === 'title');

  // Breakfast: side view timing ring + audit
  await tapElement(page, '[data-testid="course-card-breakfast"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'breakfast');
  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g1' && s.activeGimmick.isPerfectZone, 10000, 15);
  await tapElement(page, '[data-testid="btn-pon"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'bf_g2' && s.activeGimmick.isPerfectZone, 12000, 15);
  const bfSideAudit = await auditLayout(page, `${prefix}-play-breakfast-side`, vp, 'mobile-land');
  await snap(page, `${prefix}-04-breakfast-g2-side.png`, `スマホ横(${vp.width}x${vp.height}): あさごはん よこ視点（トースター発光リング）`);
  await tapElement(page, '[data-testid="btn-back"]', true);
  await waitUntil(page, (s) => s.screen === 'title');

  // Bath: finish Run 1 (with 1 Nice -> Goal) then Run 2 (3/3 Perfect -> Goal with ベスト こうしん！) + Replay!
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

  // Run 2 on bath -> 3/3 perfect -> ベスト こうしん！ badge on compact landscape height!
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

  // Replay screen
  await tapElement(page, '[data-testid="btn-fp-replay"]', true);
  await waitUntil(page, (s) => s.screen === 'replay');
  await page.waitForTimeout(1000);
  const replayAudit = await auditLayout(page, `${prefix}-replay`, vp, 'mobile-land');
  await snap(page, `${prefix}-07-replay.png`, `スマホ横(${vp.width}x${vp.height}): めせんリプレイ画面（下部左4視点・右操作2ボタン）`);

  // Back to Title to also audit cleared card badges on landscape
  await tapElement(page, '[data-testid="btn-replay-done"]', true);
  await page.waitForTimeout(260);
  const afterRepDoneLand = await getState(page);
  const replayDoneGhostClickThrough = afterRepDoneLand.screen === 'title';
  if (replayDoneGhostClickThrough) {
    recordInput(
      `${prefix}:replay:btn-replay-done:noGhostClickThrough`,
      false,
      `Expected screen=goal, got screen=${afterRepDoneLand.screen}`
    );
  } else {
    await waitUntil(page, (s) => s.screen === 'goal');
    recordInput(`${prefix}:replay:btn-replay-done`, true);
    await tapElement(page, '[data-testid="btn-select"]', true);
    await waitUntil(page, (s) => s.screen === 'title');
  }
  await page.waitForTimeout(250);
  const titleClearedAudit = await auditLayout(page, `${prefix}-title-cleared`, vp, 'mobile-land');

  results.suites[suiteKey] = {
    viewport: `${vp.width}x${vp.height}`,
    deskOverviewFraming: deskOv,
    bathRun1Cleared: bathRun1.cleared,
    bathRun2Cleared: bathRun2.cleared,
    newBestVisible,
    replayDoneGhostClickThrough,
    clearHeightPctDesk: deskSideAudit.structure?.clearHeightPct,
    clearHeightPctBreakfast: bfSideAudit.structure?.clearHeightPct,
    deskPlayStructure: deskSideAudit.structure,
    replayStructure: replayAudit.structure,
    titleScrollOverflow: titleAudit.screenScrollOverflow,
    titleClearedScrollOverflow: titleClearedAudit.screenScrollOverflow,
    goalScrollOverflow: goalAudit1.screenScrollOverflow,
    goalNewBestScrollOverflow: goalNewBestAudit.screenScrollOverflow,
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
  await page.waitForTimeout(350);
  const titleAudit = await auditLayout(page, `${prefix}-title`, vp, 'mobile-port');
  await snap(page, `${prefix}-01-title.png`, `スマホ縦(${vp.width}x${vp.height}): タイトル画面（横向きヒント表示・語中改行ゼロ）`);

  // 1. Check overview framing on ALL 3 courses (start -> goal can)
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

  // 2. Capture よこ / うしろ / めせん on desk + measure roll angles
  await tapElement(page, '[data-testid="course-card-desk"]', true);
  await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
  await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.25, 10000, 20);
  const thirdSt = await getState(page);
  const playThirdAudit = await auditLayout(page, `${prefix}-play-desk-third`, vp, 'mobile-port');
  await snap(page, `${prefix}-05-desk-third.png`, `スマホ縦(${vp.width}x${vp.height}): べんきょうづくえ うしろ視点（上部2段＋下部片手親指ゾーン）`);

  await tapElement(page, '[data-testid="cam-btn-first"]', true);
  await page.waitForTimeout(350);
  const firstSt = await getState(page);
  await snap(page, `${prefix}-06-desk-first.png`, `スマホ縦(${vp.width}x${vp.height}): べんきょうづくえ めせん視点（ロール角0°・縦FOV拡大）`);

  await tapElement(page, '[data-testid="cam-btn-side"]', true);
  await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.isPerfectZone, 12000, 15);
  const sideSt = await getState(page);
  await auditLayout(page, `${prefix}-play-desk-side-now`, vp, 'mobile-port');
  await snap(page, `${prefix}-07-desk-side-ring.png`, `スマホ縦(${vp.width}x${vp.height}): べんきょうづくえ よこ視点（発光リング＆いま ぽん！）`);
  await tapElement(page, '[data-testid="btn-back"]', true);
  await waitUntil(page, (s) => s.screen === 'title');

  // 3. Full 3-course real-touch completion + bath waterwheel first-person roll check + Goal (normal & new-best) + Replay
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
      // Run 1 with Nice -> Goal, then Run 2 with Perfect -> Goal (ベスト こうしん！)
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
      await tapElement(page, '[data-testid="btn-replay-done"]', true);
      await page.waitForTimeout(260);
      const afterRepDonePort = await getState(page);
      const replayDoneGhostClickThrough = afterRepDonePort.screen === 'title';
      if (replayDoneGhostClickThrough) {
        recordInput(
          `${prefix}:replay:btn-replay-done:noGhostClickThrough`,
          false,
          `Expected screen=goal after tapping btn-replay-done, got screen=${afterRepDonePort.screen} (synthetic click penetrated to btn-select)`
        );
      } else {
        await waitUntil(page, (s) => s.screen === 'goal');
        recordInput(`${prefix}:replay:btn-replay-done`, true);
        await tapElement(page, '[data-testid="btn-select"]', true);
        await waitUntil(page, (s) => s.screen === 'title');
      }

      courseRuns[cid] = {
        run1Cleared: r1.cleared,
        run2Cleared: r2.cleared,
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
        stars: r.state.metrics.starsCollected,
        perfect: r.state.metrics.perfectCount,
        cleanRunTimeSec: r.state.metrics.cleanRunTimeSec,
        maxRollDeg: r.maxRollDeg,
      };
    } else {
      // bath: switch to first-person on waterwheel segIndex 5 & measure roll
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
        stars: r.state.metrics.starsCollected,
        perfect: r.state.metrics.perfectCount,
        cleanRunTimeSec: r.state.metrics.cleanRunTimeSec,
        maxRollDeg: r.maxRollDeg,
      };
    }
  }

  // Audit cleared Title screen on portrait (with はなまる + ぴったんこ 3/3 badges)
  await page.waitForTimeout(250);
  const titleClearedAudit = await auditLayout(page, `${prefix}-title-cleared`, vp, 'mobile-port');

  results.suites[suiteKey] = {
    viewport: `${vp.width}x${vp.height}`,
    portraitHintVisible: titleAudit.portraitHintVisible,
    overviewChecks,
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
    titleScrollOverflow: titleAudit.screenScrollOverflow,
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
    // SUITE 1: PC横 (1280x720) — Full E2E Non-Regression + Full Replay Playback
    // =========================================================================
    console.log('Running Suite 1: PC 1280x720 full E2E...');
    {
      const vp = { width: 1280, height: 720 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'pc-1280x720');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(350);

      results.defaultPreset = (await getState(page)).preset;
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

      await auditLayout(page, 'pc-1280x720-title', vp, 'desktop');
      await snap(page, 'pc-1280x720-01-title.png', 'PC横(1280x720): タイトル画面');

      // Keyboard Tab + Enter to start desk
      const tabTitle = await tabToTestId(page, 'course-card-desk', 12);
      await page.keyboard.press('Enter');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'desk');
      recordInput('pc:title:Tab+Enter', tabTitle.found);

      const pcPlayAudit = await auditLayout(page, 'pc-1280x720-play-desk', vp, 'desktop');
      await waitUntil(page, (s) => s.segIndex === 1 && s.segT >= 0.34, 12000, 20);
      await snap(page, 'pc-1280x720-02-desk-third-tunnel.png', 'PC横(1280x720): べんきょうづくえ うしろ視点（鉛筆トンネル・上部HUD非退行確認）');

      // Early tap & deliberate miss -> gentle retry
      await page.keyboard.press('Digit1');
      await page.waitForTimeout(120);
      await page.keyboard.press('Space');
      await page.waitForTimeout(50);
      const earlySt = await getState(page);
      recordInput('pc:desk:earlyTap', earlySt.lastJudgment?.type === 'early');

      await waitUntil(page, (s) => s.phase === 'retry_wait', 10000, 15);
      const retryStart = Date.now();
      const missBanner = await page.locator('[data-testid="hud-banner"]').innerText();
      await waitUntil(page, (s) => s.phase === 'running' && s.segIndex === 1 && s.segT < 0.5, 5000, 15);
      const retryWaitActualMs = Date.now() - retryStart;

      // Side view ring + complete desk
      await tapElement(page, '[data-testid="cam-btn-side"]');
      await waitUntil(page, (s) => s.activeGimmick?.id === 'desk_g1' && s.activeGimmick.isPerfectZone, 12000, 15);
      await auditLayout(page, 'pc-1280x720-play-desk-now', vp, 'desktop');
      await snap(page, 'pc-1280x720-03-desk-g1-side.png', 'PC横(1280x720): べんきょうづくえ よこ視点（発光リング＆いま ぽん！）');
      const deskRun = await playCourseRealTime(page, {
        courseId: 'desk',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
      });
      await page.waitForTimeout(420);
      await auditLayout(page, 'pc-1280x720-goal-desk', vp, 'desktop');
      await snap(page, 'pc-1280x720-04-desk-goal.png', 'PC横(1280x720): ゴール画面');

      // Breakfast + Full end-to-end めせんリプレイ playback verification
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
      while (Date.now() - repWallStart < 25000) {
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
          await snap(page, 'pc-1280x720-05-breakfast-replay-mid.png', 'PC横(1280x720): あさごはん めせんリプレイ通し演出再生中');
        }
        if (!shotGoal && st.progressRatio >= 0.92) {
          shotGoal = true;
          await snap(page, 'pc-1280x720-06-breakfast-replay-goal.png', 'PC横(1280x720): あさごはん めせんリプレイ ゴール到達演出');
        }
        await page.waitForTimeout(35);
      }

      // Bath waterwheel first-person roll check
      await tapElement(page, '[data-testid="btn-next"]');
      await waitUntil(page, (s) => s.screen === 'play' && s.courseId === 'bath');
      const bathRun = await playCourseRealTime(page, {
        courseId: 'bath',
        aimPerfectZone: true,
        inputModes: ['space', 'canvas', 'ponBtn'],
        viewport: vp,
        cameraPlan: [{ segIndex: 4, mode: 'first', via: 'key' }],
      });

      results.suites.pc1280x720 = {
        playStructure: pcPlayAudit.structure,
        missBanner,
        retryWaitActualMs,
        deskCleared: deskRun.cleared,
        breakfastCleared: bfRun.cleared,
        bathCleared: bathRun.cleared,
        bathMaxRollDeg: bathRun.maxRollDeg,
        fullReplayPlayback: {
          startedInFirst: bfRepStart.cameraMode === 'first',
          starsTimeline,
          reachedAll3Stars: starsTimeline[0].stars === 0 && starsTimeline.some((e) => e.stars === 3),
          anyMarbleVisibleInFirstReplay,
          autoReturnedToGoal,
          playbackWallMs: Date.now() - repWallStart,
        },
      };
      await ctx.close();
    }

    // =========================================================================
    // SUITE 2: タブレット横 (1024x768) — 4:3 Overview Framing Non-Regression
    // =========================================================================
    console.log('Running Suite 2: Tablet 1024x768 (4:3 overview 3-course check)...');
    {
      const vp = { width: 1024, height: 768 };
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      attachMonitors(page, 'tablet-1024x768');

      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="screen-title"]');
      await page.waitForTimeout(350);
      await auditLayout(page, 'tablet-1024x768-title', vp, 'desktop');
      await snap(page, 'tablet-1024x768-01-title.png', 'タブレット横(1024x768): タイトル画面');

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
          await playCourseRealTime(page, {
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
        } else {
          await tapElement(page, '[data-testid="btn-back"]');
          await waitUntil(page, (s) => s.screen === 'title');
        }
      }
      results.suites.tablet1024x768.overviewChecks = overviewChecks;
      await ctx.close();
    }

    // =========================================================================
    // SUITE 3: スマホ横 (844x390, touch)
    // =========================================================================
    await runMobileLandscapeSuite(browser, {
      suiteKey: 'mobileLand844x390',
      prefix: 'mobile-land-844x390',
      vp: { width: 844, height: 390 },
    });

    // =========================================================================
    // SUITE 4: 小型スマホ横 (667x375, iPhone SE landscape, touch)
    // =========================================================================
    await runMobileLandscapeSuite(browser, {
      suiteKey: 'mobileLand667x375',
      prefix: 'mobile-land-667x375',
      vp: { width: 667, height: 375 },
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

    const outPath = join(ARTIFACTS_DIR, 'browser-results-rev3.json');
    writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf-8');
    console.log(`Browser playtest Rev3 complete! Results written to ${outPath}`);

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
      `Summary: audits=${results.layoutAudits.length}, screenshots=${results.screenshots.length}, consoleErrors=${results.consoleErrors.length}, pageErrors=${results.pageErrors.length}, httpErrors=${results.httpErrors.length}, external=${results.externalRequests.length}, kanji=${results.kanjiFindings.length}, wordBreaks=${results.wordBreakFindings.length}, minSizeFails=${totalMinSizeFails}, overlaps=${totalOverlaps}, smallGaps=${totalSmallGaps}, clippedBtns=${totalClippedBtns}, overflowBtns=${totalOverflowBtns}, clippedBoxes=${totalClippedBoxes}, scrollOverflows=${totalScrollOverflows}, inputs=${results.inputChecks.recognized}/${results.inputChecks.sent}`
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    stopPreviewServer(server);
    console.log('Preview server stopped.');
  }
}

runSuite().catch((err) => {
  console.error('Playtest browser Rev3 script failed:', err);
  process.exitCode = 1;
});
