import { COURSE_ORDER, COURSES, getNextCourseId } from '../core/courses';
import { getGimmickMarkerRatios } from '../core/trackMath';
import type { EngineUiSnapshot, GameEngine } from '../game/gameEngine';
import type { CameraMode, CourseId, ScreenId } from '../types';
import {
  getBackIconSvg,
  getCameraIconSvg,
  getCourseIconSvg,
  getCrownSvg,
  getGoalCanIconSvg,
  getHanamaruSvg,
  getMarbleCountIconSvg,
  getSoundIconSvg,
  getStarSvg,
} from './icons';
import {
  formatTemplate,
  getCameraLabel,
  getCourseName,
  UI_STRINGS,
} from './strings';

const CAMERA_MODES: readonly CameraMode[] = ['first', 'third', 'side', 'overview'];

const MOBILE_LANDSCAPE_MQ = '(max-height: 500px) and (orientation: landscape)';
const MOBILE_PORTRAIT_MQ =
  '(max-width: 820px) and (orientation: portrait), (max-width: 640px) and (min-height: 501px)';

let lastGlobalPointerHandledAt = -Infinity;

function bindInstantTap(el: HTMLElement, handler: () => void): void {
  let lastPointerHandledAt = -Infinity;
  const activePointers = new Set<number>();

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    // 同一ボタンへのマルチタッチ同時着地による重複発火を防止
    if (activePointers.size > 0 || now - lastPointerHandledAt < 45) {
      activePointers.add(e.pointerId);
      return;
    }
    activePointers.add(e.pointerId);
    lastPointerHandledAt = now;
    lastGlobalPointerHandledAt = now;
    handler();
  });

  const clearPointer = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
  };
  el.addEventListener('pointerup', clearPointer);
  el.addEventListener('pointercancel', clearPointer);

  el.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    // ポインタ由来の合成 click や画面切替直後のゴーストクリック貫通を確実に抑止（キーボード Enter/Space は維持）
    if (
      e.detail !== 0 ||
      now - lastPointerHandledAt < 500 ||
      now - lastGlobalPointerHandledAt < 500
    ) {
      return;
    }
    handler();
  });
}

export interface HudOptions {
  onPonTap?: () => void;
}

export class HudController {
  private root: HTMLElement;
  private engine: GameEngine;
  private onPonTap: () => void;
  private currentScreen: ScreenId | null = null;
  private currentCourseForMarkers: CourseId | null = null;

  // プレイ画面要素キャッシュ（毎フレーム高速更新）
  private playTopBar: HTMLElement | null = null;
  private playUtilGroup: HTMLElement | null = null;
  private playCamGroup: HTMLElement | null = null;
  private playBottomBar: HTMLElement | null = null;
  private playProgressMarble: HTMLElement | null = null;
  private playProgressFill: HTMLElement | null = null;
  private playMarkerEls: HTMLElement[] = [];
  private playStarsEl: HTMLElement | null = null;
  private playBannerEl: HTMLElement | null = null;
  private playPonBtn: HTMLButtonElement | null = null;
  private playPonLabel: HTMLElement | null = null;
  private playSmoothBtn: HTMLButtonElement | null = null;
  private playMuteBtn: HTMLButtonElement | null = null;
  private playCamBtns = new Map<CameraMode, HTMLButtonElement>();
  private lastBannerKey = '';
  private lastStarsKey = '';

  // リプレイ画面要素キャッシュ
  private replayTopRightGroup: HTMLElement | null = null;
  private replayCamGroup: HTMLElement | null = null;
  private replayBottomBar: HTMLElement | null = null;
  private replayProgressFill: HTMLElement | null = null;
  private replayProgressMarble: HTMLElement | null = null;
  private replayCamBtns = new Map<CameraMode, HTMLButtonElement>();

  constructor(root: HTMLElement, engine: GameEngine, options: HudOptions = {}) {
    this.root = root;
    this.engine = engine;
    this.onPonTap = options.onPonTap ?? (() => this.engine.pressPon());
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleViewportChange);
      window.addEventListener('orientationchange', this.handleViewportChange);
      window.visualViewport?.addEventListener('resize', this.handleViewportChange);
    }
  }

  private handleViewportChange = (): void => {
    this.syncResponsiveLayout();
  };

  private shouldDockCamerasBottom(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      return (
        window.matchMedia(MOBILE_LANDSCAPE_MQ).matches ||
        window.matchMedia(MOBILE_PORTRAIT_MQ).matches
      );
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    return (h <= 500 && w > h) || (w <= 820 && h > w) || w <= 640;
  }

  private syncResponsiveLayout(): void {
    const dockBottom = this.shouldDockCamerasBottom();

    if (
      this.currentScreen === 'play' &&
      this.playCamGroup &&
      this.playTopBar &&
      this.playUtilGroup &&
      this.playBottomBar
    ) {
      if (dockBottom) {
        if (this.playCamGroup.parentElement !== this.playBottomBar) {
          this.playBottomBar.prepend(this.playCamGroup);
        }
      } else if (this.playCamGroup.parentElement !== this.playTopBar) {
        this.playTopBar.insertBefore(this.playCamGroup, this.playUtilGroup);
      }
    }

    if (
      this.currentScreen === 'replay' &&
      this.replayCamGroup &&
      this.replayTopRightGroup &&
      this.replayBottomBar
    ) {
      if (dockBottom) {
        if (this.replayCamGroup.parentElement !== this.replayBottomBar) {
          this.replayBottomBar.prepend(this.replayCamGroup);
        }
      } else if (this.replayCamGroup.parentElement !== this.replayTopRightGroup) {
        this.replayTopRightGroup.appendChild(this.replayCamGroup);
      }
    }
  }

  public render(snap: EngineUiSnapshot): void {
    if (
      this.currentScreen !== snap.screen ||
      (snap.screen === 'play' && this.currentCourseForMarkers !== snap.courseId)
    ) {
      this.currentScreen = snap.screen;
      this.currentCourseForMarkers = snap.courseId;
      this.rebuildScreen(snap);
    }

    switch (snap.screen) {
      case 'title':
        this.updateTitleDynamic(snap);
        break;
      case 'play':
        this.updatePlayDynamic(snap);
        break;
      case 'replay':
        this.updateReplayDynamic(snap);
        break;
      case 'goal':
        // ゴール画面は生成時に確定描画済み
        break;
    }
  }

  private rebuildScreen(snap: EngineUiSnapshot): void {
    this.root.innerHTML = '';
    this.playTopBar = null;
    this.playUtilGroup = null;
    this.playCamGroup = null;
    this.playBottomBar = null;
    this.replayTopRightGroup = null;
    this.replayCamGroup = null;
    this.replayBottomBar = null;
    this.playCamBtns.clear();
    this.replayCamBtns.clear();
    this.lastBannerKey = '';
    this.lastStarsKey = '';

    switch (snap.screen) {
      case 'title':
        this.buildTitleScreen(snap);
        break;
      case 'play':
        this.buildPlayScreen(snap);
        break;
      case 'goal':
        this.buildGoalScreen(snap);
        break;
      case 'replay':
        this.buildReplayScreen(snap);
        break;
    }
  }

  // =========================================================================
  // 1. タイトル＆へやえらび画面
  // =========================================================================
  private buildTitleScreen(snap: EngineUiSnapshot): void {
    const wrap = document.createElement('div');
    wrap.className = 'screen screen-title';
    wrap.dataset.testid = 'screen-title';

    // 上部バー（ロゴ＋おとボタン）
    const header = document.createElement('header');
    header.className = 'title-header';

    const titleWordsHtml = UI_STRINGS.app_title
      .split(' ')
      .map((word) => `<span class="title-word">${word}</span>`)
      .join(' ');
    const titleBox = document.createElement('div');
    titleBox.className = 'title-logo-box';
    titleBox.innerHTML = `
      <h1 class="app-title" data-testid="app-title">${titleWordsHtml}</h1>
      <p class="app-subtitle">${UI_STRINGS.app_subtitle}</p>
    `;
    header.appendChild(titleBox);

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'hud-btn icon-only title-mute-btn';
    muteBtn.dataset.testid = 'btn-mute';
    muteBtn.setAttribute(
      'aria-label',
      snap.muted ? UI_STRINGS.aria_sound_off : UI_STRINGS.aria_sound_on
    );
    muteBtn.innerHTML = getSoundIconSvg(snap.muted);
    bindInstantTap(muteBtn, () => this.engine.setMuted(!this.engine.sound.isMuted()));
    header.appendChild(muteBtn);
    wrap.appendChild(header);

    // 3コースカード
    const cardsGrid = document.createElement('div');
    cardsGrid.className = 'course-cards';
    cardsGrid.dataset.testid = 'course-cards';

    for (const id of COURSE_ORDER) {
      const course = COURSES[id];
      const rec = snap.saveData.courses[id];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'course-card';
      card.dataset.testid = `course-card-${id}`;
      card.setAttribute('aria-label', course.name);
      card.style.setProperty('--card-accent', course.accentColor);
      card.style.setProperty('--card-bg', course.cardBg);

      const starsHtml = [0, 1, 2]
        .map((i) => getStarSvg(i < rec.bestStars))
        .join('');
      const badgeHtml = rec.cleared
        ? `<span class="cleared-badge" data-testid="cleared-badge-${id}">${UI_STRINGS.title_cleared_badge}</span>`
        : '';
      const perfectHtml =
        rec.cleared || rec.bestPerfect > 0
          ? `<span class="card-best-perfect ${rec.bestPerfect >= 3 ? 'is-perfect-all' : ''}" data-testid="card-perfect-${id}">${rec.bestPerfect >= 3 ? getCrownSvg() : ''}<span>${formatTemplate(UI_STRINGS.title_best_perfect, { n: rec.bestPerfect })}</span></span>`
          : '';
      const timeHtml =
        rec.bestTimeSec !== null
          ? `<span class="card-best-time">${formatTemplate(UI_STRINGS.title_best_time, { sec: rec.bestTimeSec.toFixed(1) })}</span>`
          : '';

      card.innerHTML = `
        ${badgeHtml}
        <div class="card-thumb">${getCourseIconSvg(id)}</div>
        <div class="card-body">
          <div class="card-name">${course.name}</div>
          <div class="card-meta">
            <span class="card-stars" data-testid="card-stars-${id}">${starsHtml}</span>
            ${perfectHtml}
            ${timeHtml}
          </div>
        </div>
      `;
      bindInstantTap(card, () => {
        this.engine.startCourse(id);
      });
      cardsGrid.appendChild(card);
    }
    wrap.appendChild(cardsGrid);

    // 出発視点セレクタ＋ビーだま 1こ/3こ 切替
    const footer = document.createElement('div');
    footer.className = 'title-footer';

    const camBar = document.createElement('div');
    camBar.className = 'title-cam-selector';

    const camMetaRow = document.createElement('div');
    camMetaRow.className = 'title-cam-meta';

    const camTitle = document.createElement('span');
    camTitle.className = 'title-cam-label';
    camTitle.textContent = UI_STRINGS.title_camera_label;
    camMetaRow.appendChild(camTitle);

    const marbleCountBtn = document.createElement('button');
    marbleCountBtn.type = 'button';
    marbleCountBtn.className = `hud-btn marble-count-btn ${snap.marbleCount === 3 ? 'is-multi' : ''}`;
    marbleCountBtn.dataset.testid = 'btn-marble-count';
    marbleCountBtn.setAttribute(
      'aria-label',
      snap.marbleCount === 3 ? UI_STRINGS.aria_marble_3 : UI_STRINGS.aria_marble_1
    );
    marbleCountBtn.innerHTML = `<span class="btn-svg">${getMarbleCountIconSvg(snap.marbleCount)}</span><span class="btn-txt">${snap.marbleCount === 3 ? UI_STRINGS.title_marble_3 : UI_STRINGS.title_marble_1}</span>`;
    bindInstantTap(marbleCountBtn, () => {
      const next = this.engine.getUiSnapshot().marbleCount === 3 ? 1 : 3;
      this.engine.setMarbleCount(next);
    });
    camMetaRow.appendChild(marbleCountBtn);
    camBar.appendChild(camMetaRow);

    const camBtnGroup = document.createElement('div');
    camBtnGroup.className = 'title-cam-buttons';
    for (const mode of CAMERA_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hud-btn cam-btn ${snap.saveData.defaultCamera === mode ? 'is-active' : ''}`;
      btn.dataset.testid = `title-cam-${mode}`;
      btn.setAttribute('aria-label', getCameraLabel(mode));
      btn.innerHTML = `<span class="btn-svg">${getCameraIconSvg(mode)}</span><span class="btn-txt">${getCameraLabel(mode)}</span>`;
      bindInstantTap(btn, () => this.engine.setCameraMode(mode));
      camBtnGroup.appendChild(btn);
    }
    camBar.appendChild(camBtnGroup);
    footer.appendChild(camBar);

    // スマホ縦のみ表示する補助案内（CSSで portrait 時のみ表示）
    const portraitHint = document.createElement('p');
    portraitHint.className = 'portrait-hint';
    portraitHint.dataset.testid = 'portrait-hint';
    portraitHint.textContent = UI_STRINGS.portrait_hint;
    footer.appendChild(portraitHint);

    wrap.appendChild(footer);
    this.root.appendChild(wrap);
  }

  private updateTitleDynamic(snap: EngineUiSnapshot): void {
    const muteBtn = this.root.querySelector<HTMLButtonElement>('[data-testid="btn-mute"]');
    if (muteBtn) {
      muteBtn.innerHTML = getSoundIconSvg(snap.muted);
      muteBtn.setAttribute(
        'aria-label',
        snap.muted ? UI_STRINGS.aria_sound_off : UI_STRINGS.aria_sound_on
      );
    }
    for (const mode of CAMERA_MODES) {
      const btn = this.root.querySelector<HTMLButtonElement>(
        `[data-testid="title-cam-${mode}"]`
      );
      if (btn) {
        btn.classList.toggle('is-active', snap.saveData.defaultCamera === mode);
      }
    }
    const marbleBtn = this.root.querySelector<HTMLButtonElement>(
      '[data-testid="btn-marble-count"]'
    );
    if (marbleBtn) {
      const isMulti = snap.marbleCount === 3;
      const nextCountStr = String(snap.marbleCount);
      marbleBtn.classList.toggle('is-multi', isMulti);
      if (marbleBtn.dataset.count !== nextCountStr) {
        marbleBtn.dataset.count = nextCountStr;
        marbleBtn.setAttribute(
          'aria-label',
          isMulti ? UI_STRINGS.aria_marble_3 : UI_STRINGS.aria_marble_1
        );
        marbleBtn.innerHTML = `<span class="btn-svg">${getMarbleCountIconSvg(snap.marbleCount)}</span><span class="btn-txt">${isMulti ? UI_STRINGS.title_marble_3 : UI_STRINGS.title_marble_1}</span>`;
      }
    }
  }

  // =========================================================================
  // 2. プレイ中 HUD 画面
  // =========================================================================
  private buildPlayScreen(snap: EngineUiSnapshot): void {
    const course = COURSES[snap.courseId];
    const wrap = document.createElement('div');
    wrap.className = 'screen screen-play';
    wrap.dataset.testid = 'screen-play';

    // 上部HUD
    const topBar = document.createElement('div');
    topBar.className = 'hud-top';
    this.playTopBar = topBar;

    // 左: もどる + コース名 + スター枠
    const leftGroup = document.createElement('div');
    leftGroup.className = 'hud-top-left';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'hud-btn back-btn';
    backBtn.dataset.testid = 'btn-back';
    backBtn.setAttribute('aria-label', UI_STRINGS.btn_back);
    backBtn.innerHTML = `<span class="btn-svg">${getBackIconSvg()}</span><span class="btn-txt">${UI_STRINGS.btn_back}</span>`;
    bindInstantTap(backBtn, () => {
      this.engine.sound.playUiClick();
      this.engine.goTitle();
    });
    leftGroup.appendChild(backBtn);

    const courseChip = document.createElement('div');
    courseChip.className = 'hud-course-chip';
    courseChip.innerHTML = `
      <span class="hud-course-name" data-testid="hud-course-name">${getCourseName(snap.courseId)}</span>
      <span class="hud-stars" data-testid="hud-stars" aria-label="${UI_STRINGS.aria_stars}"></span>
    `;
    this.playStarsEl = courseChip.querySelector('[data-testid="hud-stars"]');
    leftGroup.appendChild(courseChip);
    topBar.appendChild(leftGroup);

    // 中央: コース進行バー
    const progWrap = document.createElement('div');
    progWrap.className = 'hud-progress-wrap';
    progWrap.dataset.testid = 'hud-progress';
    progWrap.setAttribute('aria-label', UI_STRINGS.aria_progress);

    const track = document.createElement('div');
    track.className = 'progress-track';

    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    track.appendChild(fill);
    this.playProgressFill = fill;

    // しかけ3点の丸印
    this.playMarkerEls = [];
    const markerRatios = getGimmickMarkerRatios(course);
    markerRatios.forEach((ratio, idx) => {
      const m = document.createElement('span');
      m.className = 'progress-marker';
      m.dataset.testid = `progress-marker-${idx}`;
      m.style.left = `${Math.round(ratio * 100)}%`;
      track.appendChild(m);
      this.playMarkerEls.push(m);
    });

    // ビー玉アイコン
    const marbleDot = document.createElement('span');
    marbleDot.className = 'progress-marble';
    track.appendChild(marbleDot);
    this.playProgressMarble = marbleDot;

    progWrap.appendChild(track);

    const canIcon = document.createElement('span');
    canIcon.className = 'progress-can';
    canIcon.innerHTML = getGoalCanIconSvg();
    progWrap.appendChild(canIcon);
    topBar.appendChild(progWrap);

    // 右: 視点4ボタン / ユーティリティ（なめらか・おと）をトップバー直下へ配置（レスポンシブ整列用）
    const camGroup = document.createElement('div');
    camGroup.className = 'hud-cam-group';
    this.playCamGroup = camGroup;
    for (const mode of CAMERA_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-btn cam-btn';
      btn.dataset.testid = `cam-btn-${mode}`;
      btn.setAttribute('aria-label', getCameraLabel(mode));
      btn.innerHTML = `<span class="btn-svg">${getCameraIconSvg(mode)}</span><span class="btn-txt">${getCameraLabel(mode)}</span>`;
      bindInstantTap(btn, () => this.engine.setCameraMode(mode));
      camGroup.appendChild(btn);
      this.playCamBtns.set(mode, btn);
    }
    topBar.appendChild(camGroup);

    const utilGroup = document.createElement('div');
    utilGroup.className = 'hud-util-group';
    this.playUtilGroup = utilGroup;

    const smoothBtn = document.createElement('button');
    smoothBtn.type = 'button';
    smoothBtn.className = 'hud-btn smooth-btn';
    smoothBtn.dataset.testid = 'btn-cam-smooth';
    smoothBtn.textContent = snap.smoothCamera
      ? UI_STRINGS.cam_smooth
      : UI_STRINGS.cam_instant;
    bindInstantTap(smoothBtn, () =>
      this.engine.setSmoothCamera(!this.engine.getUiSnapshot().smoothCamera)
    );
    utilGroup.appendChild(smoothBtn);
    this.playSmoothBtn = smoothBtn;

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'hud-btn icon-only';
    muteBtn.dataset.testid = 'btn-mute';
    muteBtn.innerHTML = getSoundIconSvg(snap.muted);
    bindInstantTap(muteBtn, () => this.engine.setMuted(!this.engine.sound.isMuted()));
    utilGroup.appendChild(muteBtn);
    this.playMuteBtn = muteBtn;

    topBar.appendChild(utilGroup);
    wrap.appendChild(topBar);

    // 一時バナー表示枠
    const bannerEl = document.createElement('div');
    bannerEl.className = 'hud-banner is-hidden';
    bannerEl.dataset.testid = 'hud-banner';
    wrap.appendChild(bannerEl);
    this.playBannerEl = bannerEl;

    // 下部: 大型「ぽん！」アクションボタン（スマホ時は視点4ボタンも親指ドックへ移動）
    const bottomBar = document.createElement('div');
    bottomBar.className = 'hud-bottom';
    this.playBottomBar = bottomBar;

    const ponBtn = document.createElement('button');
    ponBtn.type = 'button';
    ponBtn.className = 'pon-btn';
    ponBtn.dataset.testid = 'btn-pon';
    ponBtn.setAttribute('aria-label', UI_STRINGS.aria_pon_button);
    ponBtn.innerHTML = `<span class="pon-ripple"></span><span class="pon-label">${UI_STRINGS.btn_pon_wait}</span>`;
    bindInstantTap(ponBtn, () => {
      ponBtn.classList.remove('is-tapped');
      void ponBtn.offsetWidth;
      ponBtn.classList.add('is-tapped');
      this.onPonTap();
    });
    bottomBar.appendChild(ponBtn);
    this.playPonBtn = ponBtn;
    this.playPonLabel = ponBtn.querySelector('.pon-label');

    wrap.appendChild(bottomBar);
    this.root.appendChild(wrap);
    this.syncResponsiveLayout();
  }

  private updatePlayDynamic(snap: EngineUiSnapshot): void {
    const pct = `${Math.round(snap.progressRatio * 1000) / 10}%`;
    if (this.playProgressFill) this.playProgressFill.style.width = pct;
    if (this.playProgressMarble) this.playProgressMarble.style.left = pct;

    // しかけマーカーの進行状態
    const course = COURSES[snap.courseId];
    this.playMarkerEls.forEach((el, idx) => {
      const g = course.gimmicks[idx];
      const active = snap.activeGimmick?.id === g.id;
      const done = snap.metrics.perfectCount + snap.metrics.niceCount > idx;
      el.classList.toggle('is-active', active);
      el.classList.toggle('is-done', done);
    });

    // スター表示
    const starsKey = snap.starsCollected.map((b) => (b ? '1' : '0')).join('');
    if (this.playStarsEl && starsKey !== this.lastStarsKey) {
      this.lastStarsKey = starsKey;
      this.playStarsEl.innerHTML = snap.starsCollected
        .map((got) => getStarSvg(got))
        .join('');
    }

    // 視点ボタン選択状態
    for (const [mode, btn] of this.playCamBtns.entries()) {
      btn.classList.toggle('is-active', snap.cameraMode === mode);
    }

    // なめらか/パッと & 音
    if (this.playSmoothBtn) {
      const txt = snap.smoothCamera ? UI_STRINGS.cam_smooth : UI_STRINGS.cam_instant;
      if (this.playSmoothBtn.textContent !== txt) {
        this.playSmoothBtn.textContent = txt;
      }
      this.playSmoothBtn.setAttribute('aria-label', txt);
    }
    if (this.playMuteBtn) {
      const label = snap.muted ? UI_STRINGS.aria_sound_off : UI_STRINGS.aria_sound_on;
      if (this.playMuteBtn.getAttribute('aria-label') !== label) {
        this.playMuteBtn.setAttribute('aria-label', label);
        this.playMuteBtn.innerHTML = getSoundIconSvg(snap.muted);
      }
    }

    // バナー表示
    if (this.playBannerEl) {
      const key = snap.banner ? `${snap.banner.tone}:${snap.banner.text}` : '';
      if (key !== this.lastBannerKey) {
        this.lastBannerKey = key;
        if (snap.banner) {
          this.playBannerEl.textContent = snap.banner.text;
          this.playBannerEl.className = `hud-banner tone-${snap.banner.tone}`;
        } else {
          this.playBannerEl.className = 'hud-banner is-hidden';
        }
      }
    }

    // ぽん！ボタンの状態（待機 / いま ぽん！ / ばね戻りリチャージ中）
    // ※ぴったんこ帯の判別は3D収縮リングへ視線誘導するため、ボタン側の2段階外光強調は行わない
    if (this.playPonBtn && this.playPonLabel) {
      const isRecharging = snap.earlyRechargeRemainingSec > 0;
      const isNow = snap.activeGimmick !== null && !isRecharging;

      this.playPonBtn.classList.toggle('is-now', isNow);
      this.playPonBtn.classList.toggle('is-recharging', isRecharging);

      const nextState = isRecharging ? 'recharge' : isNow ? 'now' : 'wait';
      if (this.playPonLabel.dataset.ponState !== nextState) {
        this.playPonLabel.dataset.ponState = nextState;
        if (nextState === 'now') {
          const [sub, main] = UI_STRINGS.btn_pon_now.split(' ');
          this.playPonLabel.innerHTML = `<span class="pon-line-sub">${sub}</span><span class="pon-line-main">${main}</span>`;
        } else if (nextState === 'recharge') {
          this.playPonLabel.textContent = UI_STRINGS.btn_pon_recharge;
        } else {
          this.playPonLabel.textContent = UI_STRINGS.btn_pon_wait;
        }
      }
    }
  }

  // =========================================================================
  // 3. ゴール（はなまる）画面
  // =========================================================================
  private buildGoalScreen(snap: EngineUiSnapshot): void {
    const m = snap.metrics;
    const wrap = document.createElement('div');
    wrap.className = 'screen screen-goal';
    wrap.dataset.testid = 'screen-goal';

    const card = document.createElement('div');
    card.className = 'goal-card';

    const starsHtml = [0, 1, 2]
      .map((i) => getStarSvg(i < m.starsCollected))
      .join('');
    const failText =
      m.failCount === 0
        ? UI_STRINGS.goal_nomiss
        : formatTemplate(UI_STRINGS.goal_fails, { n: m.failCount });
    const bestUpdate = snap.lastGoalBestUpdate;
    const newBestHtml = bestUpdate?.anyBestUpdated
      ? `<div class="goal-new-best-badge" data-testid="goal-new-best">${getCrownSvg()}<span>${UI_STRINGS.goal_new_best}</span></div>`
      : '';

    card.innerHTML = `
      <div class="goal-top">
        <div class="goal-hanamaru" data-testid="goal-hanamaru">${getHanamaruSvg()}</div>
        <div class="goal-heading">
          <div class="goal-title">${UI_STRINGS.goal_title}</div>
          ${newBestHtml}
          <div class="goal-course-name">${getCourseName(snap.courseId)}</div>
          <div class="goal-stars" data-testid="goal-stars">${starsHtml}</div>
        </div>
      </div>
      <div class="goal-stats">
        <span class="stat-pill ${bestUpdate?.timeImproved ? 'is-improved' : ''}" data-testid="goal-time">${formatTemplate(UI_STRINGS.goal_time, { sec: m.cleanRunTimeSec.toFixed(1) })}</span>
        <span class="stat-pill ${bestUpdate?.perfectImproved ? 'is-improved' : ''}" data-testid="goal-perfect">${formatTemplate(UI_STRINGS.goal_perfect, { n: m.perfectCount })}</span>
        <span class="stat-pill ${bestUpdate?.scoreImproved ? 'is-improved' : ''}" data-testid="goal-score">${formatTemplate(UI_STRINGS.goal_score, { score: m.score })}</span>
        <span class="stat-pill" data-testid="goal-fails">${failText}</span>
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'goal-actions';

    // 1. めせんリプレイ（最優先・最大幅）
    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'goal-btn is-primary';
    replayBtn.dataset.testid = 'btn-fp-replay';
    replayBtn.innerHTML = `<span class="btn-svg">${getCameraIconSvg('first')}</span><span>${UI_STRINGS.btn_fp_replay}</span>`;
    bindInstantTap(replayBtn, () => this.engine.startReplay());
    actions.appendChild(replayBtn);

    const subRow = document.createElement('div');
    subRow.className = 'goal-sub-actions';

    // 2. もういちど
    const againBtn = document.createElement('button');
    againBtn.type = 'button';
    againBtn.className = 'goal-btn';
    againBtn.dataset.testid = 'btn-again';
    againBtn.textContent = UI_STRINGS.btn_again;
    bindInstantTap(againBtn, () => this.engine.startCourse(snap.courseId));
    subRow.appendChild(againBtn);

    // 3. つぎの へやへ
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'goal-btn is-next';
    nextBtn.dataset.testid = 'btn-next';
    nextBtn.textContent = UI_STRINGS.btn_next;
    bindInstantTap(nextBtn, () =>
      this.engine.startCourse(getNextCourseId(snap.courseId))
    );
    subRow.appendChild(nextBtn);

    // 4. へやを えらぶ
    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = 'goal-btn';
    selectBtn.dataset.testid = 'btn-select';
    selectBtn.textContent = UI_STRINGS.btn_select;
    bindInstantTap(selectBtn, () => {
      this.engine.sound.playUiClick();
      this.engine.goTitle();
    });
    subRow.appendChild(selectBtn);

    actions.appendChild(subRow);
    card.appendChild(actions);
    wrap.appendChild(card);
    this.root.appendChild(wrap);
  }

  // =========================================================================
  // 4. めせんリプレイ画面
  // =========================================================================
  private buildReplayScreen(snap: EngineUiSnapshot): void {
    const wrap = document.createElement('div');
    wrap.className = 'screen screen-replay';
    wrap.dataset.testid = 'screen-replay';

    const topBar = document.createElement('div');
    topBar.className = 'hud-top';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'hud-top-left';
    const badge = document.createElement('div');
    badge.className = 'replay-badge';
    badge.dataset.testid = 'replay-badge';
    badge.textContent = UI_STRINGS.replay_badge;
    leftGroup.appendChild(badge);
    topBar.appendChild(leftGroup);

    // リプレイ進行バー
    const progWrap = document.createElement('div');
    progWrap.className = 'hud-progress-wrap';
    progWrap.dataset.testid = 'replay-progress';
    const track = document.createElement('div');
    track.className = 'progress-track';
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    track.appendChild(fill);
    this.replayProgressFill = fill;

    const marbleDot = document.createElement('span');
    marbleDot.className = 'progress-marble';
    track.appendChild(marbleDot);
    this.replayProgressMarble = marbleDot;
    progWrap.appendChild(track);
    topBar.appendChild(progWrap);

    // 4視点切替ボタン
    const rightGroup = document.createElement('div');
    rightGroup.className = 'hud-top-right replay-top-right';
    this.replayTopRightGroup = rightGroup;
    const camGroup = document.createElement('div');
    camGroup.className = 'hud-cam-group';
    this.replayCamGroup = camGroup;
    for (const mode of CAMERA_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hud-btn cam-btn ${snap.cameraMode === mode ? 'is-active' : ''}`;
      btn.dataset.testid = `cam-btn-${mode}`;
      btn.setAttribute('aria-label', getCameraLabel(mode));
      btn.innerHTML = `<span class="btn-svg">${getCameraIconSvg(mode)}</span><span class="btn-txt">${getCameraLabel(mode)}</span>`;
      bindInstantTap(btn, () => this.engine.setCameraMode(mode));
      camGroup.appendChild(btn);
      this.replayCamBtns.set(mode, btn);
    }
    rightGroup.appendChild(camGroup);
    topBar.appendChild(rightGroup);
    wrap.appendChild(topBar);

    // 下部: もういちど みる / おわり（スマホ時は視点4ボタンも親指ドックへ移動）
    const bottomBar = document.createElement('div');
    bottomBar.className = 'replay-bottom';
    this.replayBottomBar = bottomBar;

    const actionsGroup = document.createElement('div');
    actionsGroup.className = 'replay-actions';

    const againBtn = document.createElement('button');
    againBtn.type = 'button';
    againBtn.className = 'goal-btn is-primary replay-action-btn';
    againBtn.dataset.testid = 'btn-replay-again';
    againBtn.textContent = UI_STRINGS.btn_replay_again;
    bindInstantTap(againBtn, () => this.engine.startReplay());
    actionsGroup.appendChild(againBtn);

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'goal-btn replay-action-btn';
    doneBtn.dataset.testid = 'btn-replay-done';
    doneBtn.textContent = UI_STRINGS.btn_replay_done;
    bindInstantTap(doneBtn, () => this.engine.stopReplay());
    actionsGroup.appendChild(doneBtn);

    bottomBar.appendChild(actionsGroup);
    wrap.appendChild(bottomBar);
    this.root.appendChild(wrap);
    this.syncResponsiveLayout();
  }

  private updateReplayDynamic(snap: EngineUiSnapshot): void {
    const pct = `${Math.round(snap.progressRatio * 1000) / 10}%`;
    if (this.replayProgressFill) this.replayProgressFill.style.width = pct;
    if (this.replayProgressMarble) this.replayProgressMarble.style.left = pct;
    for (const [mode, btn] of this.replayCamBtns.entries()) {
      btn.classList.toggle('is-active', snap.cameraMode === mode);
    }
  }
}
