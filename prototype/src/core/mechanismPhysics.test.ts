import { describe, expect, it } from 'vitest';
import { COURSES } from './courses';
import { Mechanism } from './mechanismPhysics';
import { gateClearance, hasGate } from './machines';
import type { Machine } from '../types';

function mechanism(kind: Machine) {
  const room = Object.values(COURSES).find(c => c.gimmicks.some(g => g.machine === kind))!;
  const g = room.gimmicks.find(item => item.machine === kind)!;
  const machine = new Mechanism(g, room.segments[g.segIndex]);
  const state: Record<string, number> = {};
  const step = (frames: number) => {
    for (let i = 0; i < frames; i++) machine.step(1 / 120, state);
  };
  const read = (part: string) => state[g.id + ':' + part] ?? 0;
  return { machine, step, read };
}

describe('Contact driven mechanisms', () => {
  for (const kind of ['domino', 'gears', 'bucket', 'flags', 'toast', 'fountains', 'chimes'] as const) {
    it(kind + ' needs a contact and only takes momentum once per key', () => {
      const { machine, step, read } = mechanism(kind);
      step(500);
      expect(machine.started).toBe(false);
      expect(machine.lift).toBe(0);
      expect(machine.contact(0, 2.5, 0.164)).toBeGreaterThan(0);
      expect(machine.contact(0, 2.5, 0.164)).toBe(0);
      step(10);
      expect(machine.lift).toBe(0);
      if (hasGate(kind)) {
        step(350);
        expect(machine.lift).toBeGreaterThan(gateClearance);
      } else {
        expect(read('0')).toBeGreaterThan(0);
        expect(read('1')).toBe(0);
      }
    });
  }

  it('transmits a stronger strike down the domino row sooner', () => {
    const release = (speed: number) => {
      const { machine, step, read } = mechanism('domino');
      machine.contact(0, speed, 0.164);
      for (let tick = 0; tick < 400; tick++) {
        step(1);
        if (machine.lift > 0) {
          expect(read('8')).toBeGreaterThan(0);
          return tick;
        }
      }
      throw Error('No release');
    };
    expect(release(4)).toBeLessThan(release(1));
  });

  it('does not turn the water wheel until the falling water hits', () => {
    const { machine, step, read } = mechanism('bucket');
    machine.contact(0, 3, 0.164);
    step(40);
    expect(read('0')).toBeGreaterThan(0);
    expect(read('spin')).toBe(0);
    step(60);
    expect(read('spin')).toBeGreaterThan(0);
  });
});
