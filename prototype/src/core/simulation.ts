import { cloneBalanceConfig, DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import type {
  BalanceConfig, CameraMode, CollisionImpactEvent, CourseDef, CourseId, GamePhase, GimmickDef,
  MarbleCount, MarblePose, MutableVec3, RunMetrics, StarDef, SurfaceType,
} from '../types';
import { getCourse } from './courses';
import { buildRigs } from './machines';
import { isRapierReady } from './physicsRuntime';
import { PhysicsCourseWorld } from './physicsWorld';
import { initialPoses, movingParts, type Rig } from './rig';
import {
  computeCourseProgressRatio, computeSegmentFrame, dist3, evaluateSegment, projectPointOntoSegment,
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

/** What the renderer needs from one moment of the run. */
export interface Snapshot {
  marbles: MarblePose[];
  /** Pose of every moving machine part, seven numbers each. */
  parts: Float32Array;
  /** How far the start gate has been lifted. */
  gate: number;
  segIndex: number;
  segT: number;
}

/** Where a marble is along the route, and how long it has not moved. */
interface Runner { index: number; t: number; idle: number; lost: number; home: number; }

const IN_CAN_SEC = 0.4;
/** A marble may wait at a gate, but not for this long. */
const HELP_AFTER_SEC = 9;

/** A run has no motor: the marbles roll from the start gate to the can by gravity alone. */
export class MarbleSimulation {
  public readonly physicsEngine = 'rapier3d' as const;
  public config: BalanceConfig;
  public course: CourseDef;
  public rigs: Rig[] = [];
  public phase: GamePhase = 'idle';
  /** The same run again: the solver is deterministic, so nothing has to be recorded. */
  public replaying = false;
  public cameraMode: CameraMode = 'third';

  public now!: Snapshot;
  public before!: Snapshot;
  public currentSurface: SurfaceType = 'air';
  public marbleSpeed = 0;
  public marbleAngularSpeed = 0;
  public marbleGrounded = false;
  public stuckRecoveryCount = 0;
  public collectedStars: boolean[] = [];
  public cameraSwitchCount = 0;
  public phaseTimer = 0;
  public elapsedSec = 0;
  public cleanRunTimeSec = 0;

  private physics: PhysicsCourseWorld | null = null;
  private runners: Runner[] = [];
  private triggered = new Set<string>();
  private lastHelp = 0;
  private finale: (Snapshot & { stars: boolean[]; seconds: number }) | null = null;
  private pendingEvents: SimEvent[] = [];

  constructor(
    courseId: CourseId = 'desk',
    config: BalanceConfig = DEFAULT_BALANCE_CONFIG,
    public marbleCount: MarbleCount = 1
  ) {
    this.config = cloneBalanceConfig(config);
    this.course = getCourse(courseId);
    this.reset(courseId);
  }

  public get marblePos() { return this.now.marbles[0].pos; }
  public get marbleQuat() { return this.now.marbles[0].quat; }
  public get segIndex() { return this.now.segIndex; }
  public get segT() { return this.now.segT; }
  public get collisionCount() { return this.physics?.collisionCount ?? 0; }
  public get marbleCollisionCount() { return this.physics?.marbleCollisionCount ?? 0; }
  /** Segment index of every marble, the lead first. */
  public get positions() { return this.runners.map(r => r.index + r.t); }

  public setMarbleCount(count: MarbleCount): void {
    this.marbleCount = count;
  }

  public dispose(): void {
    this.physics?.dispose();
    this.physics = null;
  }

  /** Marbles waiting at the start of a room, with every machine set. */
  public reset(courseId: CourseId): void {
    this.dispose();
    this.course = getCourse(courseId);
    this.rigs = buildRigs(this.course, this.marbleCount, this.config.marbleRadius);
    this.phase = 'idle';
    this.replaying = false;
    this.runners = Array.from({ length: this.marbleCount }, () => ({ index: 0, t: 0, idle: 0, lost: 0, home: 0 }));
    const start = computeSegmentFrame(this.course.segments[0], 0);
    this.now = {
      marbles: this.runners.map((_, i): MarblePose => ({
        pos: [0, 1, 2].map(k => start.pos[k] - start.tangent[k] * 0.51 * i) as MutableVec3,
        quat: [0, 0, 0, 1],
      })),
      parts: initialPoses(movingParts(this.rigs)),
      gate: 0, segIndex: 0, segT: 0,
    };
    this.before = this.now;
    this.currentSurface = 'air';
    this.marbleSpeed = this.marbleAngularSpeed = 0;
    this.marbleGrounded = false;
    this.stuckRecoveryCount = 0;
    this.collectedStars = this.course.stars.map(() => false);
    this.cameraSwitchCount = 0;
    this.phaseTimer = this.elapsedSec = this.cleanRunTimeSec = 0;
    this.triggered.clear();
    this.lastHelp = 0;
    this.pendingEvents = [];
  }

  public startCourse(courseId: CourseId, cameraMode?: CameraMode, marbleCount?: MarbleCount): void {
    if (cameraMode) this.cameraMode = cameraMode;
    if (marbleCount) this.marbleCount = marbleCount;
    this.finale = null;
    this.begin(courseId);
  }

  /** Run the finished course once more, exactly as before. */
  public startReplay(): boolean {
    if (!this.finale) return false;
    this.begin(this.course.id);
    this.replaying = true;
    return true;
  }

  public stopReplayToGoal(): void {
    if (!this.replaying || !this.finale) return;
    this.dispose();
    this.now = this.before = this.finale;
    this.collectedStars = [...this.finale.stars];
    this.cleanRunTimeSec = this.finale.seconds;
    this.marbleSpeed = 0;
    this.phase = 'goal';
    this.replaying = false;
  }

  private begin(courseId: CourseId): void {
    this.reset(courseId);
    if (!isRapierReady()) throw new Error('Call initRapier() before starting a run.');
    const { marbleRadius, trackWidth, fixedDt } = this.config;
    this.physics = new PhysicsCourseWorld(this.course, this.rigs, marbleRadius, trackWidth, this.marbleCount, fixedDt);
    this.phase = 'intro';
    this.pushEvent({ type: 'intro_start', courseId });
  }

  public setCameraMode(mode: CameraMode): void {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    if (this.phase !== 'idle') this.cameraSwitchCount += 1;
  }

  public drainEvents(): SimEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  private pushEvent(event: SimEvent): void {
    this.pendingEvents.push(event);
  }

  public getProgressRatio(): number {
    if (this.phase === 'goal' || this.phase === 'goal_delay') return 1;
    return computeCourseProgressRatio(this.course, this.segIndex, this.segT);
  }

  public getMetrics(): RunMetrics {
    const round = (n: number) => Math.round(n * 1000) / 1000;
    return {
      courseId: this.course.id,
      starsCollected: this.collectedStars.filter(Boolean).length,
      totalStars: this.course.stars.length,
      elapsedSec: round(this.elapsedSec),
      cleanRunTimeSec: round(this.cleanRunTimeSec),
      cameraSwitchCount: this.cameraSwitchCount,
    };
  }

  public step(dt: number): void {
    if (!this.physics || this.phase === 'idle') return;
    if (this.phase === 'goal') {
      // The can and the marbles come to rest behind the goal screen.
      this.phaseTimer += dt;
      if (this.phaseTimer < 4) this.advance(dt);
      return;
    }
    this.elapsedSec += dt;
    this.phaseTimer += dt;
    this.advance(dt);
    if (this.phase === 'intro' && this.phaseTimer >= this.config.startIntroSec) {
      this.enter('running');
      this.physics.release();
      this.pushEvent({ type: 'run_start', courseId: this.course.id });
    } else if (this.phase === 'running') {
      this.cleanRunTimeSec += dt;
      this.checkStars();
      this.checkGoal(dt);
      this.help(dt);
    } else if (this.phase === 'goal_delay' && this.phaseTimer >= this.config.goalDelaySec) {
      this.enter('goal');
      if (this.replaying) {
        this.replaying = false;
        this.pushEvent({ type: 'replay_finished' });
      } else {
        this.finale = { ...this.now, stars: [...this.collectedStars], seconds: this.cleanRunTimeSec };
        this.pushEvent({ type: 'goal_screen_ready', metrics: this.getMetrics() });
      }
    }
  }

  private enter(phase: GamePhase) {
    this.phase = phase;
    this.phaseTimer = 0;
  }

  /** One step of the solver, then find out where the marbles are. */
  private advance(dt: number): void {
    const physics = this.physics!;
    const impacts = physics.step(dt);
    if (this.phase !== 'intro') for (const impact of impacts) this.pushEvent({ type: 'collision', impact });
    const marbles: MarblePose[] = [];
    this.runners.forEach((runner, i) => {
      const { pos, quat, speed, angularSpeed, grounded, groundSurface } = physics.getMarbleState(i);
      marbles.push({ pos, quat });
      const away = this.follow(runner, pos);
      runner.idle = speed < 0.05 ? runner.idle + dt : 0;
      runner.lost = away > 1.3 ? runner.lost + dt : 0;
      if (i) return;
      this.marbleSpeed = speed;
      this.marbleAngularSpeed = angularSpeed;
      this.marbleGrounded = grounded;
      const seg = this.course.segments[runner.index];
      this.currentSurface = !grounded ? 'air' : seg.kind === 'drop' ? groundSurface : seg.surface;
    });
    this.before = this.now;
    const [{ index: segIndex, t: segT }] = this.runners;
    this.now = { marbles, parts: physics.poses.slice(), gate: physics.gateTravel, segIndex, segT };
    for (const id of physics.touchedRigs) {
      if (this.triggered.has(id)) continue;
      this.triggered.add(id);
      const gimmick = this.course.gimmicks.find(g => g.id === id)!;
      this.pushEvent({ type: 'gimmick_triggered', gimmick, pos: this.marblePos });
    }
  }

  /** The route is a chain of pieces. A marble moves on once the next piece is closer. */
  private follow(runner: Runner, pos: MutableVec3): number {
    const { segments } = this.course;
    for (;;) {
      const here = projectPointOntoSegment(segments[runner.index], pos);
      const next = segments[runner.index + 1];
      if (!next || projectPointOntoSegment(next, pos).dist > here.dist - 1e-5) {
        runner.t = here.t;
        return next ? here.dist : 0;
      }
      runner.index += 1;
    }
  }

  private checkStars(): void {
    this.course.stars.forEach((star, starIndex) => {
      if (this.collectedStars[starIndex]) return;
      const near = dist3(this.marblePos, star.pos) <= this.config.starCollectRadius;
      if (!near && (this.segIndex < star.segIndex || this.segT < star.segT)) return;
      this.collectedStars[starIndex] = true;
      this.pushEvent({ type: 'star_collected', star, starIndex });
    });
  }

  private checkGoal(dt: number): void {
    const [cx, , cz] = this.course.goalCanPos;
    this.runners.forEach((runner, i) => {
      const [x, y, z] = this.now.marbles[i].pos;
      const inside = y < 1.45 && Math.hypot(x - cx, z - cz) < 1.05;
      runner.home = inside ? runner.home + dt : 0;
    });
    if (this.runners.some(r => r.home < IN_CAN_SEC)) return;
    this.enter('goal_delay');
    this.pushEvent({ type: 'goal_reached', pos: this.marblePos });
  }

  /** Last resort when a marble jumped off or got stuck: a hand sets it down further along. */
  private help(dt: number): void {
    this.lastHelp += dt;
    if (this.lastHelp < 1.5) return;
    const i = this.runners.findIndex(r => !r.home && (r.idle > HELP_AFTER_SEC || r.lost > 1));
    if (i < 0) return;
    const { segments } = this.course;
    const runner = this.runners[i];
    let index = Math.min(runner.index + 1, segments.length - 1);
    while (segments[index].gap) index++;
    const { tangent } = computeSegmentFrame(segments[index], 0.05);
    this.physics!.setMarbleBodyPose(i, evaluateSegment(segments[index], 0.05), tangent.map(v => v * 1.2) as MutableVec3);
    Object.assign(runner, { index, t: 0.05, idle: 0, lost: 0 });
    this.lastHelp = 0;
    this.stuckRecoveryCount += 1;
  }
}
