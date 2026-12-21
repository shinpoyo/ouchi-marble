import { describe, expect, it } from 'vitest';
import {
  PROPOSAL_BALANCED_CONFIG,
  SPEC_BASELINE_CONFIG,
} from '../balanceConfig';
import { UI_STRINGS } from '../ui/strings';
import { COURSE_ORDER, COURSES } from './courses';
import { ProgressStore, SAVE_STORAGE_KEY, type StorageLike } from './progress';
import {
  computeCheckpointRunupSec,
  computeGimmickWindowSec,
  dist3,
  evaluateSegment,
} from './trackMath';

const KANJI_REGEX = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

describe('Courses continuity, timing windows, and AC2/AC11 checks', () => {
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

    it(`[${courseId}] all 3 gimmicks have timing window within 0.85s - 1.05s (spec-baseline)`, () => {
      expect(course.gimmicks).toHaveLength(3);
      for (const g of course.gimmicks) {
        const windowSec = computeGimmickWindowSec(
          course,
          g,
          SPEC_BASELINE_CONFIG
        );
        expect(
          windowSec,
          `${g.id} baseline window=${windowSec.toFixed(3)}s`
        ).toBeGreaterThanOrEqual(0.85);
        expect(
          windowSec,
          `${g.id} baseline window=${windowSec.toFixed(3)}s`
        ).toBeLessThanOrEqual(1.05);
      }
    });

    it(`[${courseId}] all 3 gimmicks stay within 0.85s - 1.05s (proposal-balanced)`, () => {
      for (const g of course.gimmicks) {
        const windowSec = computeGimmickWindowSec(
          course,
          g,
          PROPOSAL_BALANCED_CONFIG
        );
        expect(
          windowSec,
          `${g.id} proposal window=${windowSec.toFixed(3)}s`
        ).toBeGreaterThanOrEqual(0.85);
        expect(
          windowSec,
          `${g.id} proposal window=${windowSec.toFixed(3)}s`
        ).toBeLessThanOrEqual(1.05);
      }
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

    it(`[${courseId}] checkpoints precede triggerStartT and have valid runup`, () => {
      for (const g of course.gimmicks) {
        expect(g.checkpointSegIndex).toBe(g.segIndex);
        expect(g.checkpointT).toBeLessThan(g.triggerStartT);
        const runup = computeCheckpointRunupSec(course, g);
        expect(runup).toBeGreaterThan(0.15);
      }
    });

    it(`[${courseId}] physical bumpers leave safe passage width and avoid gimmick trigger zones`, () => {
      expect(course.bumpers.length).toBeGreaterThanOrEqual(3);
      const halfTrack = SPEC_BASELINE_CONFIG.trackWidth * 0.5;
      for (const b of course.bumpers) {
        const oppositeGap = halfTrack + Math.abs(b.lateralOffset) - b.radius;
        expect(
          oppositeGap,
          `${b.id} opposite passage gap=${oppositeGap.toFixed(3)}`
        ).toBeGreaterThanOrEqual(0.75);
        const segGimmick = course.gimmicks.find(
          (g) => g.segIndex === b.segIndex
        );
        if (segGimmick) {
          expect(b.segT).toBeLessThan(segGimmick.triggerStartT);
        }
      }
    });
  }

  it('AC2: all UI strings and course labels contain zero kanji characters', () => {
    for (const [key, value] of Object.entries(UI_STRINGS)) {
      expect(KANJI_REGEX.test(value), `UI_STRINGS.${key}="${value}"`).toBe(
        false
      );
    }
    for (const courseId of COURSE_ORDER) {
      const course = COURSES[courseId];
      expect(KANJI_REGEX.test(course.name), course.name).toBe(false);
      for (const seg of course.segments) {
        expect(KANJI_REGEX.test(seg.label), seg.label).toBe(false);
      }
      for (const g of course.gimmicks) {
        expect(KANJI_REGEX.test(g.name), g.name).toBe(false);
        expect(KANJI_REGEX.test(g.missCatcherLabel), g.missCatcherLabel).toBe(
          false
        );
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
    store1.recordCourseClear('desk', 3, 2, 18.43, 850);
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
    expect(data.courses.desk.bestStars).toBe(3);
    expect(data.courses.desk.bestPerfect).toBe(2);
    expect(data.courses.desk.bestTimeSec).toBe(18.4);
    expect(data.courses.desk.bestScore).toBe(850);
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
      store.recordCourseClear('bath', 3, 3, 20.1, 1000);
      store.updateSettings({ muted: true });
    }).not.toThrow();

    const data = store.getData();
    expect(data.courses.bath.cleared).toBe(true);
    expect(data.courses.bath.bestStars).toBe(3);
    expect(data.muted).toBe(true);
  });

  it('detects best time, best perfect, and best score improvements on subsequent clears', () => {
    const map = new Map<string, string>();
    const mockStorage: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };
    const store = new ProgressStore(mockStorage);

    // 初回クリア: ベスト更新フラグは立たない（初回は「はなまる」が主役）
    const first = store.recordCourseClearWithDiff('desk', 3, 1, 18.0, 860);
    expect(first.isFirstClear).toBe(true);
    expect(first.anyBestUpdated).toBe(false);

    // 2回目: 記録更新なし
    const same = store.recordCourseClearWithDiff('desk', 3, 1, 18.4, 860);
    expect(same.isFirstClear).toBe(false);
    expect(same.anyBestUpdated).toBe(false);

    // 3回目: タイムのみ更新
    const faster = store.recordCourseClearWithDiff('desk', 3, 1, 17.2, 860);
    expect(faster.timeImproved).toBe(true);
    expect(faster.perfectImproved).toBe(false);
    expect(faster.scoreImproved).toBe(false);
    expect(faster.anyBestUpdated).toBe(true);

    // 4回目: ぴったんことスコア更新
    const perf = store.recordCourseClearWithDiff('desk', 3, 3, 17.5, 1000);
    expect(perf.timeImproved).toBe(false);
    expect(perf.perfectImproved).toBe(true);
    expect(perf.scoreImproved).toBe(true);
    expect(perf.anyBestUpdated).toBe(true);
    expect(perf.saveData.courses.desk.bestPerfect).toBe(3);
    expect(perf.saveData.courses.desk.bestTimeSec).toBe(17.2);
    expect(perf.saveData.courses.desk.bestScore).toBe(1000);
  });
});
