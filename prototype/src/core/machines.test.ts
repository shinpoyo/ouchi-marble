import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import type { CourseId, Machine, MarbleCount } from '../types';
import { getCourse } from './courses';
import { buildRigs } from './machines';
import { initRapier } from './physicsRuntime';
import { PhysicsCourseWorld } from './physicsWorld';
import type { Rig } from './rig';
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

describe('Every link of a chain matters', () => {
  const cases: [string, CourseId, Machine, (rig: Rig) => void][] = [
    ['a missing domino', 'desk', 'domino', rig => takeOut(rig, /^tile[45]$/)],
    ['a missing golden ball', 'desk', 'domino', rig => takeOut(rig, /^ball$/)],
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
  }
});
