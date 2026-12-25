import type { Cue } from './core/rig';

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

export type SegmentKind = 'line' | 'arcXZ' | 'drop';

export interface BaseSegmentDef {
  id: string;
  kind: SegmentKind;
  surface: SurfaceType;
  label: string;
  visualStyle: string;
  /** No lane here: a moving part carries the marble across. */
  gap?: boolean;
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

export interface DropSegmentDef extends BaseSegmentDef {
  kind: 'drop';
  from: Vec3;
  to: Vec3;
}

export type SegmentDef =
  | LineSegmentDef
  | ArcXZSegmentDef
  | DropSegmentDef;

export type Machine =
  | 'domino' | 'gears' | 'bucket' | 'chimes' | 'flags' | 'toast' | 'fountains'
  | 'knife' | 'ferry' | 'lift'
  | 'pendulum' | 'seesaw' | 'balltrack' | 'jackbox';

export interface GimmickDef {
  id: string;
  name: string;
  segIndex: number;
  triggerT: number;
  machine: Machine;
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
  | 'goal';

export type CollisionSurfaceKind =
  | SurfaceType
  | 'can'
  | 'bumper'
  | 'marble'
  | 'part'
  | Cue;

export interface CollisionImpactEvent {
  surface: CollisionSurfaceKind;
  impactSpeed: number;
  pos: MutableVec3;
  /** Pitch of a tone bar, counted from the lowest. */
  note?: number;
}

export interface MarblePose {
  pos: MutableVec3;
  quat: MutableVec4;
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
