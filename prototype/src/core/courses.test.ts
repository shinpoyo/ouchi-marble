import { describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import { UI_STRINGS } from '../ui/strings';
import { COURSE_ORDER, COURSES } from './courses';
import { ProgressStore, SAVE_STORAGE_KEY, type StorageLike } from './progress';
import {
  getCourseTotalLength,
  dist3,
  evaluateSegment,
} from './trackMath';

const KANJI_REGEX = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

describe('Course geometry and labels', () => {
  for (const courseId of COURSE_ORDER) {
    const course = COURSES[courseId];

    it(`[${courseId}] all adjacent segments connect within 0.02 units`, () => {
      for (let i = 0; i < course.segments.length - 1; i++) {
        const cur = course.segments[i];
        const next = course.segments[i + 1];
        const endPos = evaluateSegment(cur, 1.0);
        const startPos = evaluateSegment(next, 0.0);
        const gap = dist3(endPos, startPos);
        expect(
          gap,
          `${courseId}: ${cur.id}(end) -> ${next.id}(start) gap=${gap.toFixed(4)}`
        ).toBeLessThan(0.02);
      }
    });

    it(courseId + ' adds turns and at least doubles the distance', () => {
      const lower = { ...course, segments: course.segments.slice(course.upperCount) };
      expect(getCourseTotalLength(course)).toBeGreaterThan(2 * getCourseTotalLength(lower));
      const upper = course.segments.slice(0, course.upperCount);
      expect(upper.filter(s => s.kind === 'arcXZ').length).toBeGreaterThanOrEqual(5);
      expect(upper.every(s => s.kind === 'line' || s.kind === 'arcXZ')).toBe(true);
    });

    it(`[${courseId}] all 3 stars lie within 0.85u of their target segment point`, () => {
      expect(course.stars).toHaveLength(3);
      for (const star of course.stars) {
        const seg = course.segments[star.segIndex];
        const pointOnTrack = evaluateSegment(seg, star.segT);
        const d = dist3(star.pos, pointOnTrack);
        expect(
          d,
          `${star.id} distance to track=${d.toFixed(4)}`
        ).toBeLessThanOrEqual(0.85);
      }
    });

    it(`[${courseId}] physical bumpers leave safe passage width and avoid gimmick trigger zones`, () => {
      expect(course.bumpers.length).toBeGreaterThanOrEqual(3);
      const halfTrack = DEFAULT_BALANCE_CONFIG.trackWidth * 0.5;
      for (const b of course.bumpers) {
        const oppositeGap = halfTrack + Math.abs(b.lateralOffset) - b.radius;
        expect(
          oppositeGap,
          `${b.id} opposite passage gap=${oppositeGap.toFixed(3)}`
        ).toBeGreaterThanOrEqual(2 * DEFAULT_BALANCE_CONFIG.marbleRadius + 0.15);
        const segGimmick = course.gimmicks.find(
          (g) => g.segIndex === b.segIndex
        );
        if (segGimmick) {
          expect(b.segT).toBeLessThan(segGimmick.triggerT);
        }
      }
    });
  }

  it('keeps a single file with enough space beside the bumpers', () => {
    const { trackWidth, marbleRadius } = DEFAULT_BALANCE_CONFIG;
    expect(trackWidth).toBeLessThan(4 * marbleRadius);
    expect(trackWidth).toBeGreaterThan(2 * marbleRadius);
  });

  it('AC2: all UI strings and course labels contain zero kanji characters', () => {
    for (const [key, value] of Object.entries(UI_STRINGS)) {
      expect(KANJI_REGEX.test(value), `UI_STRINGS.${key}="${value}"`).toBe(
        false
      );
    }
    for (const courseId of COURSE_ORDER) {
      const course = COURSES[courseId];
      expect(KANJI_REGEX.test(course.name), course.name).toBe(false);
      expect(KANJI_REGEX.test(course.highlight)).toBe(false);
      for (const seg of course.segments) {
        expect(KANJI_REGEX.test(seg.label), seg.label).toBe(false);
      }
      for (const g of course.gimmicks) {
        expect(KANJI_REGEX.test(g.name), g.name).toBe(false);
      }
    }
  });
});

describe('ProgressStore localStorage save/restore and fallback', () => {
  it('saves and restores course records and settings', () => {
    const map = new Map<string, string>();
    const mockStorage: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };

    const store1 = new ProgressStore(mockStorage);
    expect(store1.getData().marbleCount).toBe(1);
    store1.markWatched('desk');
    store1.updateSettings({
      defaultCamera: 'first',
      smoothCamera: false,
      muted: true,
      marbleCount: 3,
    });

    expect(map.has(SAVE_STORAGE_KEY)).toBe(true);

    const store2 = new ProgressStore(mockStorage);
    const data = store2.getData();
    expect(data.courses.desk.cleared).toBe(true);
    expect(data.defaultCamera).toBe('first');
    expect(data.smoothCamera).toBe(false);
    expect(data.muted).toBe(true);
    expect(data.marbleCount).toBe(3);
  });

  it('falls back to in-memory storage without throwing when localStorage throws', () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };

    const store = new ProgressStore(throwingStorage);
    expect(() => {
      store.markWatched('bath');
      store.updateSettings({ muted: true });
    }).not.toThrow();

    const data = store.getData();
    expect(data.courses.bath.cleared).toBe(true);
    expect(data.muted).toBe(true);
  });

});
