import { GATE_T, MACHINE_SPAN, hasGate, UNLATCH } from './machines';
import { cloneBalanceConfig, DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import type {
  BalanceConfig,
  CameraLogEntry,
  CameraMode,
  CollisionImpactEvent,
  CourseDef,
  CourseId,
  ExtraMarblePose,
  GamePhase,
  GimmickDef,
  MarbleCount,
  MutableVec3,
  MutableVec4,
  ReplayFrame,
  RunMetrics,
  StarDef,
  SurfaceType,
} from '../types';
import { getCourse } from './courses';
import { isRapierReady } from './physicsRuntime';
import { PhysicsCourseWorld } from './physicsWorld';
import {
  clamp,
  computeCourseProgressRatio,
  computeSegmentFrame,
  dist3,
  evaluateSegment,
  evaluateSegmentTangent,
  getSegmentLength,
  lerp,
  normalize3,
  projectPointOntoSegment,
} from './trackMath';

export type SimEvent =
  | { type: 'intro_start'; courseId: CourseId }
  | { type: 'run_start'; courseId: CourseId }
  | { type: 'gimmick_triggered'; gimmick: GimmickDef; pos: MutableVec3 }
  | { type: 'star_collected'; star: StarDef; starIndex: number }
  | { type: 'collision'; impact: CollisionImpactEvent }
  | { type: 'goal_reached'; pos: MutableVec3 }
  | { type: 'goal_screen_ready'; metrics: RunMetrics }
  | { type: 'replay_finished' };

const REPLAY_INTERVAL = 1 / 30;
const MAX_REPLAY_FRAMES = 2700; // 90s @ 30Hz
const STUCK_SPEED_THRESHOLD = 0.12;
const STUCK_RECOVERY_SEC = 2.0;
const OUT_OF_BOUNDS_Y = -1.5;
const CAN_SETTLE_DURATION_SEC = 0.38;

function nlerpQuat(a: MutableVec4, b: MutableVec4, alpha: number): MutableVec4 {
  let bx = b[0];
  let by = b[1];
  let bz = b[2];
  let bw = b[3];
  const dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  const x = lerp(a[0], bx, alpha);
  const y = lerp(a[1], by, alpha);
  const z = lerp(a[2], bz, alpha);
  const w = lerp(a[3], bw, alpha);
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

export class MarbleSimulation {
  public course: CourseDef;
  public config: BalanceConfig;
  public phase: GamePhase = 'idle';
  public segIndex = 0;
  public segT = 0;
  public marblePos: MutableVec3 = [0, 0, 0];
  public marbleQuat: MutableVec4 = [0, 0, 0, 1];
  public marbleTangent: MutableVec3 = [1, 0, 0];
  public currentSurface: SurfaceType = 'wood';
  public currentSpeed = 0;
  public lastStepDist = 0;
  public cameraMode: CameraMode = 'third';

  // 本物の3D剛体物理状態（デバッグAPI・サウンド・テストから参照）
  public readonly physicsEngine = 'rapier3d' as const;
  public marbleSpeed = 0;
  public marbleAngularSpeed = 0;
  public marbleGrounded = false;
  public collisionCount = 0;
  public marbleCollisionCount = 0;
  public stuckRecoveryCount = 0;
  public marbleCount: MarbleCount = 1;
  public extraMarbles: ExtraMarblePose[] = [];

  private physics: PhysicsCourseWorld | null = null;

  // フェーズ用タイマー
  public phaseTimer = 0;
  public elapsedSec = 0;
  public cleanRunTimeSec = 0;

  private triggered = new Set<string>();
  private gimmickAnimProgress: Record<string, number> = {};
  private gimmickAnimActive = new Set<string>();

  private ferryElapsedSec = 0;
  private ferryDurationSec = 2.3;
  private wheelElapsedSec = 0;
  private wheelDurationSec = 2.6;
  private canEntered = false;
  private canSettleElapsedSec = 0;
  private stuckElapsedSec = 0;

  // スター・メトリクス
  public collectedStars: boolean[] = [];
  public cameraSwitchCount = 0;
  public cameraLog: CameraLogEntry[] = [];

  // リプレイ記録・再生
  public replayFrames: ReplayFrame[] = [];
  private replayRecordAcc = 0;
  private replayPendingCollisions: CollisionImpactEvent[] = [];
  public replayPlayTime = 0;
  public replayDuration = 0;
  private replayLastFrameIndex = 0;

  // イベントキュー
  private pendingEvents: SimEvent[] = [];

  constructor(
    courseId: CourseId = 'desk',
    config: BalanceConfig = DEFAULT_BALANCE_CONFIG,
    marbleCount: MarbleCount = 1
  ) {
    this.config = cloneBalanceConfig(config);
    this.course = getCourse(courseId);
    this.marbleCount = marbleCount;
    this.resetInternal(courseId, 'idle');
  }

  public setConfig(config: BalanceConfig): void {
    this.config = cloneBalanceConfig(config);
  }

  public setMarbleCount(count: MarbleCount): void {
    this.marbleCount = count;
  }

  public dispose(): void {
    if (this.physics) {
      this.physics.dispose();
      this.physics = null;
    }
  }

  public startCourse(
    courseId: CourseId,
    cameraMode?: CameraMode,
    marbleCount?: MarbleCount
  ): void {
    if (cameraMode) {
      this.cameraMode = cameraMode;
    }
    if (marbleCount !== undefined) {
      this.marbleCount = marbleCount;
    }
    this.resetInternal(courseId, 'intro');
    this.cameraLog.push({
      mode: this.cameraMode,
      timeSec: 0,
      phase: 'intro',
    });
    this.pushEvent({ type: 'intro_start', courseId });
  }

  private resetInternal(courseId: CourseId, initialPhase: GamePhase): void {
    const canReusePhysics =
      this.physics !== null &&
      this.physics.getCourseId() === courseId &&
      this.physics.getMarbleCount() === this.marbleCount &&
      this.physics.getMarbleRadius() === this.config.marbleRadius &&
      Math.abs(this.physics.getTrackHalfWidth() - this.config.trackWidth * 0.5) <
        1e-4;

    if (!canReusePhysics && this.physics) {
      this.physics.dispose();
      this.physics = null;
    }

    this.course = getCourse(courseId);
    this.phase = initialPhase;
    this.segIndex = 0;
    this.segT = 0;
    this.phaseTimer = 0;
    this.elapsedSec = 0;
    this.cleanRunTimeSec = 0;

    this.triggered.clear();
    this.gimmickAnimProgress = {};
    this.gimmickAnimActive.clear();
    for (const g of this.course.gimmicks) {
      this.gimmickAnimProgress[g.id] = 0;
    }

    this.ferryElapsedSec = 0;
    this.wheelElapsedSec = 0;
    this.canEntered = false;
    this.canSettleElapsedSec = 0;
    this.stuckElapsedSec = 0;

    this.collectedStars = this.course.stars.map(() => false);
    this.cameraSwitchCount = 0;
    this.cameraLog = [];

    this.replayFrames = [];
    this.replayRecordAcc = 0;
    this.replayPendingCollisions = [];
    this.replayPlayTime = 0;
    this.replayDuration = 0;
    this.replayLastFrameIndex = 0;
    this.pendingEvents = [];

    this.marbleSpeed = 0;
    this.marbleAngularSpeed = 0;
    this.marbleGrounded = false;
    this.collisionCount = 0;
    this.marbleCollisionCount = 0;
    this.stuckRecoveryCount = 0;
    this.extraMarbles = [];

    if (isRapierReady()) {
      if (canReusePhysics && this.physics) {
        this.physics.resetToStart();
      } else {
        this.physics = new PhysicsCourseWorld(
          this.course,
          this.config.marbleRadius,
          this.config.trackWidth,
          this.marbleCount,
          this.config.fixedDt
        );
      }
      this.syncFromPhysics();
    } else {
      const startSeg = this.course.segments[0];
      this.marblePos = evaluateSegment(startSeg, 0);
      this.marbleQuat = [0, 0, 0, 1];
      this.marbleTangent = evaluateSegmentTangent(startSeg, 0);
      this.currentSurface = startSeg.surface;
    }

    this.currentSpeed = 0;
    this.lastStepDist = 0;
  }

  public setCameraMode(mode: CameraMode): void {
    if (this.cameraMode !== mode) {
      this.cameraMode = mode;
      if (this.phase !== 'idle') {
        this.cameraSwitchCount += 1;
        this.cameraLog.push({
          mode,
          timeSec: this.elapsedSec,
          phase: this.phase,
        });
      }
    }
  }

  public drainEvents(): SimEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const copy = this.pendingEvents;
    this.pendingEvents = [];
    return copy;
  }

  private pushEvent(ev: SimEvent): void {
    this.pendingEvents.push(ev);
  }

  public getGimmickForSegment(segIndex: number): GimmickDef | undefined {
    return this.course.gimmicks.find((g) => g.segIndex === segIndex);
  }

  public getGimmickAnimProgress(gimmickId: string): number {
    return this.gimmickAnimProgress[gimmickId] ?? 0;
  }

  public getAllGimmickAnimProgress(): Record<string, number> {
    return { ...this.gimmickAnimProgress };
  }

  public getProgressRatio(): number {
    if (this.phase === 'replay') {
      if (this.replayDuration <= 0) return 0;
      return clamp(this.replayPlayTime / this.replayDuration, 0, 1);
    }
    if (this.phase === 'goal' || this.phase === 'goal_delay') return 1;
    return computeCourseProgressRatio(this.course, this.segIndex, this.segT);
  }

  public getMetrics(): RunMetrics {
    return {
      courseId: this.course.id,
      starsCollected: this.collectedStars.filter(Boolean).length,
      totalStars: this.course.stars.length,
      elapsedSec: Math.round(this.elapsedSec * 1000) / 1000,
      cleanRunTimeSec: Math.round(this.cleanRunTimeSec * 1000) / 1000,
      cameraSwitchCount: this.cameraSwitchCount,
      cameraLog: this.cameraLog.map((c) => ({ ...c })),
      replayFrameCount: this.replayFrames.length,
    };
  }

  /**
   * 固定ステップ更新（内部で Rapier 3D 剛体物理を固定サブステップ実行）
   */
  public step(dt: number): void {
    if (this.phase === 'idle' || this.phase === 'goal') {
      this.lastStepDist = 0;
      this.currentSpeed = 0;
      return;
    }

    if (this.phase === 'replay') {
      this.stepReplay(dt);
      return;
    }

    this.elapsedSec += dt;
    this.updateGimmickAnimations(dt);

    const prevPos: MutableVec3 = [...this.marblePos];

    switch (this.phase) {
      case 'intro':
        this.stepIntro(dt);
        break;
      case 'running':
        this.stepRunning(dt);
        break;
      case 'goal_delay':
        this.stepGoalDelay(dt);
        break;
    }

    this.lastStepDist = dist3(prevPos, this.marblePos);
    this.currentSpeed = this.marbleSpeed;
  }

  private stepPhysicsWorld(dt: number): void {
    if (!this.physics) return;
    const impacts = this.physics.step(dt);
    this.syncFromPhysics();
    for (const impact of impacts) {
      this.pushEvent({ type: 'collision', impact });
      if (this.phase === 'running') {
        this.replayPendingCollisions.push({
          surface: impact.surface,
          impactSpeed: impact.impactSpeed,
          pos: [...impact.pos],
        });
      }
    }
  }

  private syncFromPhysics(): void {
    if (!this.physics) return;
    const lead = this.physics.getMarbleState(0);
    this.marblePos = lead.pos;
    this.marbleQuat = lead.quat;
    this.marbleSpeed = lead.speed;
    this.marbleAngularSpeed = lead.angularSpeed;
    this.marbleGrounded = lead.grounded;
    this.collisionCount = this.physics.collisionCount;
    this.marbleCollisionCount = this.physics.marbleCollisionCount;

    const seg = this.course.segments[this.segIndex];
    if (lead.grounded) {
      this.currentSurface =
        seg && seg.kind !== 'drop' ? seg.surface : lead.groundSurface;
    } else {
      this.currentSurface = 'air';
    }

    // 進行方向（速度が十分なら実速度方向、低速時や静止時はセグメント接線）
    if (lead.speed > 0.35) {
      this.marbleTangent = normalize3(lead.linvel);
    } else if (seg) {
      this.marbleTangent = evaluateSegmentTangent(seg, this.segT);
    }

    const extra: ExtraMarblePose[] = [];
    const total = this.physics.getMarbleCount();
    for (let i = 1; i < total; i++) {
      const m = this.physics.getMarbleState(i);
      extra.push({ pos: m.pos, quat: m.quat });
    }
    this.extraMarbles = extra;
  }

  private updateGimmickAnimations(dt: number): void {
    for (const id of [...this.gimmickAnimActive]) {
      const g = this.course.gimmicks.find((item) => item.id === id);
      if (!g) {
        this.gimmickAnimActive.delete(id);
        continue;
      }
      const next =
        (this.gimmickAnimProgress[id] ?? 0) +
        dt / Math.max(g.animDurationSec, 0.1);
      if (hasGate(g.machine) && next >= UNLATCH && this.gimmickAnimProgress[id] < UNLATCH) {
        this.physics?.openGate(id);
      }
      if (this.course.segments[g.segIndex + 1]?.visualStyle === 'butter_knife' && next >= 1) {
        this.physics?.setBridgeEnabled(true);
      }
      if (next >= 1) {
        this.gimmickAnimProgress[id] = 1;
        this.gimmickAnimActive.delete(id);
      } else {
        this.gimmickAnimProgress[id] = next;
      }
    }
  }

  private stepIntro(dt: number): void {
    this.phaseTimer += dt;
    const startSeg = this.course.segments[0];
    const startFrame = computeSegmentFrame(startSeg, 0);

    // イントロ中はスタート台へ物理ドロップ＆ポトンとバウンドさせつつ、坂の途中まで転がり出しすぎないよう軽く水平ブレーキ
    if (this.physics) {
      const total = this.physics.getMarbleCount();
      for (let i = 0; i < total; i++) {
        const m = this.physics.getMarbleState(i);
        if (m.grounded) {
          this.physics.setMarbleLinearVelocity(i, [
            m.linvel[0] * 0.85,
            m.linvel[1],
            m.linvel[2] * 0.85,
          ]);
        }
      }
    }
    this.stepPhysicsWorld(dt);
    this.marbleTangent = startFrame.tangent;

    if (this.phaseTimer >= this.config.startIntroSec) {
      this.phase = 'running';
      this.phaseTimer = 0;
      if (this.physics) {
        const initSpeed = startSeg.kind === 'line' ? startSeg.speed * 0.72 : 1.6;
        const total = this.physics.getMarbleCount();
        for (let i = 0; i < total; i++) {
          const factor = i === 0 ? 1.0 : i === 1 ? 0.96 : 0.92;
          this.physics.applyMarbleVelocityWithRoll(i, [
            startFrame.tangent[0] * initSpeed * factor,
            startFrame.tangent[1] * initSpeed * factor,
            startFrame.tangent[2] * initSpeed * factor,
          ]);
        }
      }
      this.recordReplayFrame(true);
      this.pushEvent({ type: 'run_start', courseId: this.course.id });
    }
  }

  private stepRunning(dt: number): void {
    this.cleanRunTimeSec += dt;
    const seg = this.course.segments[this.segIndex];

    if (seg.kind === 'drop') {
      this.stepCanDrop(dt);
      return;
    }

    if (seg.kind === 'ferry') {
      this.stepFerrySegment(dt);
      return;
    }

    if (seg.kind === 'arcXY') {
      this.stepWaterwheelSegment(dt);
      return;
    }

    // --- 通常トラック走行（line / arcXZ）：本物の剛体物理＋緩やか速度ガバナー ---
    const gimmick = this.getGimmickForSegment(this.segIndex);

    // 走行前射影で現在位置を確認
    const preProj = projectPointOntoSegment(seg, this.marblePos);
    this.segT = preProj.t;

    // Fire the mechanism just before contact. The bridge needs time to unfold.
    if (gimmick && this.segT >= gimmick.triggerT && !this.triggered.has(gimmick.id)) {
      this.triggered.add(gimmick.id);
      if (!gimmick.syncNextSeg && (!gimmick.machine || hasGate(gimmick.machine))) {
        this.gimmickAnimProgress[gimmick.id] = 0.001;
        this.gimmickAnimActive.add(gimmick.id);
      }
      this.pushEvent({ type: 'gimmick_triggered', gimmick, pos: [...this.marblePos] });
    }

    // Notes, flags and water jets follow the marble, even if a collision slows it.
    if (gimmick?.machine && !hasGate(gimmick.machine)) {
      this.gimmickAnimProgress[gimmick.id] = Math.max(this.gimmickAnimProgress[gimmick.id],
        clamp((this.segT - gimmick.triggerT) / MACHINE_SPAN, 0, 1));
    }
    let speed = seg.speed;
    if (gimmick && hasGate(gimmick.machine) && this.gimmickAnimProgress[gimmick.id] < UNLATCH) {
      const remaining = (GATE_T - this.segT) * getSegmentLength(seg);
      speed = clamp(remaining * 2.3, 0.55, speed);
    }
    if (this.physics && this.marbleGrounded) {
      const frame = computeSegmentFrame(seg, this.segT);
      this.physics.applyTrackVelocityGuidance(0, frame.tangent, speed, 4.2, dt, speed * 1.45);
    }
    this.guideExtraMarblesOnTrack(dt, speed);

    // Rapier 3D ステップ実行！
    this.stepPhysicsWorld(dt);

    // 物理ステップ後の現在セグメント進行度を更新
    const postProj = projectPointOntoSegment(seg, this.marblePos);
    this.segT = postProj.t;

    // 終端到達判定
    if (postProj.rawT >= 0.992) {
      const next = this.course.segments[this.segIndex + 1];
      if (next?.kind === 'ferry' || next?.kind === 'arcXY') {
        const dockX = evaluateSegment(next, 0)[0];
        if (this.extraMarbles.some(m => m.pos[0] < dockX - 0.3)) {
          this.recordReplayFrame(false, dt);
          return;
        }
      }
      this.advanceToNextSegment();
      return;
    }

    // スタック・コース外落下安全ネット
    if (this.checkSafetyNet(dt)) {
      return;
    }

    this.checkStars();
    this.recordReplayFrame(false, dt);
  }

  private stepFerrySegment(dt: number): void {
    const seg = this.course.segments[this.segIndex];
    if (seg.kind !== 'ferry') return;
    const effectiveDur = Math.max(
      this.ferryDurationSec,
      0.35
    );
    this.ferryElapsedSec += dt;
    const progress = clamp(this.ferryElapsedSec / effectiveDur, 0, 1);
    this.segT = progress;

    // 連動ギミックアニメ同期
    const prevGimmick = this.course.gimmicks.find(
      (g) => g.syncNextSeg && g.segIndex + 1 === this.segIndex
    );
    if (prevGimmick) {
      this.gimmickAnimProgress[prevGimmick.id] = progress;
    }

    const boatPos = evaluateSegment(seg, progress);
    const frontOpen = progress >= 0.96;
    this.physics?.setFerryState(true, boatPos, frontOpen, false);

    this.stepPhysicsWorld(dt);
    this.checkStars();
    this.recordReplayFrame(false, dt);

    if (progress >= 1.0) {
      // 対岸到着: 前ゲートを開放してタイル桟橋へ物理インパルスで降りる
      const nextSeg = this.course.segments[this.segIndex + 1];
      const nextFrame = nextSeg ? computeSegmentFrame(nextSeg, 0) : null;
      if (this.physics && nextFrame) {
        const total = this.physics.getMarbleCount();
        for (let i = 0; i < total; i++) {
          this.physics.applyMarbleVelocityWithRoll(i, [
            nextFrame.tangent[0] * 1.9,
            0,
            nextFrame.tangent[2] * 1.9,
          ]);
        }
      }
      this.advanceToNextSegment();
    }
  }

  /**
   * シャワー水車 Kinematic ゴンドラ物理リフト（bath_s5）
   */
  private stepWaterwheelSegment(dt: number): void {
    const seg = this.course.segments[this.segIndex];
    if (seg.kind !== 'arcXY') return;
    const effectiveDur = Math.max(
      this.wheelDurationSec,
      0.45
    );
    this.wheelElapsedSec += dt;
    const progress = clamp(this.wheelElapsedSec / effectiveDur, 0, 1);
    this.segT = progress;

    const prevGimmick = this.course.gimmicks.find(
      (g) => g.syncNextSeg && g.segIndex + 1 === this.segIndex
    );
    if (prevGimmick) {
      this.gimmickAnimProgress[prevGimmick.id] = progress;
    }

    const bucketPos = evaluateSegment(seg, progress);
    const frontOpen = progress >= 0.96;
    this.physics?.setWheelState(true, bucketPos, frontOpen, false);

    this.stepPhysicsWorld(dt);
    this.checkStars();
    this.recordReplayFrame(false, dt);

    if (progress >= 1.0) {
      // 頂点で次のレールへ水平に送り出す
      const nextSeg = this.course.segments[this.segIndex + 1];
      const nextFrame = nextSeg ? computeSegmentFrame(nextSeg, 0) : null;
      if (this.physics && nextFrame) {
        const exitSpeed = 2.3;
        const total = this.physics.getMarbleCount();
        for (let i = 0; i < total; i++) {
          const factor = i === 0 ? 1.0 : 0.94;
          this.physics.applyMarbleVelocityWithRoll(i, [
            nextFrame.tangent[0] * exitSpeed * factor,
            0,
            nextFrame.tangent[2] * exitSpeed * factor,
          ]);
        }
      }
      // 前ゲート開放（床はそのまま残し、スライダーへ滑らかに乗り移らせる）
      this.physics?.setWheelState(true, bucketPos, true, false);
      this.advanceToNextSegment();
    }
  }

  /**
   * ゴール空き缶内の実物理カランコロンバウンド＆定着検知
   */
  private stepCanDrop(dt: number): void {
    this.stepPhysicsWorld(dt);
    this.checkStars();

    const [canX, , canZ] = this.course.goalCanPos;
    const horizDist = Math.hypot(
      this.marblePos[0] - canX,
      this.marblePos[2] - canZ
    );
    const lead = this.physics?.getMarbleState(0);

    // 缶の内部底付近へ到達、または缶内壁/底に衝突したら定着タイマー開始
    const insideCan = horizDist < 1.08 && this.marblePos[1] < 1.65;
    if (
      !this.canEntered &&
      (Boolean(lead?.touchedCan) || (insideCan && this.marblePos[1] < 0.85))
    ) {
      this.canEntered = true;
      this.canSettleElapsedSec = 0;
    }

    if (this.canEntered) {
      this.canSettleElapsedSec += dt;
    } else {
      // 缶へ落下中
      this.canSettleElapsedSec += dt * 0.25;
    }

    this.segT = clamp(
      this.canEntered
        ? 0.4 + (this.canSettleElapsedSec / CAN_SETTLE_DURATION_SEC) * 0.6
        : clamp((1.75 - this.marblePos[1]) / 1.35, 0, 0.4),
      0,
      1
    );
    this.recordReplayFrame(false, dt);

    const allInside = insideCan && this.extraMarbles.every(({ pos: [x, y, z] }) =>
      y < 1.1 && Math.hypot(x - canX, z - canZ) < 1.04
    );
    if (
      (allInside && this.canEntered && this.canSettleElapsedSec >= CAN_SETTLE_DURATION_SEC) ||
      this.canSettleElapsedSec >= 4
    ) {
      this.segT = 1.0;
      this.recordReplayFrame(true);
      this.replayDuration =
        this.replayFrames.length > 0
          ? this.replayFrames[this.replayFrames.length - 1].timeSec
          : this.cleanRunTimeSec;
      this.phase = 'goal_delay';
      this.phaseTimer = 0;
      this.pushEvent({ type: 'goal_reached', pos: [...this.marblePos] });
    }
  }

  private advanceToNextSegment(): void {
    if (this.segIndex + 1 >= this.course.segments.length) {
      // 念のため最後のセグメント終了時
      this.segT = 1.0;
      this.recordReplayFrame(true);
      this.replayDuration =
        this.replayFrames.length > 0
          ? this.replayFrames[this.replayFrames.length - 1].timeSec
          : this.cleanRunTimeSec;
      this.phase = 'goal_delay';
      this.phaseTimer = 0;
      this.pushEvent({ type: 'goal_reached', pos: [...this.marblePos] });
      return;
    }

    const previous = this.getGimmickForSegment(this.segIndex);
    if (previous?.machine) this.gimmickAnimProgress[previous.id] = 1;
    this.segIndex += 1;
    this.segT = 0;
    this.stuckElapsedSec = 0;

    const seg = this.course.segments[this.segIndex];

    if (seg.kind === 'drop') {
      this.canEntered = false;
      this.canSettleElapsedSec = 0;
      this.physics?.setMarbleLinearDamping(0, 0.04);
    } else if (seg.kind === 'ferry') {
      this.ferryElapsedSec = 0;
      this.ferryDurationSec = seg.durationSec;
    } else if (seg.kind === 'arcXY') {
      this.wheelElapsedSec = 0;
      this.wheelDurationSec = getSegmentLength(seg) / Math.max(seg.speed, 0.5);
    }

    // Dock with the entrance open so even the last marble rolls onto the tray.
    const next = this.course.segments[this.segIndex + 1];
    if (next?.kind === 'ferry') this.physics?.setFerryState(true, next.from, false, true);
    if (next?.kind === 'arcXY') this.physics?.setWheelState(true, evaluateSegment(next, 0), false, true);

    this.checkStars();
    this.recordReplayFrame(false, 0);
  }

  private guideExtraMarblesOnTrack(dt: number, leadTargetSpeed: number): void {
    if (!this.physics) return;
    const total = this.physics.getMarbleCount();
    if (total <= 1) return;
    const seg = this.course.segments[this.segIndex];
    if (!seg || (seg.kind !== 'line' && seg.kind !== 'arcXZ')) return;

    for (let i = 1; i < total; i++) {
      const m = this.physics.getMarbleState(i);
      // 仲間がコース外落下または主役から離れすぎた場合は主役の少し後ろへ安全合流
      if (m.pos[1] < OUT_OF_BOUNDS_Y || dist3(m.pos, this.marblePos) > 7.5) {
        const backT = clamp(this.segT - 0.08 * i, 0.02, 0.92);
        const f = computeSegmentFrame(seg, backT);
        const side = i === 1 ? -0.22 : 0.22;
        this.physics.setMarbleLinearDamping(i, 0.04);
        this.physics.setMarbleBodyPose(
          i,
          [
            f.pos[0] + f.right[0] * side,
            f.pos[1] + 0.01,
            f.pos[2] + f.right[2] * side,
          ],
          [
            f.tangent[0] * leadTargetSpeed * 0.9,
            -0.2,
            f.tangent[2] * leadTargetSpeed * 0.9,
          ]
        );
        continue;
      }

      if (m.grounded) {
        this.physics.setMarbleLinearDamping(i, 0.04);
        const proj = projectPointOntoSegment(seg, m.pos);
        const f = computeSegmentFrame(seg, proj.t);
        const extraSpeed = leadTargetSpeed * (i === 1 ? 0.98 : 0.95);
        this.physics.applyTrackVelocityGuidance(
          i,
          f.tangent,
          extraSpeed,
          3.2,
          dt,
          extraSpeed * 1.45
        );
      }
    }
  }

  /**
   * スタック・コース外落下の安全ネット（y < -1.5 または 2.0s 以上静止で自動復帰）
   */
  private checkSafetyNet(dt: number): boolean {
    const seg = this.course.segments[this.segIndex];
    if (!seg || seg.kind === 'ferry' || seg.kind === 'arcXY') {
      this.stuckElapsedSec = 0;
      return false;
    }

    const outOfBounds = this.marblePos[1] < OUT_OF_BOUNDS_Y;
    const mechanism = this.getGimmickForSegment(this.segIndex);
    const waiting = mechanism && hasGate(mechanism.machine) && this.gimmickAnimActive.has(mechanism.id);
    if (!waiting && this.marbleSpeed < STUCK_SPEED_THRESHOLD) {
      this.stuckElapsedSec += dt;
    } else {
      this.stuckElapsedSec = 0;
    }

    if (!outOfBounds && this.stuckElapsedSec < STUCK_RECOVERY_SEC) {
      return false;
    }

    this.stuckRecoveryCount += 1;
    this.stuckElapsedSec = 0;

    if (this.physics) {
      const safeT = clamp(this.segT, 0.05, 0.88);
      const frame = computeSegmentFrame(seg, safeT);
      const speed =
        seg.kind === 'line' || seg.kind === 'arcXZ' ? seg.speed : 1.8;
      this.physics.setMarbleLinearDamping(0, 0.04);
      this.physics.setMarbleBodyPose(
        0,
        [frame.pos[0], frame.pos[1] + 0.01, frame.pos[2]],
        [frame.tangent[0] * speed, -0.2, frame.tangent[2] * speed]
      );
      this.syncFromPhysics();
    }
    return true;
  }

  private stepGoalDelay(dt: number): void {
    this.phaseTimer += dt;
    // ゴール待ち中も物理を回し続けて空き缶内でビー玉が自然に転がり収まる（3こモードの仲間も飛び込む！）

    this.stepPhysicsWorld(dt);

    if (this.phaseTimer >= this.config.goalDelaySec) {
      this.phase = 'goal';
      this.phaseTimer = 0;
      this.pushEvent({ type: 'goal_screen_ready', metrics: this.getMetrics() });
    }
  }

  private checkStars(): void {
    const r = this.config.starCollectRadius;
    for (let i = 0; i < this.course.stars.length; i++) {
      if (this.collectedStars[i]) continue;
      const star = this.course.stars[i];
      const byDist = dist3(this.marblePos, star.pos) <= r;
      const bySegPass =
        this.segIndex === star.segIndex &&
        this.segT >= star.segT;
      if (byDist || bySegPass) {
        this.collectedStars[i] = true;
        this.pushEvent({ type: 'star_collected', star, starIndex: i });
      }
    }
  }

  private recordReplayFrame(force: boolean, dt = 0): void {
    if (this.replayFrames.length >= MAX_REPLAY_FRAMES) return;
    if (!force) {
      this.replayRecordAcc += dt;
      if (this.replayRecordAcc < REPLAY_INTERVAL) return;
      this.replayRecordAcc -= REPLAY_INTERVAL;
    } else {
      this.replayRecordAcc = 0;
    }
    const collisions =
      this.replayPendingCollisions.length > 0
        ? this.replayPendingCollisions
        : undefined;
    this.replayPendingCollisions = [];

    this.replayFrames.push({
      timeSec: this.cleanRunTimeSec,
      pos: [...this.marblePos],
      quat: [...this.marbleQuat],
      tangent: [...this.marbleTangent],
      segIndex: this.segIndex,
      segT: this.segT,
      surface: this.currentSurface,
      progressRatio: computeCourseProgressRatio(
        this.course,
        this.segIndex,
        this.segT
      ),
      gimmickAnim: { ...this.gimmickAnimProgress },
      collectedStars: [...this.collectedStars],
      extraMarbles:
        this.extraMarbles.length > 0
          ? this.extraMarbles.map((m) => ({
              pos: [...m.pos],
              quat: [...m.quat],
            }))
          : undefined,
      collisions,
    });
  }

  /**
   * めせんリプレイ開始（直近の走行記録を先頭から再生）
   */
  public startReplay(): boolean {
    if (this.replayFrames.length < 2) return false;
    this.phase = 'replay';
    this.replayPlayTime = 0;
    this.replayLastFrameIndex = 0;
    this.replayDuration = this.replayFrames[this.replayFrames.length - 1].timeSec;
    this.applyReplayAt(0);
    return true;
  }

  public stopReplayToGoal(): void {
    if (this.phase === 'replay') {
      this.applyReplayAt(this.replayDuration);
      this.phase = 'goal';
    }
  }

  private stepReplay(dt: number): void {
    const prevPos: MutableVec3 = [...this.marblePos];
    this.replayPlayTime += dt;
    if (this.replayPlayTime >= this.replayDuration) {
      this.applyReplayAt(this.replayDuration);
      this.lastStepDist = dist3(prevPos, this.marblePos);
      this.currentSpeed = 0;
      this.marbleSpeed = 0;
      this.phase = 'goal';
      this.pushEvent({ type: 'replay_finished' });
      return;
    }
    this.applyReplayAt(this.replayPlayTime);
    this.lastStepDist = dist3(prevPos, this.marblePos);
    const speed = dt > 0 ? this.lastStepDist / dt : 0;
    this.currentSpeed = speed;
    this.marbleSpeed = speed;
    this.marbleGrounded = this.currentSurface !== 'air';
  }

  private applyReplayAt(timeSec: number): void {
    const frames = this.replayFrames;
    if (frames.length === 0) return;
    if (timeSec <= frames[0].timeSec) {
      this.copyReplayFrame(frames[0]);
      return;
    }
    const last = frames[frames.length - 1];
    if (timeSec >= last.timeSec) {
      this.copyReplayFrame(last);
      return;
    }

    // 二分探索で補間ペアを見つける
    let lo = 0;
    let hi = frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].timeSec <= timeSec) lo = mid;
      else hi = mid;
    }

    // 新たに通過したフレームの物理衝突イベントを再生（カランコロン再現）
    if (lo > this.replayLastFrameIndex) {
      for (let i = this.replayLastFrameIndex + 1; i <= lo; i++) {
        const cols = frames[i].collisions;
        if (cols) {
          for (const impact of cols) {
            this.pushEvent({ type: 'collision', impact });
          }
        }
      }
      this.replayLastFrameIndex = lo;
    }

    const a = frames[lo];
    const b = frames[hi];
    const span = Math.max(b.timeSec - a.timeSec, 1e-5);
    const alpha = clamp((timeSec - a.timeSec) / span, 0, 1);

    this.marblePos = [
      lerp(a.pos[0], b.pos[0], alpha),
      lerp(a.pos[1], b.pos[1], alpha),
      lerp(a.pos[2], b.pos[2], alpha),
    ];
    this.marbleQuat = nlerpQuat(a.quat, b.quat, alpha);
    this.marbleTangent = [
      lerp(a.tangent[0], b.tangent[0], alpha),
      lerp(a.tangent[1], b.tangent[1], alpha),
      lerp(a.tangent[2], b.tangent[2], alpha),
    ];
    this.segIndex = a.segIndex;
    this.segT = a.segIndex === b.segIndex ? lerp(a.segT, b.segT, alpha) : a.segT;
    this.currentSurface = a.surface;
    this.collectedStars = [...a.collectedStars];
    for (const g of this.course.gimmicks) {
      const va = a.gimmickAnim[g.id] ?? 0;
      const vb = b.gimmickAnim[g.id] ?? 0;
      this.gimmickAnimProgress[g.id] = lerp(va, vb, alpha);
    }
    if (a.extraMarbles && b.extraMarbles && a.extraMarbles.length === b.extraMarbles.length) {
      this.extraMarbles = a.extraMarbles.map((ea, idx) => {
        const eb = b.extraMarbles![idx];
        return {
          pos: [
            lerp(ea.pos[0], eb.pos[0], alpha),
            lerp(ea.pos[1], eb.pos[1], alpha),
            lerp(ea.pos[2], eb.pos[2], alpha),
          ],
          quat: nlerpQuat(ea.quat, eb.quat, alpha),
        };
      });
    } else if (a.extraMarbles) {
      this.extraMarbles = a.extraMarbles.map((ea) => ({
        pos: [...ea.pos],
        quat: [...ea.quat],
      }));
    } else {
      this.extraMarbles = [];
    }
  }

  private copyReplayFrame(f: ReplayFrame): void {
    this.marblePos = [...f.pos];
    this.marbleQuat = [...f.quat];
    this.marbleTangent = [...f.tangent];
    this.segIndex = f.segIndex;
    this.segT = f.segT;
    this.currentSurface = f.surface;
    this.collectedStars = [...f.collectedStars];
    this.gimmickAnimProgress = { ...f.gimmickAnim };
    this.extraMarbles = f.extraMarbles
      ? f.extraMarbles.map((e) => ({ pos: [...e.pos], quat: [...e.quat] }))
      : [];
  }
}
