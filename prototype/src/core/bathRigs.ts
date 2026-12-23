import type { MarbleCount } from '../types';
import { COLORS, CREAM, GOLD, INK, WATER } from './machineRigs';
import { Rig, type RigBody } from './rig';

const RED = COLORS[0], DUCK = 0xffd54f, WING = 0xffb52e, BEAK = 0xff7043;
/** Weight of one marble (N) as set by its radius and density. */
const LOAD = 2.25;

/** All bath rigs use world X and Y. Z points away from the camera, starting at the lane. */
const LANE_Z = 0.6;

export const FERRY = { dock: -0.6, deck: 1.75, travel: 2.1, floor: 0.72, pier: 0.37 };
export const LIFT = { entry: 4.8, length: 1.62, low: 0.1, high: 2.42 };

/** A trough of two plates that slopes down towards +X. */
function trough(body: RigBody, color: number, x: number, y: number, length: number, slope: number, mass: number, friction = 0.3) {
  const dish = 0.06, thick = 0.05;
  for (const side of [-1, 1]) {
    body.box(color, [x, y + Math.sin(dish) * 0.2 - thick / 2, side * 0.2], [length, thick, 0.402],
      { turn: [-side * dish, 0, -Math.atan(slope)], mass: mass / 2, friction, cue: 'dock' });
  }
}

/** The duck floats. Its load presses the horn below the mooring bar, then the current takes it across. */
export function duckFerry(id: string, count: MarbleCount): Rig {
  const rig = new Rig(id, [0, 0, LANE_Z], 0, -1);
  const { dock, deck, travel, floor, pier } = FERRY;
  const cx = dock + 0.02 + deck / 2;
  const slope = 0.08, lift = 110, mass = 0.9;
  const stern = floor - 0.035;
  const mid = stern - slope * deck / 2;
  const draught = mass * 9.81 / lift;
  const keel = -mid - draught;

  const hull = rig.body('duck', [cx, mid, 0], { guided: true, awake: true });
  trough(hull, CREAM, 0, 0, deck, slope, 0.3);
  for (const side of [-1, 1]) {
    hull.box(DUCK, [0, 0.08, side * 0.45], [deck, 0.44, 0.06], { mass: 0.05, friction: 0.05, cue: 'dock' });
  }
  const end = deck / 2 - 0.02;
  hull.prism(DUCK, [[-end, -0.13], [-end, keel + 0.2], [0.2 - end, keel], [end - 0.2, keel], [end, keel + 0.2], [end, -0.13]],
    0, 0.94, { mass: 0.5, friction: 0.02, cue: 'dock' });

  // Folding bow: hinged at the deck, locked by a hook until the pier lifts it.
  const bow = deck / 2, bowY = -slope * bow;
  const flapAt: [number, number, number] = [cx + bow + 0.01, mid + bowY - 0.012, 0];
  const flap = rig.body('flap', flapAt, { drag: [0, 1], awake: true });
  flap.box(BEAK, [0.03, 0.15, 0], [0.028, 0.3, 0.5], { turn: [0, 0, -0.1], mass: 0.02, friction: 0.3, cue: 'dock' })
    .rod(GOLD, [0.045, 0.2, 0.4], 0.025, 0.32, 'z', { mass: 0.002, friction: 0.05 });
  rig.hinge(hull, flap, flapAt, 'z', [-2.1, 0.02]);
  // The pin pushes the hook above its pivot, so the load only presses it further down.
  const hookAt: [number, number, number] = [cx + bow - 0.42, mid + bowY + 0.12, 0.54];
  const hook = rig.body('hook', hookAt, { drag: [0, 3], awake: true });
  hook.bar(GOLD, [0, 0, 0], [0.4, 0.15, 0], 0.025, { solid: false, mass: 0.01 })
    .bar(GOLD, [0.4, 0.15, 0], [0.74, 0.15, 0.12], 0.025, { solid: false, mass: 0.006 })
    .box(GOLD, [0.53, 0.085, 0], [0.04, 0.13, 0.05], { mass: 0.004, friction: 0.05, cue: 'latch' })
    .ball(RED, [0.74, 0.15, 0.12], 0.045, { mass: 0.004, friction: 0.05, cue: 'latch' });
  rig.hinge(hull, hook, hookAt, 'z', [-0.01, 1]);

  // Head, wings and tail.
  hull.ball(DUCK, [bow - 0.3, 0.68, 0.72], 0.33, { solid: false })
    .rod(DUCK, [bow - 0.36, 0.32, 0.66], 0.17, 0.5, 'y', { solid: false })
    .prism(BEAK, [[bow - 0.06, 0.55], [bow + 0.3, 0.6], [bow + 0.27, 0.66], [bow - 0.06, 0.73]], 0.72, 0.26, { solid: false })
    .ball(INK, [bow - 0.09, 0.79, 0.52], 0.05, { solid: false })
    .ball(INK, [bow - 0.09, 0.79, 0.92], 0.05, { solid: false });
  for (const side of [-1, 1]) {
    hull.prism(WING, [[-0.72, 0.14], [-0.6, -0.12], [-0.28, -0.24], [0.08, -0.2], [0.24, -0.02], [0.12, 0.12]], side * 0.51, 0.07, { solid: false });
  }

  // Mooring: only a full load lowers the horn far enough to slip under the bar.
  const sink = LOAD / lift;
  const hornX = cx, hornTop = mid + 0.42;
  hull.box(RED, [0, 0.36, 0.56], [0.08, 0.12, 0.16], { mass: 0.004, friction: 0.01, cue: 'latch' });
  const under = hornTop - (count - 0.5) * sink;
  rig.frame.box(RED, [hornX + 0.075, under + 0.14, 0.6], [0.06, 0.28, 0.34], { friction: 0.01, cue: 'latch' });
  const pile = rig.frame;
  pile.rod(INK, [hornX + 0.075, 0.2, 0.82], 0.06, 1.5, 'y', { solid: false });

  rig.hulls.push({ body: hull, keel, halfLength: deck / 2, halfWidth: 0, lift, damping: 9, current: 1.4, grip: 0.75 });
  rig.trigger = hull;

  // Pier: a fender for the bow, a sill for the flap and a cam that lifts the hook.
  const berth = cx + travel + bow;
  rig.frame.box(INK, [berth + 0.12, 0.08, 0], [0.16, 0.42, 1.1], { friction: 0, cue: 'dock' })
    .box(CREAM, [berth + 0.25, pier - 0.04, 0], [0.1, 0.12, 0.8], { friction: 0.3, cue: 'dock' });
  // The nose of the cam lies low enough for a bow that dips under a full load.
  const [foot, top]: [number, number, number][] = [[berth - 0.06, mid + bowY - 0.1, 0.66], [berth + 0.42, mid + bowY + 0.34, 0.66]];
  rig.frame.box(COLORS[4], [(foot[0] + top[0]) / 2, (foot[1] + top[1]) / 2, 0.66],
    [Math.hypot(top[0] - foot[0], top[1] - foot[1]), 0.06, 0.12],
    { turn: [0, 0, Math.atan2(top[1] - foot[1], top[0] - foot[0])], friction: 0, cue: 'latch' })
    .bar(INK, [berth + 0.36, -0.6, 0.66], [berth + 0.36, top[1] - 0.08, 0.66], 0.05, { solid: false });
  return rig;
}

/** A pair of scales as a lift: the shower fills the pail until it outweighs the marbles. */
export function showerLift(id: string, count: MarbleCount): Rig {
  const rig = new Rig(id, [0, 0, LANE_Z], 0, -1);
  const { entry, length, low, high } = LIFT;
  const travel = high - low;
  const slope = 0.09;
  const cx = entry + 0.02 + length / 2;
  const back = 1.2; // Plane of the beam, behind the lane.

  const cage = rig.body('cage', [cx, low, 0], { drag: [0.3, 0] });
  const front = length / 2;
  trough(cage, CREAM, 0, slope * front, length, slope, 0.14);
  for (const side of [-1, 1]) {
    cage.box(COLORS[4], [0, slope * front + 0.1, side * 0.43], [length, 0.3, 0.04], { mass: 0.02, friction: 0.05, cue: 'dock' });
  }
  cage.box(INK, [0, 0.62, 0.5], [0.08, 1.1, 0.06], { solid: false, mass: 0.03 })
    .box(INK, [0, 1.14, (0.5 + back) / 2], [0.08, 0.07, back - 0.44], { solid: false, mass: 0.02 });
  // Iron discs keep the cage down until every marble had time to roll in.
  const discs = count > 1 ? 4 : 1;
  for (let i = 0; i < discs; i++) {
    cage.rod(i % 2 ? RED : GOLD, [0, 0.24 + i * 0.15, 0.55], 0.15, 0.1, 'x', { solid: false, mass: 0.08 });
  }
  rig.slide(rig.frame, cage, [0, 1, 0], [0, travel]);
  for (const dx of [-0.09, 0.09]) rig.frame.box(INK, [cx + dx, 1.75, 0.62], [0.05, 4.1, 0.06], { solid: false });

  // Fixed front of the shaft up to the edge of the upper lane.
  rig.frame.box(WATER, [cx + front + 0.035, high / 2 - 0.004, 0], [0.04, high, 0.86], { friction: 0, glass: true, cue: 'dock' });

  // The beam reaches back over the quay. The cage hangs on its right end, the pail on its left.
  const link = 0.7, a1 = 2, a2 = 1.6;
  const eye = low + 1.14;
  const alpha = Math.asin(travel / 2 / a1);
  const pivotX = cx - a1 * (1 + Math.cos(alpha)) / 2, pivotY = eye + link + travel / 2;
  const endX = pivotX + a1 * Math.cos(alpha), endY = pivotY - a1 * Math.sin(alpha);
  const beam = rig.body('beam', [pivotX, pivotY, back], { turn: [0, 0, -alpha], drag: [0, 0.5] });
  beam.box(RED, [(a1 - a2) / 2, 0, 0], [a1 + a2 + 0.1, 0.13, 0.06], { solid: false, mass: 0.12 })
    .rod(GOLD, [0, 0, 0], 0.13, 0.14, 'z', { solid: false, mass: 0.02 })
    .rod(GOLD, [a1, 0, 0], 0.06, 0.12, 'z', { solid: false })
    .rod(GOLD, [-a2, 0, 0], 0.06, 0.12, 'z', { solid: false });
  // An oil damper in the bearing keeps the ride gentle.
  rig.hinge(rig.frame, beam, [pivotX, pivotY, back], 'z', [-alpha, alpha], [0, 0, 10]);
  rig.frame.box(INK, [pivotX, pivotY / 2 - 0.1, back + 0.14], [0.16, pivotY + 0.3, 0.1], { solid: false });

  const lean = Math.atan2(endX - cx, endY - eye);
  const rod = Math.hypot(endX - cx, endY - eye);
  const tie = rig.body('tie', [(cx + endX) / 2, (eye + endY) / 2, back - 0.09], { turn: [0, 0, -lean] });
  tie.box(GOLD, [0, 0, 0], [0.05, rod, 0.03], { solid: false, mass: 0.02 });
  rig.hinge(cage, tie, [cx, eye, back - 0.09]);
  rig.hinge(beam, tie, [endX, endY, back - 0.09]);

  // The pail hangs from its handle and swings freely.
  const px = pivotX - a2 * Math.cos(alpha), py = pivotY + a2 * Math.sin(alpha);
  const pail = rig.body('pail', [px, py, back], { drag: [0, 2.2] });
  const [w, h, d] = [0.84, 0.56, 0.64], t = 0.03, drop = 0.34;
  pail.box(COLORS[5], [0, -drop - h, 0], [w, t, d], { mass: 0.08, friction: 0.1, cue: 'water' });
  for (const side of [-1, 1]) {
    pail.box(COLORS[5], [side * w / 2, -drop - h / 2, 0], [t, h, d], { mass: 0.03, friction: 0.05, cue: 'water' })
      .box(COLORS[5], [0, -drop - h / 2, side * d / 2], [w, h, t], { mass: 0.03, friction: 0.05, cue: 'water' })
      .bar(GOLD, [0, 0, side * d / 2], [0, -drop, side * d / 2], 0.022, { solid: false, mass: 0.005 });
  }
  pail.rod(GOLD, [0, 0, 0], 0.025, d, 'z', { solid: false, mass: 0.005 });
  rig.hinge(beam, pail, [px, py, back], 'z', [-1.4, 1.4]);

  // Tap: a bar across the pier that stays over once it has been pushed.
  const tapX = entry - 0.72, base = low + slope * length + 0.075, axle = base + 0.95;
  const tap = rig.body('tap', [tapX, axle, 0], { drag: [0, 1.6] });
  const a = 1.1, reach = 0.5; // Well past its balance point by the time a marble fits underneath.
  tap.rod(COLORS[1], [0, 0.345 - 0.95, 0.14], 0.045, 0.98, 'z', { mass: 0.003, cue: 'latch', friction: 0.1 })
    .bar(COLORS[1], [0, 0.345 - 0.95, 0.62], [0, 0, 0.62], 0.038, { solid: false, mass: 0.002 })
    .rod(INK, [0, 0, 0.72], 0.05, 0.36, 'z', { solid: false, mass: 0.004 })
    .bar(COLORS[1], [0, 0, 0.86], [reach * Math.cos(a), reach * Math.sin(a), 0.86], 0.035, { solid: false, mass: 0.004 })
    .ball(COLORS[1], [reach * Math.cos(a), reach * Math.sin(a), 0.86], 0.09, { mass: 0.03, cue: 'latch' });
  rig.hinge(rig.frame, tap, [tapX, axle, 0], 'z', [0, 1.14]);
  rig.trigger = tap;
  rig.frame.box(INK, [tapX, axle / 2, 0.76], [0.09, axle + 0.1, 0.09], { solid: false });

  const rose: [number, number, number] = [px - 0.1, py + 1.1, back];
  const ballast = 0.23 + discs * 0.08 + 0.02;
  const need = (ballast + count * 0.229) * a1 / a2 - 0.215 + 0.42;
  const each = 0.055;
  const drops = Array.from({ length: Math.round(need / each) }, (_, i) =>
    rig.body('drop' + i, [rose[0], rose[1] + 1, rose[2]], { drop: true, piped: true, drag: [0.05, 0.5] })
      .ball(WATER, [0, 0, 0], 0.087, { mass: each, friction: 0.03, bounce: 0.05, cue: 'water' }));
  rig.showers.push({ valve: tap, opens: 0.7, at: rose, interval: 1 / 11, drops });
  rig.frame.rod(CREAM, [rose[0], rose[1] + 0.13, rose[2]], 0.3, 0.12, 'y', { solid: false })
    .rod(INK, [rose[0], rose[1] + 0.05, rose[2]], 0.27, 0.05, 'y', { solid: false })
    .rod(CREAM, [rose[0], rose[1] + 0.3, rose[2]], 0.1, 0.3, 'y', { solid: false })
    .rod(CREAM, [rose[0], rose[1] + 0.42, rose[2] + 2.9], 0.09, 5.9, 'z', { solid: false });
  return rig;
}
