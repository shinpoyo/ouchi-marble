import { cloneBalanceConfig, DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import type {
  ActiveGimmickInfo,
  BalanceConfig,
  CameraLogEntry,
  CameraMode,
  CourseDef,
  CourseId,
  FailureEvent,
  FailReason,
  GamePhase,
  GimmickDef,
  JudgmentEvent,
  MutableVec3,
  ReplayFrame,
  RunMetrics,
  StarDef,
  SurfaceType,
} from '../types';
import { UI_STRINGS } from '../ui/strings';
import { getCourse } from './courses';
import {
  clamp,
  computeCheckpointRunupSec,
  computeCourseProgressRatio,
  dist3,
  evaluateMissArc,
  evaluateSegment,
  evaluateSegmentTangent,
  getSegmentLength,
  lerp,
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
  | { type: 'goal_reached'; pos: MutableVec3 }
  | { type: 'goal_screen_ready'; metrics: RunMetrics }
  | { type: 'replay_finished' };

const REPLAY_INTERVAL = 1 / 30;
const MAX_REPLAY_FRAMES = 2700; // 90s @ 30Hz

interface CheckpointSnapshot {
  replayLength: number;
  cleanRunTimeSec: number;
  collectedStars: boolean[];
  gimmickAnim: Record<string, number>;
}

export class MarbleSimulation {
  public course: CourseDef;
  public config: BalanceConfig;
  public phase: GamePhase = 'idle';
  public segIndex = 0;
  public segT = 0;
  public marblePos: MutableVec3 = [0, 0, 0];
  public marbleTangent: MutableVec3 = [1, 0, 0];
  public currentSurface: SurfaceType = 'wood';
  public currentSpeed = 0;
  public lastStepDist = 0;
  public cameraMode: CameraMode = 'third';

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

  // 成功後のアプローチ抜け用
  private exitStartT = 0;
  private exitDurationSec = 0.12;
  private exitElapsedSec = 0;

  // 失敗放物線用
  private missGimmick: GimmickDef | null = null;
  private missStartPos: MutableVec3 = [0, 0, 0];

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
  public replayPlayTime = 0;
  public replayDuration = 0;
  private checkpointSnapshots: Record<string, CheckpointSnapshot> = {};

  // イベントキュー
  private pendingEvents: SimEvent[] = [];

  constructor(
    courseId: CourseId = 'desk',
    config: BalanceConfig = DEFAULT_BALANCE_CONFIG
  ) {
    this.config = cloneBalanceConfig(config);
    this.course = getCourse(courseId);
    this.resetInternal(courseId, 'idle');
  }

  public setConfig(config: BalanceConfig): void {
    this.config = cloneBalanceConfig(config);
  }

  public startCourse(courseId: CourseId, cameraMode?: CameraMode): void {
    if (cameraMode) {
      this.cameraMode = cameraMode;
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

    this.exitStartT = 0;
    this.exitDurationSec = 0.12;
    this.exitElapsedSec = 0;
    this.missGimmick = null;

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
    this.replayPlayTime = 0;
    this.replayDuration = 0;
    this.checkpointSnapshots = {};
    this.pendingEvents = [];

    this.syncPoseFromSegment();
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
      (this.segT - g.triggerStartT) / Math.max(g.triggerEndT - g.triggerStartT, 1e-4),
      0,
      1
    );
    const [perfectStartRatio, perfectEndRatio] = this.getPerfectZoneForGimmick(g.id);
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
        windowProgress >= perfectStartRatio && windowProgress <= perfectEndRatio,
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
    const isGoal = this.phase === 'goal' || this.phase === 'goal_delay' || this.phase === 'replay';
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
      Math.max(0, this.earlyTapStreak - 1) * this.config.earlyTapStreakPenaltySec;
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

      // 次セグメントの速度・ジャンプ補正設定
      this.nextSegTimeScale = isPerfect ? this.config.perfectNextSegTimeScale : 1.0;
      this.perfectBoostActive =
        isPerfect && this.config.perfectBoostMultiplier > 1.0;
      this.nextSegJumpLiftScale =
        this.config.starRequiresPerfect && !isPerfect
          ? this.config.niceLowJumpLiftScale
          : 1.0;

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

      // 残りアプローチ距離の抜け方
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
            ? Math.max(exitDur, 0.02)
            : Math.max(0.04, Math.min(exitDur, naturalRemainSec));
        this.phase = 'gimmick_exit';
        this.exitStartT = this.segT;
        this.exitDurationSec = clampedDur;
        this.exitElapsedSec = 0;
      }
      // exitDur === null の場合は running のままアプローチ速度で segT=1.0 まで進み次セグメントへ接続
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
   * 固定ステップ更新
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
      this.earlyRechargeRemainingSec = Math.max(0, this.earlyRechargeRemainingSec - dt);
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
    this.currentSpeed = dt > 0 ? this.lastStepDist / dt : 0;
  }

  private updateGimmickAnimations(dt: number): void {
    for (const id of [...this.gimmickAnimActive]) {
      const g = this.course.gimmicks.find((item) => item.id === id);
      if (!g) {
        this.gimmickAnimActive.delete(id);
        continue;
      }
      const next = (this.gimmickAnimProgress[id] ?? 0) + dt / Math.max(g.animDurationSec, 0.1);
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
    const basePos = evaluateSegment(startSeg, 0);
    // 0.00〜0.35s の間にスタート台で1回弾む (Y +0.45 -> 0.00)
    const bounceT = clamp(this.phaseTimer / 0.35, 0, 1);
    const bounceY = Math.sin(bounceT * Math.PI) * 0.45;
    this.marblePos = [basePos[0], basePos[1] + bounceY, basePos[2]];
    this.marbleTangent = evaluateSegmentTangent(startSeg, 0);
    this.currentSurface = startSeg.surface;

    if (this.phaseTimer >= this.config.startIntroSec) {
      this.phase = 'running';
      this.phaseTimer = 0;
      this.marblePos = [...basePos];
      this.recordReplayFrame(true);
      this.pushEvent({ type: 'run_start', courseId: this.course.id });
    }
  }

  private stepCpBreath(dt: number): void {
    this.phaseTimer += dt;
    const seg = this.course.segments[this.segIndex];
    const basePos = evaluateSegment(seg, this.segT);
    const dur = Math.max(this.config.shortRunupBreathSec, 0.05);
    const bounceT = clamp(this.phaseTimer / dur, 0, 1);
    const bounceY = Math.sin(bounceT * Math.PI) * 0.25;
    this.marblePos = [basePos[0], basePos[1] + bounceY, basePos[2]];
    this.marbleTangent = evaluateSegmentTangent(seg, this.segT);
    this.currentSurface = seg.surface;

    if (this.phaseTimer >= dur) {
      this.phase = 'running';
      this.phaseTimer = 0;
      this.marblePos = [...basePos];
    }
  }

  private stepRunning(dt: number): void {
    this.cleanRunTimeSec += dt;
    const seg = this.course.segments[this.segIndex];
    const gimmick = this.getGimmickForSegment(this.segIndex);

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

    // セグメント前進
    const boostScale = this.perfectBoostActive
      ? Math.max(this.config.perfectBoostMultiplier, 0.1)
      : 1.0;
    let dtProgress = 0;
    if (seg.kind === 'jump' || seg.kind === 'ferry') {
      const effectiveDuration = Math.max(
        (seg.durationSec * this.curSegTimeScale) / boostScale,
        0.05
      );
      dtProgress = dt / effectiveDuration;
    } else {
      const segLen = Math.max(getSegmentLength(seg), 0.01);
      let speed = (seg.speed * boostScale) / Math.max(this.curSegTimeScale, 0.1);
      if (
        gimmick &&
        this.segT >= gimmick.triggerStartT &&
        (!this.gimmickSucceededIds.has(gimmick.id) ||
          this.config.niceExitDurationSec === null)
      ) {
        this.gimmickDecelElapsed += dt;
        const scale = this.config.courseApproachScale[this.course.id] ?? 1.0;
        const targetSpeed = gimmick.approachSpeed * scale;
        const decelRatio =
          this.config.decelDurationSec > 0
            ? clamp(this.gimmickDecelElapsed / this.config.decelDurationSec, 0, 1)
            : 1;
        speed = lerp(seg.speed, targetSpeed, decelRatio);
      }
      dtProgress = (speed * dt) / segLen;
    }

    this.segT += dtProgress;

    // 連動ギミック（アヒルボート・シャワー水車）のアニメを次セグメント進行と完全同期
    const prevGimmick = this.course.gimmicks.find(
      (g) => g.syncNextSeg && g.segIndex + 1 === this.segIndex
    );
    if (prevGimmick) {
      this.gimmickAnimProgress[prevGimmick.id] = clamp(this.segT, 0, 1);
    }

    if (this.segT >= 1.0) {
      // 未成功ギミックを通過 → やさしいリトライへ
      if (gimmick && !this.gimmickSucceededIds.has(gimmick.id)) {
        this.triggerMiss(gimmick);
        return;
      }
      this.advanceToNextSegment();
      return;
    }

    this.syncPoseFromSegment();
    this.checkStars();
    this.recordReplayFrame(false, dt);
  }

  private stepGimmickExit(dt: number): void {
    this.cleanRunTimeSec += dt;
    this.exitElapsedSec += dt;
    const ratio = clamp(this.exitElapsedSec / this.exitDurationSec, 0, 1);
    this.segT = lerp(this.exitStartT, 1.0, ratio);
    this.syncPoseFromSegment();
    this.checkStars();
    this.recordReplayFrame(false, dt);

    if (ratio >= 1.0) {
      this.phase = 'running';
      this.advanceToNextSegment();
    }
  }

  private triggerMiss(gimmick: GimmickDef): void {
    this.segT = 1.0;
    this.syncPoseFromSegment();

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
    this.missStartPos = [...this.marblePos];
    this.activeGimmickEnteredId = null;
    this.perfectBoostActive = false;
    this.rechargeBlockedDuringWindow = false;
    this.currentSurface = 'air';

    this.pushEvent({
      type: 'gimmick_miss',
      gimmick,
      reason,
      pos: [...this.marblePos],
    });
  }

  private stepMissArc(dt: number): void {
    if (!this.missGimmick) return;
    this.phaseTimer += dt;
    const dur = Math.max(this.config.retryLandingDurationSec, 0.05);
    const t = clamp(this.phaseTimer / dur, 0, 1);
    const prevPos: MutableVec3 = [...this.marblePos];
    this.marblePos = evaluateMissArc(
      this.missStartPos,
      this.missGimmick.missTarget,
      this.missGimmick.missLift,
      t
    );
    const dx = this.marblePos[0] - prevPos[0];
    const dy = this.marblePos[1] - prevPos[1];
    const dz = this.marblePos[2] - prevPos[2];
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-5) {
      this.marbleTangent = [dx / len, dy / len, dz / len];
    }

    if (t >= 1.0) {
      this.phase = 'retry_wait';
      this.phaseTimer = 0;
      this.currentSurface = this.missGimmick.retryKind === 'bath' ? 'water' : 'paper';
      this.pushEvent({
        type: 'miss_landed',
        gimmick: this.missGimmick,
        pos: [...this.marblePos],
      });
    }
  }

  private stepRetryWait(dt: number): void {
    if (!this.missGimmick) return;
    this.phaseTimer += dt;
    // 軟着陸バウンドの余韻
    const bounce =
      this.phaseTimer < 0.18
        ? Math.sin((this.phaseTimer / 0.18) * Math.PI) * 0.14
        : 0;
    const target = this.missGimmick.missTarget;
    this.marblePos = [target[0], target[1] + bounce, target[2]];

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

    // リプレイ配列とクリーンタイムを直前チェックポイントへ巻き戻す（失敗カット）
    const snap = this.checkpointSnapshots[gimmick.id];
    if (snap) {
      this.replayFrames.length = snap.replayLength;
      this.cleanRunTimeSec = snap.cleanRunTimeSec;
      this.collectedStars = [...snap.collectedStars];
      this.gimmickAnimProgress = { ...snap.gimmickAnim };
    }

    this.syncPoseFromSegment();

    const runupSec = computeCheckpointRunupSec(this.course, gimmick);
    if (
      this.config.shortRunupBreathSec > 0 &&
      runupSec < this.config.shortRunupThresholdSec
    ) {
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
      // ゴール到達！
      this.segT = 1.0;
      this.syncPoseFromSegment();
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
    this.syncPoseFromSegment();
    this.checkStars();
    this.recordReplayFrame(false, 0);
  }

  private stepGoalDelay(dt: number): void {
    this.phaseTimer += dt;
    if (this.phaseTimer >= this.config.goalDelaySec) {
      this.phase = 'goal';
      this.phaseTimer = 0;
      this.pushEvent({ type: 'goal_screen_ready', metrics: this.getMetrics() });
    }
  }

  private syncPoseFromSegment(): void {
    const seg = this.course.segments[this.segIndex];
    const liftScale = seg.kind === 'jump' ? this.curSegJumpLiftScale : 1.0;
    this.marblePos = evaluateSegment(seg, this.segT, liftScale);
    this.marbleTangent = evaluateSegmentTangent(seg, this.segT, liftScale);
    this.currentSurface = seg.surface;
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
    this.replayFrames.push({
      timeSec: this.cleanRunTimeSec,
      pos: [...this.marblePos],
      tangent: [...this.marbleTangent],
      segIndex: this.segIndex,
      segT: this.segT,
      surface: this.currentSurface,
      progressRatio: computeCourseProgressRatio(this.course, this.segIndex, this.segT),
      gimmickAnim: { ...this.gimmickAnimProgress },
      collectedStars: [...this.collectedStars],
    });
  }

  /**
   * めせんリプレイ開始（直近の成功通しフレーム列を先頭から再生）
   */
  public startReplay(): boolean {
    if (this.replayFrames.length < 2) return false;
    this.phase = 'replay';
    this.replayPlayTime = 0;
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
      this.phase = 'goal';
      this.pushEvent({ type: 'replay_finished' });
      return;
    }
    this.applyReplayAt(this.replayPlayTime);
    this.lastStepDist = dist3(prevPos, this.marblePos);
    this.currentSpeed = dt > 0 ? this.lastStepDist / dt : 0;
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
    const a = frames[lo];
    const b = frames[hi];
    const span = Math.max(b.timeSec - a.timeSec, 1e-5);
    const alpha = clamp((timeSec - a.timeSec) / span, 0, 1);

    this.marblePos = [
      lerp(a.pos[0], b.pos[0], alpha),
      lerp(a.pos[1], b.pos[1], alpha),
      lerp(a.pos[2], b.pos[2], alpha),
    ];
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
  }

  private copyReplayFrame(f: ReplayFrame): void {
    this.marblePos = [...f.pos];
    this.marbleTangent = [...f.tangent];
    this.segIndex = f.segIndex;
    this.segT = f.segT;
    this.currentSurface = f.surface;
    this.collectedStars = [...f.collectedStars];
    this.gimmickAnimProgress = { ...f.gimmickAnim };
  }

  /**
   * 検証・テスト用: 指定ギミックの判定位置へシークする
   */
  public seekToGimmick(gimmickIndex: number, windowRatio = 0.2): boolean {
    const g = this.course.gimmicks[gimmickIndex];
    if (!g) return false;
    this.phase = 'running';
    this.phaseTimer = 0;
    this.segIndex = g.segIndex;
    this.segT = lerp(g.triggerStartT, g.triggerEndT, clamp(windowRatio, -0.3, 0.99));
    this.segT = clamp(this.segT, 0, 0.99);
    this.gimmickSucceededIds.delete(g.id);
    this.activeGimmickEnteredId = this.segT >= g.triggerStartT ? g.id : null;
    this.perfectBoostActive = false;
    this.earlyRechargeRemainingSec = 0;
    this.earlyTapStreak = 0;
    this.lastEarlyTapElapsedSec = null;
    this.syncPoseFromSegment();
    return true;
  }
}
