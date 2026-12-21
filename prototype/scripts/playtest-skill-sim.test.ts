import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createBalanceConfig,
  PROPOSAL_BALANCED_CONFIG,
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

type SkillModelId =
  | 'idle'
  | 'spam_02s'
  | 'single_early_recover'
  | 'beginner_child'
  | 'steady_safe'
  | 'skilled_bold';

interface ModelSpec {
  id: SkillModelId;
  label: string;
  trials: number;
  maxSeconds: number;
}

const MODEL_SPECS: readonly ModelSpec[] = [
  { id: 'idle', label: '無操作', trials: 10, maxSeconds: 25 },
  { id: 'spam_02s', label: '0.2s連打（位相ジッター）', trials: 100, maxSeconds: 30 },
  {
    id: 'single_early_recover',
    label: '単発早押し→復帰押し直し',
    trials: 100,
    maxSeconds: 35,
  },
  {
    id: 'beginner_child',
    label: '初心者（6〜7歳・揺らぎ＋遅延＋短助走負荷）',
    trials: 100,
    maxSeconds: 45,
  },
  {
    id: 'steady_safe',
    label: '堅実安全（前半ナイス狙い）',
    trials: 100,
    maxSeconds: 35,
  },
  {
    id: 'skilled_bold',
    label: '熟練大胆（後半ぴったんこ狙い）',
    trials: 100,
    maxSeconds: 35,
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
}

function runSingleTrial(
  courseId: CourseId,
  config: BalanceConfig,
  model: ModelSpec,
  seed: number
): SingleTrialOutcome {
  const rng = mulberry32(seed);
  const sim = new MarbleSimulation(courseId, config);
  sim.startCourse(courseId, 'third');
  sim.drainEvents();

  const dt = config.fixedDt;
  const totalSteps = Math.round(model.maxSeconds / dt);

  let spamTimer = rng() * 0.2;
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
        windowPressed = false;
      }
    }

    if (sim.phase === 'goal') {
      const m = sim.getMetrics();
      sim.dispose();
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
      };
    }

    if (sim.phase !== 'running') {
      continue;
    }

    const active = sim.getActiveGimmickInfo();
    const segGimmick = sim.getGimmickForSegment(sim.segIndex);

    switch (model.id) {
      case 'idle':
        break;

      case 'spam_02s': {
        spamTimer += dt;
        if (spamTimer >= 0.2) {
          spamTimer -= 0.2;
          sim.pressPon();
          sim.drainEvents();
        }
        break;
      }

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
            plannedWindowProgress = 0.52 + rng() * 0.22;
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

      case 'steady_safe': {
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
              Math.min(0.44, sampleNormal(rng, 0.24, 0.08))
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

      case 'skilled_bold': {
        if (active) {
          const attempt = attemptCountByGimmick.get(active.id) ?? 0;
          const key = `${active.id}#${attempt}`;
          if (currentWindowKey !== key) {
            currentWindowKey = key;
            windowPressed = false;
            plannedWindowProgress = Math.max(0.46, sampleNormal(rng, 0.78, 0.14));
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
  sim.dispose();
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
  };
}

interface AggregatedRow {
  preset: string;
  courseId: CourseId;
  modelId: SkillModelId;
  modelLabel: string;
  trials: number;
  clearCount: number;
  clearRatePct: number;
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
}

function runBatch(
  presetLabel: string,
  config: BalanceConfig,
  courseId: CourseId,
  model: ModelSpec
): AggregatedRow {
  const outcomes: SingleTrialOutcome[] = [];
  for (let i = 0; i < model.trials; i++) {
    const seed = hashSeed([presetLabel, courseId, model.id, i]);
    outcomes.push(runSingleTrial(courseId, config, model, seed));
  }

  const cleared = outcomes.filter((o) => o.cleared);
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

  for (const o of outcomes) {
    totalFails += o.failCount;
    totalPerfect += o.perfectCount;
    totalNice += o.niceCount;
    totalStars += o.starsCollected;
    totalScore += o.score;
    totalEarly += o.earlyTapCount;
    totalBlocked += o.rechargeBlockedCount;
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
      gimmicks: course.gimmicks.map((g) => ({
        id: g.id,
        name: g.name,
        baselineWindowSec: round(
          computeGimmickWindowSec(course, g, SPEC_BASELINE_CONFIG),
          3
        ),
        proposalWindowSec: round(
          computeGimmickWindowSec(course, g, PROPOSAL_BALANCED_CONFIG),
          3
        ),
        checkpointRunupSec: round(computeCheckpointRunupSec(course, g), 3),
        triggersBreathInProposal:
          computeCheckpointRunupSec(course, g) <
          PROPOSAL_BALANCED_CONFIG.shortRunupThresholdSec,
      })),
    };
  });
}

describe('Playtest iterative multi-skill simulation (fixed seed)', () => {
  it(
    'runs all 6 skill models across 3 courses for spec-baseline, proposal-balanced, and option 4-B and exports JSON',
    () => {
      const presets: Array<{ name: string; config: BalanceConfig }> = [
        { name: 'spec-baseline', config: SPEC_BASELINE_CONFIG },
        { name: 'proposal-balanced', config: PROPOSAL_BALANCED_CONFIG },
      ];

      const rows: AggregatedRow[] = [];
      for (const preset of presets) {
        for (const courseId of COURSE_ORDER) {
          for (const model of MODEL_SPECS) {
            rows.push(runBatch(preset.name, preset.config, courseId, model));
          }
        }
      }

      const option4BConfig = createBalanceConfig('proposal-balanced', {
        starRequiresPerfect: true,
        niceLowJumpLiftScale: 0.35,
      });
      const option4BRows: AggregatedRow[] = [];
      for (const courseId of COURSE_ORDER) {
        for (const model of MODEL_SPECS.filter(
          (m) =>
            m.id === 'beginner_child' ||
            m.id === 'steady_safe' ||
            m.id === 'skilled_bold'
        )) {
          option4BRows.push(
            runBatch('proposal-4B', option4BConfig, courseId, model)
          );
        }
      }

      for (const courseId of COURSE_ORDER) {
        const idleBase = rows.find(
          (r) =>
            r.preset === 'spec-baseline' &&
            r.courseId === courseId &&
            r.modelId === 'idle'
        )!;
        expect(idleBase.clearRatePct).toBe(0);

        const spamBase = rows.find(
          (r) =>
            r.preset === 'spec-baseline' &&
            r.courseId === courseId &&
            r.modelId === 'spam_02s'
        )!;
        const spamProp = rows.find(
          (r) =>
            r.preset === 'proposal-balanced' &&
            r.courseId === courseId &&
            r.modelId === 'spam_02s'
        )!;
        expect(spamBase.clearRatePct).toBe(100);
        expect(spamProp.clearRatePct).toBe(0);

        const singleEarlyProp = rows.find(
          (r) =>
            r.preset === 'proposal-balanced' &&
            r.courseId === courseId &&
            r.modelId === 'single_early_recover'
        )!;
        expect(singleEarlyProp.clearRatePct).toBe(100);

        const safeBase = rows.find(
          (r) =>
            r.preset === 'spec-baseline' &&
            r.courseId === courseId &&
            r.modelId === 'steady_safe'
        )!;
        const boldBase = rows.find(
          (r) =>
            r.preset === 'spec-baseline' &&
            r.courseId === courseId &&
            r.modelId === 'skilled_bold'
        )!;
        expect(boldBase.avgCleanRunTimeSec!).toBeGreaterThan(
          safeBase.avgCleanRunTimeSec!
        );

        const safeProp = rows.find(
          (r) =>
            r.preset === 'proposal-balanced' &&
            r.courseId === courseId &&
            r.modelId === 'steady_safe'
        )!;
        const boldProp = rows.find(
          (r) =>
            r.preset === 'proposal-balanced' &&
            r.courseId === courseId &&
            r.modelId === 'skilled_bold'
        )!;
        expect(boldProp.avgCleanRunTimeSec!).toBeLessThan(
          safeProp.avgCleanRunTimeSec!
        );
      }

      const thisDir = dirname(fileURLToPath(import.meta.url));
      const outPath = resolve(
        thisDir,
        '../playtest-artifacts/sim-results.json'
      );
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(
        outPath,
        JSON.stringify(
          {
            seed: BASE_SEED,
            generatedAt: new Date().toISOString(),
            staticDiagnostics: computeStaticDiagnostics(),
            rows,
            option4BRows,
          },
          null,
          2
        ),
        'utf-8'
      );
    },
    120000
  );
});
