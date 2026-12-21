export type Vec3 = readonly [number, number, number];
export type MutableVec3 = [number, number, number];
export type MutableVec4 = [number, number, number, number];

export type MarbleCount = 1 | 3;

export type CourseId = 'desk' | 'breakfast' | 'bath';

export type ScreenId = 'title' | 'play' | 'goal' | 'replay';

export type CameraMode = 'first' | 'third' | 'side' | 'overview';

export type SurfaceType =
  | 'wood'
  | 'paper'
  | 'ceramic'
  | 'metal'
  | 'soap'
  | 'water'
  | 'air';

export type SegmentKind = 'line' | 'arcXZ' | 'arcXY' | 'jump' | 'ferry';

export interface BaseSegmentDef {
  id: string;
  kind: SegmentKind;
  surface: SurfaceType;
  label: string;
  visualStyle: string;
}

export interface LineSegmentDef extends BaseSegmentDef {
  kind: 'line';
  from: Vec3;
  to: Vec3;
  speed: number;
}

export interface ArcXZSegmentDef extends BaseSegmentDef {
  kind: 'arcXZ';
  center: readonly [number, number]; // [cx, cz]
  radius: number;
  yStart: number;
  yEnd: number;
  angleStartDeg: number;
  angleEndDeg: number;
  speed: number;
}

export interface ArcXYSegmentDef extends BaseSegmentDef {
  kind: 'arcXY';
  center: readonly [number, number]; // [cx, cy]
  z: number;
  radius: number;
  angleStartDeg: number;
  angleEndDeg: number;
  speed: number;
}

export interface JumpSegmentDef extends BaseSegmentDef {
  kind: 'jump';
  from: Vec3;
  to: Vec3;
  durationSec: number;
  jumpLift: number;
}

export interface FerrySegmentDef extends BaseSegmentDef {
  kind: 'ferry';
  from: Vec3;
  to: Vec3;
  durationSec: number;
  bobAmp: number;
  bobFreq: number;
}

export type SegmentDef =
  | LineSegmentDef
  | ArcXZSegmentDef
  | ArcXYSegmentDef
  | JumpSegmentDef
  | FerrySegmentDef;

export type GimmickSoundKind = 'spring' | 'bounce' | 'water' | 'duck';

export interface GimmickDef {
  id: string;
  name: string;
  segIndex: number;
  triggerStartT: number;
  triggerEndT: number;
  approachSpeed: number;
  checkpointSegIndex: number;
  checkpointT: number;
  missTarget: Vec3;
  missLift: number;
  missCatcherLabel: string;
  animDurationSec: number;
  soundKind: GimmickSoundKind;
  /** 失敗メッセージ種別 */
  retryKind: 'default' | 'bath';
  /** 連動する次セグメントがあるか（アヒルボートや水車など） */
  syncNextSeg?: boolean;
}

export interface StarDef {
  id: string;
  pos: Vec3;
  segIndex: number;
  segT: number;
}

export type BumperStyle =
  | 'pushpin_red'
  | 'pushpin_blue'
  | 'pushpin_yellow'
  | 'sugar_cube'
  | 'foam_bubble';

export interface BumperDef {
  id: string;
  segIndex: number;
  segT: number;
  /** 進行方向右向きを正としたトラック中心からのオフセット */
  lateralOffset: number;
  radius: number;
  height: number;
  style: BumperStyle;
}

export interface CourseDef {
  id: CourseId;
  name: string;
  accentColor: string;
  cardBg: string;
  iconKind: CourseId;
  goalCanPos: Vec3;
  segments: readonly SegmentDef[];
  gimmicks: readonly GimmickDef[];
  stars: readonly StarDef[];
  bumpers: readonly BumperDef[];
}

export type GamePhase =
  | 'idle'
  | 'intro'
  | 'running'
  | 'gimmick_exit'
  | 'miss_arc'
  | 'retry_wait'
  | 'cp_breath'
  | 'goal_delay'
  | 'goal'
  | 'replay';

export type JudgmentType = 'perfect' | 'nice' | 'early' | 'recharge_blocked';

export type FailReason = 'missed_window' | 'recharge_locked_miss';

export interface JudgmentEvent {
  type: JudgmentType;
  gimmickId: string | null;
  gimmickName: string | null;
  label: string;
  timeSec: number;
  windowProgress: number | null;
}

export interface FailureEvent {
  gimmickId: string;
  gimmickName: string;
  segIndex: number;
  timeSec: number;
  reason: FailReason;
  reasonLabel: string;
  catcherLabel: string;
}

export interface CameraLogEntry {
  mode: CameraMode;
  timeSec: number;
  phase: GamePhase;
}

export type CollisionSurfaceKind =
  | SurfaceType
  | 'can'
  | 'bumper'
  | 'marble'
  | 'catcher';

export interface CollisionImpactEvent {
  surface: CollisionSurfaceKind;
  impactSpeed: number;
  pos: MutableVec3;
}

export interface ExtraMarblePose {
  pos: MutableVec3;
  quat: MutableVec4;
}

export interface ReplayFrame {
  timeSec: number;
  pos: MutableVec3;
  quat: MutableVec4;
  tangent: MutableVec3;
  segIndex: number;
  segT: number;
  surface: SurfaceType;
  progressRatio: number;
  gimmickAnim: Record<string, number>;
  collectedStars: boolean[];
  extraMarbles?: ExtraMarblePose[];
  collisions?: CollisionImpactEvent[];
}

export interface CourseSaveRecord {
  cleared: boolean;
  bestStars: 0 | 1 | 2 | 3;
  bestPerfect: 0 | 1 | 2 | 3;
  bestTimeSec: number | null;
  bestScore: number;
}

export interface SaveData {
  courses: Record<CourseId, CourseSaveRecord>;
  defaultCamera: CameraMode;
  smoothCamera: boolean;
  muted: boolean;
  marbleCount: MarbleCount;
}

export interface ActiveGimmickInfo {
  id: string;
  name: string;
  segIndex: number;
  /** 0.0 (判定開始) ~ 1.0 (判定終了) */
  windowProgress: number;
  /** このギミックのぴったんこ開始位置 (windowProgress 比) */
  perfectStartRatio: number;
  /** このギミックのぴったんこ終了位置 (windowProgress 比) */
  perfectEndRatio: number;
  isPerfectZone: boolean;
  triggerPos: MutableVec3;
}

export interface RunMetrics {
  courseId: CourseId;
  score: number;
  starsCollected: number;
  totalStars: number;
  perfectCount: number;
  niceCount: number;
  earlyTapCount: number;
  rechargeBlockedCount: number;
  failCount: number;
  failures: FailureEvent[];
  elapsedSec: number;
  cleanRunTimeSec: number;
  cameraSwitchCount: number;
  cameraLog: CameraLogEntry[];
  replayFrameCount: number;
}

export type BalancePresetName = 'spec-baseline' | 'proposal-balanced';

export interface CameraProfile {
  fov: number;
  near: number;
  far: number;
  posLambda: number;
  lookLambda: number;
}

export interface BalanceConfig {
  presetName: BalancePresetName | 'custom';
  marbleRadius: number;
  trackWidth: number;
  fixedDt: number;
  startIntroSec: number;
  decelDurationSec: number;
  perfectThresholdRatio: number;
  /** ギミック別のぴったんこ帯 [startRatio, endRatio]。未指定時は [perfectThresholdRatio, 1.0] */
  gimmickPerfectZones: Partial<Record<string, readonly [number, number]>>;
  niceExitDurationSec: number | null;
  perfectExitDurationSec: number;
  perfectNextSegTimeScale: number;
  /** ぴったんこ成功後〜次ギミック突入前までの速度ブースト倍率 (1.0 = 無効) */
  perfectBoostMultiplier: number;
  earlyTapRechargeSec: number;
  /** 連続早押し1回ごとに上乗せするリチャージ秒数 */
  earlyTapStreakPenaltySec: number;
  /** 連続早押しリチャージの上限秒数 */
  earlyTapMaxRechargeSec: number;
  /** 前回早押しからこの秒数以内の再早押しを連続早押しとみなす */
  earlyTapStreakWindowSec: number;
  earlyTapExtendOnSpam: boolean;
  earlyBannerDurationSec: number;
  retryLandingDurationSec: number;
  retryWaitAfterLandSec: number;
  shortRunupThresholdSec: number;
  shortRunupBreathSec: number;
  goalDelaySec: number;
  starCollectRadius: number;
  starRequiresPerfect: boolean;
  niceLowJumpLiftScale: number;
  courseApproachScale: Record<CourseId, number>;
  scoring: {
    starPoints: number;
    perfectPoints: number;
    nicePoints: number;
    goalBonus: number;
    noMissBonus: number;
  };
  camera: {
    smoothDurationSec: number;
    firstPersonHideRadius: number;
    first: CameraProfile;
    third: CameraProfile;
    side: CameraProfile;
    overview: CameraProfile;
  };
}
