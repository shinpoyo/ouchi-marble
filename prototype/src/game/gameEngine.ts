import * as THREE from 'three';
import {
  BALANCE_PRESETS,
  cloneBalanceConfig,
  createBalanceConfig,
  SPEC_BASELINE_CONFIG,
} from '../balanceConfig';
import { SoundEngine } from '../audio/soundEngine';
import { COURSES, getCourse } from '../core/courses';
import { ProgressStore } from '../core/progress';
import { MarbleSimulation, type SimEvent } from '../core/simulation';
import {
  buildRoom,
  createMarbleMesh,
  updateMarbleBoostGlow,
  type BuiltRoom,
} from '../course/roomBuilder';
import { createTextureLibrary, type TextureLibrary } from '../graphics/textures';
import type {
  ActiveGimmickInfo,
  BalanceConfig,
  BalancePresetName,
  CameraMode,
  CourseId,
  FailureEvent,
  GamePhase,
  JudgmentEvent,
  MarbleCount,
  MutableVec3,
  MutableVec4,
  RunMetrics,
  SaveData,
  ScreenId,
  Vec3,
} from '../types';
import { UI_STRINGS } from '../ui/strings';
import { CameraRig } from './cameraRig';
import { ParticleSystem } from './particles';

export interface BannerState {
  text: string;
  tone: 'info' | 'nice' | 'perfect' | 'early' | 'retry';
  remainingSec: number;
}

export interface GoalBestUpdateState {
  anyBestUpdated: boolean;
  timeImproved: boolean;
  perfectImproved: boolean;
  scoreImproved: boolean;
}

export interface EngineUiSnapshot {
  screen: ScreenId;
  courseId: CourseId;
  phase: GamePhase;
  cameraMode: CameraMode;
  smoothCamera: boolean;
  muted: boolean;
  marbleCount: MarbleCount;
  progressRatio: number;
  starsCollected: boolean[];
  activeGimmick: ActiveGimmickInfo | null;
  earlyRechargeRemainingSec: number;
  banner: BannerState | null;
  metrics: RunMetrics;
  saveData: SaveData;
  lastGoalBestUpdate: GoalBestUpdateState | null;
}

export interface DebugApi {
  getState: () => {
    physicsEngine: 'rapier3d';
    screen: ScreenId;
    courseId: CourseId;
    phase: GamePhase;
    cameraMode: CameraMode;
    smoothCamera: boolean;
    muted: boolean;
    marbleCount: MarbleCount;
    preset: BalanceConfig['presetName'];
    balanceConfig: BalanceConfig;
    segIndex: number;
    segT: number;
    progressRatio: number;
    marblePos: MutableVec3;
    marbleQuat: MutableVec4;
    marbleSpeed: number;
    marbleAngularSpeed: number;
    marbleGrounded: boolean;
    collisionCount: number;
    marbleCollisionCount: number;
    stuckRecoveryCount: number;
    marbleVisible: boolean;
    cameraPos: MutableVec3;
    cameraLookAt: MutableVec3;
    cameraFov: number;
    cameraRollDeg: number;
    activeGimmick: ActiveGimmickInfo | null;
    earlyRechargeRemainingSec: number;
    lastJudgment: JudgmentEvent | null;
    lastFailure: FailureEvent | null;
    metrics: RunMetrics;
    saveData: SaveData;
  };
  startCourse: (courseId: CourseId, cameraMode?: CameraMode) => void;
  triggerPon: () => JudgmentEvent | null;
  setCamera: (mode: CameraMode, instant?: boolean) => void;
  setSmoothCamera: (smooth: boolean) => void;
  setMuted: (muted: boolean) => void;
  setMarbleCount: (count: MarbleCount) => void;
  goTitle: () => void;
  startReplay: () => boolean;
  stepSimulation: (seconds: number) => void;
  seekToGimmick: (gimmickIndex: number, windowRatio?: number) => boolean;
  setPreset: (preset: BalancePresetName) => BalanceConfig;
  setBalanceConfig: (overrides: Partial<BalanceConfig>) => BalanceConfig;
  getCourses: () => typeof COURSES;
}

declare global {
  interface Window {
    __OUCHI_MARBLE_DEBUG__?: DebugApi;
  }
}

export class GameEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private textures: TextureLibrary;
  private cameraRig: CameraRig;
  private particles: ParticleSystem;
  public readonly sound: SoundEngine;
  public readonly store: ProgressStore;
  public readonly sim: MarbleSimulation;

  private room: BuiltRoom | null = null;
  private marbleGroup: THREE.Group;
  private extraMarbleGroups: [THREE.Group, THREE.Group];
  private marbleCount: MarbleCount = 1;

  private screen: ScreenId = 'title';
  private config: BalanceConfig;
  private banner: BannerState | null = null;
  private rafId = 0;
  private lastFrameMs = 0;
  private accumulator = 0;
  private visualTime = 0;
  private soapBubbleAcc = 0;
  private boostTrailAcc = 0;
  private pausedByBackground = false;
  private orientationTimers: number[] = [];
  private perfectBoostVisualActive = false;
  private perfectGlowTailSec = 0;
  private lastRunGimmickJudgments = new Map<string, 'perfect' | 'nice'>();
  private replayTriggeredGimmicks = new Set<string>();
  private replayPrevStars: boolean[] = [];
  private replayGoalTriggered = false;
  private lastGoalBestUpdate: GoalBestUpdateState | null = null;
  private uiListeners = new Set<(snap: EngineUiSnapshot) => void>();

  constructor(
    container: HTMLElement,
    store: ProgressStore,
    initialConfig: BalanceConfig = SPEC_BASELINE_CONFIG
  ) {
    this.container = container;
    this.store = store;
    this.config = cloneBalanceConfig(initialConfig);

    const saveData = store.getData();

    this.sound = new SoundEngine();
    this.sound.setMuted(saveData.muted);
    this.marbleCount = saveData.marbleCount;

    this.sim = new MarbleSimulation('desk', this.config, this.marbleCount);
    this.sim.cameraMode = saveData.defaultCamera;

    const { width, height } = this.getViewportSize();
    const isMobilePerf = this.isMobilePerfProfile();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.computeTargetPixelRatio(isMobilePerf));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.dataset.testid = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xfff8eb);

    // 朝の陽だまりライティング（仕様6.1）
    const hemi = new THREE.HemisphereLight(0xfffdf5, 0xd7ccc8, 0.95);
    this.scene.add(hemi);

    const shadowMapSize = isMobilePerf ? 512 : 1024;
    const dir = new THREE.DirectionalLight(0xfff6e0, 1.25);
    dir.position.set(-8, 15, 9);
    dir.castShadow = true;
    dir.shadow.mapSize.width = shadowMapSize;
    dir.shadow.mapSize.height = shadowMapSize;
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 42;
    dir.shadow.camera.left = -16;
    dir.shadow.camera.right = 16;
    dir.shadow.camera.top = 12;
    dir.shadow.camera.bottom = -6;
    dir.shadow.bias = -0.0005;
    this.scene.add(dir);

    this.textures = createTextureLibrary();
    this.cameraRig = new CameraRig(width / height, this.config);
    this.cameraRig.setSmoothSwitch(saveData.smoothCamera);
    this.cameraRig.setMode(saveData.defaultCamera, true);

    this.particles = new ParticleSystem();
    this.scene.add(this.particles.group);

    this.marbleGroup = createMarbleMesh(this.config.marbleRadius, 'blue');
    this.scene.add(this.marbleGroup);

    const extraRed = createMarbleMesh(this.config.marbleRadius, 'red');
    const extraYellow = createMarbleMesh(this.config.marbleRadius, 'yellow');
    extraRed.visible = false;
    extraYellow.visible = false;
    this.extraMarbleGroups = [extraRed, extraYellow];
    this.scene.add(extraRed, extraYellow);

    this.loadRoom('desk');
    this.goTitle();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleOrientationChange);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('pageshow', this.handlePageShow);
    this.installDebugApi();
  }

  private isMobilePerfProfile(): boolean {
    if (typeof window === 'undefined') return false;
    const coarse =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const shortSide = Math.min(
      window.innerWidth || 9999,
      window.innerHeight || 9999
    );
    return coarse || shortSide <= 500;
  }

  private computeTargetPixelRatio(isMobilePerf = this.isMobilePerfProfile()): number {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return Math.min(dpr, isMobilePerf ? 1.75 : 2);
  }

  private getViewportSize(): { width: number; height: number } {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const rawW =
      this.container.clientWidth ||
      (vv ? Math.round(vv.width) : 0) ||
      (typeof window !== 'undefined' ? window.innerWidth : 320);
    const rawH =
      this.container.clientHeight ||
      (vv ? Math.round(vv.height) : 0) ||
      (typeof window !== 'undefined' ? window.innerHeight : 240);
    return {
      width: Math.max(rawW, 320),
      height: Math.max(rawH, 240),
    };
  }

  private triggerHaptic(pattern: number | number[]): void {
    if (this.sound.isMuted()) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return;
    }
    try {
      navigator.vibrate(pattern);
    } catch {
      // 未対応・権限制限環境では安全スキップ
    }
  }

  public getCanvasElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public subscribeUi(listener: (snap: EngineUiSnapshot) => void): () => void {
    this.uiListeners.add(listener);
    listener(this.getUiSnapshot());
    return () => {
      this.uiListeners.delete(listener);
    };
  }

  public start(): void {
    this.lastFrameMs = performance.now();
    const loop = (now: number) => {
      this.rafId = requestAnimationFrame(loop);
      if (this.pausedByBackground) {
        this.lastFrameMs = now;
        return;
      }
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.tick(rawDt);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private tick(rawDt: number): void {
    this.visualTime += rawDt;
    const fixedDt = this.config.fixedDt;

    if (this.screen === 'title') {
      this.sound.stopRolling();
      this.cameraRig.updateTitleDemo(rawDt);
      this.marbleGroup.visible = true;
      const startP = this.sim.marblePos;
      this.marbleGroup.position.set(
        startP[0],
        startP[1] + Math.abs(Math.sin(this.visualTime * 2.4)) * 0.25,
        startP[2]
      );
      this.marbleGroup.rotation.set(
        this.visualTime * 0.6,
        this.visualTime * 0.9,
        0
      );
      updateMarbleBoostGlow(this.marbleGroup, 0, this.visualTime);
      const showExtras = this.marbleCount === 3;
      this.extraMarbleGroups.forEach((grp, i) => {
        grp.visible = showExtras;
        if (showExtras) {
          const side = i === 0 ? -0.45 : 0.45;
          const phaseOffset = i === 0 ? 0.9 : 1.8;
          grp.position.set(
            startP[0] + (i === 0 ? 0.35 : -0.25),
            startP[1] +
              Math.abs(Math.sin(this.visualTime * 2.4 + phaseOffset)) * 0.25,
            startP[2] + side
          );
          grp.rotation.set(
            this.visualTime * (0.7 + i * 0.2),
            this.visualTime * (1.1 - i * 0.2),
            0
          );
        }
      });
      this.room?.updateAmbient(this.visualTime, rawDt);
      this.room?.updateStars([false, false, false], this.visualTime, rawDt);
      this.particles.update(rawDt);
      this.renderer.render(this.scene, this.cameraRig.camera);
      return;
    }

    this.accumulator += rawDt;
    while (this.accumulator >= fixedDt) {
      this.stepFixed(fixedDt);
      this.accumulator -= fixedDt;
    }

    this.syncVisuals(rawDt);
    this.renderer.render(this.scene, this.cameraRig.camera);
    this.emitUi();
  }

  private stepFixed(dt: number): void {
    if (this.banner) {
      this.banner.remainingSec -= dt;
      if (this.banner.remainingSec <= 0) {
        this.banner = null;
      }
    }

    const wasReplay = this.sim.phase === 'replay';
    this.sim.step(dt);
    if (wasReplay) {
      this.processReplayEffects();
    }
    this.handleSimEvents(this.sim.drainEvents());

    if (this.perfectGlowTailSec > 0) {
      this.perfectGlowTailSec = Math.max(0, this.perfectGlowTailSec - dt);
    }

    // 材質別転がり音（実物理速度＆接地状態に連動）＆石けん/水面泡粒＆ぴったんこ加速光トレイル
    if (
      this.sim.phase === 'running' ||
      this.sim.phase === 'gimmick_exit' ||
      this.sim.phase === 'replay'
    ) {
      this.sound.updateRolling(
        this.sim.currentSurface,
        this.sim.marbleSpeed,
        dt,
        this.sim.marbleGrounded
      );
      if (
        this.sim.marbleGrounded &&
        (this.sim.currentSurface === 'soap' ||
          this.sim.currentSurface === 'water')
      ) {
        this.soapBubbleAcc += dt;
        if (this.soapBubbleAcc >= 0.18) {
          this.soapBubbleAcc -= 0.18;
          this.particles.spawnSoapTrailBubble(this.sim.marblePos);
          if (this.sim.currentSurface === 'water') {
            this.particles.spawnWaterRipple(this.sim.marblePos);
          }
        }
      }
      if (this.perfectBoostVisualActive || this.perfectGlowTailSec > 0) {
        this.boostTrailAcc += dt;
        if (this.boostTrailAcc >= 0.036) {
          this.boostTrailAcc -= 0.036;
          this.particles.spawnBoostTrail(
            this.sim.marblePos,
            this.sim.marbleTangent,
            this.cameraRig.mode === 'first'
          );
        }
      }
    } else {
      this.sound.stopRolling();
    }

    this.cameraRig.updatePlay(
      dt,
      this.sim.course,
      this.sim.marblePos,
      this.sim.segIndex,
      this.sim.segT,
      this.sim.phase,
      this.getCurrentMissTarget()
    );
  }

  private getCurrentMissTarget(): Vec3 | null {
    if (this.sim.phase !== 'miss_arc' && this.sim.phase !== 'retry_wait') {
      return null;
    }
    const failId = this.sim.lastFailure?.gimmickId;
    if (!failId) return null;
    const g = this.sim.course.gimmicks.find((item) => item.id === failId);
    return g ? g.missTarget : null;
  }

  private processReplayEffects(): void {
    // 1. しかけ発動の検知（音＋星/水しぶきパーティクル）
    for (const g of this.sim.course.gimmicks) {
      if (this.replayTriggeredGimmicks.has(g.id)) continue;
      const anim = this.sim.getGimmickAnimProgress(g.id);
      const triggered =
        anim > 0.0005 || (Boolean(g.syncNextSeg) && this.sim.segIndex > g.segIndex);
      if (triggered) {
        this.replayTriggeredGimmicks.add(g.id);
        const isPerfect =
          (this.lastRunGimmickJudgments.get(g.id) ?? 'perfect') === 'perfect';
        this.sound.playGimmickSuccess(g.soundKind, isPerfect);
        this.particles.spawnStarBurst(
          this.sim.marblePos,
          isPerfect ? 18 : 10,
          isPerfect ? 0xffd54f : 0xfff59d
        );
        if (g.soundKind === 'water' || g.soundKind === 'duck') {
          this.particles.spawnBubbleBurst(this.sim.marblePos, 14, false);
          this.particles.spawnWaterRipple(this.sim.marblePos);
        }
        if (isPerfect) {
          this.perfectBoostVisualActive = this.config.perfectBoostMultiplier > 1.0;
          this.perfectGlowTailSec = 1.05;
        } else {
          this.perfectBoostVisualActive = false;
          this.perfectGlowTailSec = 0;
        }
      } else if (
        this.sim.segIndex === g.segIndex &&
        this.sim.segT >= g.triggerStartT
      ) {
        this.perfectBoostVisualActive = false;
      }
    }

    // 2. スター獲得の検知（スター音＋星パーティクル）
    for (let i = 0; i < this.sim.collectedStars.length; i++) {
      if (this.sim.collectedStars[i] && !this.replayPrevStars[i]) {
        this.replayPrevStars[i] = true;
        this.sound.playStarCollect();
        const star = this.sim.course.stars[i];
        if (star) {
          this.particles.spawnStarBurst(star.pos, 12, 0xffd54f);
        }
      }
    }

    // 3. ゴール到達（最終フレーム付近）の検知（空き缶揺れ＋紙吹雪/泡＋ファンファーレ）
    const lastSegIdx = this.sim.course.segments.length - 1;
    const nearGoal =
      (this.sim.replayDuration > 0 &&
        this.sim.replayPlayTime >= this.sim.replayDuration - 0.28) ||
      (this.sim.segIndex === lastSegIdx && this.sim.segT >= 0.55);
    if (!this.replayGoalTriggered && nearGoal) {
      this.triggerReplayGoalCelebration();
    }
  }

  private triggerReplayGoalCelebration(): void {
    this.replayGoalTriggered = true;
    this.perfectBoostVisualActive = false;
    this.perfectGlowTailSec = 0;
    this.sound.playGoalFanfare();
    this.room?.triggerGoalCanWobble();
    this.particles.spawnGoalCelebration(
      this.sim.course.goalCanPos,
      this.sim.course.id === 'bath'
    );
  }

  private handleSimEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'intro_start':
          this.setBanner(UI_STRINGS.msg_start, 'info', this.config.startIntroSec);
          this.sound.playStartIntro();
          break;
        case 'gimmick_enter':
          this.perfectBoostVisualActive = false;
          this.perfectGlowTailSec = 0;
          this.sound.playGimmickWarning();
          break;
        case 'gimmick_success':
          this.lastRunGimmickJudgments.set(ev.gimmick.id, ev.judgment);
          this.sound.playGimmickSuccess(
            ev.gimmick.soundKind,
            ev.judgment === 'perfect'
          );
          if (ev.judgment === 'perfect') {
            this.triggerHaptic([18, 28, 32]);
            this.perfectBoostVisualActive =
              this.config.perfectBoostMultiplier > 1.0;
            this.perfectGlowTailSec = 1.05;
            this.setBanner(UI_STRINGS.msg_perfect, 'perfect', 0.9);
            this.particles.spawnStarBurst(ev.pos, 18, 0xffd54f);
          } else {
            this.triggerHaptic(16);
            this.perfectBoostVisualActive = false;
            this.perfectGlowTailSec = 0;
            this.setBanner(UI_STRINGS.msg_nice, 'nice', 0.75);
            this.particles.spawnStarBurst(ev.pos, 10, 0xfff59d);
          }
          if (ev.gimmick.soundKind === 'water' || ev.gimmick.soundKind === 'duck') {
            this.particles.spawnBubbleBurst(ev.pos, 14, false);
            this.particles.spawnWaterRipple(ev.pos);
          }
          break;
        case 'early_tap':
          this.sound.playEarlyTap();
          this.setBanner(
            ev.rechargeBlocked ? UI_STRINGS.msg_recharge : UI_STRINGS.msg_early,
            'early',
            this.config.earlyBannerDurationSec
          );
          break;
        case 'gimmick_miss':
          this.perfectBoostVisualActive = false;
          this.perfectGlowTailSec = 0;
          break;
        case 'miss_landed': {
          const isBath = ev.gimmick.retryKind === 'bath';
          this.sound.playGentleRetry(isBath);
          this.setBanner(
            isBath ? UI_STRINGS.msg_retry_bath : UI_STRINGS.msg_retry_default,
            'retry',
            this.config.retryWaitAfterLandSec + 0.35
          );
          if (isBath) {
            this.particles.spawnBubbleBurst(ev.pos, 10, false);
            this.particles.spawnWaterRipple(ev.pos);
          }
          break;
        }
        case 'checkpoint_respawn':
          this.perfectBoostVisualActive = false;
          this.perfectGlowTailSec = 0;
          this.particles.spawnStarBurst(ev.pos, 8, 0x81d4fa);
          if (this.sim.phase === 'cp_breath') {
            this.setBanner(UI_STRINGS.msg_breath, 'info', this.config.shortRunupBreathSec);
          }
          break;
        case 'star_collected':
          this.sound.playStarCollect();
          this.particles.spawnStarBurst(ev.star.pos, 12, 0xffd54f);
          break;
        case 'collision':
          this.sound.playCollisionImpact(
            ev.impact.surface,
            ev.impact.impactSpeed
          );
          if (ev.impact.surface === 'can') {
            this.room?.triggerGoalCanWobble();
          } else if (
            (ev.impact.surface === 'bumper' || ev.impact.surface === 'marble') &&
            ev.impact.impactSpeed > 1.2
          ) {
            this.particles.spawnStarBurst(
              ev.impact.pos,
              4,
              ev.impact.surface === 'marble' ? 0xe1f5fe : 0xfff176
            );
          }
          break;
        case 'goal_reached':
          this.triggerHaptic([24, 35, 24, 35, 50]);
          this.perfectBoostVisualActive = false;
          this.perfectGlowTailSec = 0;
          this.sound.stopRolling();
          this.sound.playGoalFanfare();
          this.room?.triggerGoalCanWobble();
          this.particles.spawnGoalCelebration(
            this.sim.course.goalCanPos,
            this.sim.course.id === 'bath'
          );
          break;
        case 'goal_screen_ready': {
          this.screen = 'goal';
          const diff = this.store.recordCourseClearWithDiff(
            ev.metrics.courseId,
            ev.metrics.starsCollected,
            ev.metrics.perfectCount,
            ev.metrics.cleanRunTimeSec,
            ev.metrics.score
          );
          this.lastGoalBestUpdate = {
            anyBestUpdated: diff.anyBestUpdated,
            timeImproved: diff.timeImproved,
            perfectImproved: diff.perfectImproved,
            scoreImproved: diff.scoreImproved,
          };
          this.emitUi();
          break;
        }
        case 'replay_finished':
          if (!this.replayGoalTriggered) {
            this.triggerReplayGoalCelebration();
          }
          this.perfectBoostVisualActive = false;
          this.perfectGlowTailSec = 0;
          this.screen = 'goal';
          this.sound.stopRolling();
          this.emitUi();
          break;
      }
    }
  }

  private syncVisuals(dt: number): void {
    // 本物の Rapier 剛体 translation / rotation をそのまま反映！
    this.marbleGroup.position.set(
      this.sim.marblePos[0],
      this.sim.marblePos[1],
      this.sim.marblePos[2]
    );
    this.marbleGroup.quaternion.set(
      this.sim.marbleQuat[0],
      this.sim.marbleQuat[1],
      this.sim.marbleQuat[2],
      this.sim.marbleQuat[3]
    );
    this.marbleGroup.visible = !this.cameraRig.shouldHideMarble(this.sim.marblePos);

    // 3こモードの仲間ビー玉2個も剛体姿勢をそのまま反映
    const extras = this.sim.extraMarbles;
    this.extraMarbleGroups.forEach((grp, idx) => {
      const pose = extras[idx];
      if (!pose) {
        grp.visible = false;
        return;
      }
      grp.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
      grp.quaternion.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
      grp.visible = !this.cameraRig.shouldHideMarble(pose.pos);
    });

    const activeRunPhase =
      this.sim.phase === 'running' ||
      this.sim.phase === 'gimmick_exit' ||
      this.sim.phase === 'replay';
    const glowIntensity = activeRunPhase
      ? this.perfectBoostVisualActive
        ? 1.0
        : Math.min(1, this.perfectGlowTailSec / 0.6)
      : 0;
    updateMarbleBoostGlow(this.marbleGroup, glowIntensity, this.visualTime);

    this.room?.updateAmbient(this.visualTime, dt);
    this.room?.updateGimmicks(
      this.sim.getAllGimmickAnimProgress(),
      this.sim.getActiveGimmickInfo(),
      this.cameraRig.camera.position,
      this.visualTime
    );
    this.room?.updateStars(this.sim.collectedStars, this.visualTime, dt);
    this.particles.update(dt);
  }

  private loadRoom(courseId: CourseId): void {
    if (this.room) {
      this.scene.remove(this.room.group);
      this.room.dispose();
      this.room = null;
    }
    const course = getCourse(courseId);
    this.room = buildRoom(course, this.textures);
    this.scene.add(this.room.group);
    this.particles.clear();
  }

  public startCourse(courseId: CourseId, cameraMode?: CameraMode): void {
    this.sound.unlock();
    const targetCam = cameraMode ?? this.store.getData().defaultCamera;
    this.loadRoom(courseId);
    this.screen = 'play';
    this.banner = null;
    this.perfectBoostVisualActive = false;
    this.perfectGlowTailSec = 0;
    this.boostTrailAcc = 0;
    this.lastRunGimmickJudgments.clear();
    this.lastGoalBestUpdate = null;
    this.sim.startCourse(courseId, targetCam, this.marbleCount);
    this.cameraRig.setMode(targetCam, true);
    this.cameraRig.snapToCourseStart(
      this.sim.course,
      this.sim.marblePos,
      this.sim.segIndex,
      this.sim.segT,
      this.sim.phase,
      null
    );
    this.handleSimEvents(this.sim.drainEvents());
    this.syncVisuals(0);
    this.emitUi();
  }

  public goTitle(): void {
    this.sound.stopRolling();
    this.screen = 'title';
    this.banner = null;
    this.perfectBoostVisualActive = false;
    this.perfectGlowTailSec = 0;
    this.lastGoalBestUpdate = null;
    if (this.sim.course.id !== 'desk') {
      this.loadRoom('desk');
    }
    this.sim.phase = 'idle';
    this.sim.course = getCourse('desk');
    this.sim.segIndex = 0;
    this.sim.segT = 0;
    const startP = this.sim.course.segments[0];
    if (startP.kind === 'line') {
      this.sim.marblePos = [...startP.from];
    }
    this.particles.clear();
    this.emitUi();
  }

  public startReplay(): boolean {
    this.sound.unlock();
    if (!this.sim.startReplay()) return false;
    this.screen = 'replay';
    this.banner = null;
    this.particles.clear();
    this.replayTriggeredGimmicks.clear();
    this.replayPrevStars = this.sim.collectedStars.map(() => false);
    this.replayGoalTriggered = false;
    this.perfectBoostVisualActive = false;
    this.perfectGlowTailSec = 0;
    this.boostTrailAcc = 0;
    this.setCameraMode('first', true);
    this.cameraRig.snapToCourseStart(
      this.sim.course,
      this.sim.marblePos,
      this.sim.segIndex,
      this.sim.segT,
      this.sim.phase,
      null
    );
    this.syncVisuals(0);
    this.emitUi();
    return true;
  }

  public stopReplay(): void {
    this.sound.playUiClick();
    this.sound.stopRolling();
    this.perfectBoostVisualActive = false;
    this.perfectGlowTailSec = 0;
    this.sim.stopReplayToGoal();
    this.screen = 'goal';
    this.emitUi();
  }

  public pressPon(): JudgmentEvent | null {
    this.sound.unlock();
    if (this.screen !== 'play') return null;
    const res = this.sim.pressPon();
    this.handleSimEvents(this.sim.drainEvents());
    this.emitUi();
    return res;
  }

  public setCameraMode(mode: CameraMode, instant = false): void {
    this.sound.unlock();
    if (!instant) {
      this.sound.playUiClick();
    }
    this.sim.setCameraMode(mode);
    this.cameraRig.setMode(mode, instant);
    if (
      (instant || !this.cameraRig.smoothSwitch) &&
      (this.screen === 'play' || this.screen === 'replay')
    ) {
      this.cameraRig.snapToCourseStart(
        this.sim.course,
        this.sim.marblePos,
        this.sim.segIndex,
        this.sim.segT,
        this.sim.phase,
        this.getCurrentMissTarget()
      );
      this.marbleGroup.visible = !this.cameraRig.shouldHideMarble(
        this.sim.marblePos
      );
    }
    if (this.screen === 'title') {
      this.store.updateSettings({ defaultCamera: mode });
    }
    this.emitUi();
  }

  public setSmoothCamera(smooth: boolean): void {
    this.sound.unlock();
    this.sound.playUiClick();
    this.cameraRig.setSmoothSwitch(smooth);
    this.store.updateSettings({ smoothCamera: smooth });
    this.emitUi();
  }

  public setMuted(muted: boolean): void {
    this.sound.setMuted(muted);
    if (!muted) {
      this.sound.unlock();
      this.sound.playUiClick();
    }
    this.store.updateSettings({ muted });
    this.emitUi();
  }

  public setMarbleCount(count: MarbleCount): void {
    this.sound.unlock();
    this.sound.playUiClick();
    this.marbleCount = count;
    this.sim.setMarbleCount(count);
    this.store.updateSettings({ marbleCount: count });
    this.emitUi();
  }

  public setPreset(preset: BalancePresetName): BalanceConfig {
    this.config = cloneBalanceConfig(BALANCE_PRESETS[preset]);
    this.sim.setConfig(this.config);
    this.cameraRig.setConfig(this.config);
    this.emitUi();
    return cloneBalanceConfig(this.config);
  }

  public setBalanceConfig(overrides: Partial<BalanceConfig>): BalanceConfig {
    const basePreset: BalancePresetName =
      this.config.presetName === 'proposal-balanced'
        ? 'proposal-balanced'
        : 'spec-baseline';
    this.config = createBalanceConfig(basePreset, { ...this.config, ...overrides });
    this.sim.setConfig(this.config);
    this.cameraRig.setConfig(this.config);
    this.emitUi();
    return cloneBalanceConfig(this.config);
  }

  private setBanner(
    text: string,
    tone: BannerState['tone'],
    durationSec: number
  ): void {
    this.banner = { text, tone, remainingSec: durationSec };
  }

  public getUiSnapshot(): EngineUiSnapshot {
    return {
      screen: this.screen,
      courseId: this.sim.course.id,
      phase: this.sim.phase,
      cameraMode: this.cameraRig.mode,
      smoothCamera: this.cameraRig.smoothSwitch,
      muted: this.sound.isMuted(),
      marbleCount: this.marbleCount,
      progressRatio: this.sim.getProgressRatio(),
      starsCollected: [...this.sim.collectedStars],
      activeGimmick: this.sim.getActiveGimmickInfo(),
      earlyRechargeRemainingSec: this.sim.earlyRechargeRemainingSec,
      banner: this.banner ? { ...this.banner } : null,
      metrics: this.sim.getMetrics(),
      saveData: this.store.getData(),
      lastGoalBestUpdate: this.lastGoalBestUpdate
        ? { ...this.lastGoalBestUpdate }
        : null,
    };
  }

  private emitUi(): void {
    const snap = this.getUiSnapshot();
    for (const listener of this.uiListeners) {
      listener(snap);
    }
  }

  private handleResize = (): void => {
    const { width, height } = this.getViewportSize();
    this.renderer.setPixelRatio(this.computeTargetPixelRatio());
    this.renderer.setSize(width, height);
    this.cameraRig.setAspect(width, height);
    if (this.screen === 'title') {
      this.cameraRig.updateTitleDemo(0);
    } else if (this.screen === 'play' || this.screen === 'replay') {
      this.cameraRig.updatePlay(
        0,
        this.sim.course,
        this.sim.marblePos,
        this.sim.segIndex,
        this.sim.segT,
        this.sim.phase,
        this.getCurrentMissTarget()
      );
    }
    this.renderer.render(this.scene, this.cameraRig.camera);
  };

  private handleOrientationChange = (): void => {
    this.handleResize();
    for (const id of this.orientationTimers) {
      window.clearTimeout(id);
    }
    this.orientationTimers = [
      window.setTimeout(() => this.handleResize(), 150),
      window.setTimeout(() => this.handleResize(), 350),
    ];
  };

  private pauseForBackground(): void {
    this.pausedByBackground = true;
    this.accumulator = 0;
    this.sound.onBackground();
  }

  private resumeFromBackground(): void {
    this.pausedByBackground = false;
    this.accumulator = 0;
    this.lastFrameMs = performance.now();
    this.sound.onForeground();
    this.handleResize();
  }

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.pauseForBackground();
    } else {
      this.resumeFromBackground();
    }
  };

  private handlePageHide = (): void => {
    this.pauseForBackground();
  };

  private handlePageShow = (): void => {
    this.resumeFromBackground();
  };

  private installDebugApi(): void {
    window.__OUCHI_MARBLE_DEBUG__ = {
      getState: () => ({
        physicsEngine: this.sim.physicsEngine,
        screen: this.screen,
        courseId: this.sim.course.id,
        phase: this.sim.phase,
        cameraMode: this.cameraRig.mode,
        smoothCamera: this.cameraRig.smoothSwitch,
        muted: this.sound.isMuted(),
        marbleCount: this.marbleCount,
        preset: this.config.presetName,
        balanceConfig: cloneBalanceConfig(this.config),
        segIndex: this.sim.segIndex,
        segT: Math.round(this.sim.segT * 10000) / 10000,
        progressRatio: Math.round(this.sim.getProgressRatio() * 10000) / 10000,
        marblePos: [...this.sim.marblePos],
        marbleQuat: [...this.sim.marbleQuat],
        marbleSpeed: Math.round(this.sim.marbleSpeed * 1000) / 1000,
        marbleAngularSpeed:
          Math.round(this.sim.marbleAngularSpeed * 1000) / 1000,
        marbleGrounded: this.sim.marbleGrounded,
        collisionCount: this.sim.collisionCount,
        marbleCollisionCount: this.sim.marbleCollisionCount,
        stuckRecoveryCount: this.sim.stuckRecoveryCount,
        marbleVisible: this.marbleGroup.visible,
        cameraPos: [
          Math.round(this.cameraRig.camera.position.x * 1000) / 1000,
          Math.round(this.cameraRig.camera.position.y * 1000) / 1000,
          Math.round(this.cameraRig.camera.position.z * 1000) / 1000,
        ],
        cameraLookAt: this.cameraRig.getCurrentLookAt(),
        cameraFov: Math.round(this.cameraRig.camera.fov * 100) / 100,
        cameraRollDeg: this.cameraRig.getRollDegrees(),
        activeGimmick: this.sim.getActiveGimmickInfo(),
        earlyRechargeRemainingSec:
          Math.round(this.sim.earlyRechargeRemainingSec * 1000) / 1000,
        lastJudgment: this.sim.lastJudgment,
        lastFailure: this.sim.lastFailure,
        metrics: this.sim.getMetrics(),
        saveData: this.store.getData(),
      }),
      startCourse: (courseId, cameraMode) => this.startCourse(courseId, cameraMode),
      triggerPon: () => this.pressPon(),
      setCamera: (mode, instant = false) => this.setCameraMode(mode, instant),
      setSmoothCamera: (smooth) => this.setSmoothCamera(smooth),
      setMuted: (muted) => this.setMuted(muted),
      setMarbleCount: (count) => this.setMarbleCount(count),
      goTitle: () => this.goTitle(),
      startReplay: () => this.startReplay(),
      stepSimulation: (seconds) => {
        const dt = this.config.fixedDt;
        const steps = Math.max(1, Math.round(seconds / dt));
        for (let i = 0; i < steps; i++) {
          this.visualTime += dt;
          this.stepFixed(dt);
        }
        this.syncVisuals(dt);
        this.renderer.render(this.scene, this.cameraRig.camera);
        this.emitUi();
      },
      seekToGimmick: (gimmickIndex, windowRatio = 0.25) => {
        const ok = this.sim.seekToGimmick(gimmickIndex, windowRatio);
        if (ok) {
          this.cameraRig.snapToCourseStart(
            this.sim.course,
            this.sim.marblePos,
            this.sim.segIndex,
            this.sim.segT
          );
          this.syncVisuals(0);
          this.renderer.render(this.scene, this.cameraRig.camera);
          this.emitUi();
        }
        return ok;
      },
      setPreset: (preset) => this.setPreset(preset),
      setBalanceConfig: (overrides) => this.setBalanceConfig(overrides),
      getCourses: () => COURSES,
    };
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    for (const id of this.orientationTimers) {
      window.clearTimeout(id);
    }
    this.orientationTimers = [];
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    window.visualViewport?.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('pageshow', this.handlePageShow);
    this.sim.dispose();
    this.sound.dispose();
    this.room?.dispose();
    this.particles.dispose();
    this.textures.dispose();
    this.renderer.dispose();
  }
}
