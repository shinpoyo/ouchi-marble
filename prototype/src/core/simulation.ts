import { cloneBalanceConfig, DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import type {
  ActiveGimmickInfo,
  BalanceConfig,
  CameraLogEntry,
  CameraMode,
  CollisionImpactEvent,
  CourseDef,
  CourseId,
  ExtraMarblePose,
  FailureEvent,
  FailReason,
  GamePhase,
  GimmickDef,
  JudgmentEvent,
  MarbleCount,
  MutableVec3,
  MutableVec4,
  ReplayFrame,
  RunMetrics,
  StarDef,
  SurfaceType,
  Vec3,
} from '../types';
import { UI_STRINGS } from '../ui/strings';
import { getCourse } from './courses';
import { isRapierReady } from './physicsRuntime';
import { PHYSICS_GRAVITY, PhysicsCourseWorld } from './physicsWorld';
import {
  clamp,
  computeBallisticVelocity,
  computeCheckpointRunupSec,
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
  | { type: 'gimmick_enter'; gimmick: GimmickDef; pos: MutableVec3 }
  | {
      type: 'gimmick_success';
      gimmick: GimmickDef;
      judgment: 'perfect' | 'nice';
      pos: MutableVec3;
    }
  | { type: 'early_tap'; rechargeBlocked: boolean; pos: MutableVec3 }
  | {
      type: 'gimmick_miss';
      gimmick: GimmickDef;
      reason: FailReason;
      pos: MutableVec3;
    }
  | { type: 'miss_landed'; gimmick: GimmickDef; pos: MutableVec3 }
  | { type: 'checkpoint_respawn'; gimmick: GimmickDef; pos: MutableVec3 }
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

interface CheckpointSnapshot {
  replayLength: number;
  cleanRunTimeSec: number;
  collectedStars: boolean[];
  gimmickAnim: Record<string, number>;
}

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

  // ギミック進行管理
  private activeGimmickEnteredId: string | null = null;
  private gimmickDecelElapsed = 0;
  private gimmickSucceededIds = new Set<string>();
  private gimmickSucceededPerfectIds = new Set<string>();
  private gimmickAnimProgress: Record<string, number> = {};
  private gimmickAnimActive = new Set<string>();

  // 成功後のアプローチ抜け用（物理速度制御で発射端へ送り出す）
  private exitDurationSec = 0.12;
  private exitElapsedSec = 0;

  // ジャンプ・可動ギミック・空き缶ゴール状態
  private jumpElapsedSec = 0;
  private jumpExpectedDurationSec = 1.0;
  private jumpTargetPos: MutableVec3 = [0, 0, 0];
  private extraJumpPending: Array<{ index: number; delaySec: number }> = [];

  private ferryElapsedSec = 0;
  private ferryDurationSec = 2.3;
  private wheelElapsedSec = 0;
  private wheelDurationSec = 2.6;
  private canEntered = false;
  private canSettleElapsedSec = 0;

  // 失敗落下用（本物の物理落下＋受け皿バウンド）
  private missGimmick: GimmickDef | null = null;
  private stuckElapsedSec = 0;

  // 次セグメント用の速度・ジャンプ補正
  private nextSegTimeScale = 1.0;
  private nextSegJumpLiftScale = 1.0;
  private curSegTimeScale = 1.0;
  private curSegJumpLiftScale = 1.0;
  private perfectBoostActive = false;

  // 早押しリチャージ（単発救済＋連続早押し延長）
  public earlyRechargeRemainingSec = 0;
  private earlyTapStreak = 0;
  private lastEarlyTapElapsedSec: number | null = null;
  private rechargeBlockedDuringWindow = false;

  // スター・メトリクス
  public collectedStars: boolean[] = [];
  public perfectCount = 0;
  public niceCount = 0;
  public earlyTapCount = 0;
  public rechargeBlockedCount = 0;
  public failures: FailureEvent[] = [];
  public lastJudgment: JudgmentEvent | null = null;
  public lastFailure: FailureEvent | null = null;
  public cameraSwitchCount = 0;
  public cameraLog: CameraLogEntry[] = [];

  // リプレイ記録・再生
  public replayFrames: ReplayFrame[] = [];
  private replayRecordAcc = 0;
  private replayPendingCollisions: CollisionImpactEvent[] = [];
  public replayPlayTime = 0;
  public replayDuration = 0;
  private replayLastFrameIndex = 0;
  private checkpointSnapshots: Record<string, CheckpointSnapshot> = {};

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

    this.activeGimmickEnteredId = null;
    this.gimmickDecelElapsed = 0;
    this.gimmickSucceededIds.clear();
    this.gimmickSucceededPerfectIds.clear();
    this.gimmickAnimProgress = {};
    this.gimmickAnimActive.clear();
    for (const g of this.course.gimmicks) {
      this.gimmickAnimProgress[g.id] = 0;
    }

    this.exitDurationSec = 0.12;
    this.exitElapsedSec = 0;
    this.jumpElapsedSec = 0;
    this.jumpExpectedDurationSec = 1.0;
    this.extraJumpPending = [];
    this.ferryElapsedSec = 0;
    this.wheelElapsedSec = 0;
    this.canEntered = false;
    this.canSettleElapsedSec = 0;
    this.missGimmick = null;
    this.stuckElapsedSec = 0;

    this.nextSegTimeScale = 1.0;
    this.nextSegJumpLiftScale = 1.0;
    this.curSegTimeScale = 1.0;
    this.curSegJumpLiftScale = 1.0;
    this.perfectBoostActive = false;

    this.earlyRechargeRemainingSec = 0;
    this.earlyTapStreak = 0;
    this.lastEarlyTapElapsedSec = null;
    this.rechargeBlockedDuringWindow = false;

    this.collectedStars = this.course.stars.map(() => false);
    this.perfectCount = 0;
    this.niceCount = 0;
    this.earlyTapCount = 0;
    this.rechargeBlockedCount = 0;
    this.failures = [];
    this.lastJudgment = null;
    this.lastFailure = null;
    this.cameraSwitchCount = 0;
    this.cameraLog = [];

    this.replayFrames = [];
    this.replayRecordAcc = 0;
    this.replayPendingCollisions = [];
    this.replayPlayTime = 0;
    this.replayDuration = 0;
    this.replayLastFrameIndex = 0;
    this.checkpointSnapshots = {};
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

  public getPerfectZoneForGimmick(gimmickId: string): readonly [number, number] {
    const custom = this.config.gimmickPerfectZones?.[gimmickId];
    if (custom) {
      const start = clamp(custom[0], 0, 1);
      const end = clamp(Math.max(start, custom[1]), 0, 1);
      return [start, end];
    }
    return [clamp(this.config.perfectThresholdRatio, 0, 1), 1.0];
  }

  /**
   * 現在タイミング判定ウィンドウ内にあるギミック情報（未成功時のみ）
   */
  public getActiveGimmickInfo(): ActiveGimmickInfo | null {
    if (this.phase !== 'running') return null;
    const g = this.getGimmickForSegment(this.segIndex);
    if (!g) return null;
    if (this.gimmickSucceededIds.has(g.id)) return null;
    if (this.segT < g.triggerStartT || this.segT > g.triggerEndT) return null;

    const windowProgress = clamp(
      (this.segT - g.triggerStartT) /
        Math.max(g.triggerEndT - g.triggerStartT, 1e-4),
      0,
      1
    );
    const [perfectStartRatio, perfectEndRatio] = this.getPerfectZoneForGimmick(
      g.id
    );
    const seg = this.course.segments[g.segIndex];
    const triggerPos = evaluateSegment(seg, g.triggerEndT);
    return {
      id: g.id,
      name: g.name,
      segIndex: g.segIndex,
      windowProgress,
      perfectStartRatio,
      perfectEndRatio,
      isPerfectZone:
        windowProgress >= perfectStartRatio &&
        windowProgress <= perfectEndRatio,
      triggerPos,
    };
  }

  public getProgressRatio(): number {
    if (this.phase === 'replay') {
      if (this.replayDuration <= 0) return 0;
      return clamp(this.replayPlayTime / this.replayDuration, 0, 1);
    }
    if (this.phase === 'goal' || this.phase === 'goal_delay') return 1;
    return computeCourseProgressRatio(this.course, this.segIndex, this.segT);
  }

  public computeScore(): number {
    const s = this.config.scoring;
    const stars = this.collectedStars.filter(Boolean).length;
    const isGoal =
      this.phase === 'goal' ||
      this.phase === 'goal_delay' ||
      this.phase === 'replay';
    const base =
      stars * s.starPoints +
      this.perfectCount * s.perfectPoints +
      this.niceCount * s.nicePoints;
    if (!isGoal) return base;
    const noMiss = this.failures.length === 0 ? s.noMissBonus : 0;
    return base + s.goalBonus + noMiss;
  }

  public getMetrics(): RunMetrics {
    return {
      courseId: this.course.id,
      score: this.computeScore(),
      starsCollected: this.collectedStars.filter(Boolean).length,
      totalStars: this.course.stars.length,
      perfectCount: this.perfectCount,
      niceCount: this.niceCount,
      earlyTapCount: this.earlyTapCount,
      rechargeBlockedCount: this.rechargeBlockedCount,
      failCount: this.failures.length,
      failures: this.failures.map((f) => ({ ...f })),
      elapsedSec: Math.round(this.elapsedSec * 1000) / 1000,
      cleanRunTimeSec: Math.round(this.cleanRunTimeSec * 1000) / 1000,
      cameraSwitchCount: this.cameraSwitchCount,
      cameraLog: this.cameraLog.map((c) => ({ ...c })),
      replayFrameCount: this.replayFrames.length,
    };
  }

  private recordEarlyTapAndComputeRecharge(): number {
    const base = this.config.earlyTapRechargeSec;
    if (base <= 0) return 0;

    const streakWin = this.config.earlyTapStreakWindowSec;
    const isConsecutive =
      this.earlyRechargeRemainingSec > 0 ||
      (this.lastEarlyTapElapsedSec !== null &&
        streakWin > 0 &&
        this.elapsedSec - this.lastEarlyTapElapsedSec <= streakWin);

    this.earlyTapStreak = isConsecutive ? this.earlyTapStreak + 1 : 1;
    this.lastEarlyTapElapsedSec = this.elapsedSec;

    const extra =
      Math.max(0, this.earlyTapStreak - 1) *
      this.config.earlyTapStreakPenaltySec;
    const maxCap = Math.max(base, this.config.earlyTapMaxRechargeSec);
    return Math.min(base + extra, maxCap);
  }

  /**
   * 主操作「ぽん！」入力
   */
  public pressPon(): JudgmentEvent | null {
    if (this.phase !== 'running') {
      return null;
    }

    // 同一セグメントのギミックがすでに成功済みなら追加タップは無害無視する
    const segGimmick = this.getGimmickForSegment(this.segIndex);
    if (segGimmick && this.gimmickSucceededIds.has(segGimmick.id)) {
      return null;
    }

    const active = this.getActiveGimmickInfo();

    // リチャージ中（連打対策が有効な場合）
    if (this.earlyRechargeRemainingSec > 0) {
      if (this.config.earlyTapExtendOnSpam) {
        const nextRecharge = this.recordEarlyTapAndComputeRecharge();
        this.earlyRechargeRemainingSec = Math.max(
          this.earlyRechargeRemainingSec,
          nextRecharge
        );
      }
      this.rechargeBlockedCount += 1;
      if (active) {
        this.rechargeBlockedDuringWindow = true;
      }
      const ev: JudgmentEvent = {
        type: 'recharge_blocked',
        gimmickId: active?.id ?? null,
        gimmickName: active?.name ?? null,
        label: UI_STRINGS.msg_recharge,
        timeSec: this.elapsedSec,
        windowProgress: active?.windowProgress ?? null,
      };
      this.lastJudgment = ev;
      this.pushEvent({
        type: 'early_tap',
        rechargeBlocked: true,
        pos: [...this.marblePos],
      });
      return ev;
    }

    // 判定区間内タップ → 成功！
    if (active) {
      const gimmick = this.course.gimmicks.find((g) => g.id === active.id)!;
      const isPerfect = active.isPerfectZone;
      this.earlyTapStreak = 0;
      this.lastEarlyTapElapsedSec = null;
      this.gimmickSucceededIds.add(gimmick.id);
      if (isPerfect) {
        this.gimmickSucceededPerfectIds.add(gimmick.id);
        this.perfectCount += 1;
      } else {
        this.niceCount += 1;
      }

      this.nextSegTimeScale = isPerfect
        ? this.config.perfectNextSegTimeScale
        : 1.0;
      this.perfectBoostActive =
        isPerfect && this.config.perfectBoostMultiplier > 1.0;
      this.nextSegJumpLiftScale =
        this.config.starRequiresPerfect && !isPerfect
          ? this.config.niceLowJumpLiftScale
          : 1.0;

      // バターナイフはねばしは成功と同時に物理橋コライダーを有効化！
      const nextSeg = this.course.segments[this.segIndex + 1];
      if (nextSeg && nextSeg.visualStyle === 'butter_knife') {
        this.physics?.setBridgeEnabled(true);
      }

      // しかけアニメーション開始
      if (!gimmick.syncNextSeg) {
        this.gimmickAnimProgress[gimmick.id] = 0.001;
        this.gimmickAnimActive.add(gimmick.id);
      }

      const ev: JudgmentEvent = {
        type: isPerfect ? 'perfect' : 'nice',
        gimmickId: gimmick.id,
        gimmickName: gimmick.name,
        label: isPerfect ? UI_STRINGS.msg_perfect : UI_STRINGS.msg_nice,
        timeSec: this.elapsedSec,
        windowProgress: active.windowProgress,
      };
      this.lastJudgment = ev;
      this.pushEvent({
        type: 'gimmick_success',
        gimmick,
        judgment: isPerfect ? 'perfect' : 'nice',
        pos: [...this.marblePos],
      });

      const exitDur = isPerfect
        ? this.config.perfectExitDurationSec
        : this.config.niceExitDurationSec;

      if (exitDur !== null) {
        const seg = this.course.segments[this.segIndex];
        const segLen = Math.max(getSegmentLength(seg), 0.01);
        const scale = this.config.courseApproachScale[this.course.id] ?? 1.0;
        const targetSpeed = Math.max(gimmick.approachSpeed * scale, 0.1);
        const naturalRemainSec = ((1.0 - this.segT) * segLen) / targetSpeed;
        const clampedDur =
          this.config.presetName === 'spec-baseline'
            ? Math.max(exitDur, 0.03)
            : Math.max(0.04, Math.min(exitDur, naturalRemainSec));
        this.phase = 'gimmick_exit';
        this.exitDurationSec = clampedDur;
        this.exitElapsedSec = 0;
      }
      return ev;
    }

    // 判定区間外の早すぎタップ（非罰則・AC6準拠）
    this.earlyTapCount += 1;
    if (this.config.earlyTapRechargeSec > 0) {
      this.earlyRechargeRemainingSec = this.recordEarlyTapAndComputeRecharge();
    }
    const ev: JudgmentEvent = {
      type: 'early',
      gimmickId: null,
      gimmickName: null,
      label: UI_STRINGS.msg_early,
      timeSec: this.elapsedSec,
      windowProgress: null,
    };
    this.lastJudgment = ev;
    this.pushEvent({
      type: 'early_tap',
      rechargeBlocked: false,
      pos: [...this.marblePos],
    });
    return ev;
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

    if (this.earlyRechargeRemainingSec > 0) {
      this.earlyRechargeRemainingSec = Math.max(
        0,
        this.earlyRechargeRemainingSec - dt
      );
    }

    const prevPos: MutableVec3 = [...this.marblePos];

    switch (this.phase) {
      case 'intro':
        this.stepIntro(dt);
        break;
      case 'cp_breath':
        this.stepCpBreath(dt);
        break;
      case 'running':
        this.stepRunning(dt);
        break;
      case 'gimmick_exit':
        this.stepGimmickExit(dt);
        break;
      case 'miss_arc':
        this.stepMissArc(dt);
        break;
      case 'retry_wait':
        this.stepRetryWait(dt);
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
      if (this.phase === 'running' || this.phase === 'gimmick_exit') {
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
        seg && seg.kind !== 'jump' ? seg.surface : lead.groundSurface;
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

  private stepCpBreath(dt: number): void {
    this.phaseTimer += dt;
    const seg = this.course.segments[this.segIndex];
    const frame = computeSegmentFrame(seg, this.segT);
    const dur = Math.max(this.config.shortRunupBreathSec, 0.05);

    if (this.physics) {
      const total = this.physics.getMarbleCount();
      for (let i = 0; i < total; i++) {
        const m = this.physics.getMarbleState(i);
        if (m.grounded) {
          this.physics.setMarbleLinearVelocity(i, [
            m.linvel[0] * 0.82,
            m.linvel[1],
            m.linvel[2] * 0.82,
          ]);
        }
      }
    }
    this.stepPhysicsWorld(dt);
    this.marbleTangent = frame.tangent;

    if (this.phaseTimer >= dur) {
      this.phase = 'running';
      this.phaseTimer = 0;
      if (this.physics) {
        const startSpeed =
          seg.kind === 'line' || seg.kind === 'arcXZ' ? seg.speed * 0.8 : 1.6;
        const total = this.physics.getMarbleCount();
        for (let i = 0; i < total; i++) {
          this.physics.applyMarbleVelocityWithRoll(i, [
            frame.tangent[0] * startSpeed,
            frame.tangent[1] * startSpeed,
            frame.tangent[2] * startSpeed,
          ]);
        }
      }
    }
  }

  private stepRunning(dt: number): void {
    this.cleanRunTimeSec += dt;
    const seg = this.course.segments[this.segIndex];

    // 3こモード: 遅れて飛ぶ仲間ビー玉のジャンプキューを処理
    this.processExtraMarblePendingJumps(dt);

    if (seg.visualStyle === 'can_drop') {
      this.stepCanDrop(dt);
      return;
    }

    if (seg.kind === 'jump') {
      this.stepJumpSegment(dt);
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

    // チェックポイント到達スナップショット記録
    if (
      gimmick &&
      gimmick.checkpointSegIndex === this.segIndex &&
      !this.checkpointSnapshots[gimmick.id] &&
      this.segT >= gimmick.checkpointT
    ) {
      this.saveCheckpointSnapshot(gimmick.id);
    }

    // ギミック判定区間突入チェック
    if (
      gimmick &&
      !this.gimmickSucceededIds.has(gimmick.id) &&
      this.segT >= gimmick.triggerStartT &&
      this.activeGimmickEnteredId !== gimmick.id
    ) {
      this.activeGimmickEnteredId = gimmick.id;
      this.gimmickDecelElapsed = 0;
      this.perfectBoostActive = false;
      this.rechargeBlockedDuringWindow = false;
      this.pushEvent({
        type: 'gimmick_enter',
        gimmick,
        pos: [...this.marblePos],
      });
    }

    // 物理速度ガイダンス（接地時のみ接線方向を穏やかに調整）
    if (this.physics) {
      const frame = computeSegmentFrame(seg, this.segT);
      const boostScale = this.perfectBoostActive
        ? Math.max(this.config.perfectBoostMultiplier, 0.1)
        : 1.0;

      let targetSpeed =
        (seg.speed * boostScale) / Math.max(this.curSegTimeScale, 0.1);
      let blendRate = 4.2;

      const inGimmickWindow =
        gimmick !== undefined &&
        this.segT >= gimmick.triggerStartT &&
        (!this.gimmickSucceededIds.has(gimmick.id) ||
          this.config.niceExitDurationSec === null);

      if (inGimmickWindow && gimmick) {
        this.gimmickDecelElapsed += dt;
        const scale = this.config.courseApproachScale[this.course.id] ?? 1.0;
        const approachSpeed = gimmick.approachSpeed * scale;
        const decelRatio =
          this.config.decelDurationSec > 0
            ? clamp(
                this.gimmickDecelElapsed / this.config.decelDurationSec,
                0,
                1
              )
            : 1;
        targetSpeed = lerp(seg.speed, approachSpeed, decelRatio);
        blendRate = 11.5;
      }

      if (this.marbleGrounded) {
        const effectiveBlend = this.perfectBoostActive
          ? Math.max(blendRate, 7.8)
          : blendRate;
        this.physics.applyTrackVelocityGuidance(
          0,
          frame.tangent,
          targetSpeed,
          effectiveBlend,
          dt,
          inGimmickWindow ? targetSpeed * 1.08 : targetSpeed * 1.45
        );
      }

      this.guideExtraMarblesOnTrack(dt, targetSpeed);
    }

    // Rapier 3D ステップ実行！
    this.stepPhysicsWorld(dt);

    // 物理ステップ後の現在セグメント進行度を更新
    const postProj = projectPointOntoSegment(seg, this.marblePos);
    this.segT = postProj.t;

    // 終端到達判定
    const reachedEnd =
      postProj.rawT >= 0.992 ||
      (gimmick !== undefined &&
        !this.gimmickSucceededIds.has(gimmick.id) &&
        postProj.rawT >= gimmick.triggerEndT + 0.015);

    if (reachedEnd) {
      if (gimmick && !this.gimmickSucceededIds.has(gimmick.id)) {
        this.triggerMiss(gimmick);
        return;
      }
      this.advanceToNextSegment();
      return;
    }

    // 連続する次トラック（line/arcXZ）へ物理的に滑らかに移ったか確認
    const nextSeg = this.course.segments[this.segIndex + 1];
    if (
      !gimmick &&
      nextSeg &&
      (nextSeg.kind === 'line' || nextSeg.kind === 'arcXZ') &&
      postProj.t > 0.9
    ) {
      const nextProj = projectPointOntoSegment(nextSeg, this.marblePos);
      if (nextProj.rawT > 0.005 && nextProj.dist < postProj.dist + 0.08) {
        this.segIndex += 1;
        this.segT = nextProj.t;
        this.activeGimmickEnteredId = null;
        this.gimmickDecelElapsed = 0;
        this.curSegTimeScale = this.nextSegTimeScale;
        this.curSegJumpLiftScale = this.nextSegJumpLiftScale;
        this.nextSegTimeScale = 1.0;
        this.nextSegJumpLiftScale = 1.0;
      }
    }

    // スタック・コース外落下安全ネット
    if (this.checkSafetyNet(dt)) {
      return;
    }

    this.checkStars();
    this.recordReplayFrame(false, dt);
  }

  private stepGimmickExit(dt: number): void {
    this.cleanRunTimeSec += dt;
    this.exitElapsedSec += dt;
    const seg = this.course.segments[this.segIndex];
    const endPos = evaluateSegment(seg, 1.0);
    const remainTime = Math.max(0.02, this.exitDurationSec - this.exitElapsedSec);

    if (this.physics) {
      // 発射端へ向かう物理速度で剛体を送り込む（位置テレポートなし！）
      const lead = this.physics.getMarbleState(0);
      const dx = endPos[0] - lead.pos[0];
      const dy = endPos[1] - lead.pos[1];
      const dz = endPos[2] - lead.pos[2];
      const distToEnd = Math.hypot(dx, dy, dz);

      if (distToEnd > 0.03) {
        const isBaseline = this.config.presetName === 'spec-baseline';
        const maxExitSpeed = isBaseline
          ? 12.0
          : this.perfectBoostActive
            ? 9.5
            : 3.4;
        const speed = clamp(distToEnd / remainTime, 1.4, maxExitSpeed);
        const dir = normalize3([dx, dy, dz]);
        this.physics.applyMarbleVelocityWithRoll(0, [
          dir[0] * speed,
          Math.max(dir[1] * speed, lead.linvel[1] * 0.5),
          dir[2] * speed,
        ]);
      }
      this.guideExtraMarblesOnTrack(dt, 2.5);
    }

    this.stepPhysicsWorld(dt);
    const proj = projectPointOntoSegment(seg, this.marblePos);
    this.segT = proj.t;
    this.checkStars();
    this.recordReplayFrame(false, dt);

    const ratio = clamp(this.exitElapsedSec / this.exitDurationSec, 0, 1);
    if (ratio >= 1.0 || proj.rawT >= 0.995) {
      this.phase = 'running';
      this.advanceToNextSegment();
    }
  }

  /**
   * 物理放物線ジャンプ飛行セグメント（重力のみによる自由飛行＋物理着地バウンド）
   */
  private stepJumpSegment(dt: number): void {
    const seg = this.course.segments[this.segIndex];
    this.jumpElapsedSec += dt;

    this.stepPhysicsWorld(dt);

    const proj = projectPointOntoSegment(seg, this.marblePos);
    this.segT = clamp(
      Math.max(proj.t, this.jumpElapsedSec / Math.max(this.jumpExpectedDurationSec, 0.1)),
      0,
      1
    );

    this.checkStars();
    this.recordReplayFrame(false, dt);

    const nextSeg = this.course.segments[this.segIndex + 1];
    const lead = this.physics?.getMarbleState(0);

    // 最終ジャンプ → 空き缶の口へ到達
    if (nextSeg && nextSeg.visualStyle === 'can_drop') {
      const [canX, , canZ] = this.course.goalCanPos;
      const horizDist = Math.hypot(
        this.marblePos[0] - canX,
        this.marblePos[2] - canZ
      );
      const enteredCanMouth =
        this.jumpElapsedSec >= this.jumpExpectedDurationSec * 0.45 &&
        this.marblePos[1] <= 1.92 &&
        (horizDist < 0.96 || Boolean(lead?.touchedCan));

      if (enteredCanMouth) {
        this.physics?.setMarbleLinearDamping(0, 0.04);
        // 缶の反対側へ飛び抜けないよう水平速度の上限のみ優しく整えつつ自由落下＆バウンドは維持
        if (this.physics && lead) {
          const hSpeed = Math.hypot(lead.linvel[0], lead.linvel[2]);
          if (hSpeed > 2.2) {
            const scale = 2.2 / hSpeed;
            this.physics.setMarbleLinearVelocity(0, [
              lead.linvel[0] * scale,
              Math.min(lead.linvel[1], -1.2),
              lead.linvel[2] * scale,
            ]);
          }
        }
        this.advanceToNextSegment();
        return;
      }

      if (this.jumpElapsedSec > this.jumpExpectedDurationSec + 1.2) {
        // 万一缶の縁に弾かれた場合も空き缶口上空から落とし直す安全ネット
        this.stuckRecoveryCount += 1;
        this.physics?.setMarbleBodyPose(0, [canX, 1.85, canZ], [0, -1.5, 0]);
        this.advanceToNextSegment();
        return;
      }
      return;
    }

    // 通常ジャンプ → 次トラック（U字樋ハの字ファンネル）へ物理着地
    const minFlightTime = this.jumpExpectedDurationSec * 0.58;
    if (this.jumpElapsedSec >= minFlightTime) {
      const distToLanding = dist3(this.marblePos, this.jumpTargetPos);
      const nearLandingHeight =
        this.marblePos[1] <= this.jumpTargetPos[1] + 0.55;
      const landed =
        (this.marbleGrounded && distToLanding < 1.8 && nearLandingHeight) ||
        (this.jumpElapsedSec >= this.jumpExpectedDurationSec + 0.1 &&
          this.marbleGrounded &&
          nearLandingHeight);

      if (landed) {
        this.physics?.setMarbleLinearDamping(0, 0.04);
        // 着地後に次トラック接線方向へ気持ちよく転がり繋ぐ
        if (this.physics && nextSeg && (nextSeg.kind === 'line' || nextSeg.kind === 'arcXZ')) {
          const nextFrame = computeSegmentFrame(nextSeg, 0.03);
          const boost = this.perfectBoostActive
            ? this.config.perfectBoostMultiplier
            : 1.0;
          const postSpeed = nextSeg.speed * boost;
          this.physics.applyTrackVelocityGuidance(
            0,
            nextFrame.tangent,
            postSpeed,
            8.0,
            0.12,
            postSpeed * 1.4
          );
        }
        this.advanceToNextSegment();
        return;
      }
    }

    // 空中でのコース外落下安全ネット
    if (
      this.marblePos[1] < OUT_OF_BOUNDS_Y ||
      this.jumpElapsedSec > this.jumpExpectedDurationSec + 1.4
    ) {
      this.stuckRecoveryCount += 1;
      this.physics?.setMarbleLinearDamping(0, 0.04);
      if (this.physics && nextSeg) {
        const landFrame = computeSegmentFrame(nextSeg, 0.05);
        this.physics.setMarbleBodyPose(
          0,
          [landFrame.pos[0], landFrame.pos[1] + 0.3, landFrame.pos[2]],
          [
            landFrame.tangent[0] * 1.8,
            -0.5,
            landFrame.tangent[2] * 1.8,
          ]
        );
      }
      this.advanceToNextSegment();
    }
  }

  /**
   * アヒルボート Kinematic 物理運搬（bath_s3）
   */
  private stepFerrySegment(dt: number): void {
    const seg = this.course.segments[this.segIndex];
    if (seg.kind !== 'ferry') return;
    const boostScale = this.perfectBoostActive
      ? Math.max(this.config.perfectBoostMultiplier, 0.1)
      : 1.0;
    const effectiveDur = Math.max(
      (this.ferryDurationSec * this.curSegTimeScale) / boostScale,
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
            0.25,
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
    const boostScale = this.perfectBoostActive
      ? Math.max(this.config.perfectBoostMultiplier, 0.1)
      : 1.0;
    const effectiveDur = Math.max(
      (this.wheelDurationSec * this.curSegTimeScale) / boostScale,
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
      // 頂点到達: ゴンドラからシャンプースライダー入口（x=4.8, y=4.65）へ勢いよく物理飛び出し！
      const nextSeg = this.course.segments[this.segIndex + 1];
      const nextFrame = nextSeg ? computeSegmentFrame(nextSeg, 0) : null;
      if (this.physics && nextFrame) {
        const boost = this.perfectBoostActive
          ? this.config.perfectBoostMultiplier
          : 1.0;
        const launchSpeed = 3.2 * boost;
        const total = this.physics.getMarbleCount();
        for (let i = 0; i < total; i++) {
          const factor = i === 0 ? 1.0 : 0.94;
          this.physics.applyMarbleVelocityWithRoll(i, [
            Math.max(2.6, nextFrame.tangent[0] * launchSpeed) * factor,
            0.35,
            nextFrame.tangent[2] * launchSpeed * factor,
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

    if (
      (this.canEntered && this.canSettleElapsedSec >= CAN_SETTLE_DURATION_SEC) ||
      this.canSettleElapsedSec >= 1.1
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

  private triggerMiss(gimmick: GimmickDef): void {
    const reason: FailReason = this.rechargeBlockedDuringWindow
      ? 'recharge_locked_miss'
      : 'missed_window';
    const failEvent: FailureEvent = {
      gimmickId: gimmick.id,
      gimmickName: gimmick.name,
      segIndex: gimmick.segIndex,
      timeSec: Math.round(this.elapsedSec * 1000) / 1000,
      reason,
      reasonLabel:
        reason === 'recharge_locked_miss'
          ? UI_STRINGS.fail_reason_recharge
          : UI_STRINGS.fail_reason_missed,
      catcherLabel: gimmick.missCatcherLabel,
    };
    this.failures.push(failEvent);
    this.lastFailure = failEvent;

    this.phase = 'miss_arc';
    this.phaseTimer = 0;
    this.missGimmick = gimmick;
    this.activeGimmickEnteredId = null;
    this.perfectBoostActive = false;
    this.rechargeBlockedDuringWindow = false;
    this.stuckElapsedSec = 0;

    // 本物の物理落下で受け皿クッション（missTarget）へ転げ落ちるよう自然な水平飛び出しを整える
    if (this.physics) {
      this.physics.clearMarbleContactFlags(0);
      this.physics.setMarbleLinearDamping(0, 0.02);
      const sol = computeBallisticVelocity(
        this.marblePos,
        gimmick.missTarget,
        Math.max(0.18, gimmick.missLift),
        PHYSICS_GRAVITY
      );
      this.physics.applyMarbleVelocityWithRoll(0, sol.vel);
    }

    this.pushEvent({
      type: 'gimmick_miss',
      gimmick,
      reason,
      pos: [...this.marblePos],
    });
  }

  /**
   * 未タップ失敗時：本物の重力落下→受け皿クッションでの物理バウンド着地を待つ
   */
  private stepMissArc(dt: number): void {
    if (!this.missGimmick) return;
    this.phaseTimer += dt;
    this.stepPhysicsWorld(dt);

    const lead = this.physics?.getMarbleState(0);
    const minFallTime = 0.24;
    const maxFallTime = Math.max(this.config.retryLandingDurationSec, 0.52);
    const nearTarget =
      dist3(this.marblePos, this.missGimmick.missTarget) < 1.1 &&
      this.marblePos[1] <= this.missGimmick.missTarget[1] + 0.35;

    if (
      (this.phaseTimer >= minFallTime &&
        (Boolean(lead?.touchedCatcherOrFloor) || nearTarget)) ||
      this.phaseTimer >= maxFallTime
    ) {
      this.phase = 'retry_wait';
      this.phaseTimer = 0;
      this.currentSurface =
        this.missGimmick.retryKind === 'bath' ? 'water' : 'paper';
      this.pushEvent({
        type: 'miss_landed',
        gimmick: this.missGimmick,
        pos: [...this.marblePos],
      });
    }
  }

  /**
   * 受け皿での物理バウンド余韻を 0.50s 見せてからチェックポイントへ自動復帰
   */
  private stepRetryWait(dt: number): void {
    if (!this.missGimmick) return;
    this.phaseTimer += dt;
    this.stepPhysicsWorld(dt);

    if (this.phaseTimer >= this.config.retryWaitAfterLandSec) {
      this.respawnAtCheckpoint(this.missGimmick);
    }
  }

  private respawnAtCheckpoint(gimmick: GimmickDef): void {
    this.segIndex = gimmick.checkpointSegIndex;
    this.segT = gimmick.checkpointT;
    this.activeGimmickEnteredId = null;
    this.gimmickDecelElapsed = 0;
    this.perfectBoostActive = false;
    this.earlyRechargeRemainingSec = 0;
    this.earlyTapStreak = 0;
    this.lastEarlyTapElapsedSec = null;
    this.rechargeBlockedDuringWindow = false;
    this.missGimmick = null;
    this.stuckElapsedSec = 0;
    this.extraJumpPending = [];
    this.replayPendingCollisions = [];

    // リプレイ配列とクリーンタイムを直前チェックポイントへ巻き戻す（失敗カット）
    const snap = this.checkpointSnapshots[gimmick.id];
    if (snap) {
      this.replayFrames.length = snap.replayLength;
      this.cleanRunTimeSec = snap.cleanRunTimeSec;
      this.collectedStars = [...snap.collectedStars];
      this.gimmickAnimProgress = { ...snap.gimmickAnim };
    }

    // チェックポイント上空からポトンと物理スポーン復帰
    const seg = this.course.segments[this.segIndex];
    const frame = computeSegmentFrame(seg, this.segT);
    const runupSec = computeCheckpointRunupSec(this.course, gimmick);
    const needsBreath =
      this.config.shortRunupBreathSec > 0 &&
      runupSec < this.config.shortRunupThresholdSec;

    if (this.physics) {
      this.physics.setMarbleLinearDamping(0, 0.04);
      const initSpeed = needsBreath
        ? 0
        : seg.kind === 'line' || seg.kind === 'arcXZ'
          ? seg.speed * 0.72
          : 1.5;
      const dropHeight = needsBreath ? 0.34 : 0.24;
      this.physics.setMarbleBodyPose(
        0,
        [frame.pos[0], frame.pos[1] + dropHeight, frame.pos[2]],
        [
          frame.tangent[0] * initSpeed,
          -0.2,
          frame.tangent[2] * initSpeed,
        ]
      );
      this.repositionExtraMarblesNear(frame, initSpeed, dropHeight);
      this.syncFromPhysics();
    } else {
      this.marblePos = [...frame.pos];
      this.marbleTangent = [...frame.tangent];
    }

    if (needsBreath) {
      this.phase = 'cp_breath';
      this.phaseTimer = 0;
    } else {
      this.phase = 'running';
      this.phaseTimer = 0;
    }

    this.pushEvent({
      type: 'checkpoint_respawn',
      gimmick,
      pos: [...this.marblePos],
    });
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

    this.segIndex += 1;
    this.segT = 0;
    this.activeGimmickEnteredId = null;
    this.gimmickDecelElapsed = 0;
    this.curSegTimeScale = this.nextSegTimeScale;
    this.curSegJumpLiftScale = this.nextSegJumpLiftScale;
    this.nextSegTimeScale = 1.0;
    this.nextSegJumpLiftScale = 1.0;
    this.stuckElapsedSec = 0;

    const seg = this.course.segments[this.segIndex];

    if (seg.visualStyle === 'can_drop') {
      this.canEntered = false;
      this.canSettleElapsedSec = 0;
      this.physics?.setMarbleLinearDamping(0, 0.04);
    } else if (seg.kind === 'jump') {
      this.launchPhysicalJump(seg);
    } else if (seg.kind === 'ferry') {
      this.startPhysicalFerry(seg);
    } else if (seg.kind === 'arcXY') {
      this.startPhysicalWaterwheel(seg);
    } else if (seg.visualStyle === 'butter_knife') {
      // バターナイフ橋が下りた直後：物理橋の上を勢いよく転がり渡る
      this.physics?.setBridgeEnabled(true);
      if (this.physics) {
        const frame = computeSegmentFrame(seg, 0);
        const boost = this.perfectBoostActive
          ? this.config.perfectBoostMultiplier
          : 1.0;
        const speed = seg.speed * boost;
        this.physics.applyMarbleVelocityWithRoll(0, [
          frame.tangent[0] * speed,
          frame.tangent[1] * speed,
          frame.tangent[2] * speed,
        ]);
      }
    }

    this.checkStars();
    this.recordReplayFrame(false, 0);
  }

  /**
   * ジャンプセグメント開始：本物の重力下放物線弾道速度をビー玉剛体へ一撃付与！
   */
  private launchPhysicalJump(seg: Extract<CourseDef['segments'][number], { kind: 'jump' }>): void {
    const nextSeg = this.course.segments[this.segIndex + 1];
    let targetPos: MutableVec3 = [...seg.to];

    if (nextSeg && nextSeg.visualStyle === 'can_drop') {
      // 空き缶の口の中央やや上を狙って放物線イン！
      const [canX, , canZ] = this.course.goalCanPos;
      targetPos = [canX, 1.85, canZ];
    } else if (nextSeg && (nextSeg.kind === 'line' || nextSeg.kind === 'arcXZ')) {
      // 次トラックの入口の少し奥側（ハの字ファンネル中央）へ着地させて安定受け止め
      const landPoint = evaluateSegment(nextSeg, 0.07);
      targetPos = [landPoint[0], landPoint[1] + 0.04, landPoint[2]];
    }

    // ぴったんこブースト中は少し鋭く速い力強い放物線弾道（スターは確実に貫通する高さ）
    const perfectArcScale =
      this.perfectBoostActive && this.config.perfectBoostMultiplier > 1.0
        ? 0.78
        : 1.0;
    const effectiveLift =
      seg.jumpLift * this.curSegJumpLiftScale * perfectArcScale;
    const launchFrom: MutableVec3 = [...this.marblePos];
    // 発射位置がわずかにレール終端手前の場合でも着地点へドンピシャ届くよう実現在位置から弾道を計算！
    const sol = computeBallisticVelocity(
      launchFrom,
      targetPos,
      effectiveLift,
      PHYSICS_GRAVITY
    );

    this.jumpElapsedSec = 0;
    this.jumpExpectedDurationSec = sol.durationSec;
    this.jumpTargetPos = targetPos;

    if (this.physics) {
      this.physics.clearMarbleContactFlags(0);
      this.physics.setMarbleLinearDamping(0, 0.0);
      this.physics.applyMarbleVelocityWithRoll(0, sol.vel);

      // 3こモードの仲間ビー玉もわずかに時間差で一緒に物理ジャンプ！
      this.extraJumpPending = [];
      const total = this.physics.getMarbleCount();
      for (let i = 1; i < total; i++) {
        this.extraJumpPending.push({ index: i, delaySec: i * 0.14 });
      }
    }
  }

  private processExtraMarblePendingJumps(dt: number): void {
    if (!this.physics || this.extraJumpPending.length === 0) return;
    const remaining: Array<{ index: number; delaySec: number }> = [];
    for (const item of this.extraJumpPending) {
      item.delaySec -= dt;
      if (item.delaySec <= 0) {
        const idx = item.index;
        const m = this.physics.getMarbleState(idx);
        // 発射地点から大きく離れすぎている場合は発射口へ寄せてから本物の放物線発射
        const distFromLaunch = dist3(m.pos, this.jumpTargetPos);
        const curSeg = this.course.segments[this.segIndex];
        const launchOrigin: Vec3 =
          curSeg && curSeg.kind === 'jump' ? curSeg.from : this.marblePos;
        if (dist3(m.pos, launchOrigin) > 2.8 || distFromLaunch > 12) {
          const zShift = idx === 1 ? -0.18 : 0.18;
          this.physics.setMarbleBodyPose(idx, [
            launchOrigin[0],
            launchOrigin[1] + 0.08,
            launchOrigin[2] + zShift,
          ]);
        }
        const curM = this.physics.getMarbleState(idx);
        const offsetTarget: MutableVec3 = [
          this.jumpTargetPos[0] + (idx === 1 ? -0.12 : 0.12),
          this.jumpTargetPos[1] + 0.06,
          this.jumpTargetPos[2] + (idx === 1 ? -0.14 : 0.14),
        ];
        const lift =
          curSeg && curSeg.kind === 'jump'
            ? curSeg.jumpLift * this.curSegJumpLiftScale + (idx === 1 ? 0.1 : 0.18)
            : 1.4;
        const sol = computeBallisticVelocity(
          curM.pos,
          offsetTarget,
          lift,
          PHYSICS_GRAVITY
        );
        this.physics.setMarbleLinearDamping(idx, 0.0);
        this.physics.applyMarbleVelocityWithRoll(idx, sol.vel);
      } else {
        remaining.push(item);
      }
    }
    this.extraJumpPending = remaining;
  }

  private startPhysicalFerry(seg: Extract<CourseDef['segments'][number], { kind: 'ferry' }>): void {
    this.ferryElapsedSec = 0;
    this.ferryDurationSec = seg.durationSec;
    const p0 = evaluateSegment(seg, 0);
    if (this.physics) {
      this.physics.setFerryState(true, p0, false, true);
      // ビー玉をアヒルの背中トレイの中へ物理ドロップして乗船
      const total = this.physics.getMarbleCount();
      for (let i = 0; i < total; i++) {
        const ox = i === 0 ? 0 : i === 1 ? -0.26 : 0.24;
        const oz = i === 0 ? 0 : i === 1 ? -0.22 : 0.22;
        this.physics.setMarbleBodyPose(
          i,
          [p0[0] + ox, p0[1] + 0.06 + i * 0.04, p0[2] + oz],
          [0.2, 0, 0]
        );
      }
    }
  }

  private startPhysicalWaterwheel(
    seg: Extract<CourseDef['segments'][number], { kind: 'arcXY' }>
  ): void {
    this.wheelElapsedSec = 0;
    this.wheelDurationSec = getSegmentLength(seg) / Math.max(seg.speed, 0.5);
    const p0 = evaluateSegment(seg, 0);
    if (this.physics) {
      this.physics.setWheelState(true, p0, false, true);
      const total = this.physics.getMarbleCount();
      for (let i = 0; i < total; i++) {
        const ox = i === 0 ? 0 : i === 1 ? -0.2 : 0.2;
        const oz = i === 0 ? 0 : i === 1 ? -0.22 : 0.22;
        this.physics.setMarbleBodyPose(
          i,
          [p0[0] + ox, p0[1] + 0.06 + i * 0.04, p0[2] + oz],
          [0, 0, 0]
        );
      }
    }
  }

  private guideExtraMarblesOnTrack(dt: number, leadTargetSpeed: number): void {
    if (!this.physics) return;
    const total = this.physics.getMarbleCount();
    if (total <= 1) return;
    const seg = this.course.segments[this.segIndex];
    if (!seg || (seg.kind !== 'line' && seg.kind !== 'arcXZ')) return;

    for (let i = 1; i < total; i++) {
      const m = this.physics.getMarbleState(i);
      // 仲間がコース外落下または主役から離れすぎた場合は主役の少し後ろ上空へ安全合流
      if (m.pos[1] < OUT_OF_BOUNDS_Y || dist3(m.pos, this.marblePos) > 7.5) {
        const backT = clamp(this.segT - 0.08 * i, 0.02, 0.92);
        const f = computeSegmentFrame(seg, backT);
        const side = i === 1 ? -0.22 : 0.22;
        this.physics.setMarbleLinearDamping(i, 0.04);
        this.physics.setMarbleBodyPose(
          i,
          [
            f.pos[0] + f.right[0] * side,
            f.pos[1] + 0.3,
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

  private repositionExtraMarblesNear(
    frame: ReturnType<typeof computeSegmentFrame>,
    initSpeed: number,
    dropHeight: number
  ): void {
    if (!this.physics) return;
    const total = this.physics.getMarbleCount();
    for (let i = 1; i < total; i++) {
      const side = i === 1 ? -0.3 : 0.3;
      const back = i === 1 ? -0.24 : 0.16;
      this.physics.setMarbleLinearDamping(i, 0.04);
      this.physics.setMarbleBodyPose(
        i,
        [
          frame.pos[0] + frame.right[0] * side + frame.tangent[0] * back,
          frame.pos[1] + dropHeight + 0.16 * i,
          frame.pos[2] + frame.right[2] * side + frame.tangent[2] * back,
        ],
        [
          frame.tangent[0] * initSpeed * 0.92,
          -0.2,
          frame.tangent[2] * initSpeed * 0.92,
        ]
      );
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
    if (this.marbleSpeed < STUCK_SPEED_THRESHOLD) {
      this.stuckElapsedSec += dt;
    } else {
      this.stuckElapsedSec = 0;
    }

    if (!outOfBounds && this.stuckElapsedSec < STUCK_RECOVERY_SEC) {
      return false;
    }

    this.stuckRecoveryCount += 1;
    this.stuckElapsedSec = 0;

    // ギミック付きセグメントならそのチェックポイントへ、それ以外は現在セグメントの安全位置へ復帰
    const gimmick = this.getGimmickForSegment(this.segIndex);
    if (gimmick && !this.gimmickSucceededIds.has(gimmick.id)) {
      this.respawnAtCheckpoint(gimmick);
      return true;
    }

    if (this.physics) {
      const safeT = clamp(this.segT, 0.05, 0.88);
      const frame = computeSegmentFrame(seg, safeT);
      const speed =
        seg.kind === 'line' || seg.kind === 'arcXZ' ? seg.speed : 1.8;
      this.physics.setMarbleLinearDamping(0, 0.04);
      this.physics.setMarbleBodyPose(
        0,
        [frame.pos[0], frame.pos[1] + 0.3, frame.pos[2]],
        [frame.tangent[0] * speed, -0.2, frame.tangent[2] * speed]
      );
      this.syncFromPhysics();
    }
    return true;
  }

  private stepGoalDelay(dt: number): void {
    this.phaseTimer += dt;
    // ゴール待ち中も物理を回し続けて空き缶内でビー玉が自然に転がり収まる（3こモードの仲間も飛び込む！）
    this.processExtraMarblePendingJumps(dt);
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
        !this.config.starRequiresPerfect &&
        this.segIndex === star.segIndex &&
        this.segT >= star.segT;
      if (byDist || bySegPass) {
        this.collectedStars[i] = true;
        this.pushEvent({ type: 'star_collected', star, starIndex: i });
      }
    }
  }

  private saveCheckpointSnapshot(gimmickId: string): void {
    this.checkpointSnapshots[gimmickId] = {
      replayLength: this.replayFrames.length,
      cleanRunTimeSec: this.cleanRunTimeSec,
      collectedStars: [...this.collectedStars],
      gimmickAnim: { ...this.gimmickAnimProgress },
    };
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
   * めせんリプレイ開始（直近の成功通し物理フレーム列を先頭から再生）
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

  /**
   * 検証・テスト用: 指定ギミックの判定位置へ物理剛体ごとシークする
   */
  public seekToGimmick(gimmickIndex: number, windowRatio = 0.2): boolean {
    const g = this.course.gimmicks[gimmickIndex];
    if (!g) return false;
    this.phase = 'running';
    this.phaseTimer = 0;
    this.segIndex = g.segIndex;
    this.segT = clamp(
      lerp(g.triggerStartT, g.triggerEndT, clamp(windowRatio, -0.3, 0.99)),
      0,
      0.99
    );
    this.gimmickSucceededIds.delete(g.id);
    this.activeGimmickEnteredId = this.segT >= g.triggerStartT ? g.id : null;
    this.gimmickDecelElapsed = 0;
    this.perfectBoostActive = false;
    this.earlyRechargeRemainingSec = 0;
    this.earlyTapStreak = 0;
    this.lastEarlyTapElapsedSec = null;
    this.stuckElapsedSec = 0;

    // 途中の可動ギミック（バターナイフ橋）があれば状態整合
    if (this.course.id === 'breakfast' && gimmickIndex >= 1) {
      this.physics?.setBridgeEnabled(true);
    }

    const seg = this.course.segments[this.segIndex];
    const frame = computeSegmentFrame(seg, this.segT);
    const scale = this.config.courseApproachScale[this.course.id] ?? 1.0;
    const speed = g.approachSpeed * scale;

    if (this.physics) {
      this.physics.setMarbleLinearDamping(0, 0.04);
      this.physics.setMarbleBodyPose(
        0,
        [frame.pos[0], frame.pos[1] + 0.02, frame.pos[2]],
        [frame.tangent[0] * speed, frame.tangent[1] * speed, frame.tangent[2] * speed]
      );
      this.physics.applyMarbleVelocityWithRoll(0, [
        frame.tangent[0] * speed,
        frame.tangent[1] * speed,
        frame.tangent[2] * speed,
      ]);
      this.repositionExtraMarblesNear(frame, speed, 0.1);
      this.syncFromPhysics();
    } else {
      this.marblePos = [...frame.pos];
      this.marbleTangent = [...frame.tangent];
    }

    return true;
  }
}
