import type { MutableVec3, MutableVec4, Vec3 } from '../types';

/** What a surface sounds like when something strikes it. */
export type Cue =
  | 'latch' | 'domino' | 'relay' | 'gate' | 'gear' | 'weight' | 'note'
  | 'flag' | 'toast' | 'piston' | 'water' | 'knife' | 'dock' | 'can'
  | 'bell' | 'windmill' | 'pop';

export interface Part {
  shape: 'box' | 'rod' | 'ball' | 'hull';
  /** box: full extents. rod: [radius, length] along local Y. ball: [radius]. */
  size: readonly number[];
  points?: Vec3[];
  at: Vec3;
  turn: MutableVec4;
  color?: number;
  glass: boolean;
  solid: boolean;
  mass: number;
  friction: number;
  bounce: number;
  cue?: Cue;
  note?: number;
}

export interface PartOptions {
  /** Euler angles in radians, applied about X, then Y, then Z. */
  turn?: Vec3;
  mass?: number;
  /** false: drawn and weighed, but never touched. */
  solid?: boolean;
  friction?: number;
  bounce?: number;
  glass?: boolean;
  hidden?: boolean;
  cue?: Cue;
  note?: number;
}

export interface BodyOptions {
  fixed?: boolean;
  /** Initial Euler angles in radians. */
  turn?: Vec3;
  /** Bearing friction and air resistance, as decay rates per second. */
  drag?: readonly [linear: number, angular: number];
  /** Drops of water splash on the first lane or floor they touch. */
  drop?: boolean;
  /** Still in the pipe until the tap opens. */
  piped?: boolean;
  /** Guide rails: only travel along the rail, height and pitch stay free. */
  guided?: boolean;
  bullet?: boolean;
  /** Already moving when the run begins. */
  awake?: boolean;
}

export interface Joint {
  kind: 'hinge' | 'slide';
  a: RigBody;
  b: RigBody;
  anchorA: Vec3;
  anchorB: Vec3;
  axis: Vec3;
  limits?: readonly [number, number];
  /** Preloaded spring: neutral position, stiffness and damping. */
  spring?: readonly [rest: number, stiffness: number, damping: number];
}

/** A floating hull: every column is pushed up by the water it displaces. */
export interface Hull {
  body: RigBody;
  /** Bottom of the hull and half its size, in the frame of the body. */
  keel: number;
  halfLength: number;
  /** 0 when guide rails keep the hull from rolling. */
  halfWidth: number;
  /** Lift per metre of draught (N/m) and the wave damping that goes with it. */
  lift: number;
  damping: number;
  /** Speed of the water along X and its grip on the hull (N per m/s). */
  current: number;
  grip: number;
}

/** A tap: drops leave the rose one after the other while the valve is turned on. */
export interface Shower {
  valve: RigBody;
  /** Angle of the valve lever that opens the tap. */
  opens: number;
  at: Vec3;
  interval: number;
  drops: RigBody[];
}

export type Axis = 'x' | 'y' | 'z';
const unit: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export function multiply(a: MutableVec4, b: MutableVec4): MutableVec4 {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function euler([x, y, z]: Vec3): MutableVec4 {
  const qx: MutableVec4 = [Math.sin(x / 2), 0, 0, Math.cos(x / 2)];
  const qy: MutableVec4 = [0, Math.sin(y / 2), 0, Math.cos(y / 2)];
  const qz: MutableVec4 = [0, 0, Math.sin(z / 2), Math.cos(z / 2)];
  return multiply(multiply(qx, qy), qz);
}

export function rotate([x, y, z, w]: MutableVec4, v: Vec3): MutableVec3 {
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
}

export class RigBody {
  readonly parts: Part[] = [];
  readonly position: MutableVec3;
  readonly rotation: MutableVec4;

  constructor(readonly rig: Rig, readonly name: string, readonly at: Vec3, readonly options: BodyOptions = {}) {
    this.position = rig.toWorld(at);
    this.rotation = multiply(rig.rotation, rig.mirrored(options.turn));
  }

  private add(shape: Part['shape'], size: readonly number[], color: number, at: Vec3, turn: MutableVec4, o: PartOptions, points?: Vec3[]) {
    const { side } = this.rig;
    this.parts.push({
      shape, size, points, turn,
      at: [at[0], at[1], at[2] * side],
      color: o.hidden ? undefined : color,
      glass: o.glass ?? false,
      solid: o.solid ?? true,
      mass: o.mass ?? 0,
      friction: o.friction ?? 0.3,
      bounce: o.bounce ?? 0,
      cue: o.cue, note: o.note,
    });
    return this;
  }

  box(color: number, at: Vec3, size: Vec3, o: PartOptions = {}) {
    return this.add('box', size, color, at, this.rig.mirrored(o.turn), o);
  }

  rod(color: number, at: Vec3, radius: number, length: number, axis: Axis = 'z', o: PartOptions = {}) {
    const lay: Vec3 = axis === 'y' ? [0, 0, 0] : axis === 'x' ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0];
    return this.add('rod', [radius, length], color, at, multiply(this.rig.mirrored(o.turn), euler(lay)), o);
  }

  ball(color: number, at: Vec3, radius: number, o: PartOptions = {}) {
    return this.add('ball', [radius], color, at, [0, 0, 0, 1], o);
  }

  /** Extrude an outline in the XY plane along Z. */
  prism(color: number, outline: readonly (readonly [number, number])[], z: number, depth: number, o: PartOptions = {}) {
    const points = [-0.5, 0.5].flatMap(k => outline.map(([x, y]): Vec3 => [x, y, (z + k * depth) * this.rig.side]));
    return this.add('hull', [], color, [0, 0, 0], this.rig.mirrored(o.turn), o, points);
  }

  /** A bar from one point to another. */
  bar(color: number, from: Vec3, to: Vec3, radius: number, o: PartOptions = {}) {
    const { side } = this.rig;
    const d: MutableVec3 = [to[0] - from[0], to[1] - from[1], (to[2] - from[2]) * side];
    const length = Math.hypot(...d);
    // Shortest rotation that carries +Y onto the bar.
    const w = length + d[1];
    const n = Math.hypot(d[2], d[0], w);
    const turn: MutableVec4 = n < 1e-6 ? [1, 0, 0, 0] : [d[2] / n, 0, -d[0] / n, w / n];
    return this.add('rod', [radius, length], color,
      [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2], turn, o);
  }
}

/** Where parts that left the scene are parked, far below the floor. */
export const OFF_STAGE = -60;

/** x, y, z and quaternion of every moving part of some machines, as they were built. */
export function initialPoses(moving: readonly RigBody[]): Float32Array {
  const poses = new Float32Array(moving.length * 7);
  moving.forEach(({ position: [x, y, z], rotation, options }, i) =>
    poses.set([x, options.piped ? OFF_STAGE : y, z, ...rotation], i * 7));
  return poses;
}

/** World corners of what can be seen of a body in its starting position. */
export function outline(body: RigBody): MutableVec3[] {
  return body.parts.filter(p => p.color !== undefined).flatMap(({ shape, size, points, at, turn }) => {
    const [x, y, z] = shape === 'box' ? size.map(v => v / 2) : shape === 'rod' ? [size[0], size[1] / 2, size[0]] : [size[0], size[0], size[0]];
    const corners = points ?? [-1, 1].flatMap(i => [-1, 1].flatMap(j => [-1, 1].map((k): Vec3 => [i * x, j * y, k * z])));
    return corners.map(corner => {
      const inBody = rotate(turn, corner);
      const [wx, wy, wz] = rotate(body.rotation, [inBody[0] + at[0], inBody[1] + at[1], inBody[2] + at[2]]);
      return [wx + body.position[0], wy + body.position[1], wz + body.position[2]] as MutableVec3;
    });
  });
}

export const movingParts = (rigs: readonly Rig[]) => rigs.flatMap(r => r.bodies.filter(b => !b.options.fixed));

/** Rigid bodies and joints of one machine. The solver and the model both read this. */
export class Rig {
  readonly bodies: RigBody[] = [];
  readonly joints: Joint[] = [];
  readonly rotation: MutableVec4;
  readonly frame: RigBody;
  readonly hulls: Hull[] = [];
  readonly showers: Shower[] = [];
  /** The first part a marble pushes. */
  trigger?: RigBody;

  /** `side` picks which side of the rail the +Z axis points to. */
  constructor(readonly id: string, readonly origin: Vec3, yaw: number, readonly side: 1 | -1 = 1) {
    this.rotation = euler([0, yaw, 0]);
    this.frame = this.body('frame', [0, 0, 0], { fixed: true });
  }

  mirrored(turn: Vec3 = [0, 0, 0]): MutableVec4 {
    return euler([turn[0] * this.side, turn[1] * this.side, turn[2]]);
  }

  toWorld(p: Vec3): MutableVec3 {
    const [x, y, z] = rotate(this.rotation, [p[0], p[1], p[2] * this.side]);
    return [x + this.origin[0], y + this.origin[1], z + this.origin[2]];
  }

  body(name: string, at: Vec3, options?: BodyOptions) {
    const body = new RigBody(this, name, at, options);
    this.bodies.push(body);
    return body;
  }

  private anchor(body: RigBody, p: Vec3): MutableVec3 {
    const [x, y, z, w] = this.mirrored(body.options.turn);
    return rotate([-x, -y, -z, w], [p[0] - body.at[0], p[1] - body.at[1], (p[2] - body.at[2]) * this.side]);
  }

  /** `at` is the pivot in rail coordinates with every body in its starting position. */
  hinge(a: RigBody, b: RigBody, at: Vec3, axis: Axis = 'z', limits?: Joint['limits'], spring?: Joint['spring']) {
    const [x, y, z] = unit[axis];
    this.joints.push({ kind: 'hinge', a, b, limits, spring,
      anchorA: this.anchor(a, at), anchorB: this.anchor(b, at), axis: [x * this.side, y * this.side, z] });
  }

  /** Make all parts k times as heavy and all springs, dampers and hulls k times as strong. It still moves the same way. */
  weigh(k: number): this {
    for (const { parts } of this.bodies) for (const part of parts) part.mass *= k;
    for (const joint of this.joints) {
      if (!joint.spring) continue;
      const [rest, stiffness, damping] = joint.spring;
      joint.spring = [rest, stiffness * k, damping * k];
    }
    for (const hull of this.hulls) {
      hull.lift *= k;
      hull.damping *= k;
      hull.grip *= k;
    }
    return this;
  }

  slide(a: RigBody, b: RigBody, axis: Vec3, limits?: Joint['limits'], spring?: Joint['spring']) {
    this.joints.push({ kind: 'slide', a, b, limits, spring,
      anchorA: this.anchor(a, b.at), anchorB: [0, 0, 0], axis: [axis[0], axis[1], axis[2] * this.side] });
  }
}
