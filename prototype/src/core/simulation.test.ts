import { beforeAll, describe, expect, it } from 'vitest';
import { strikeCount, GATE_T, hasGate, gateClearance } from './machines';
import { initRapier } from './physicsRuntime';
import { COURSE_ORDER } from './courses';
import { MarbleSimulation } from './simulation';
import { dist3, evaluateSegment, projectPointOntoSegment } from './trackMath';

beforeAll(async () => { await initRapier(); });

describe('Hands-free marble runs', () => {
  it('resets the gates, boat and lift on a repeat run with three marbles', () => {
    const sim = new MarbleSimulation('bath', undefined, 3);
    try {
      for (let run = 0; run < 2; run++) {
        sim.startCourse('bath');
        for (let i = 0; i < 65 / sim.config.fixedDt && sim.phase !== 'goal'; i++) {
          sim.step(sim.config.fixedDt);
        }
        expect(sim.phase).toBe('goal');
        expect(sim.stuckRecoveryCount).toBe(0);
        const end = evaluateSegment(sim.course.segments.at(-1)!, 1);
        for (const marble of sim.extraMarbles) expect(dist3(marble.pos, end)).toBeLessThan(1);
      }
    } finally {
      sim.dispose();
    }
  });

  for (const id of COURSE_ORDER) {
    for (const count of [1, 3] as const) {
      it(id + ' / ' + count + ' rolls through the entire course and replays without input', () => {
        const sim = new MarbleSimulation(id, undefined, count);
        try {
          sim.startCourse(id);
          const { course, config: { fixedDt } } = sim;
          const triggered: string[] = [];
          const liveBeats: number[] = [];
          const replayBeats: number[] = [];
          const machines = course.gimmicks.filter(g => g.machine);
          const recordBeats = (times: number[], seconds: number) => {
            let index = 0;
            for (const g of machines) {
              const p = sim.getGimmickAnimProgress(g.id);
              for (let k = 0; k < strikeCount[g.machine!]; k++) {
                const cue = (k + 0.5) / strikeCount[g.machine!];
                if (p >= cue) times[index] ??= seconds;
                index++;
              }
            }
          };
          const visited = new Set<number>();
          let maxOffset = 0;
          let maxRise = 0;
          let stalledOnRail = 0;
          const closedGates = new Set<string>();
          let maxStep = 0;
          let maxSeparation = 0;
          for (let i = 0; i < 85 / fixedDt && sim.phase !== 'goal'; i++) {
            const prev = [...sim.marblePos] as const;
            const before = sim.extraMarbles;
            sim.step(fixedDt);

            recordBeats(liveBeats, sim.cleanRunTimeSec);
            visited.add(sim.segIndex);
            const seg = course.segments[sim.segIndex];
            const onRail = seg.kind === 'line' || seg.kind === 'arcXZ';
            const boarding = course.segments[sim.segIndex + 1]?.kind === 'ferry' ||
              course.segments[sim.segIndex + 1]?.kind === 'arcXY';
            if (onRail && !boarding && sim.phase === 'running' && sim.segT > 0.02 && sim.marbleSpeed < 0.38) {
              stalledOnRail += fixedDt;
            }
            if (onRail) maxRise = Math.max(maxRise, sim.marblePos[1] - prev[1]);
            for (const [k, m] of sim.extraMarbles.entries()) {
              if (!before[k]) continue;
              if (onRail) maxRise = Math.max(maxRise, m.pos[1] - before[k].pos[1]);
              maxStep = Math.max(maxStep, dist3(before[k].pos, m.pos));
              maxSeparation = Math.max(maxSeparation, dist3(m.pos, sim.marblePos));
            }
            const g = sim.getGimmickForSegment(sim.segIndex);
            if (g && hasGate(g.machine) && sim.getGimmickAnimProgress(g.id + ':lift') < gateClearance) {
              if (sim.segT > 0.1) closedGates.add(g.id);
              if (sim.segT >= GATE_T) throw Error('Crossed closed gate ' + g.id);
            }
            if (sim.segIndex < course.upperCount) {
              maxOffset = Math.max(maxOffset, projectPointOntoSegment(seg, sim.marblePos).dist);
            }
            maxStep = Math.max(maxStep, dist3(prev, sim.marblePos));
            for (const event of sim.drainEvents()) {
              if (event.type === 'gimmick_triggered') triggered.push(event.gimmick.id);
            }
          }
          expect(stalledOnRail).toBeLessThan(0.1);
          expect(maxRise).toBeLessThan(0.04);
          expect(closedGates.size).toBe(course.gimmicks.filter(g => hasGate(g.machine)).length);
          expect(maxStep).toBeLessThan(0.16);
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
          for (let i = 0; i < 85 / fixedDt && sim.phase === 'replay'; i++) {
            sim.step(fixedDt);
            recordBeats(replayBeats, sim.replayPlayTime);
          }
          expect(liveBeats.length).toBe(machines.reduce((n, g) => n + strikeCount[g.machine!], 0));
          for (const [i, time] of liveBeats.entries()) {
            expect(Math.abs(time - replayBeats[i])).toBeLessThan(0.06);
          }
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
