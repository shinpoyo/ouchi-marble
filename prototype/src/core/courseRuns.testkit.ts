import { beforeAll, describe, expect, it } from 'vitest';
import type { CourseId, MutableVec3 } from '../types';
import { initRapier } from './physicsRuntime';
import { PHYSICS_GRAVITY } from './physicsWorld';
import { movingParts } from './rig';
import { MarbleSimulation } from './simulation';
import { dist3 } from './trackMath';

/** Kinetic, spin and height energy of the lead marble, per kilogram. */
function energyOf(sim: MarbleSimulation) {
  const { speed, angularSpeed, pos } = sim['physics']!.getMarbleState(0);
  return speed ** 2 / 2 + (sim.config.marbleRadius * angularSpeed) ** 2 / 5 + PHYSICS_GRAVITY * pos[1];
}

/** Watch whole runs of one course and make sure that nothing but physics is at work. */
export function checkRuns(id: CourseId) {
  beforeAll(async () => { await initRapier(); });

  describe('Runs of ' + id, () => {
    for (const count of [1, 3] as const) {
      it(count + ' marble(s) reach the can by gravity and contact alone, twice in the same way', () => {
        const sim = new MarbleSimulation(id, undefined, count);
        try {
          sim.startCourse(id);
          const { course, config: { fixedDt } } = sim;
          const { segments } = course;
          const parts = movingParts(sim.rigs);
          const triggered: string[] = [];
          const visited = new Set<number>();
          const path: MutableVec3[][] = [];
          let atRest: Float32Array | undefined;
          let energy = energyOf(sim);
          for (let i = 0; i < 90 / fixedDt && sim.phase !== 'goal'; i++) {
            const last = sim.now;
            sim.step(fixedDt);
            path.push(sim.now.marbles.map(m => m.pos));
            for (const event of sim.drainEvents()) {
              if (event.type === 'gimmick_triggered') triggered.push(event.gimmick.id);
              if (event.type === 'run_start') atRest = sim.now.parts;
            }
            visited.add(sim.segIndex);
            const seg = segments[sim.segIndex];
            const place = seg.id + ' at ' + sim.cleanRunTimeSec.toFixed(2) + ' s';

            // Nothing lifts or speeds up a marble on a bare lane. A moving part may nudge it,
            // and sprung tone bars give a little back. The loose can may knock it about.
            const before = energy;
            energy = energyOf(sim);
            const { machine } = course.gimmicks.find(g => g.segIndex === sim.segIndex) ?? {};
            if (sim.phase === 'running' && !seg.gap && seg.kind !== 'drop') {
              const limit = machine === 'chimes' ? 0.16 : machine ? 0.06 : 0.01;
              if (count === 1) expect(energy - before, place + ' pushes').toBeLessThan(limit);
              const step = sim.marblePos[1] - last.marbles[0].pos[1];
              expect(step, place + ' jumps').toBeLessThan(0.015);
            }

            // Machines wait until a marble has touched them.
            if (atRest) parts.forEach(({ rig, name, options }, k) => {
              if (options.awake || triggered.includes(rig.id)) return;
              if (rig.id === 'can' && sim.segIndex > segments.length - 3) return;
              const at = [0, 1, 2].map(axis => sim.now.parts[k * 7 + axis] - atRest![k * 7 + axis]);
              if (Math.hypot(...at) > 0.002) throw new Error(`${rig.id} ${name} moved on its own, ${place}`);
            });
          }

          expect(sim.phase).toBe('goal');
          expect(sim.stuckRecoveryCount).toBe(0);
          expect(triggered).toEqual(course.gimmicks.map(g => g.id));
          expect(visited.size).toBe(segments.length);
          expect(sim.collectedStars).toEqual([true, true, true]);
          expect(sim.cleanRunTimeSec).toBeGreaterThan(45);
          const [cx, , cz] = course.goalCanPos;
          for (const { pos: [x, y, z] } of sim.now.marbles) {
            expect(Math.hypot(x - cx, z - cz)).toBeLessThan(1.05);
            expect(y).toBeLessThan(1);
          }

          // The replay is the same run once more. It can be left at any time.
          const seconds = sim.cleanRunTimeSec;
          expect(sim.startReplay()).toBe(true);
          expect(sim.segIndex).toBe(0);
          expect(sim.collectedStars).toEqual([false, false, false]);
          const steps = count === 3 ? path.length : 90;
          for (let i = 0; i < steps; i++) {
            sim.step(fixedDt);
            sim.now.marbles.forEach((m, k) => { if (dist3(m.pos, path[i][k]) > 1e-9) throw new Error('Replay differs at step ' + i); });
          }
          expect(sim.replaying).toBe(count === 1);
          if (count === 1) sim.stopReplayToGoal();
          expect(sim.phase).toBe('goal');
          expect(sim.cleanRunTimeSec).toBe(seconds);
          expect(sim.collectedStars).toEqual([true, true, true]);
          expect(sim.now.marbles.map(m => m.pos)).toEqual(path.at(-1));
        } finally {
          sim.dispose();
        }
      });
    }
  });
}
