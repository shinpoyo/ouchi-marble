import { beforeAll, describe, expect, it } from 'vitest';
import { initRapier } from './physicsRuntime';
import { COURSE_ORDER } from './courses';
import { MarbleSimulation } from './simulation';
import { dist3, evaluateSegment, projectPointOntoSegment } from './trackMath';

beforeAll(async () => { await initRapier(); });

describe('Hands-free marble runs', () => {
  for (const id of COURSE_ORDER) {
    for (const count of [1, 3] as const) {
      it(id + ' / ' + count + ' rolls through the entire course and replays without input', () => {
        const sim = new MarbleSimulation(id, undefined, count);
        try {
          sim.startCourse(id);
          const { course, config: { fixedDt } } = sim;
          const triggered: string[] = [];
          const visited = new Set<number>();
          let maxOffset = 0;
          let maxStep = 0;
          let extraDiscontinuities = 0;
          let maxSeparation = 0;
          for (let i = 0; i < 85 / fixedDt && sim.phase !== 'goal'; i++) {
            const prev = [...sim.marblePos] as const;
            const before = sim.extraMarbles;
            sim.step(fixedDt);
            if (sim.segIndex < course.upperCount) {
              for (const [k, m] of sim.extraMarbles.entries()) {
                if (before[k] && dist3(before[k].pos, m.pos) > 0.4) extraDiscontinuities++;
                maxSeparation = Math.max(maxSeparation, dist3(m.pos, sim.marblePos));
              }
            }
            visited.add(sim.segIndex);
            const seg = course.segments[sim.segIndex];
            if (sim.segIndex < course.upperCount && seg.kind !== 'jump') {
              maxOffset = Math.max(maxOffset, projectPointOntoSegment(seg, sim.marblePos).dist);
            }
            maxStep = Math.max(maxStep, dist3(prev, sim.marblePos));
            for (const event of sim.drainEvents()) {
              if (event.type === 'gimmick_triggered') triggered.push(event.gimmick.id);
            }
          }
          expect(maxStep).toBeLessThan(0.4);
          expect(extraDiscontinuities).toBe(0);
          expect(maxSeparation).toBeLessThan(4);
          expect(sim.phase).toBe('goal');
          expect(visited.size).toBe(course.segments.length);
          expect(maxOffset).toBeLessThan(0.85);
          expect(sim.elapsedSec).toBeGreaterThan(30);
          expect(sim.stuckRecoveryCount).toBe(0);
          expect(triggered).toEqual(course.gimmicks.map(g => g.id));
          expect(sim.collectedStars).toEqual([true, true, true]);
          expect(sim.extraMarbles).toHaveLength(count - 1);
          expect(sim.collisionCount).toBeGreaterThan(0);
          const end = evaluateSegment(course.segments.at(-1)!, 1);
          expect(dist3(sim.marblePos, end)).toBeLessThan(1);
          for (const marble of sim.extraMarbles) expect(dist3(marble.pos, end)).toBeLessThan(1);
          expect(sim.startReplay()).toBe(true);
          expect(sim.segIndex).toBe(0);
          sim.step(fixedDt);
          sim.stopReplayToGoal();
          expect(sim.collectedStars).toEqual([true, true, true]);
          expect(sim.startReplay()).toBe(true);
          for (let i = 0; i < 85 / fixedDt && sim.phase === 'replay'; i++) sim.step(fixedDt);
          expect(sim.phase).toBe('goal');
          expect(sim.segIndex).toBe(course.segments.length - 1);
          expect(dist3(sim.marblePos, end)).toBeLessThan(1);
        } finally {
          sim.dispose();
        }
      });
    }
  }
});
