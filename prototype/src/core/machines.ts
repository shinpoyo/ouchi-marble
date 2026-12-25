import type { CourseDef, CourseId, GimmickDef, LineSegmentDef, Machine, MarbleCount, SegmentDef } from '../types';
import { duckFerry, showerLift } from './bathRigs';
import { ballTrackTower, jackInTheBox, pendulumBell, seesawCatapult } from './extraRigs';
import { buildRig, chimeSpan, goalCan, knifeBridge, rampOf } from './machineRigs';
import type { Rig } from './rig';
import { computeSegmentFrame, getSegmentLength, type SegmentFrame } from './trackMath';

const labels: Record<Machine, string> = {
  domino: 'ドミノ ふみきり', gears: 'はぐるま ゲート', bucket: 'バケツの すいもん',
  chimes: 'にじいろ もっきん', flags: 'パタパタ はた', toast: 'トースト れんさ', fountains: 'みずでっぽう トンネル',
  knife: 'バターナイフ はねばし', ferry: 'アヒル ボート わたし', lift: 'シャワー てんびん リフト',
  pendulum: 'ふりこ ベル', seesaw: 'てんびん カタパルト',
  balltrack: 'ジグザグ ころころ ゲート', jackbox: 'かざぐるま びっくりばこ',
};

const placements: Record<CourseId, [string, Machine, number?][]> = {
  desk: [
    ['desk_upper_11', 'domino'], ['desk_upper_7', 'chimes'], ['desk_upper_3', 'gears'],
    ['desk_upper_2', 'seesaw'], ['desk_upper_1', 'flags'],
    ['desk_s2', 'balltrack'], ['desk_s4', 'pendulum', 2.6], ['desk_s5', 'chimes'], ['desk_s6', 'jackbox'],
  ],
  breakfast: [
    ['breakfast_upper_13', 'gears'], ['breakfast_upper_12', 'jackbox'], ['breakfast_upper_11', 'toast'],
    ['breakfast_upper_9', 'domino'], ['breakfast_upper_8', 'balltrack'], ['breakfast_upper_7', 'chimes'],
    ['breakfast_upper_5', 'pendulum'], ['breakfast_upper_1', 'flags'],
    ['bf_s0', 'knife'], ['bf_s3', 'toast'], ['bf_s5', 'seesaw', 1.25],
  ],
  bath: [
    ['bath_upper_13', 'bucket'], ['bath_upper_12', 'seesaw'], ['bath_upper_11', 'fountains'],
    ['bath_upper_7', 'chimes'], ['bath_upper_3', 'gears'], ['bath_s0', 'pendulum'],
    ['bath_s3', 'ferry'], ['bath_s5', 'lift'],
  ],
};

export function buildMachines(id: CourseId, segments: SegmentDef[]): GimmickDef[] {
  return placements[id].map(([key, machine, startHint]) => {
    const segIndex = segments.findIndex(s => s.id === key);
    const seg = segments[segIndex];
    if (seg?.kind !== 'line') throw new Error('Missing ramp for ' + key);
    const len = getSegmentLength(seg);
    const triggerT = startHint !== undefined ? Math.min(0.85, startHint / len) : machine === 'knife' ? 0.28 : 0.1;
    return { id: key + '_' + machine, name: labels[machine], machine, segIndex, triggerT };
  });
}

export interface LaneSection extends SegmentFrame {
  /** How far the floor of the lane is cut away here, below the walls. */
  sink: number;
}

/** Cross-sections along one piece of lane, with the pits that hold the tone bars. */
export function laneSections(course: CourseDef, index: number, spacing: number): LaneSection[] {
  const seg = course.segments[index];
  const steps = Math.max(8, Math.ceil(getSegmentLength(seg) / spacing));
  const stops = Array.from({ length: steps + 1 }, (_, i) => ({ t: i / steps, sink: 0 }));
  if (seg.kind === 'line' && course.gimmicks.some(g => g.segIndex === index && g.machine === 'chimes')) {
    const length = Math.hypot(seg.to[0] - seg.from[0], seg.to[2] - seg.from[2]);
    const [a, b] = chimeSpan(length).map(x => x / length);
    const depth = 0.17;
    for (const s of stops) if (s.t > a && s.t < b) s.sink = depth;
    stops.push({ t: a, sink: 0 }, { t: a + 1e-5, sink: depth }, { t: b - 1e-5, sink: depth }, { t: b, sink: 0 });
    stops.sort((p, q) => p.t - q.t);
  }
  return stops.map(({ t, sink }) => ({ ...computeSegmentFrame(seg, t), sink }));
}

/** Every rigid part of the machines of a course and its goal. Physics and rendering share these. */
export function buildRigs(course: CourseDef, count: MarbleCount, radius = 0.25): Rig[] {
  const rigs = course.gimmicks.map(({ id, machine, segIndex, triggerT }) => {
    if (machine === 'ferry') return duckFerry(id, count);
    if (machine === 'lift') return showerLift(id, count);
    const seg = course.segments[segIndex] as LineSegmentDef;
    const ramp = rampOf(seg, id, radius);
    if (machine === 'knife') {
      const bridge = rampOf(course.segments[segIndex + 1] as LineSegmentDef, id, radius);
      knifeBridge(bridge, ramp.slope);
      return bridge.rig;
    }
    const startHint = triggerT > 0.15 ? triggerT * ramp.length : undefined;
    switch (machine) {
      case 'pendulum': pendulumBell(ramp, startHint); return ramp.rig;
      case 'seesaw': seesawCatapult(ramp, startHint); return ramp.rig;
      case 'balltrack': ballTrackTower(ramp); return ramp.rig;
      case 'jackbox': jackInTheBox(ramp, startHint); return ramp.rig;
      default: buildRig[machine](ramp); return ramp.rig;
    }
  });
  return [...rigs, goalCan(course.goalCanPos, course.id === 'bath')];
}
