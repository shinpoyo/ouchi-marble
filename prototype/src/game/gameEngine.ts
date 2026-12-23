import * as THREE from 'three';
import {
  cloneBalanceConfig,
  DEFAULT_BALANCE_CONFIG,
} from '../balanceConfig';
import { SoundEngine } from '../audio/soundEngine';
import { COURSES } from '../core/courses';
import { ProgressStore } from '../core/progress';
import { MarbleSimulation, type SimEvent } from '../core/simulation';
import { dist3 } from '../core/trackMath';
import {
  buildRoom,
  createMarbleMesh,
  type BuiltRoom,
} from '../course/roomBuilder';
import { createTextureLibrary, type TextureLibrary } from '../graphics/textures';
import type {
  BalanceConfig,
  CameraMode,
  CourseId,
  GamePhase,
  MarbleCount,
  MutableVec3,
  MutableVec4,
  RunMetrics,
  SaveData,
  ScreenId,
} from '../types';
import { UI_STRINGS } from '../ui/strings';
import { CameraRig } from './cameraRig';
import { ParticleSystem } from './particles';

export interface BannerState {
  text: string;
  tone: 'info';
  remainingSec: number;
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
  banner: BannerState | null;
  metrics: RunMetrics;
  saveData: SaveData;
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
    metrics: RunMetrics;
    saveData: SaveData;
  };
  startCourse: (courseId: CourseId, cameraMode?: CameraMode) => void;
  setCamera: (mode: CameraMode, instant?: boolean) => void;
  setSmoothCamera: (smooth: boolean) => void;
  setMuted: (muted: boolean) => void;
  setMarbleCount: (count: MarbleCount) => void;
  goTitle: () => void;
  startReplay: () => boolean;
  stepSimulation: (seconds: number) => void;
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
  /** The lead marble first. */
  private readonly marbles: THREE.Group[];
  private marbleCount: MarbleCount = 1;

  private screen: ScreenId = 'title';
  private config: BalanceConfig;
  private banner: BannerState | null = null;
  private rafId = 0;
  private lastFrameMs = 0;
  private accumulator = 0;
  private readonly rotationBuffer = new THREE.Quaternion();
  private visualTime = 0;
  private soapBubbleAcc = 0;
  private overviewPointer: THREE.Sprite;
  private pausedByBackground = false;
  private orientationTimers: number[] = [];
  private uiListeners = new Set<(snap: EngineUiSnapshot) => void>();

  constructor(
    container: HTMLElement,
    store: ProgressStore,
    initialConfig: BalanceConfig = DEFAULT_BALANCE_CONFIG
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
    const hemi = new THREE.HemisphereLight(0xfffdf5, 0xf1ded2, 1.5);
    this.scene.add(hemi);

    const shadowMapSize = isMobilePerf ? 512 : 1024;
    const dir = new THREE.DirectionalLight(0xfff6e0, 1.25);
    dir.position.set(-10, 27, 12);
    dir.castShadow = true;
    dir.shadow.mapSize.width = shadowMapSize;
    dir.shadow.mapSize.height = shadowMapSize;
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 42;
    dir.shadow.camera.left = -16;
    dir.shadow.camera.right = 16;
    dir.shadow.camera.top = 17;
    dir.shadow.camera.bottom = -6;
    dir.shadow.bias = -0.0005;
    this.scene.add(dir);

    const fillLight = new THREE.DirectionalLight(0xfff8ef, 0.7);
    fillLight.position.set(4, 5, 10);
    this.scene.add(fillLight);
    this.textures = createTextureLibrary();
    this.overviewPointer = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.textures.pointer, depthTest: false, depthWrite: false, sizeAttenuation: false,
    }));
    this.overviewPointer.renderOrder = 20;
    this.overviewPointer.center.set(0.5, -0.06);
    this.scene.add(this.overviewPointer);
    this.cameraRig = new CameraRig(width, height, this.config);
    this.cameraRig.setSmoothSwitch(saveData.smoothCamera);
    this.cameraRig.setMode(saveData.defaultCamera, true);

    this.particles = new ParticleSystem();
    this.scene.add(this.particles.group);

    this.marbles = (['blue', 'red', 'yellow'] as const)
      .map(color => createMarbleMesh(this.config.marbleRadius, color));
    this.scene.add(...this.marbles);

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
    this.warmUp();
  }

  /** Browsers compile the solver during its first steps. Take those behind the title screen. */
  private warmUp(): void {
    const { fixedDt } = this.config;
    const trial = new MarbleSimulation('bath', this.config, 1);
    let left = 45;
    const next = () => {
      if (this.screen !== 'title' || left === 0) {
        trial.dispose();
        return;
      }
      if (left-- === 45) trial.startCourse('bath');
      else trial.step(fixedDt);
      window.setTimeout(next, 20);
    };
    window.setTimeout(next, 250);
  }

  private tick(rawDt: number): void {
    this.visualTime += rawDt;
    const fixedDt = this.config.fixedDt;

    if (this.screen === 'title') {
      this.sound.stopRolling();
      this.cameraRig.updateTitleDemo(rawDt);
      const rest = this.sim.now.marbles;
      this.marbles.forEach((marble, i) => {
        marble.visible = i < rest.length;
        if (!marble.visible) return;
        marble.position.set(...rest[i].pos);
        marble.quaternion.set(...rest[i].quat);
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

    this.syncVisuals(rawDt, this.accumulator / fixedDt);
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

    this.sim.step(dt);
    this.handleSimEvents(this.sim.drainEvents());

    // 材質別転がり音（実物理速度＆接地状態に連動）＆石けん/水面泡粒
    if (this.sim.phase === 'running') {
      this.sound.updateRolling(
        this.sim.currentSurface,
        this.sim.marbleSpeed,
        dt,
        this.sim.marbleGrounded
      );
      const surface = this.sim.currentSurface;
      const pause = surface === 'soap' ? 0.18 : 0.4;
      if (this.sim.marbleGrounded && this.sim.marbleSpeed > 0.4 && (surface === 'soap' || surface === 'water')) {
        this.soapBubbleAcc += dt;
        if (this.soapBubbleAcc >= pause) {
          this.soapBubbleAcc = 0;
          const [x, , z] = this.sim.marblePos;
          if (surface === 'soap') this.particles.spawnSoapTrailBubble(this.sim.marblePos);
          else this.particles.spawnWaterRipple([x - 1.5, 0.02, z]);
        }
      }
    } else {
      this.sound.stopRolling();
    }
  }

  private handleSimEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'intro_start':
          this.setBanner(UI_STRINGS.msg_start, 'info', this.config.startIntroSec);
          this.sound.playStartIntro();
          break;
        case 'gimmick_triggered':
          if (ev.gimmick.machine === 'ferry') this.sound.playDuck();
          break;
        case 'star_collected':
          this.sound.playStarCollect();
          this.particles.spawnStarBurst(ev.star.pos, 12, 0xffd54f);
          break;
        case 'collision':
          this.sound.playImpact(ev.impact, dist3(ev.impact.pos, this.sim.marblePos));
          if (ev.impact.surface === 'water') {
            this.particles.spawnSplash(ev.impact.pos);
          } else if (
            (ev.impact.surface === 'bumper' || ev.impact.surface === 'marble') &&
            ev.impact.impactSpeed > 1.2
          ) {
            this.particles.spawnStarBurst(ev.impact.pos, 4, ev.impact.surface === 'marble' ? 0xe1f5fe : 0xfff176);
          }
          break;
        case 'goal_reached':
          this.triggerHaptic([24, 35, 24, 35, 50]);
          this.sound.stopRolling();
          this.sound.playGoalFanfare();
          this.particles.spawnGoalCelebration(
            this.sim.course.goalCanPos,
            this.sim.course.id === 'bath'
          );
          break;
        case 'goal_screen_ready': {
          this.screen = 'goal';
          this.store.markWatched(ev.metrics.courseId);
          this.emitUi();
          break;
        }
        case 'replay_finished':
          this.screen = 'goal';
          this.sound.stopRolling();
          this.emitUi();
          break;
      }
    }
  }

  private syncVisuals(dt: number, alpha = 1): void {
    const { before, now } = this.sim;
    const poses = now.marbles.map(({ pos, quat }, i) => {
      const last = before.marbles[i];
      const marble = this.marbles[i];
      marble.position.set(...last.pos).lerp(new THREE.Vector3(...pos), alpha);
      marble.quaternion.set(...last.quat).slerp(this.rotationBuffer.set(...quat), alpha);
      return marble.position.toArray();
    });
    const t = before.segIndex === now.segIndex ? THREE.MathUtils.lerp(before.segT, now.segT, alpha) : now.segT;
    if (alpha !== 1) this.cameraRig.updatePlay(dt, this.sim.course, poses[0], now.segIndex, t);
    this.marbles.forEach((marble, i) => {
      marble.visible = i < poses.length && !this.cameraRig.shouldHideMarble(poses[i]);
    });

    this.overviewPointer.visible = this.cameraRig.mode === 'overview';
    if (this.overviewPointer.visible) {
      this.overviewPointer.position.copy(this.marbles[0].position);
      this.overviewPointer.position.y += 0.24;
      const angle = THREE.MathUtils.degToRad(this.cameraRig.camera.fov);
      this.overviewPointer.scale.setScalar(2 * Math.tan(angle / 2) * 21 / this.container.clientHeight);
    }

    this.room?.updateAmbient(this.visualTime, dt);
    this.room?.screens.update(now.segIndex, this.cameraRig.camera.position, this.cameraRig.getSubjects(poses[0]), dt);
    this.room?.updateMachines(before, now, alpha);
    this.room?.updateStars(this.sim.collectedStars, this.visualTime, dt);
    this.particles.update(dt);
  }

  /** Build the scene around the machines of the simulation. */
  private loadRoom(): void {
    const last = this.room;
    if (last) this.scene.remove(last.group);
    this.room = buildRoom(this.sim.course, this.sim.rigs, this.textures);
    this.room.updateMachines(this.sim.before, this.sim.now, 1);
    this.scene.add(this.room.group);
    // Prepare every shader now, also for lanes that fade. Doing it later would halt the picture in mid-run.
    for (const hidden of [true, false]) {
      this.room.screens.fadeAll(hidden);
      this.renderer.compile(this.scene, this.cameraRig.camera);
    }
    // The old room goes last, because the new one shares its shaders.
    last?.dispose();
    this.cameraRig.setStage(this.sim.course, this.sim.rigs);
    this.particles.clear();
  }

  public startCourse(courseId: CourseId, cameraMode?: CameraMode): void {
    this.sound.unlock();
    const targetCam = cameraMode ?? this.store.getData().defaultCamera;
    this.sim.startCourse(courseId, targetCam, this.marbleCount);
    this.loadRoom();
    this.accumulator = 0;
    this.screen = 'play';
    this.banner = null;
    this.cameraRig.setMode(targetCam, true);
    this.cameraRig.snapToCourseStart(
      this.sim.course,
      this.sim.marblePos,
      this.sim.segIndex,
      this.sim.segT,
    );
    this.handleSimEvents(this.sim.drainEvents());
    this.syncVisuals(0);
    this.emitUi();
  }

  public goTitle(): void {
    this.sound.stopRolling();
    this.screen = 'title';
    this.overviewPointer.visible = false;
    this.banner = null;
    this.sim.reset('desk');
    this.loadRoom();
    this.particles.clear();
    this.emitUi();
  }

  public startReplay(): boolean {
    this.sound.unlock();
    if (!this.sim.startReplay()) return false;
    this.screen = 'replay';
    this.banner = null;
    this.particles.clear();
    this.accumulator = 0;
    this.setCameraMode('first', true);
    this.cameraRig.snapToCourseStart(
      this.sim.course,
      this.sim.marblePos,
      this.sim.segIndex,
      this.sim.segT,
    );
    this.syncVisuals(0);
    this.emitUi();
    return true;
  }

  public stopReplay(): void {
    this.sound.playUiClick();
    this.sound.stopRolling();
    this.sim.stopReplayToGoal();
    this.screen = 'goal';
    this.emitUi();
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
      );
      this.marbles[0].visible = !this.cameraRig.shouldHideMarble(this.sim.marblePos);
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
      banner: this.banner ? { ...this.banner } : null,
      metrics: this.sim.getMetrics(),
      saveData: this.store.getData(),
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
        marbleVisible: this.marbles[0].visible,
        cameraPos: [
          Math.round(this.cameraRig.camera.position.x * 1000) / 1000,
          Math.round(this.cameraRig.camera.position.y * 1000) / 1000,
          Math.round(this.cameraRig.camera.position.z * 1000) / 1000,
        ],
        cameraLookAt: this.cameraRig.getCurrentLookAt(),
        cameraFov: Math.round(this.cameraRig.camera.fov * 100) / 100,
        cameraRollDeg: this.cameraRig.getRollDegrees(),
        metrics: this.sim.getMetrics(),
        saveData: this.store.getData(),
      }),
      startCourse: (courseId, cameraMode) => this.startCourse(courseId, cameraMode),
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
          this.cameraRig.updatePlay(dt, this.sim.course, this.sim.marblePos, this.sim.segIndex, this.sim.segT);
          this.syncVisuals(dt);
        }
        this.renderer.render(this.scene, this.cameraRig.camera);
        this.emitUi();
      },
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
    this.overviewPointer.material.dispose();
    this.textures.dispose();
    this.renderer.dispose();
  }
}
