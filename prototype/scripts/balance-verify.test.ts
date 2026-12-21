import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_BALANCE_CONFIG,
  SPEC_BASELINE_CONFIG,
} from '../src/balanceConfig';
import type { BalanceConfig, CourseId, FailReason } from '../src/types';
import { COURSE_ORDER, COURSES } from '../src/core/courses';
import { initRapier } from '../src/core/physicsRuntime';
import { MarbleSimulation } from '../src/core/simulation';

beforeAll(async () => {
  await initRapier();
});
import {
  computeCheckpointRunupSec,
  computeGimmickWindowSec,
  getSegmentBaseSpeed,
  getSegmentLength,
} from '../src/core/trackMath';

const BASE_SEED = 20261220;

type ModelId =
  | 'idle'
  | 'spam_020s'
  | 'spam_040s'
  | 'spam_045s'
  | 'spam_050s'
  | 'single_early_recover'
  | 'fixed_delay_050'
  | 'fixed_delay_055'
  | 'fixed_delay_060'
  | 'fixed_delay_065'
  | 'fixed_delay_070'
  | 'fixed_delay_075'
  | 'fixed_delay_080'
  | 'beginner_child'
  | 'safe_nice'
  | 'late_perfect';

interface ModelSpec {
  id: ModelId;
  label: string;
  trials: number;
  maxSeconds: number;
  spamPeriodSec?: number;
  fixedDelaySec?: number;
}

const FIXED_DELAYS = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8] as const;

const MODEL_SPECS: readonly ModelSpec[] = [
  { id: 'idle', label: '無操作', trials: 2, maxSeconds: 18 },
  {
    id: 'spam_020s',
    label: '0.20s高速連打（位相ジッター）',
    trials: 12,
    maxSeconds: 22,
    spamPeriodSec: 0.2,
  },
  {
    id: 'spam_040s',
    label: '0.40s中速連打（位相ジッター）',
    trials: 12,
    maxSeconds: 22,
    spamPeriodSec: 0.4,
  },
  {
    id: 'spam_045s',
    label: '0.45s中速連打（位相ジッター）',
    trials: 12,
    maxSeconds: 22,
    spamPeriodSec: 0.45,
  },
  {
    id: 'spam_050s',
    label: '0.50s中速連打（位相ジッター）',
    trials: 12,
    maxSeconds: 22,
    spamPeriodSec: 0.5,
  },
  {
    id: 'single_early_recover',
    label: '単発早押し復帰',
    trials: 12,
    maxSeconds: 30,
  },
  ...FIXED_DELAYS.map((d) => ({
    id: `fixed_delay_${String(Math.round(d * 100)).padStart(3, '0')}` as ModelId,
    label: `予告音固定ディレイ ${d.toFixed(2)}s`,
    trials: 1,
    maxSeconds: 30,
    fixedDelaySec: d,
  })),
  {
    id: 'beginner_child',
    label: '初心者（beginner_child）',
    trials: 15,
    maxSeconds: 38,
  },
  {
    id: 'safe_nice',
    label: '堅実安全（safe_nice）',
    trials: 15,
    maxSeconds: 30,
  },
  {
    id: 'late_perfect',
    label: '熟練大胆（late_perfect）',
    trials: 15,
    maxSeconds: 30,
  },
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleNormal(rng: () => number, mean: number, std: number): number {
  const u1 = Math.max(rng(), 1e-10);
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + z * std;
}

function hashSeed(parts: readonly (string | number)[]): number {
  let h = BASE_SEED >>> 0;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    }
  }
  return h >>> 0;
}

function round(v: number, digits = 2): number {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

interface SingleTrialOutcome {
  cleared: boolean;
  elapsedSec: number;
  cleanRunTimeSec: number;
  failCount: number;
  failures: Array<{ gimmickId: string; gimmickName: string; reason: FailReason }>;
  perfectCount: number;
  niceCount: number;
  starsCollected: number;
  score: number;
  earlyTapCount: number;
  rechargeBlockedCount: number;
  stuckRecoveryCount: number;
}

function runSingleTrial(
  courseId: CourseId,
  config: BalanceConfig,
  model: ModelSpec,
  seed: number,
  reusableSim?: MarbleSimulation
): SingleTrialOutcome {
  const rng = mulberry32(seed);
  const owned = !reusableSim;
  const sim = reusableSim ?? new MarbleSimulation(courseId, config);
  if (reusableSim) {
    sim.setConfig(config);
  }
  sim.startCourse(courseId, 'third');
  sim.drainEvents();

  const dt = config.fixedDt;
  const totalSteps = Math.round(model.maxSeconds / dt);

  const spamPeriod = model.spamPeriodSec ?? 0.2;
  let spamTimer = rng() * spamPeriod;
  let lastRespawnElapsed: number | null = null;

  let currentWindowKey = '';
  let plannedWindowDelaySec: number | null = null;
  let plannedWindowProgress: number | null = null;
  let windowElapsedSec = 0;
  let windowPressed = false;

  const attemptCountByGimmick = new Map<string, number>();
  const earlyPlanByAttempt = new Map<
    string,
    { shouldEarly: boolean; leadSec: number; done: boolean }
  >();

  for (let step = 0; step < totalSteps; step++) {
    sim.step(dt);
    const events = sim.drainEvents();
    for (const ev of events) {
      if (ev.type === 'checkpoint_respawn') {
        lastRespawnElapsed = sim.elapsedSec;
        currentWindowKey = '';
        plannedWindowDelaySec = null;
        plannedWindowProgress = null;
        windowElapsedSec = 0;
        windowPressed = false;
      } else if (ev.type === 'gimmick_miss') {
        const cur = attemptCountByGimmick.get(ev.gimmick.id) ?? 0;
        attemptCountByGimmick.set(ev.gimmick.id, cur + 1);
        currentWindowKey = '';
        windowElapsedSec = 0;
        windowPressed = false;
      }
    }

    if (sim.phase === 'goal') {
      const m = sim.getMetrics();
      const stuck = sim.stuckRecoveryCount;
      if (owned) sim.dispose();
      return {
        cleared: true,
        elapsedSec: m.elapsedSec,
        cleanRunTimeSec: m.cleanRunTimeSec,
        failCount: m.failCount,
        failures: m.failures.map((f) => ({
          gimmickId: f.gimmickId,
          gimmickName: f.gimmickName,
          reason: f.reason,
        })),
        perfectCount: m.perfectCount,
        niceCount: m.niceCount,
        starsCollected: m.starsCollected,
        score: m.score,
        earlyTapCount: m.earlyTapCount,
        rechargeBlockedCount: m.rechargeBlockedCount,
        stuckRecoveryCount: stuck,
      };
    }

    if (sim.phase !== 'running') {
      continue;
    }

    const active = sim.getActiveGimmickInfo();
    const segGimmick = sim.getGimmickForSegment(sim.segIndex);

    if (model.spamPeriodSec !== undefined) {
      spamTimer += dt;
      if (spamTimer >= model.spamPeriodSec) {
        spamTimer -= model.spamPeriodSec;
        sim.pressPon();
        sim.drainEvents();
      }
      continue;
    }

    if (model.fixedDelaySec !== undefined) {
      if (active) {
        const attempt = attemptCountByGimmick.get(active.id) ?? 0;
        const key = `${active.id}#${attempt}`;
        if (currentWindowKey !== key) {
          currentWindowKey = key;
          windowElapsedSec = 0;
          windowPressed = false;
        }
        windowElapsedSec += dt;
        if (!windowPressed && windowElapsedSec >= model.fixedDelaySec) {
          windowPressed = true;
          sim.pressPon();
          sim.drainEvents();
        }
      }
      continue;
    }

    switch (model.id) {
      case 'idle':
        break;

      case 'single_early_recover': {
        if (segGimmick && !active && sim.segT < segGimmick.triggerStartT) {
          const attempt = attemptCountByGimmick.get(segGimmick.id) ?? 0;
          const key = `${segGimmick.id}#${attempt}`;
          let plan = earlyPlanByAttempt.get(key);
          if (!plan) {
            plan = {
              shouldEarly: true,
              leadSec: 0.06 + rng() * 0.24,
              done: false,
            };
            earlyPlanByAttempt.set(key, plan);
          }
          const seg = sim.course.segments[segGimmick.segIndex];
          const remainSec =
            ((segGimmick.triggerStartT - sim.segT) * getSegmentLength(seg)) /
            Math.max(getSegmentBaseSpeed(seg), 0.01);
          if (plan.shouldEarly && !plan.done && remainSec <= plan.leadSec) {
            plan.done = true;
            sim.pressPon();
            sim.drainEvents();
          }
        } else if (active && sim.earlyRechargeRemainingSec <= 0) {
          const attempt = attemptCountByGimmick.get(active.id) ?? 0;
          const key = `${active.id}#${attempt}`;
          if (currentWindowKey !== key) {
            currentWindowKey = key;
            const span = active.perfectEndRatio - active.perfectStartRatio;
            plannedWindowProgress =
              active.perfectStartRatio + span * (0.25 + rng() * 0.5);
            windowPressed = false;
          }
          if (
            !windowPressed &&
            plannedWindowProgress !== null &&
            active.windowProgress >= plannedWindowProgress
          ) {
            windowPressed = true;
            sim.pressPon();
            sim.drainEvents();
          }
        }
        break;
      }

      case 'beginner_child': {
        if (segGimmick && !active && sim.segT < segGimmick.triggerStartT) {
          const attempt = attemptCountByGimmick.get(segGimmick.id) ?? 0;
          const key = `${segGimmick.id}#${attempt}`;
          let plan = earlyPlanByAttempt.get(key);
          if (!plan) {
            plan = {
              shouldEarly: rng() < 0.18,
              leadSec: 0.08 + rng() * 0.22,
              done: false,
            };
            earlyPlanByAttempt.set(key, plan);
          }
          const seg = sim.course.segments[segGimmick.segIndex];
          const remainSec =
            ((segGimmick.triggerStartT - sim.segT) * getSegmentLength(seg)) /
            Math.max(getSegmentBaseSpeed(seg), 0.01);
          if (plan.shouldEarly && !plan.done && remainSec <= plan.leadSec) {
            plan.done = true;
            sim.pressPon();
            sim.drainEvents();
          }
        }

        if (active) {
          const attempt = attemptCountByGimmick.get(active.id) ?? 0;
          const key = `${active.id}#${attempt}`;
          if (currentWindowKey !== key) {
            currentWindowKey = key;
            windowElapsedSec = 0;
            windowPressed = false;

            let delay = Math.max(0.14, sampleNormal(rng, 0.52, 0.26));
            if (rng() < 0.12) {
              delay += 0.42;
            }
            if (lastRespawnElapsed !== null) {
              const prepSinceRespawn = sim.elapsedSec - lastRespawnElapsed;
              if (prepSinceRespawn < 0.6) {
                delay += (0.6 - prepSinceRespawn) * 0.9;
              }
              lastRespawnElapsed = null;
            }
            plannedWindowDelaySec = delay;
          }

          windowElapsedSec += dt;
          if (
            !windowPressed &&
            plannedWindowDelaySec !== null &&
            windowElapsedSec >= plannedWindowDelaySec
          ) {
            if (sim.earlyRechargeRemainingSec <= 0) {
              windowPressed = true;
              sim.pressPon();
              sim.drainEvents();
            }
          }
        }
        break;
      }

      case 'safe_nice': {
        if (segGimmick && !active && sim.segT < segGimmick.triggerStartT) {
          const attempt = attemptCountByGimmick.get(segGimmick.id) ?? 0;
          const key = `${segGimmick.id}#${attempt}`;
          let plan = earlyPlanByAttempt.get(key);
          if (!plan) {
            plan = {
              shouldEarly: rng() < 0.03,
              leadSec: 0.05 + rng() * 0.12,
              done: false,
            };
            earlyPlanByAttempt.set(key, plan);
          }
          const seg = sim.course.segments[segGimmick.segIndex];
          const remainSec =
            ((segGimmick.triggerStartT - sim.segT) * getSegmentLength(seg)) /
            Math.max(getSegmentBaseSpeed(seg), 0.01);
          if (plan.shouldEarly && !plan.done && remainSec <= plan.leadSec) {
            plan.done = true;
            sim.pressPon();
            sim.drainEvents();
          }
        }

        if (active) {
          const attempt = attemptCountByGimmick.get(active.id) ?? 0;
          const key = `${active.id}#${attempt}`;
          if (currentWindowKey !== key) {
            currentWindowKey = key;
            windowPressed = false;
            plannedWindowProgress = Math.max(
              0.05,
              Math.min(0.36, sampleNormal(rng, 0.22, 0.07))
            );
          }
          if (
            !windowPressed &&
            plannedWindowProgress !== null &&
            active.windowProgress >= plannedWindowProgress &&
            sim.earlyRechargeRemainingSec <= 0
          ) {
            windowPressed = true;
            sim.pressPon();
            sim.drainEvents();
          }
        }
        break;
      }

      case 'late_perfect': {
        // 3D収縮リングのオレンジ帯（ぴったんこピーク）を見て後半寄りを攻める熟練大胆モデル
        if (active) {
          const attempt = attemptCountByGimmick.get(active.id) ?? 0;
          const key = `${active.id}#${attempt}`;
          if (currentWindowKey !== key) {
            currentWindowKey = key;
            windowPressed = false;
            const span = active.perfectEndRatio - active.perfectStartRatio;
            const aim = active.perfectStartRatio + span * 0.58;
            plannedWindowProgress = Math.max(
              active.perfectStartRatio + 0.01,
              sampleNormal(rng, aim, 0.11)
            );
          }
          if (
            !windowPressed &&
            plannedWindowProgress !== null &&
            active.windowProgress >= plannedWindowProgress
          ) {
            windowPressed = true;
            sim.pressPon();
            sim.drainEvents();
          }
        }
        break;
      }
    }
  }

  const m = sim.getMetrics();
  const stuck = sim.stuckRecoveryCount;
  if (owned) sim.dispose();
  return {
    cleared: false,
    elapsedSec: m.elapsedSec,
    cleanRunTimeSec: m.cleanRunTimeSec,
    failCount: m.failCount,
    failures: m.failures.map((f) => ({
      gimmickId: f.gimmickId,
      gimmickName: f.gimmickName,
      reason: f.reason,
    })),
    perfectCount: m.perfectCount,
    niceCount: m.niceCount,
    starsCollected: m.starsCollected,
    score: m.score,
    earlyTapCount: m.earlyTapCount,
    rechargeBlockedCount: m.rechargeBlockedCount,
    stuckRecoveryCount: stuck,
  };
}

interface AggregatedRow {
  preset: string;
  courseId: CourseId;
  modelId: ModelId;
  modelLabel: string;
  trials: number;
  clearCount: number;
  clearRatePct: number;
  failRatePct: number;
  avgElapsedSec: number | null;
  avgCleanRunTimeSec: number | null;
  avgFails: number;
  topFailGimmick: string;
  failByGimmick: Record<string, number>;
  failReasons: Record<FailReason, number>;
  perfectRatePct: number;
  avgPerfectCount: number;
  avgStars: number;
  avgScore: number;
  avgEarlyTaps: number;
  avgRechargeBlocked: number;
  totalStuckRecoveries: number;
}

function runBatch(
  presetLabel: string,
  config: BalanceConfig,
  courseId: CourseId,
  model: ModelSpec,
  reusableSim: MarbleSimulation
): AggregatedRow {
  const outcomes: SingleTrialOutcome[] = [];
  for (let i = 0; i < model.trials; i++) {
    // Common Random Numbers: preset非依存の同一シード列で変更前後を同条件比較
    const seed = hashSeed([courseId, model.id, i]);
    outcomes.push(runSingleTrial(courseId, config, model, seed, reusableSim));
  }

  const cleared = outcomes.filter((o) => o.cleared);
  const failedRuns = outcomes.filter((o) => o.failCount > 0);
  const failByGimmick: Record<string, number> = {};
  const failReasons: Record<FailReason, number> = {
    missed_window: 0,
    recharge_locked_miss: 0,
  };

  let totalFails = 0;
  let totalPerfect = 0;
  let totalNice = 0;
  let totalStars = 0;
  let totalScore = 0;
  let totalEarly = 0;
  let totalBlocked = 0;
  let totalStuck = 0;

  for (const o of outcomes) {
    totalFails += o.failCount;
    totalPerfect += o.perfectCount;
    totalNice += o.niceCount;
    totalStars += o.starsCollected;
    totalScore += o.score;
    totalEarly += o.earlyTapCount;
    totalBlocked += o.rechargeBlockedCount;
    totalStuck += o.stuckRecoveryCount;
    for (const f of o.failures) {
      const k = `${f.gimmickId}(${f.gimmickName})`;
      failByGimmick[k] = (failByGimmick[k] ?? 0) + 1;
      failReasons[f.reason] += 1;
    }
  }

  const sortedFailEntries = Object.entries(failByGimmick).sort(
    (a, b) => b[1] - a[1]
  );
  const topFailGimmick =
    sortedFailEntries.length > 0
      ? `${sortedFailEntries[0][0]}: ${sortedFailEntries[0][1]}回`
      : 'なし';

  const totalSuccessGimmicks = totalPerfect + totalNice;
  const perfectRatePct =
    totalSuccessGimmicks > 0
      ? round((totalPerfect / totalSuccessGimmicks) * 100, 1)
      : 0;

  const avgElapsedSec =
    cleared.length > 0
      ? round(
          cleared.reduce((s, o) => s + o.elapsedSec, 0) / cleared.length,
          2
        )
      : null;
  const avgCleanRunTimeSec =
    cleared.length > 0
      ? round(
          cleared.reduce((s, o) => s + o.cleanRunTimeSec, 0) / cleared.length,
          2
        )
      : null;

  return {
    preset: presetLabel,
    courseId,
    modelId: model.id,
    modelLabel: model.label,
    trials: model.trials,
    clearCount: cleared.length,
    clearRatePct: round((cleared.length / model.trials) * 100, 1),
    failRatePct: round((failedRuns.length / model.trials) * 100, 1),
    avgElapsedSec,
    avgCleanRunTimeSec,
    avgFails: round(totalFails / model.trials, 2),
    topFailGimmick,
    failByGimmick,
    failReasons,
    perfectRatePct,
    avgPerfectCount: round(totalPerfect / model.trials, 2),
    avgStars: round(totalStars / model.trials, 2),
    avgScore: round(totalScore / model.trials, 1),
    avgEarlyTaps: round(totalEarly / model.trials, 2),
    avgRechargeBlocked: round(totalBlocked / model.trials, 2),
    totalStuckRecoveries: totalStuck,
  };
}

function computeStaticDiagnostics() {
  return COURSE_ORDER.map((courseId) => {
    const course = COURSES[courseId];
    const g0 = course.gimmicks[0];
    let runToFirstSec = 0;
    for (let i = 0; i < g0.segIndex; i++) {
      const seg = course.segments[i];
      runToFirstSec += getSegmentLength(seg) / getSegmentBaseSpeed(seg);
    }
    const g0Seg = course.segments[g0.segIndex];
    runToFirstSec +=
      (g0.triggerStartT * getSegmentLength(g0Seg)) / getSegmentBaseSpeed(g0Seg);

    return {
      courseId,
      courseName: course.name,
      timeToFirstGimmickRunSec: round(runToFirstSec, 2),
      timeToFirstGimmickWithIntroSec: round(
        runToFirstSec + SPEC_BASELINE_CONFIG.startIntroSec,
        2
      ),
      gimmicks: course.gimmicks.map((g) => {
        const zone = DEFAULT_BALANCE_CONFIG.gimmickPerfectZones[g.id] ?? [
          DEFAULT_BALANCE_CONFIG.perfectThresholdRatio,
          1.0,
        ];
        const baseW = computeGimmickWindowSec(
          course,
          g,
          SPEC_BASELINE_CONFIG
        );
        const tunedW = computeGimmickWindowSec(
          course,
          g,
          DEFAULT_BALANCE_CONFIG
        );
        const runupSec = computeCheckpointRunupSec(course, g);
        return {
          id: g.id,
          name: g.name,
          baselineWindowSec: round(baseW, 3),
          tunedWindowSec: round(tunedW, 3),
          tunedPerfectZone: zone,
          checkpointRunupSec: round(runupSec, 3),
          triggersBreathInTuned:
            runupSec < DEFAULT_BALANCE_CONFIG.shortRunupThresholdSec,
        };
      }),
    };
  });
}

describe('Balance verification simulation (fixed seed 20261220)', () => {
  it('compares spec-baseline vs tuned default across all models and exports JSON', () => {
    const presets: Array<{ name: string; config: BalanceConfig }> = [
      { name: 'spec-baseline', config: SPEC_BASELINE_CONFIG },
      { name: 'tuned-default', config: DEFAULT_BALANCE_CONFIG },
    ];

    const rows: AggregatedRow[] = [];
    const simByCourse = new Map<CourseId, MarbleSimulation>();
    for (const courseId of COURSE_ORDER) {
      simByCourse.set(
        courseId,
        new MarbleSimulation(courseId, DEFAULT_BALANCE_CONFIG)
      );
    }

    try {
      for (const preset of presets) {
        for (const courseId of COURSE_ORDER) {
          const reusable = simByCourse.get(courseId)!;
          for (const model of MODEL_SPECS) {
            rows.push(
              runBatch(preset.name, preset.config, courseId, model, reusable)
            );
          }
        }
      }

      const findRow = (preset: string, courseId: CourseId, modelId: ModelId) =>
        rows.find(
          (r) =>
            r.preset === preset && r.courseId === courseId && r.modelId === modelId
        )!;

      // 1. 連打遮断（0.20 / 0.40 / 0.45 / 0.50s すべて 0% クリア）＋単発早押し復帰 100%
      for (const courseId of COURSE_ORDER) {
        expect(findRow('tuned-default', courseId, 'idle').clearRatePct).toBe(0);
        for (const spamId of [
          'spam_020s',
          'spam_040s',
          'spam_045s',
          'spam_050s',
        ] as const) {
          expect(
            findRow('spec-baseline', courseId, spamId).clearRatePct,
            `baseline ${courseId} ${spamId}`
          ).toBe(100);
          expect(
            findRow('tuned-default', courseId, spamId).clearRatePct,
            `tuned ${courseId} ${spamId}`
          ).toBe(0);
        }

        const recover = findRow('tuned-default', courseId, 'single_early_recover');
        expect(recover.clearRatePct).toBe(100);
        expect(recover.avgFails).toBe(0);
        expect(recover.totalStuckRecoveries).toBe(0);

        // 2. 堅実安全 vs 熟練大胆（タイム逆転解消＆スコア優位＆スタック0）
        const safe = findRow('tuned-default', courseId, 'safe_nice');
        const bold = findRow('tuned-default', courseId, 'late_perfect');
        expect(safe.clearRatePct).toBe(100);
        expect(safe.totalStuckRecoveries).toBe(0);
        expect(bold.clearRatePct).toBe(100);
        expect(bold.totalStuckRecoveries).toBe(0);
        expect(bold.avgScore).toBeGreaterThan(safe.avgScore);
        expect(bold.avgCleanRunTimeSec!).toBeLessThan(safe.avgCleanRunTimeSec!);
      }

      // 3. 予告音固定ディレイ（0.50〜0.80s のどれを使っても全9ギミックぴったんこにならない）
      for (const d of FIXED_DELAYS) {
        const id = `fixed_delay_${String(Math.round(d * 100)).padStart(3, '0')}` as ModelId;
        const baseTotalPerf = COURSE_ORDER.reduce(
          (sum, cid) => sum + findRow('spec-baseline', cid, id).avgPerfectCount,
          0
        );
        const tunedTotalPerf = COURSE_ORDER.reduce(
          (sum, cid) => sum + findRow('tuned-default', cid, id).avgPerfectCount,
          0
        );
        const tunedClearAll = COURSE_ORDER.every(
          (cid) => findRow('tuned-default', cid, id).clearRatePct === 100
        );
        expect(tunedClearAll, `fixed delay ${d}s should still clear`).toBe(true);
        expect(baseTotalPerf, `baseline fixed delay ${d}s`).toBe(9);
        expect(
          tunedTotalPerf,
          `tuned fixed delay ${d}s total perfect=${tunedTotalPerf}/9`
        ).toBeLessThan(9);
      }

      const thisDir = dirname(fileURLToPath(import.meta.url));
      const outPath = resolve(
        thisDir,
        '../playtest-artifacts/balance-sim-results.json'
      );

      // 境界診断1: 0.25〜0.90s（0.05s刻み）の任意固定ディレイでの最大ぴったんこ数
      const fineFixedDelaySweep: Array<{
        delaySec: number;
        baselineTotalPerfect: number;
        tunedTotalPerfect: number;
        tunedByCourse: Record<CourseId, number>;
        tunedAllCleared: boolean;
      }> = [];
      for (let ms = 250; ms <= 900; ms += 50) {
        const delaySec = round(ms / 1000, 2);
        const spec: ModelSpec = {
          id: 'fixed_delay_050',
          label: `fine_${delaySec}`,
          trials: 1,
          maxSeconds: 32,
          fixedDelaySec: delaySec,
        };
        let baseSum = 0;
        let tunedSum = 0;
        let allCleared = true;
        const tunedByCourse = {} as Record<CourseId, number>;
        for (const cid of COURSE_ORDER) {
          const reusable = simByCourse.get(cid)!;
          const b = runSingleTrial(
            cid,
            SPEC_BASELINE_CONFIG,
            spec,
            BASE_SEED,
            reusable
          );
          const t = runSingleTrial(
            cid,
            DEFAULT_BALANCE_CONFIG,
            spec,
            BASE_SEED,
            reusable
          );
          baseSum += b.perfectCount;
          tunedSum += t.perfectCount;
          tunedByCourse[cid] = t.perfectCount;
          if (!t.cleared) allCleared = false;
        }
        fineFixedDelaySweep.push({
          delaySec,
          baselineTotalPerfect: baseSum,
          tunedTotalPerfect: tunedSum,
          tunedByCourse,
          tunedAllCleared: allCleared,
        });
      }
      const maxTunedFixedPerfect = Math.max(
        ...fineFixedDelaySweep.map((x) => x.tunedTotalPerfect)
      );
      expect(maxTunedFixedPerfect).toBeLessThan(9);

      // 境界診断2: 緩速連打（0.55 / 0.60 / 0.65 / 0.70s）の限界測定
      const slowSpamBoundary: Array<{
        periodSec: number;
        tunedClearRateByCourse: Record<CourseId, number>;
      }> = [];
      for (const periodSec of [0.55, 0.6, 0.65, 0.7]) {
        const spec: ModelSpec = {
          id: 'spam_050s',
          label: `slow_spam_${periodSec}`,
          trials: 10,
          maxSeconds: 22,
          spamPeriodSec: periodSec,
        };
        const byCourse = {} as Record<CourseId, number>;
        for (const cid of COURSE_ORDER) {
          const reusable = simByCourse.get(cid)!;
          let clears = 0;
          for (let i = 0; i < spec.trials; i++) {
            const res = runSingleTrial(
              cid,
              DEFAULT_BALANCE_CONFIG,
              spec,
              hashSeed([cid, `slow_${periodSec}`, i]),
              reusable
            );
            if (res.cleared) clears += 1;
          }
          byCourse[cid] = round((clears / spec.trials) * 100, 1);
        }
        slowSpamBoundary.push({ periodSec, tunedClearRateByCourse: byCourse });
      }

      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(
        outPath,
        JSON.stringify(
          {
            physicsEngine: 'rapier3d',
            seed: BASE_SEED,
            generatedAt: new Date().toISOString(),
            staticDiagnostics: computeStaticDiagnostics(),
            rows,
            fineFixedDelayMaxPerfect: maxTunedFixedPerfect,
            fineFixedDelaySweep,
            slowSpamBoundary,
          },
          null,
          2
        ),
        'utf-8'
      );
    } finally {
      for (const sim of simByCourse.values()) {
        sim.dispose();
      }
    }
  });

  it('verifies 3-marble physics mode clears all 3 courses with zero stuck and marble collisions', () => {
    for (const courseId of COURSE_ORDER) {
      const sim = new MarbleSimulation(courseId, DEFAULT_BALANCE_CONFIG, 3);
      try {
        sim.startCourse(courseId, 'third', 3);
        const dt = DEFAULT_BALANCE_CONFIG.fixedDt;
        const maxSteps = Math.round(35 / dt);
        for (let i = 0; i < maxSteps; i++) {
          sim.step(dt);
          if (sim.phase === 'goal') break;
          if (sim.phase !== 'running') continue;
          const active = sim.getActiveGimmickInfo();
          if (active) {
            const target =
              active.perfectStartRatio +
              (active.perfectEndRatio - active.perfectStartRatio) * 0.55;
            if (active.windowProgress >= target) {
              sim.pressPon();
            }
          }
        }
        expect(sim.phase, `${courseId} 3-marble should clear`).toBe('goal');
        expect(sim.stuckRecoveryCount, `${courseId} 3-marble stuck`).toBe(0);
        expect(sim.marbleCollisionCount, `${courseId} marble-marble collisions`).toBeGreaterThan(0);
        expect(sim.getMetrics().starsCollected).toBe(3);
      } finally {
        sim.dispose();
      }
    }
  });
});
