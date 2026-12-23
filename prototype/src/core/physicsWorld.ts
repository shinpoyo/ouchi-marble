import type RAPIER from '@dimforge/rapier3d-compat';
import type {
  CollisionImpactEvent,
  CollisionSurfaceKind,
  CourseDef,
  MarbleCount,
  MutableVec3,
  MutableVec4,
  SurfaceType,
  Vec3,
} from '../types';
import { MARBLE_MASS } from '../balanceConfig';
import { laneSections, type LaneSection } from './machines';
import { getRapier } from './physicsRuntime';
import {
  initialPoses, movingParts, multiply, OFF_STAGE, rotate,
  type Hull, type Part, type Rig, type RigBody, type Shower,
} from './rig';
import { computeSegmentFrame } from './trackMath';

export const PHYSICS_GRAVITY = 9.81;
export const PHYSICS_SUBSTEPS = 4;
/** Before the start, machines come to rest on their supports. Most of that needs no fine steps. */
const SETTLE_SEC = 0.5, COARSE_SEC = 0.4;
export const WALL_HEIGHT = 0.3;
/** The surface of the bath water is y = 0. */
export const TUB_BOTTOM = -0.6;
/** A surface this close to the marble carries it. */
const TOUCH = 0.005;
/** ½ ρ C A of a smooth sphere in air, per square metre of cross-section. */
const AIR_DRAG = 0.5 * 1.204 * 0.47;

// Interaction groups: membership in the upper half, filter in the lower half.
const LANE = 1, MARBLE = 2, PART = 4, DROP = 8, ROOM = 16;
const groups = (member: number, touches: number) => (member << 16) | touches;

type Role = 'track' | 'bumper' | 'can' | 'floor' | 'marble' | 'part';

interface ColliderMeta {
  role: Role;
  surface: CollisionSurfaceKind;
  marbleIndex?: number;
  note?: number;
  /** Index of the moving part, when it belongs to a machine. */
  moving?: number;
  rig?: Rig;
  trigger?: boolean;
  drop?: boolean;
}

export interface MarbleBodyState {
  index: number;
  pos: MutableVec3;
  quat: MutableVec4;
  linvel: MutableVec3;
  angvel: MutableVec3;
  speed: number;
  angularSpeed: number;
  grounded: boolean;
  groundSurface: SurfaceType;
  touchedCan: boolean;
}

interface MarbleEntry {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  grounded: boolean;
  groundSurface: SurfaceType;
  touchedCan: boolean;
}

const surfaces: ReadonlySet<string> = new Set<SurfaceType>(['wood', 'paper', 'ceramic', 'metal', 'soap', 'water', 'air']);
const isSurface = (s: string): s is SurfaceType => surfaces.has(s);

/** Which of two touching surfaces gives the sound its character. */
const rank = (m: ColliderMeta) =>
  m.surface === 'part' ? 0 : m.role === 'track' ? 1 : m.role === 'marble' ? 2 : m.role === 'floor' ? 3 : 4;

const along = (a: Vec3, b: Vec3, k: number): MutableVec3 =>
  [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const xyz = ([x, y, z]: Vec3) => ({ x, y, z });
const quat = ([x, y, z, w]: MutableVec4) => ({ x, y, z, w });

/** How far a part has turned about the hinge axis of its rig. */
function angleAbout(part: RigBody, body: RAPIER.RigidBody) {
  const [x, y, z, w] = part.rig.rotation, q = body.rotation();
  const [, , s, c] = multiply([-x, -y, -z, w], [q.x, q.y, q.z, q.w]);
  return 2 * Math.atan2(s, c);
}

/** Cross-section of the lane from the left lip to the right lip, floor at 0. */
export function laneProfile(halfWidth: number): [number, number][] {
  return [
    [-halfWidth, WALL_HEIGHT], [-halfWidth, 0.08], [-0.1845, 0.008], [0, 0],
    [0.1845, 0.008], [halfWidth, 0.08], [halfWidth, WALL_HEIGHT],
  ];
}

function buildChannel(sections: LaneSection[], radius: number, halfWidth: number, backStop: boolean) {
  const vertices: number[] = [];
  const indices: number[] = [];
  const profile = laneProfile(halfWidth);
  const n = profile.length;
  const push = (s: LaneSection, u: number, v: number) => {
    const h = v - radius;
    vertices.push(
      s.pos[0] + s.right[0] * u + s.up[0] * h,
      s.pos[1] + s.right[1] * u + s.up[1] * h,
      s.pos[2] + s.right[2] * u + s.up[2] * h);
    return vertices.length / 3 - 1;
  };
  for (const s of sections) for (const [u, v] of profile) push(s, u, v === WALL_HEIGHT ? v : v - s.sink);
  for (let i = 0; i + 1 < sections.length; i++) {
    for (let j = 0; j + 1 < n; j++) {
      const a = i * n + j, b = a + n;
      indices.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  if (backStop) {
    const s = sections[0];
    const [bl, br, tr, tl] = [[-1, 0], [1, 0], [1, 0.72], [-1, 0.72]]
      .map(([side, v]) => push(s, side * halfWidth, v));
    indices.push(bl, tl, tr, bl, tr, br);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

/** Runs of lane without a gap. Boats, wheels and bridges carry the marble in between. */
export function laneRuns(course: CourseDef): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  course.segments.forEach((seg, i) => {
    if ((seg.kind === 'line' || seg.kind === 'arcXZ') && !seg.gap) run.push(i);
    else if (run.length) { runs.push(run); run = []; }
  });
  if (run.length) runs.push(run);
  return runs;
}

export class PhysicsCourseWorld {
  readonly world: RAPIER.World;
  /** Every moving machine part, in the order of `poses`. */
  readonly moving: RigBody[];
  /** x, y, z and quaternion of each moving part. */
  readonly poses: Float32Array;
  /** Machines whose first part has been pushed by a marble. */
  readonly touchedRigs = new Set<string>();
  collisionCount = 0;
  marbleCollisionCount = 0;

  private readonly R: typeof RAPIER;
  private readonly events: RAPIER.EventQueue;
  private readonly meta = new Map<number, ColliderMeta>();
  private readonly marbles: MarbleEntry[] = [];
  private readonly bodies: RAPIER.RigidBody[] = [];
  private readonly hulls: { hull: Hull; body: RAPIER.RigidBody }[] = [];
  private readonly taps: { shower: Shower; valve: RAPIER.RigidBody; time: number; poured: number }[] = [];
  private startGate?: RAPIER.RigidBody;
  /** How far the start gate has been lifted. */
  gateTravel = 0;
  private gateOpen = false;
  private impacts: CollisionImpactEvent[] = [];
  private readonly lastImpact = new Map<string, number>();
  private clock = 0;
  private disposed = false;

  constructor(
    readonly course: CourseDef,
    readonly rigs: readonly Rig[],
    readonly marbleRadius: number,
    trackWidth: number,
    readonly marbleCount: MarbleCount = 1,
    fixedDt = 1 / 60
  ) {
    this.R = getRapier();
    this.world = new this.R.World({ x: 0, y: -PHYSICS_GRAVITY, z: 0 });
    this.world.timestep = fixedDt / PHYSICS_SUBSTEPS;
    this.events = new this.R.EventQueue(true);
    this.buildLanes(trackWidth / 2);
    this.buildBumpers();
    this.buildFloor();
    this.moving = movingParts(rigs);
    this.poses = initialPoses(this.moving);
    for (const rig of rigs) this.buildRig(rig);
    this.buildMarbles(marbleCount);
  }

  private addCollider(desc: RAPIER.ColliderDesc, meta: ColliderMeta, body?: RAPIER.RigidBody) {
    const { COLLISION_EVENTS, CONTACT_FORCE_EVENTS } = this.R.ActiveEvents;
    desc.setActiveEvents(COLLISION_EVENTS | CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(meta.role === 'part' ? 0.4 : 40 * MARBLE_MASS);
    const collider = this.world.createCollider(desc, body);
    this.meta.set(collider.handle, meta);
    return collider;
  }

  private buildLanes(halfWidth: number) {
    const { segments } = this.course;
    for (const run of laneRuns(this.course)) {
      const sections: LaneSection[] = [];
      if (run[0] === 0) {
        const f = computeSegmentFrame(segments[0], 0);
        sections.push({ ...f, sink: 0, pos: along(f.pos, f.tangent, -1.56) });
      }
      run.forEach((index, k) => {
        const piece = laneSections(this.course, index, segments[index].kind === 'arcXZ' ? 0.092 : 0.24);
        sections.push(...(k ? piece.slice(1) : piece));
      });
      const { vertices, indices } = buildChannel(sections, this.marbleRadius, halfWidth, run[0] === 0);
      this.addCollider(
        this.R.ColliderDesc.trimesh(vertices, indices, this.R.TriMeshFlags.FIX_INTERNAL_EDGES)
          .setFriction(0.3).setRestitution(0.015)
          .setCollisionGroups(groups(LANE, MARBLE | DROP)),
        { role: 'track', surface: segments[run[0]].surface });
    }
  }

  private buildBumpers() {
    for (const b of this.course.bumpers) {
      const f = computeSegmentFrame(this.course.segments[b.segIndex], b.segT);
      const pos = along(along(f.pos, f.right, b.lateralOffset), f.up, b.height / 2 - this.marbleRadius);
      this.addCollider(
        this.R.ColliderDesc.cylinder(b.height / 2, b.radius).setTranslation(...pos)
          .setRestitution(0.09).setFriction(0.05).setCollisionGroups(groups(LANE, MARBLE)),
        { role: 'bumper', surface: 'bumper' });
    }
  }

  private buildFloor() {
    const wet = this.course.id === 'bath';
    const slab = (y: number, touches: number, surface: CollisionSurfaceKind) =>
      this.addCollider(this.R.ColliderDesc.cuboid(16, 0.25, 10).setTranslation(0, y - 0.25, -0.5)
        .setRestitution(wet ? 0.2 : 0.42).setFriction(0.5).setCollisionGroups(groups(ROOM, touches)),
        { role: 'floor', surface });
    if (!wet) return slab(0, MARBLE | DROP | PART, 'wood');
    slab(0, DROP, 'water');
    slab(TUB_BOTTOM, MARBLE | PART, 'ceramic');
  }

  private shapeOf(part: Part): RAPIER.ColliderDesc {
    const { ColliderDesc } = this.R;
    const [a, b, c] = part.size;
    switch (part.shape) {
      case 'box': return ColliderDesc.cuboid(a / 2, b / 2, c / 2);
      case 'rod': return ColliderDesc.cylinder(b / 2, a);
      case 'ball': return ColliderDesc.ball(a);
      case 'hull': return ColliderDesc.convexHull(new Float32Array(part.points!.flat()))!;
    }
  }

  private buildRig(rig: Rig) {
    const { RigidBodyDesc, JointData, MotorModel } = this.R;
    const made = new Map<RigBody, RAPIER.RigidBody>();
    for (const item of rig.bodies) {
      const { fixed, drag = [0, 0], drop, guided, bullet, piped } = item.options;
      const desc = (fixed ? RigidBodyDesc.fixed() : RigidBodyDesc.dynamic())
        .setTranslation(...item.position).setRotation(quat(item.rotation))
        .setLinearDamping(drag[0]).setAngularDamping(drag[1]).setEnabled(!piped);
      if (bullet) desc.setCcdEnabled(true);
      if (guided) desc.enabledTranslations(true, true, false).enabledRotations(false, false, true);
      const body = this.world.createRigidBody(desc);
      made.set(item, body);
      const index = fixed ? undefined : this.bodies.push(body) - 1;
      for (const part of item.parts) {
        if (!part.solid && !part.mass) continue;
        const shape = this.shapeOf(part)
          .setTranslation(...part.at).setRotation(quat(part.turn))
          .setMass(part.mass).setFriction(part.friction).setRestitution(part.bounce)
          .setFrictionCombineRule(this.R.CoefficientCombineRule.Min)
          .setCollisionGroups(!part.solid ? 0
            : drop ? groups(DROP, PART | LANE | ROOM | MARBLE | DROP)
              : groups(PART, PART | DROP | MARBLE | ROOM));
        this.addCollider(shape, {
          role: part.cue === 'can' ? 'can' : 'part', surface: part.cue ?? 'part', note: part.note,
          moving: index, rig, trigger: item === rig.trigger, drop,
        }, body);
      }
    }
    for (const { kind, a, b, anchorA, anchorB, axis, limits, spring } of rig.joints) {
      const make = kind === 'hinge' ? JointData.revolute : JointData.prismatic;
      const joint = this.world.createImpulseJoint(
        make(xyz(anchorA), xyz(anchorB), xyz(axis)), made.get(a)!, made.get(b)!, false
      ) as RAPIER.UnitImpulseJoint;
      joint.setContactsEnabled(false);
      if (limits) joint.setLimits(...limits);
      if (spring) {
        joint.configureMotorModel(MotorModel.ForceBased);
        joint.configureMotorPosition(...spring);
      }
    }
    for (const hull of rig.hulls) this.hulls.push({ hull, body: made.get(hull.body)! });
    for (const shower of rig.showers) this.taps.push({ shower, valve: made.get(shower.valve)!, time: 0, poured: 0 });
  }

  private buildMarbles(count: number) {
    const f = computeSegmentFrame(this.course.segments[0], 0);
    for (let i = 0; i < count; i++) {
      const [x, y, z] = along(along(f.pos, f.tangent, -0.51 * i), f.up, 0.01);
      const body = this.world.createRigidBody(
        this.R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setCcdEnabled(true).setCanSleep(false));
      const collider = this.addCollider(
        this.R.ColliderDesc.ball(this.marbleRadius).setMass(MARBLE_MASS)
          .setFriction(0.3).setRestitution(0.05)
          .setCollisionGroups(groups(MARBLE, LANE | MARBLE | PART | DROP | ROOM)),
        { role: 'marble', surface: 'marble', marbleIndex: i }, body);
      this.marbles.push({ body, collider, grounded: false, groundSurface: 'air', touchedCan: false });
    }
    // The starter's hand: the only part that is moved by a cue instead of by physics.
    const yaw = -Math.atan2(f.tangent[2], f.tangent[0]);
    const at = along(f.pos, f.tangent, this.marbleRadius + 0.04);
    this.startGate = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(...at).setRotation(quat([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)])));
    this.world.createCollider(this.R.ColliderDesc.cuboid(0.035, 0.2, 0.4)
      .setFriction(0).setCollisionGroups(groups(PART, MARBLE)), this.startGate);
  }

  /** Lift the start gate and let gravity do the rest. */
  release() { this.gateOpen = true; }

  getMarbleCount() { return this.marbles.length; }

  body(rig: Rig, name: string) {
    return this.bodies[this.moving.findIndex(b => b.rig === rig && b.name === name)];
  }

  setMarbleBodyPose(index: number, pos: Vec3, linvel: Vec3 = [0, 0, 0]) {
    const { body } = this.marbles[index];
    body.setTranslation(xyz(pos), true);
    body.setLinvel(xyz(linvel), true);
    body.setAngvel({ x: linvel[2] / this.marbleRadius, y: 0, z: -linvel[0] / this.marbleRadius }, true);
  }

  /** Buoyancy and current at the columns of each hull. */
  private pushWater() {
    for (const { hull, body } of this.hulls) {
      body.resetForces(false);
      body.resetTorques(false);
      const { x, y, z } = body.translation(), q = body.rotation();
      const columns = hull.halfWidth ? [[-1, -1], [-1, 1], [1, -1], [1, 1]] : [[-1, 0], [1, 0]];
      for (const [i, k] of columns) {
        const arm = rotate([q.x, q.y, q.z, q.w],
          [i * hull.halfLength / Math.sqrt(3), hull.keel, k * hull.halfWidth / Math.sqrt(3)]);
        const point = { x: x + arm[0], y: y + arm[1], z: z + arm[2] };
        if (point.y >= 0) continue;
        const v = body.velocityAtPoint(point);
        body.addForceAtPoint({
          x: (hull.current - v.x) * hull.grip / columns.length,
          y: (-point.y * hull.lift - v.y * hull.damping) / columns.length,
          z: -v.z * hull.grip / columns.length,
        }, point, true);
      }
    }
  }

  /** Let the next drops out of the rose while the lever holds the valve open. */
  private pour(h: number) {
    for (const tap of this.taps) {
      const { shower: { valve, opens, at, interval, drops } } = tap;
      if (tap.poured >= drops.length || angleAbout(valve, tap.valve) < opens) continue;
      tap.time += h;
      if (tap.time < tap.poured * interval) continue;
      const k = tap.poured++;
      const index = this.moving.indexOf(drops[k]);
      const spread = 0.17 * Math.sqrt((k % 9 + 0.5) / 9), turn = k * 2.39996;
      const [x, y, z] = valve.rig.toWorld([at[0] + spread * Math.cos(turn), at[1], at[2] + spread * Math.sin(turn)]);
      const body = this.bodies[index];
      body.setEnabled(true);
      body.setTranslation({ x, y, z }, true);
      body.setLinvel({ x: 0, y: -1.5, z: 0 }, true);
    }
  }

  step(dt: number): CollisionImpactEvent[] {
    if (this.disposed) return [];
    this.impacts = [];
    const settling = this.clock < SETTLE_SEC;
    const substeps = this.clock < COARSE_SEC ? 1 : PHYSICS_SUBSTEPS;
    const h = dt / substeps;
    this.world.timestep = h;
    const drag = AIR_DRAG * Math.PI * this.marbleRadius ** 2;
    const wet = this.course.id === 'bath';
    for (let s = 0; s < substeps; s++) {
      this.clock += h;
      for (const { body } of this.marbles) {
        const v = body.linvel();
        const thick = wet && body.translation().y < 0 ? 40 : 1;
        const k = -drag * thick * Math.hypot(v.x, v.y, v.z);
        body.resetForces(false);
        body.addForce({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      }
      if (this.gateOpen && this.startGate && this.gateTravel < 0.8) {
        this.gateTravel += 2.4 * h;
        const p = this.startGate.translation();
        this.startGate.setNextKinematicTranslation({ x: p.x, y: p.y + 2.4 * h, z: p.z });
      }
      this.pushWater();
      this.pour(h);
      this.world.step(this.events);
      this.readEvents(h);
    }
    this.readPoses();
    this.refreshGrounded();
    if (settling && this.clock >= SETTLE_SEC) {
      // A machine sleeps until something touches it.
      this.moving.forEach((item, i) => { if (!item.options.awake) this.bodies[i].sleep(); });
    }
    return this.impacts;
  }

  private readEvents(h: number) {
    const splashes = new Set<number>();
    this.events.drainCollisionEvents((h1, h2, started) => {
      const m1 = this.meta.get(h1), m2 = this.meta.get(h2);
      if (!started || !m1 || !m2) return;
      for (const [a, b] of [[m1, m2], [m2, m1]]) {
        if (a.drop && b.role !== 'marble' && b.rig !== a.rig) splashes.add(a.moving!);
        if (a.role !== 'marble') continue;
        this.collisionCount += b.role === 'marble' ? 0.5 : 1;
        if (b.role === 'marble') this.marbleCollisionCount += 0.5;
        if (b.role === 'can') this.marbles[a.marbleIndex!].touchedCan = true;
        if (b.trigger) this.touchedRigs.add(b.rig!.id);
      }
    });
    // The change of velocity in a contact is what we hear.
    this.events.drainContactForceEvents(event => {
      const h1 = event.collider1(), h2 = event.collider2();
      const m1 = this.meta.get(h1), m2 = this.meta.get(h2);
      if (!m1 || !m2) return;
      const c1 = this.world.getCollider(h1), c2 = this.world.getCollider(h2);
      const [i1, i2] = [c1, c2].map(c => c.parent()?.invMass() ?? 0);
      const speed = event.totalForceMagnitude() * h * (i1 + i2);
      const [near, far] = rank(m1) > rank(m2) ? [m1, m2] : [m2, m1];
      const small = m1.role === 'marble' || (m1.moving !== undefined && m2.role !== 'marble') ? c1 : c2;
      const at = small.translation();
      this.impact(near, far, speed, [at.x, at.y, at.z]);
    });
    // A drop bursts on everything but its own machine. Its water runs off, so the part leaves the scene.
    for (const index of splashes) {
      const body = this.bodies[index];
      const { x, y, z } = body.translation(), v = body.linvel();
      this.impacts.push({ surface: 'water', impactSpeed: Math.hypot(v.x, v.y, v.z), pos: [x, y, z] });
      body.setEnabled(false);
      this.poses[index * 7 + 1] = OFF_STAGE;
    }
  }

  private impact(loud: ColliderMeta, other: ColliderMeta, impactSpeed: number, pos: MutableVec3) {
    const { surface, note } = loud;
    if (surface === 'part' || impactSpeed < (isSurface(surface) ? 0.5 : 0.22)) return;
    const key = [loud, other].map(m => m.role + (m.moving ?? m.marbleIndex ?? '')).join('/');
    const before = this.lastImpact.get(key) ?? -10;
    this.lastImpact.set(key, this.clock);
    if (this.clock - before < 0.09) return;
    this.impacts.push({ surface, impactSpeed, pos, note });
  }

  private readPoses() {
    this.bodies.forEach((body, i) => {
      if (body.isSleeping() || !body.isEnabled()) return;
      const p = body.translation(), q = body.rotation();
      this.poses.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], i * 7);
    });
  }

  private refreshGrounded() {
    for (const entry of this.marbles) {
      entry.grounded = false;
      this.world.contactPairsWith(entry.collider, other => {
        const meta = this.meta.get(other.handle);
        if (!meta || meta.role === 'marble' || meta.drop) return;
        let touches = false;
        // The lane is a mesh. For meshes the solver reports distances, but no forces.
        this.world.contactPair(entry.collider, other, manifold => {
          for (let i = 0; i < manifold.numContacts(); i++) touches ||= manifold.contactDist(i) < TOUCH;
        });
        if (!touches) return;
        if (meta.role === 'can') entry.touchedCan = true;
        entry.grounded = true;
        entry.groundSurface = meta.role === 'can' ? 'metal' : isSurface(meta.surface) ? meta.surface : 'wood';
      });
      if (!entry.grounded) entry.groundSurface = 'air';
    }
  }

  getMarbleState(index: number): MarbleBodyState {
    const { body, grounded, groundSurface, touchedCan } = this.marbles[index];
    const p = body.translation(), q = body.rotation(), v = body.linvel(), w = body.angvel();
    return {
      index,
      pos: [p.x, p.y, p.z], quat: [q.x, q.y, q.z, q.w],
      linvel: [v.x, v.y, v.z], angvel: [w.x, w.y, w.z],
      speed: Math.hypot(v.x, v.y, v.z), angularSpeed: Math.hypot(w.x, w.y, w.z),
      grounded, groundSurface, touchedCan,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.events.free();
    this.world.free();
  }
}
