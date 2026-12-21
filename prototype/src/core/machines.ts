import type { CourseId, GimmickDef, Machine, SegmentDef } from '../types';

export const GATE_T = 0.84;
export const hasGate = (kind?: Machine) =>
  kind === 'domino' || kind === 'gears' || kind === 'bucket';

// Key positions along the rail. Gated mechanisms use one input plate.
export const MACHINE_SPAN = 0.84;
const beats = (count: number, start: number, end: number) =>
  Array.from({ length: count }, (_, i) => start + (end - start) * i / (count - 1));
export const keyOffsets: Record<Machine, number[]> = {
  domino: [0], gears: [0], bucket: [0], chimes: beats(7, 0.03, 0.88),
  flags: beats(5, 0.03, 0.77), toast: beats(3, 0.05, 0.68), fountains: beats(5, 0.03, 0.76),
};

export const strikeCount: Record<Machine, number> = {
  domino: 7, gears: 10, bucket: 6, chimes: 7, flags: 5, toast: 3, fountains: 5,
};
export const gateClearance = 0.42;
export const gateTravel = 0.95;
export const reelRadius = 0.18;
export const pulleyRadius = 0.18;
export const relayRadius = 0.19;
export const tileHeight = 0.78;
export const tileThickness = 0.105;

// Dimensions are shared by the solver and the model, in the local frame of the rail.
export function relayLayout(length: number, triggerT: number) {
  const start = length * triggerT;
  const span = length * (GATE_T - triggerT);
  const first = start + 0.29;
  const pitch = (span * 0.49 - 0.29) / (strikeCount.domino - 1);
  const last = first + pitch * (strikeCount.domino - 1);
  const offset = 0.53;
  const ballX = last + offset;
  const basketX = start + span - 2 * pulleyRadius;
  const run = basketX - ballX;
  const fall = run * 0.24;
  const startY = 0.24;
  const drop = 0.22;
  return { first, pitch, offset, ballX, basketX, run, fall, startY, drop };
}

const labels: Record<Machine, string> = {
  domino: 'ドミノ ふみきり', gears: 'はぐるま ゲート', bucket: 'バケツの すいもん',
  chimes: 'にじいろ もっきん', flags: 'パタパタ はた', toast: 'トースト れんさ', fountains: 'ふんすい トンネル',
};

const placements: Record<CourseId, [string, Machine][]> = {
  desk: [
    ['desk_upper_11', 'domino'], ['desk_upper_7', 'chimes'], ['desk_upper_3', 'gears'],
    ['desk_upper_1', 'flags'], ['desk_s2', 'domino'], ['desk_s5', 'chimes'],
  ],
  breakfast: [
    ['breakfast_upper_13', 'gears'], ['breakfast_upper_11', 'toast'],
    ['breakfast_upper_9', 'domino'], ['breakfast_upper_7', 'chimes'],
    ['breakfast_upper_1', 'flags'], ['bf_s3', 'toast'],
  ],
  bath: [
    ['bath_upper_13', 'bucket'], ['bath_upper_11', 'fountains'],
    ['bath_upper_7', 'chimes'], ['bath_upper_3', 'gears'], ['bath_s1', 'fountains'],
  ],
};

export function buildMachines(id: CourseId, segments: SegmentDef[]): GimmickDef[] {
  return placements[id].map(([key, machine]) => {
    const segIndex = segments.findIndex(s => s.id === key);
    const seg = segments[segIndex];
    if (!seg || seg.kind !== 'line') throw new Error('Missing ramp for ' + key);
    return {
      id: key + '_' + machine, name: labels[machine], machine, segIndex, triggerT: 0.1,
    };
  });
}
