import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import type { CourseId, Machine, MarbleCount } from '../types';
import { getCourse } from './courses';
import { buildRigs } from './machines';
import { initRapier } from './physicsRuntime';
import { PhysicsCourseWorld } from './physicsWorld';
import { movingParts, type Rig } from './rig';
import { computeSegmentFrame } from './trackMath';

beforeAll(async () => { await initRapier(); });

/** Take parts out of a machine, as if a child had put them in a pocket. */
function takeOut(rig: Rig, name: RegExp) {
  const gone = rig.bodies.filter(b => name.test(b.name));
  expect(gone.length, 'parts to take out').toBeGreaterThan(0);
  for (const body of gone) rig.bodies.splice(rig.bodies.indexOf(body), 1);
  for (const { a, b } of [...rig.joints]) {
    if (gone.includes(a) || gone.includes(b)) rig.joints.splice(rig.joints.findIndex(j => j.a === a && j.b === b), 1);
  }
  for (const shower of rig.showers) shower.drops = shower.drops.filter(d => !gone.includes(d));
}

function quatAngle(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) {
  const dot = Math.min(1, Math.abs(
    a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2] + a[i + 3] * b[j + 3],
  ));
  return 2 * Math.acos(dot);
}

/** Roll one marble towards a machine. Does it reach the lane behind it? */
function getsThrough(id: CourseId, machine: Machine, builtFor: MarbleCount, speed: number, change?: (rig: Rig) => void) {
  const course = getCourse(id);
  const { segments } = course;
  const { marbleRadius, trackWidth, fixedDt } = DEFAULT_BALANCE_CONFIG;
  const gimmick = course.gimmicks.find(g => g.machine === machine)!;
  const rigs = buildRigs(course, builtFor, marbleRadius);
  change?.(rigs.find(r => r.id === gimmick.id)!);
  const world = new PhysicsCourseWorld(course, rigs, marbleRadius, trackWidth, 1, fixedDt);
  try {
    for (let i = 0; i < 48; i++) world.step(fixedDt);
    world.release();
    const onBoard = machine === 'ferry' || machine === 'lift';
    const start = computeSegmentFrame(segments[gimmick.segIndex - (onBoard ? 1 : 0)], onBoard ? 0.1 : 0.02);
    // Hold the marble until the start gate is out of the way.
    for (let i = 0; i < 22; i++) {
      world.setMarbleBodyPose(0, start.pos);
      world.step(fixedDt);
    }
    const [vx, vy, vz] = start.tangent;
    world.setMarbleBodyPose(0, start.pos, [vx * speed, vy * speed, vz * speed]);
    let next = gimmick.segIndex + 1;
    while (segments[next].gap) next++;
    const exit = computeSegmentFrame(segments[next], 0.05);
    for (let i = 0; i < 16 / fixedDt; i++) {
      world.step(fixedDt);
      const { pos } = world.getMarbleState(0);
      const past = pos.reduce((sum, v, k) => sum + (v - exit.pos[k]) * exit.tangent[k], 0);
      if (past > 0 && Math.abs(pos[1] - exit.pos[1]) < 0.4) return true;
    }
    return false;
  } finally {
    world.dispose();
  }
}

/** Roll one marble past a roadside chain machine and measure how far its end parts move. */
function measureParts(id: CourseId, machine: Machine, speed: number, targetNames: string[], change?: (rig: Rig) => void) {
  const course = getCourse(id);
  const { segments } = course;
  const { marbleRadius, trackWidth, fixedDt } = DEFAULT_BALANCE_CONFIG;
  const gimmick = course.gimmicks.find(g => g.machine === machine)!;
  const rigs = buildRigs(course, 1, marbleRadius);
  const rig = rigs.find(r => r.id === gimmick.id)!;
  change?.(rig);
  const parts = movingParts(rigs);
  const indices = targetNames.map(name => parts.findIndex(p => p.rig.id === gimmick.id && p.name === name));
  const world = new PhysicsCourseWorld(course, rigs, marbleRadius, trackWidth, 1, fixedDt);
  try {
    for (let i = 0; i < 48; i++) world.step(fixedDt);
    world.release();
    const start = computeSegmentFrame(segments[gimmick.segIndex], Math.max(0.02, gimmick.triggerT - 0.14));
    for (let i = 0; i < 22; i++) {
      world.setMarbleBodyPose(0, start.pos);
      world.step(fixedDt);
    }
    const base = world.poses.slice();
    const [vx, vy, vz] = start.tangent;
    world.setMarbleBodyPose(0, start.pos, [vx * speed, vy * speed, vz * speed]);
    const peak = Object.fromEntries(targetNames.map(n => [n, { dist: 0, angle: 0 }]));
    for (let i = 0; i < 5 / fixedDt; i++) {
      world.step(fixedDt);
      const now = world.poses;
      targetNames.forEach((name, t) => {
        const k = indices[t] * 7;
        const d = Math.hypot(now[k] - base[k], now[k + 1] - base[k + 1], now[k + 2] - base[k + 2]);
        const a = quatAngle(base, k + 3, now, k + 3);
        if (d > peak[name].dist) peak[name].dist = d;
        if (a > peak[name].angle) peak[name].angle = a;
      });
    }
    return peak;
  } finally {
    world.dispose();
  }
}

describe('Every link of a chain matters', () => {
  const cases: [string, CourseId, Machine, (rig: Rig) => void][] = [
    ['a missing domino', 'desk', 'domino', rig => takeOut(rig, /^tile[45]$/)],
    ['a missing golden ball', 'desk', 'domino', rig => takeOut(rig, /^ball$/)],
    ['a missing zig-zag roller', 'desk', 'balltrack', rig => takeOut(rig, /^roller$/)],
    ['a missing gear', 'desk', 'gears', rig => takeOut(rig, /^gear2$/)],
    ['an empty bucket', 'bath', 'bucket', rig => takeOut(rig, /^water/)],
    ['a missing lever', 'breakfast', 'knife', rig => takeOut(rig, /^lever$/)],
    ['a dry shower', 'bath', 'lift', rig => takeOut(rig, /^drop/)],
    ['a missing tie rod', 'bath', 'lift', rig => takeOut(rig, /^tie$/)],
  ];
  for (const speed of [1.3, 2.8]) {
    for (const [what, id, machine, change] of cases) {
      it(`${id} ${machine}: ${what} stops a marble at ${speed} m/s`, () => {
        expect(getsThrough(id, machine, 1, speed)).toBe(true);
        expect(getsThrough(id, machine, 1, speed, change)).toBe(false);
      });
    }

    it(`the boat for three does not sail with one marble at ${speed} m/s`, () => {
      expect(getsThrough('bath', 'ferry', 1, speed)).toBe(true);
      expect(getsThrough('bath', 'ferry', 3, speed)).toBe(false);
    });

    it(`desk pendulum: a missing cradle ball keeps the bell and pop-flag still at ${speed} m/s`, () => {
      const ok = measureParts('desk', 'pendulum', speed, ['bell', 'popflag']);
      expect(ok.bell.angle).toBeGreaterThan(0.3);
      expect(ok.popflag.angle).toBeGreaterThan(1.0);
      const broken = measureParts('desk', 'pendulum', speed, ['bell', 'popflag'], rig => takeOut(rig, /^bob1$/));
      expect(broken.bell.angle).toBeLessThan(0.02);
      expect(broken.popflag.angle).toBeLessThan(0.02);
    });

    it(`bath seesaw: a missing weight or starball keeps the windmill still at ${speed} m/s`, () => {
      const ok = measureParts('bath', 'seesaw', speed, ['windmill']);
      expect(ok.windmill.angle).toBeGreaterThan(2.0);
      const noWeight = measureParts('bath', 'seesaw', speed, ['windmill'], rig => takeOut(rig, /^weight$/));
      expect(noWeight.windmill.angle).toBeLessThan(0.02);
      const noStar = measureParts('bath', 'seesaw', speed, ['windmill'], rig => takeOut(rig, /^starball$/));
      expect(noStar.windmill.angle).toBeLessThan(0.02);
    });

    it(`breakfast jackbox: a missing meshing gear keeps the lid shut at ${speed} m/s`, () => {
      const ok = measureParts('breakfast', 'jackbox', speed, ['lid', 'popup']);
      expect(ok.lid.angle).toBeGreaterThan(1.5);
      expect(ok.popup.dist).toBeGreaterThan(0.45);
      const broken = measureParts('breakfast', 'jackbox', speed, ['lid', 'popup'], rig => takeOut(rig, /^gear1$/));
      expect(broken.lid.angle).toBeLessThan(0.02);
      expect(broken.popup.dist).toBeLessThan(0.02);
    });
  }
});
