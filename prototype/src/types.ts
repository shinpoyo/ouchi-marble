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

export type SegmentKind = 'line' | 'arcXZ' | 'arcXY' | 'drop' | 'ferry';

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

export interface DropSegmentDef extends BaseSegmentDef {
  kind: 'drop';
  from: Vec3;
  to: Vec3;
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
  | DropSegmentDef
  | FerrySegmentDef;

export type Machine = 'domino' | 'gears' | 'bucket' | 'chimes' | 'flags' | 'toast' | 'fountains';
export type GimmickSoundKind = 'bridge' | 'water' | 'duck';

export interface GimmickDef {
  id: string;
  name: string;
  segIndex: number;
  triggerT: number;
  machine?: Machine;
  animDurationSec: number;
  soundKind?: GimmickSoundKind;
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
  upperCount: number;
  highlight: string;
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
  | 'goal_delay'
  | 'goal'
  | 'replay';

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

export interface RunMetrics {
  courseId: CourseId;
  starsCollected: number;
  totalStars: number;
  elapsedSec: number;
  cleanRunTimeSec: number;
  cameraSwitchCount: number;
  cameraLog: CameraLogEntry[];
  replayFrameCount: number;
}

export interface CameraProfile {
  fov: number;
  near: number;
  far: number;
  posLambda: number;
  lookLambda: number;
}

export interface BalanceConfig {
  marbleRadius: number;
  trackWidth: number;
  fixedDt: number;
  startIntroSec: number;
  goalDelaySec: number;
  starCollectRadius: number;
  camera: {
    smoothDurationSec: number;
    firstPersonHideRadius: number;
    first: CameraProfile;
    third: CameraProfile;
    side: CameraProfile;
    overview: CameraProfile;
  };
}
