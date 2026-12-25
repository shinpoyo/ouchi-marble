import { MARBLE_MASS } from '../balanceConfig';
import type { LineSegmentDef, Machine, Vec3 } from '../types';
import { Rig, type RigBody } from './rig';

export const COLORS = [0xf54c40, 0xff8926, 0xffce28, 0x75c943, 0x05bbaa, 0x4389e3, 0x955dc5];
export const CREAM = 0xfff7df, INK = 0x334566, GOLD = 0xffbd25, WATER = 0x35cfff, TIMBER = 0xd99357;
export const RED = COLORS[0];

/** Machines that carry marbles are balanced for this one (kg), then made as strong as the real one needs. */
export const TRIAL_MASS = 0.229;
export const SCALE = MARBLE_MASS / TRIAL_MASS;

/** A straight piece of lane, seen from the side: X runs along it, floor(x) is the running surface. */
export interface Ramp {
  rig: Rig;
  length: number;
  slope: number;
  floor(x: number): number;
}

export function rampOf(seg: LineSegmentDef, id: string, radius: number): Ramp {
  const dx = seg.to[0] - seg.from[0], dz = seg.to[2] - seg.from[2];
  const length = Math.hypot(dx, dz);
  const slope = (seg.from[1] - seg.to[1]) / length;
  const yaw = -Math.atan2(dz, dx);
  // Machines stand behind the lane so the marble stays in view.
  const rig = new Rig(id,
    [seg.from[0], seg.from[1] - radius * Math.hypot(1, slope), seg.from[2]],
    yaw, Math.cos(yaw) > 0 ? -1 : 1);
  return { rig, length, slope, floor: x => -slope * x };
}

export const LIP = 0.62; // First free plane beside the rail.
export const BAR = 0.345; // Height of a crossbar above the running surface.

/** A bar hanging across the lane from an axle beside it. The marble has to push it out of the way. */
export function crossbar(body: RigBody, x: number, floor: number, axle: number, mass: number, color = RED) {
  body.rod(color, [x, floor + BAR, 0.14], 0.045, 0.98, 'z', { mass, cue: 'latch', friction: 0.1 })
    .bar(color, [x, floor + BAR, LIP], [x, axle, LIP], 0.038, { solid: false, mass: mass * 0.6 });
}

export function posts(rig: Rig, x: number, top: number, z: number, floor: number, color = INK) {
  rig.frame
    .box(color, [x, (top + floor - 0.3) / 2, z], [0.09, top - floor + 0.3, 0.09], { solid: false })
    .box(color, [x, floor - 0.27, z / 2], [0.1, 0.1, Math.abs(z) + 0.09], { solid: false });
}

/** Lever → growing dominoes → golden ball → its weight tips the crossing arm. */
function dominoCrossing({ rig, length, floor }: Ramp) {
  const end = Math.min(length - 0.45, 5.4);
  const start = Math.max(0.42, end - 4.1);
  const z = 1.02;
  const base = floor(start);
  const axle = base + 1.12;
  const shelf = base + 0.12;

  const lever = rig.body('lever', [start, axle, 0], { drag: [0, 3] });
  crossbar(lever, 0, base - axle, 0, 0.012);
  lever.rod(INK, [0, 0, (LIP + z) / 2], 0.05, z - LIP + 0.1, 'z', { solid: false, mass: 0.01 })
    .bar(RED, [0, 0, z], [0, -0.51, z], 0.035, { solid: false, mass: 0.008 })
    .ball(GOLD, [0, -0.55, z], 0.07, { mass: 0.012, friction: 0.1 });
  rig.hinge(rig.frame, lever, [start, axle, 0], 'z', [-0.6, 1.5]);
  rig.trigger = lever;
  posts(rig, start, axle + 0.05, 0.76, base);

  // Each tile is a little bigger than the one before and still falls to its push.
  const small = 0.62, big = 0.92;
  const run = end - start - 1.12;
  const count = Math.round(run / 0.31) + 1;
  const spacing = run / (count - 1) / ((small + big) / 2);
  let x = start + 0.13;
  let last = x;
  for (let i = 0; i < count; i++) {
    const h = small + (big - small) * i / (count - 1);
    const thick = 0.13 * h;
    last = x += thick / 2;
    const tile = rig.body('tile' + i, [x, shelf + h / 2, z]);
    tile.box(COLORS[i % 7], [0, 0, 0], [thick, h, 0.56 * h], { mass: 0.32 * h ** 3, friction: 0.25, cue: 'domino' });
    for (const y of [-0.25, 0.25]) tile.box(CREAM, [0, y * h, 0], [thick + 0.012, 0.12 * h, 0.12 * h], { solid: false });
    x += spacing * h - thick / 2;
  }
  const table = last + 0.16;
  rig.frame.box(TIMBER, [(start - 0.12 + table) / 2, shelf - 0.05, z], [table - start + 0.12, 0.1, 0.62], { friction: 0.6 });
  for (const x of [start + 0.35, table - 0.2]) posts(rig, x, shelf - 0.1, z, floor(x));

  // The ball leans on its back stop until the last tile knocks it over the hump.
  const r = 0.14, gap = 0.1;
  const seat = last + 0.46, crest = seat + 0.05;
  const cupX = end;
  const lipX = cupX - 0.23;
  const rail = shelf + 0.33;
  const lift = Math.sqrt((r + 0.025) ** 2 - gap ** 2);
  const drop = 0.42;
  for (const dz of [-gap, gap]) {
    rig.frame
      .bar(INK, [seat - 0.15, rail - 0.003, z + dz], [crest, rail + 0.001, z + dz], 0.025, { friction: 0.2 })
      .bar(INK, [crest, rail + 0.001, z + dz], [lipX, rail - (lipX - crest) * drop, z + dz], 0.025, { friction: 0.2 });
  }
  rig.frame.box(TIMBER, [seat - 0.17, rail + 0.04, z], [0.05, 0.14, 0.22]);
  posts(rig, (crest + lipX) / 2, rail - (lipX - crest) * drop / 2 - 0.05, z, floor((crest + lipX) / 2));
  const ball = rig.body('ball', [seat - 0.005, rail + lift, z], { drag: [0.02, 0.05] });
  ball.ball(GOLD, [0, 0, 0], r, { mass: 0.24, friction: 0.2, cue: 'relay' });

  // The ball drops down a glass shaft onto the short end of the crossing arm and stays there.
  const lip = rail - (lipX - crest) * drop;
  const pin = 0.68, py = floor(end) + 0.4;
  const arm = rig.body('arm', [end, py, pin], { drag: [0, 1.5] });
  for (let i = 0; i < 6; i++) {
    arm.rod(i % 2 ? CREAM : RED, [0, 0, -1.05 + i * 0.2], 0.045, 0.2, 'z', { mass: 0.01, solid: false });
  }
  arm.rod(GOLD, [0, 0, 0], 0.1, 0.16, 'x', { solid: false, mass: 0.004 })
    .box(GOLD, [0, 0, 0.42], [0.09, 0.06, 0.84], { mass: 0.012, friction: 0.1, cue: 'weight' });
  rig.hinge(rig.frame, arm, [end, py, pin], 'x', [0, 1]);
  posts(rig, end, py, pin, floor(end));

  // A loose board hangs on the arm, with its ends in slotted posts. Those take the blow of the marble, not the hinge.
  // It meets the marble squarely, so the marble cannot slip underneath.
  const board = rig.body('board', [end - 0.035, py, 0], { drag: [0.5, 0] });
  board.box(CREAM, [0, -0.17, 0], [0.07, 0.26, 0.74], { mass: 0.013, cue: 'gate', friction: 0.05 })
    .box(CREAM, [0, -0.12, 0], [0.07, 0.16, 1], { mass: 0.005, cue: 'gate', friction: 0 });
  for (const dz of [-0.25, 0, 0.25]) board.box(RED, [0, -0.17, dz], [0.076, 0.262, 0.1], { solid: false });
  rig.slide(arm, board, [1, 0, 0], [-0.02, 0.02], [0, 40, 0.5]);
  const slots = rig.body('slots', [end, floor(end), 0], { fixed: true });
  for (const side of [-1, 1]) {
    slots.box(INK, [0.04, 0.16, side * 0.48], [0.08, 0.5, 0.1], { friction: 0 })
      .box(INK, [-0.1, 0.16, side * 0.48], [0.05, 0.5, 0.1], { solid: false });
  }

  const bore = 0.17, wall = 0.03, low = py - 0.66;
  const pane = (x: number, dz: number, bottom: number, top: number, w: number, d: number) =>
    rig.frame.box(WATER, [cupX + x, (bottom + top) / 2, z + dz], [w, top - bottom, d], { friction: 0.05, glass: true });
  pane(-bore - wall / 2, 0, low, lip - 0.03, wall, 2 * bore);
  pane(bore + wall / 2, 0, low, lip + 0.42, wall, 2 * bore + 0.06);
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
    pane(dx * 0.115, dz * (bore + wall / 2), low, lip + 0.3, 0.09, wall);
  }
}

export const TAU = Math.PI * 2;

/** Outline of one involute tooth pointing along +X, for gears of equal size. */
function toothOutline(pitchRadius: number, teeth: number): [number, number][] {
  const pressure = 20 * Math.PI / 180, backlash = 0.012;
  const m = 2 * pitchRadius / teeth;
  const base = pitchRadius * Math.cos(pressure);
  const involute = (a: number) => Math.tan(a) - a;
  const half = (r: number) =>
    Math.PI / (2 * teeth) - backlash + involute(pressure) - involute(Math.acos(Math.min(1, base / r)));
  const flank = [pitchRadius - 1.25 * m, base, pitchRadius, pitchRadius + 0.45 * m, pitchRadius + 0.85 * m]
    .map((r): [number, number] => [r, half(Math.max(r, base))]);
  return [...flank, ...flank.map(([r, a]): [number, number] => [r, -a]).reverse()]
    .map(([r, a]) => [r * Math.cos(a), r * Math.sin(a)]);
}

const spin = (points: [number, number][], a: number) =>
  points.map(([x, y]): [number, number] => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);

/** Real teeth: neighbours drive each other by contact alone. */
export function toothedWheel(body: RigBody, color: number, radius: number, teeth: number, phase: number, z: number, mass: number) {
  const outline = toothOutline(radius, teeth);
  for (let i = 0; i < teeth; i++) {
    body.prism(color, spin(outline, phase + i / teeth * TAU), z, 0.12, { mass: mass / teeth / 3, friction: 0.04, cue: 'gear' });
  }
  body.rod(color, [0, 0, z], radius * 0.9, 0.09, 'z', { solid: false, mass: mass * 2 / 3 })
    .rod(CREAM, [0, 0, z], radius * 0.62, 0.1, 'z', { solid: false })
    .rod(INK, [0, 0, z], 0.07, 0.3, 'z', { solid: false });
  for (let i = 0; i < 4; i++) {
    const a = phase + i / 4 * TAU;
    body.box(color, [radius * 0.35 * Math.cos(a), radius * 0.35 * Math.sin(a), z], [radius * 0.68, 0.08, 0.12], { solid: false, turn: [0, 0, a] });
  }
}

/** A gate that can only slide up and down, hung from a crank. Fully open it rests just past the top. */
function crankGate({ rig, floor }: Ramp, x: number, wheel: RigBody, hub: number, angle: number, frontZ: number) {
  const throwR = 0.285, link = 0.6;
  const px = Math.cos(angle) * throwR, py = Math.sin(angle) * throwR;
  const pinZ = frontZ + 0.045;
  const pin: [number, number, number] = [x + px, hub + py, pinZ];
  const lug = pin[1] + Math.sqrt(link ** 2 - px ** 2);
  const base = floor(x);
  const start = wheel.options.turn?.[2] ?? 0;
  const c = Math.cos(-start), s = Math.sin(-start);
  wheel.rod(GOLD, [px * c - py * s, px * s + py * c, pinZ - wheel.at[2]], 0.05, 0.14, 'z', { solid: false, mass: 0.004 });

  const gate = rig.body('gate', [x, base + 0.24, 0], { drag: [0.4, 0] });
  gate.box(CREAM, [0, 0, 0], [0.07, 0.36, 0.76], { mass: 0.02, cue: 'gate', friction: 0.05 });
  for (const dz of [-0.25, 0, 0.25]) gate.box(RED, [0, 0, dz], [0.076, 0.362, 0.11], { solid: false });
  gate.box(GOLD, [0, 0.14, 0.45], [0.06, 0.07, 0.2], { solid: false, mass: 0.004 })
    .box(GOLD, [0, (lug - base - 0.24 + 0.1) / 2, 0.545], [0.07, lug - base - 0.24 - 0.02, 0.05], { solid: false, mass: 0.012 })
    .rod(RED, [0, lug - base - 0.24, (0.54 + pinZ) / 2], 0.04, pinZ - 0.48, 'z', { solid: false, mass: 0.003 });
  rig.slide(rig.frame, gate, [0, 1, 0], [-0.01, 0.75]);

  const rod = rig.body('rod', [x + px / 2, (pin[1] + lug) / 2, pinZ], { turn: [0, 0, Math.atan2(px, lug - pin[1])] });
  rod.box(RED, [0, 0, 0], [0.06, link, 0.035], { solid: false, mass: 0.012 });
  rig.hinge(wheel, rod, pin);
  rig.hinge(gate, rod, [x, lug, pinZ]);

  const top = lug + 2 * throwR + 0.12;
  for (const dx of [-0.07, 0.07]) rig.frame.box(INK, [x + dx, (top + base) / 2, 0.545], [0.05, top - base, 0.06], { solid: false });
  rig.frame.box(INK, [x, top, 0.545], [0.24, 0.07, 0.1], { solid: false })
    .box(INK, [x, base + 0.16, -0.5], [0.13, 0.44, 0.06], { solid: false });
}

/** Lever with a top-heavy weight → four meshing gears → crank → gate. */
function gearGate(ramp: Ramp) {
  const { rig, length, floor } = ramp;
  const R = 0.46, teeth = 16, wheels = 4;
  const start = Math.max(0.42, Math.min(length - 0.45 - 6 * R, 1.6));
  const z = 0.86;
  const hub = floor(start) + 0.98;
  const sway = Math.atan(ramp.slope);
  const pitch = Math.asin(Math.sin(sway));
  const half = 1.63; // Half of the working stroke, about 187 degrees in all.
  const centre = (i: number): [number, number] => [start + 2 * R * i * Math.cos(pitch), hub - 2 * R * i * Math.sin(pitch)];

  // Meshing: a tooth of one wheel points at a gap of the next along the line of centres.
  const lines = -pitch;
  const phases = [lines + Math.PI / teeth];
  for (let i = 1; i < wheels; i++) {
    const before = phases[i - 1];
    phases.push(2 * lines + Math.PI - before + Math.PI / teeth);
  }

  const bodies = Array.from({ length: wheels }, (_, i) => {
    const [x, y] = centre(i);
    const wheel = rig.body('gear' + i, [x, y, 0], { drag: [0, 1.4], turn: i ? undefined : [0, 0, -half] });
    toothedWheel(wheel, [COLORS[0], COLORS[2], COLORS[4], COLORS[5]][i], R, teeth, phases[i] + (i ? 0 : half), z, 0.06);
    rig.hinge(rig.frame, wheel, [x, y, z], 'z', i ? undefined : [-half, half]);
    posts(rig, x, y, z + 0.17, floor(x));
    return wheel;
  });

  const first = bodies[0];
  rig.trigger = first;
  const at = (a: number, r: number): [number, number] => [r * Math.cos(a + half), r * Math.sin(a + half)];
  const reach = hub - floor(start) - BAR;
  const [bx, by] = at(-Math.PI / 2, reach);
  const [wx, wy] = at(Math.PI / 2 - 0.1, 0.33);
  first.rod(RED, [bx, by, 0.14], 0.045, 0.98, 'z', { mass: 0.008, cue: 'latch', friction: 0.1 })
    .bar(RED, [bx, by, LIP], [0, 0, LIP], 0.038, { solid: false, mass: 0.008 })
    .rod(RED, [0, 0, (LIP + z) / 2], 0.05, z - LIP, 'z', { solid: false })
    .rod(INK, [wx, wy, z - 0.12], 0.13, 0.12, 'z', { solid: false, mass: 0.2 })
    .rod(GOLD, [wx, wy, z - 0.12], 0.08, 0.13, 'z', { solid: false });

  const [gx, gy] = centre(wheels - 1);
  crankGate(ramp, gx, bodies[wheels - 1], gy, -Math.PI / 2 + 0.06, z - 0.12);
}

/** Tall lever → bucket tips → its water turns a paddle wheel → a long rod swings the flap open. */
function waterGate({ rig, floor }: Ramp) {
  const start = 0.62, z = 1.04;
  const pailX = start + 0.36, hubX = pailX + 0.42;
  const hub = floor(hubX) + 0.56, pail = hub + 0.68;
  const flapX = Math.min(hubX + 2.75, 4.4);

  const kick = pail + 0.27;
  const axle = kick + 0.45;
  const lever = rig.body('lever', [start, axle, 0], { drag: [0, 2] });
  crossbar(lever, 0, floor(start) - axle, 0, 0.01);
  lever.rod(INK, [0, 0, (LIP + z) / 2], 0.05, z - LIP + 0.1, 'z', { solid: false, mass: 0.01 })
    .bar(RED, [0, 0, z], [0, kick - axle, z], 0.035, { solid: false, mass: 0.006 })
    .ball(GOLD, [0, kick - axle, z], 0.075, { mass: 0.01, friction: 0.1 });
  rig.hinge(rig.frame, lever, [start, axle, 0], 'z', [-0.4, 1.4]);
  rig.trigger = lever;
  posts(rig, start, axle + 0.05, 0.76, floor(start));

  // Top-heavy when full: it leans back on its stop and tips forward once nudged.
  const w = 0.42, h = 0.4, t = 0.025;
  const lean = 0.09;
  const bucket = rig.body('bucket', [pailX, pail, z], { turn: [0, 0, lean], drag: [0, 1] });
  const side = (at: [number, number, number], size: [number, number, number]) =>
    bucket.box(COLORS[0], at, size, { mass: 0.008, friction: 0.05 });
  side([0, 0.03, 0], [w, t, w]);
  for (const k of [-1, 1]) {
    side([k * w / 2, 0.03 + h / 2, 0], [t, h, w]);
    side([0, 0.03 + h / 2, k * w / 2], [w, h, t]);
  }
  bucket.rod(GOLD, [0, 0, 0], 0.05, w + 0.3, 'z', { solid: false, mass: 0.004 });
  rig.hinge(rig.frame, bucket, [pailX, pail, z], 'z', [-2.25, lean]);
  posts(rig, pailX, pail, z + 0.32, floor(pailX));

  const r = 0.062;
  let n = 0;
  for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) {
    const [dx, dy] = [(i - 1) * 0.13, 0.03 + r + 0.02 + layer * 0.128];
    rig.body('water' + n++, [pailX + dx * Math.cos(lean) - dy * Math.sin(lean), pail + dy * Math.cos(lean) + dx * Math.sin(lean), z + (k - 1) * 0.13], { drop: true, drag: [0.05, 0.4] })
      .ball(WATER, [0, 0, 0], r, { mass: 0.013, friction: 0.02, bounce: 0.05, cue: 'water' });
  }

  const R = 0.42, paddles = 10, half = 1.64, throwR = 0.22, lock = 0.2;
  const wheel = rig.body('wheel', [hubX, hub, 0], { turn: [0, 0, half], drag: [0, 0.6] });
  for (let i = 0; i < paddles; i++) {
    const a = i / paddles * TAU, c = Math.cos(a), q = Math.sin(a);
    const at = (rad: number, tan: number): [number, number, number] => [rad * c - tan * q, rad * q + tan * c, z];
    wheel.box(COLORS[4], at(0.29, 0), [0.26, 0.025, 0.4], { mass: 0.004, turn: [0, 0, a], friction: 0.05 })
      .box(COLORS[2], at(R, 0.055), [0.025, 0.13, 0.4], { mass: 0.003, turn: [0, 0, a], friction: 0.05 });
  }
  wheel.rod(COLORS[4], [0, 0, z], 0.17, 0.4, 'z', { mass: 0.02, friction: 0.05 })
    .rod(INK, [0, 0, z - 0.05], 0.05, 0.75, 'z', { solid: false })
    .rod(GOLD, [0, 0, z - 0.3], 0.27, 0.05, 'z', { solid: false, mass: 0.01 });
  rig.hinge(rig.frame, wheel, [hubX, hub, z], 'z', [0.06 - lock - half, half]);
  posts(rig, hubX, hub, z + 0.33, floor(hubX));

  // Clear cheeks keep the stream on the paddles, a tub below catches it.
  for (const k of [-1, 1]) {
    rig.frame.box(WATER, [hubX + 0.12, hub + 0.12, z + k * 0.235], [1.2, 1.15, 0.02], { glass: true, friction: 0 });
  }
  rig.frame.box(WATER, [hubX + 0.71, hub + 0.12, z], [0.02, 1.15, 0.47], { glass: true, friction: 0 });
  const tub = hub - 0.5;
  rig.frame.box(COLORS[5], [hubX + 0.1, tub, z], [1.3, 0.05, 0.62]);
  for (const k of [-1, 1]) {
    rig.frame.box(COLORS[5], [hubX + 0.1 + k * 0.65, tub + 0.1, z], [0.05, 0.24, 0.62])
      .box(COLORS[5], [hubX + 0.1, tub + 0.1, z + k * 0.31], [1.3, 0.24, 0.04]);
  }

  // The crank stands a little before dead centre: a marble that pushes on the flap only presses
  // the wheel against its stop. The water has to turn it over.
  const pinZ = z - 0.36, armR = 0.3, swing = 0.83;
  const pin: [number, number, number] = [hubX + throwR * Math.cos(lock), hub + throwR * Math.sin(lock), pinZ];
  const back = half;
  const inWheel = (x: number, y: number): [number, number] =>
    [x * Math.cos(-back) - y * Math.sin(-back), x * Math.sin(-back) + y * Math.cos(-back)];
  const [ix, iy] = inWheel(pin[0] - hubX, pin[1] - hub);
  wheel.rod(RED, [ix, iy, pinZ + 0.03], 0.045, 0.14, 'z', { solid: false, mass: 0.004 })
    .rod(INK, [-ix, -iy, z - 0.3], 0.08, 0.1, 'z', { solid: false, mass: 0.03 });
  const flapY = floor(flapX) + 0.98;
  const tip: [number, number, number] = [flapX + armR * Math.cos(Math.PI / 2 - swing), flapY + armR * Math.sin(Math.PI / 2 - swing), pinZ];
  const flap = rig.body('flap', [flapX, flapY, 0], { drag: [0, 1] });
  flap.box(CREAM, [0, -0.67, 0], [0.05, 0.42, 0.76], { mass: 0.02, cue: 'gate', friction: 0.05 });
  for (const dz of [-0.25, 0, 0.25]) flap.box(RED, [0, -0.67, dz], [0.056, 0.422, 0.11], { solid: false });
  flap.box(INK, [0, -0.3, -0.3], [0.045, 0.62, 0.05], { solid: false, mass: 0.003 })
    .box(INK, [0, -0.3, 0.3], [0.045, 0.62, 0.05], { solid: false, mass: 0.003 })
    .rod(GOLD, [0, 0, 0.17], 0.045, 1.16, 'z', { solid: false, mass: 0.006 })
    .bar(RED, [0, 0, pinZ], [tip[0] - flapX, tip[1] - flapY, pinZ], 0.035, { solid: false, mass: 0.004 });
  rig.hinge(rig.frame, flap, [flapX, flapY, 0]);
  for (const zz of [-0.53, 0.56]) rig.frame.box(INK, [flapX, flapY - 0.55, zz], [0.09, 1.2, 0.06], { solid: false });

  const dx = tip[0] - pin[0], dy = tip[1] - pin[1];
  const rod = rig.body('rod', [(pin[0] + tip[0]) / 2, (pin[1] + tip[1]) / 2, pinZ], { turn: [0, 0, Math.atan2(dy, dx)] });
  rod.box(GOLD, [0, 0, 0], [Math.hypot(dx, dy), 0.07, 0.035], { solid: false, mass: 0.02 });
  rig.hinge(wheel, rod, pin);
  rig.hinge(rod, flap, tip);
}

/** Where the running surface gives way to tone bars, as distances along the ramp. */
export const chimeSpan = (length: number): [number, number] => [0.45, Math.max(length - 0.4, 3)];

/** A staircase of sprung tone bars. The marble itself strikes each note as it drops onto the next bar. */
function toneBars({ rig, length, slope, floor }: Ramp) {
  const [from, to] = chimeSpan(length);
  const pitch = (to - from) / 7;
  const step = slope * pitch;
  const tilt = -Math.atan(slope * 0.6);
  const dish = 0.06; // Each bar is a shallow trough, like the lane.
  const thick = 0.05;
  for (let i = 0; i < 7; i++) {
    const x = from + (i + 0.5) * pitch;
    const top = floor(from + i * pitch) - 0.2 * step - 0.3 * step;
    const bar = rig.body('bar' + i, [x, top, 0]);
    for (const side of [-1, 1]) {
      bar.box(COLORS[i], [0, Math.sin(dish) * 0.195 - thick / 2, side * 0.195], [pitch - 0.025, thick, 0.392],
        { mass: 0.03, turn: [-side * dish, 0, tilt], friction: 0.3, cue: 'note', note: i });
      bar.rod(CREAM, [0, 0.012, side * 0.3], 0.03, 0.02, 'y', { solid: false });
    }
    // The spring gives a little under the marble. Its damping keeps the bar from throwing the marble up.
    rig.slide(rig.frame, bar, [0, 1, 0], [-0.03, 0.02], [0, 2700 * MARBLE_MASS, 23 * MARBLE_MASS]);
    if (!i) rig.trigger = bar;
    // Springs under every bar.
    for (const k of [-0.3, 0.3]) for (const side of [-1, 1]) {
      rig.frame.rod(INK, [x + k * pitch, top - 0.1 - k * pitch * slope * 0.6, side * 0.27], 0.035, 0.09, 'y', { solid: false });
    }
  }
  // Tall coloured resonators behind the lane, longest for the lowest note.
  for (let i = 0; i < 7; i++) {
    const x = from + (i + 0.5) * pitch, tall = 0.95 - i * 0.09;
    rig.frame.rod(COLORS[i], [x, floor(x) + tall / 2 - 0.15, LIP + 0.06], 0.085, tall, 'y', { solid: false })
      .rod(CREAM, [x, floor(x) + tall - 0.15, LIP + 0.06], 0.095, 0.05, 'y', { solid: false });
  }
}

const spread = (count: number, from: number, to: number) =>
  Array.from({ length: count }, (_, i) => from + (to - from) * i / (count - 1));

/** Flags lying down. Each stands up once the marble carries it past the balance point. */
function flags({ rig, length, floor }: Ramp) {
  spread(5, 0.6, length - 1.1).forEach((x, i) => {
    const base = floor(x), axle = base + 0.95, z = 0.86;
    const lever = rig.body('flag' + i, [x, axle, 0], { drag: [0, 1.6] });
    crossbar(lever, 0, base - axle, 0, 0.003, GOLD);
    const a = 0.75, len = 0.7;
    const [cx, cy] = [Math.cos(a), Math.sin(a)];
    lever.rod(INK, [0, 0, (LIP + z) / 2], 0.05, z - LIP + 0.1, 'z', { solid: false, mass: 0.004 })
      .bar(INK, [0, 0, z], [len * cx, len * cy, z], 0.025, { solid: false, mass: 0.004 })
      .box(COLORS[i], [0.42 * cx + 0.17 * cy, 0.42 * cy - 0.17 * cx, z], [0.4, 0.32, 0.03], { turn: [0, 0, a], mass: 0.004, friction: 0.1, cue: 'flag' })
      .rod(CREAM, [0.42 * cx + 0.17 * cy, 0.42 * cy - 0.17 * cx, z], 0.09, 0.036, 'z', { solid: false })
      .ball(GOLD, [len * cx, len * cy, z], 0.06, { mass: 0.02, cue: 'flag' });
    rig.hinge(rig.frame, lever, [x, axle, 0], 'z', [0, 1.14]);
    if (!i) rig.trigger = lever;
    posts(rig, x, axle, 0.74, base);
  });
}

/** A lever whose strut stands on a sprung carriage. Swinging it aside lets the spring go. */
function strutLatch(rig: Rig, name: string, x: number, base: number, strutZ: number, foot: number, color: number) {
  const axle = base + 0.98;
  const lever = rig.body(name, [x, axle, 0], { drag: [0, 2.5] });
  crossbar(lever, 0, base - axle, 0, 0.01, color);
  lever.rod(INK, [0, 0, (LIP + strutZ) / 2], 0.05, strutZ - LIP + 0.12, 'z', { solid: false, mass: 0.006 })
    .box(color, [0, (foot - axle) / 2, strutZ], [0.06, axle - foot, 0.07], { mass: 0.01, friction: 0.08, cue: 'latch' });
  rig.hinge(rig.frame, lever, [x, axle, 0], 'z', [-0.05, 1.5]);
  posts(rig, x, axle, 0.74, base);
  return lever;
}

/** Toasters: a strut holds the carriage down, the spring throws the slice up through its slot. */
function toasters({ rig, length, floor }: Ramp) {
  const count = length > 3.8 ? 3 : 2;
  spread(count, 0.62, length - (count > 2 ? 1.3 : 1.15)).forEach((x, i) => {
    const base = floor(x), z = 1.14, knob = 0.8;
    const foot = base + 0.6;
    const lever = strutLatch(rig, 'catch' + i, x, base, knob, foot, GOLD);
    if (!i) rig.trigger = lever;
    const [bodyX, w, h, d] = [x + 0.46, 0.7, 0.56, 0.44];
    const low = base + 0.02;
    const color = [COLORS[4], COLORS[0], COLORS[2]][i];

    const slot = 0.075;
    for (const s of [-1, 1]) {
      const wide = d / 2 - slot;
      rig.frame.box(color, [bodyX, low + h / 2, z + s * (slot + wide / 2)], [w, h, wide], { friction: 0.05 })
        .box(color, [bodyX + s * (w / 2 - 0.03), low + h / 2, z], [0.05, h, 2 * slot], { friction: 0.05, solid: s > 0 });
    }
    rig.frame.box(INK, [bodyX, low + h, z], [w - 0.1, 0.012, 2 * slot], { solid: false })
      .box(INK, [bodyX, low - 0.05, z], [w + 0.06, 0.1, d + 0.06], { solid: false })
      .rod(CREAM, [bodyX + 0.2, low + 0.2, z - d / 2], 0.075, 0.05, 'z', { solid: false });
    posts(rig, bodyX, low - 0.08, z, base);

    const carriage = rig.body('carriage' + i, [x, foot - 0.2, z], { drag: [0.3, 0] });
    carriage.box(INK, [0, 0, knob - z], [0.1, 0.4, 0.09], { mass: 0.012, friction: 0.08, cue: 'toast' })
      .box(CREAM, [0, 0.13, knob - z - 0.055], [0.14, 0.08, 0.04], { solid: false })
      .box(INK, [0, -0.17, (knob - z) / 2], [0.09, 0.05, z - knob + 0.08], { solid: false })
      .box(INK, [0.4, -0.17, 0], [0.74, 0.03, 0.09], { mass: 0.008, friction: 0.05, cue: 'toast' });
    rig.slide(rig.frame, carriage, [0, 1, 0], [-0.002, 0.27], [0.3, 9.5, 0.03]);
    const slice = rig.body('slice' + i, [bodyX, foot - 0.355 + 0.25, z], { drag: [0.1, 0.5] });
    slice.box(0xac531e, [0, 0, 0], [0.56, 0.5, 0.11], { mass: 0.05, friction: 0.05, cue: 'toast' })
      .box(0xffd681, [0, 0, 0], [0.47, 0.41, 0.122], { solid: false })
      .box(0xfff5ac, [0.02, 0.03, 0], [0.2, 0.17, 0.134], { solid: false, turn: [0, 0, 0.35] });
  });
}

/** Water pistols: the same strut, a sprung piston and a barrel full of drops, shooting over the lane. */
function fountains({ rig, length, floor }: Ramp) {
  const count = Math.min(5, Math.max(3, Math.floor((length - 0.7) / 0.95)));
  spread(count, 0.55, length - 0.75).forEach((x, i) => {
    const base = floor(x);
    const lean = 0.42;
    const up: [number, number] = [Math.cos(lean), -Math.sin(lean)]; // y, z
    const foot = base + 0.42, tabZ = 0.98;
    const lever = strutLatch(rig, 'catch' + i, x, base, tabZ, foot, COLORS[i]);
    if (!i) rig.trigger = lever;

    // The barrel stands next to the strut. The tab of the piston sticks out through its side.
    const bx = x - 0.2, bore = 0.062, wall = 0.02;
    const seat: [number, number] = [foot - 0.06, tabZ];
    const along = (k: number, side = 0): [number, number, number] =>
      [bx, seat[0] + up[0] * k + Math.sin(lean) * side, seat[1] + up[1] * k + Math.cos(lean) * side];
    const long = 0.86, mid = 0.3;
    for (const s of [-1, 1]) {
      rig.frame.box(WATER, along(mid, s * (bore + wall / 2)), [2 * bore + 2 * wall, long, wall], { turn: [-lean, 0, 0], glass: true, friction: 0 });
    }
    rig.frame.box(WATER, [bx - bore - wall / 2, along(mid)[1], along(mid)[2]], [wall, long, 2 * bore], { turn: [-lean, 0, 0], glass: true, friction: 0 });
    const rim = along(0.52);
    rig.frame.box(WATER, [bx + bore + wall / 2, rim[1], rim[2]], [wall, long - 0.44, 2 * bore], { turn: [-lean, 0, 0], glass: true, friction: 0 })
      .rod(COLORS[i], along(mid + long / 2 - 0.02), 0.105, 0.05, 'y', { turn: [-lean, 0, 0], solid: false })
      .rod(COLORS[i], along(mid - long / 2), 0.12, 0.08, 'y', { turn: [-lean, 0, 0], solid: false });
    posts(rig, bx, along(mid - long / 2)[1], along(mid - long / 2)[2], base);

    const piston = rig.body('piston' + i, along(0), { drag: [0.2, 0] });
    piston.box(CREAM, [0, 0, 0], [0.115, 0.05, 0.115], { turn: [-lean, 0, 0], mass: 0.008, friction: 0, cue: 'piston' })
      .box(GOLD, [0.13, 0.03, 0], [0.21, 0.06, 0.09], { mass: 0.006, friction: 0.08, cue: 'piston' });
    rig.slide(rig.frame, piston, [0, up[0], up[1]], [-0.002, 0.26], [0.3, 17, 0.02]);
    for (let k = 0; k < 4; k++) {
      rig.body('jet' + i + '_' + k, along(0.03 + 0.058 + k * 0.117), { drop: true, bullet: true })
        .ball(WATER, [0, 0, 0], 0.057, { mass: 0.004, friction: 0, cue: 'water' });
    }
  });
}

/** Butter knife drawbridge: the lever pushes a long bolt from under the peg and the blade drops. */
export function knifeBridge({ rig, length, slope }: Ramp, approach: number) {
  const raised = 0.56;
  const tilt = -Math.atan(slope);
  const long = length * Math.hypot(1, slope);
  const z = 0.78;

  const knife = rig.body('knife', [0, 0, 0], { turn: [0, 0, raised], drag: [0, 0.5] });
  const dish = 0.06, thick = 0.06;
  for (const side of [-1, 1]) {
    const y = Math.sin(dish) * 0.2 - thick / 2;
    knife.box(0xdfe7ee, [long * 0.62, y, side * 0.2], [long * 0.76, thick, 0.402], { turn: [-side * dish, 0, 0], mass: 0.05, friction: 0.3, cue: 'knife' })
      .box(0x8d6e63, [long * 0.12, y, side * 0.2], [long * 0.24, thick, 0.402], { turn: [-side * dish, 0, 0], mass: 0.02, friction: 0.3, cue: 'knife' })
      .box(0xb9c8d4, [long / 2, 0.055, side * 0.42], [long, 0.13, 0.035], { mass: 0.01, friction: 0.05, cue: 'knife' });
  }
  for (const x of [0.25, 0.62]) knife.rod(GOLD, [x, 0.012, 0], 0.05, 0.03, 'y', { solid: false });
  const peg = 0.46;
  knife.rod(GOLD, [peg, -0.02, 0.6], 0.035, 0.5, 'z', { mass: 0.006, friction: 0.05, cue: 'latch' })
    .rod(RED, [0, 0, 0], 0.07, 1.02, 'z', { solid: false });
  rig.hinge(rig.frame, knife, [0, 0, 0], 'z', [tilt - 0.05, raised + 0.02]);

  // Peg in the raised position, the bolt carries it from below.
  const px = peg * Math.cos(raised) + 0.02 * Math.sin(raised);
  const py = peg * Math.sin(raised) - 0.02 * Math.cos(raised);
  const top = py - 0.035;
  // Far enough up the ramp for the blade to be down in time.
  const start = -3, base = -approach * start, axle = base + 0.98;
  const bolt = rig.body('bolt', [px, top - 0.03, z], { drag: [5, 0] });
  const back = start + 0.1 - px;
  bolt.box(GOLD, [-0.02, 0, 0], [0.13, 0.06, 0.1], { mass: 0.01, friction: 0.05, cue: 'latch' })
    .box(GOLD, [-0.055, 0.02, -0.055], [0.06, 0.06, 0.06], { solid: false })
    .bar(GOLD, [-0.05, 0, 0], [back, base + 0.5 - top + 0.03, 0], 0.03, { solid: false, mass: 0.016 })
    .box(GOLD, [back, base + 0.5 - top + 0.03, 0], [0.05, 0.2, 0.13], { mass: 0.004, friction: 0.05, cue: 'latch' });
  rig.slide(rig.frame, bolt, [1, 0, 0], [0, 0.34]);
  const lever = rig.body('lever', [start, axle, 0], { drag: [0, 2.5] });
  crossbar(lever, 0, base - axle, 0, 0.01);
  lever.rod(INK, [0, 0, (LIP + z) / 2], 0.05, z - LIP + 0.12, 'z', { solid: false, mass: 0.004 })
    .bar(RED, [0, 0, z], [0, -0.5, z], 0.035, { solid: false, mass: 0.004 })
    .ball(RED, [0, -0.5, z], 0.06, { mass: 0.006, friction: 0.05, cue: 'latch' });
  rig.hinge(rig.frame, lever, [start, axle, 0], 'z', [-0.05, 1.5]);
  rig.trigger = lever;
  posts(rig, start, axle, 0.74, base);
  for (const x of [start + 0.5, -0.45]) rig.frame.box(INK, [x, -approach * x + 0.2, z + 0.1], [0.08, 0.9, 0.05], { solid: false });

  // The blade comes down on a rest at its near end and on a pat of butter at the far end, so the hinge carries nothing.
  // They are a body of their own, because hinged bodies pass through their frame.
  const under = (x: number, height: number, sink: number): Vec3 => [x, -slope * x - sink - height / 2, 0];
  rig.body('bearings', [0, 0, 0], { fixed: true })
    .box(TIMBER, under(0.24, 0.16, 0.06), [0.4, 0.16, 0.8], { turn: [0, 0, tilt], friction: 0.4, cue: 'knife' })
    .box(0xfff176, under(length - 0.12, 0.3, 0.063), [0.34, 0.3, 1.02], { turn: [0, 0, tilt], friction: 0.4, cue: 'knife' });
}

/** The tin at the end of the course. It is loose, so arriving marbles make it rattle or bob. */
export function goalCan([x, , z]: Vec3, afloat: boolean): Rig {
  const mass = 0.9, lift = 28, sides = 12, radius = 1.09, wall = 0.04;
  const draught = afloat ? mass * 9.81 / lift : 0;
  const rig = new Rig('can', [x, -draught, z], 0);
  const can = rig.body('can', [0, 0, 0], { awake: afloat });
  const tin = { hidden: true, bounce: 0.45, cue: 'can' } as const;
  can.rod(0, [0, 0.06, 0], radius, 0.12, 'y', { ...tin, mass: mass / 3, friction: 0.5 });
  for (let i = 0; i < sides; i++) {
    const a = i / sides * TAU;
    can.box(0, [Math.cos(a) * radius, 0.86, Math.sin(a) * radius],
      [2 * wall, 1.72, 2 * (radius * Math.tan(Math.PI / sides) + wall)],
      { ...tin, mass: mass * 2 / 3 / sides, friction: 0.2, turn: [0, -a, 0] });
  }
  // The swimming ring lies on the water, so it steadies the can like a wide raft.
  const ring = 1.78;
  if (afloat) rig.hulls.push({ body: can, keel: 0, halfLength: ring, halfWidth: ring, lift, damping: 5, current: 0, grip: 5 });
  return rig.weigh(SCALE);
}

export const buildRig: Record<Exclude<Machine, 'knife' | 'ferry' | 'lift' | 'pendulum' | 'seesaw' | 'balltrack' | 'jackbox'>, (ramp: Ramp) => void> = {
  domino: dominoCrossing, gears: gearGate, bucket: waterGate,
  chimes: toneBars, flags, toast: toasters, fountains,
};
