import { beforeAll, describe, expect, it } from 'vitest';
import {
  createBalanceConfig,
  DEFAULT_BALANCE_CONFIG,
  PROPOSAL_BALANCED_CONFIG,
  resolvePresetFromSearch,
  SPEC_BASELINE_CONFIG,
} from '../balanceConfig';
import type { BalanceConfig, CourseId, MarbleCount, RunMetrics } from '../types';
import { COURSE_ORDER } from './courses';
import { initRapier } from './physicsRuntime';
import { MarbleSimulation } from './simulation';

beforeAll(async () => {
  await initRapier();
});

type StrategyName =
  | 'idle'
  | 'spam'
  | 'spam_040'
  | 'spam_045'
  | 'spam_050'
  | 'safe_nice'
  | 'late_perfect'
  | 'fail_once_then_clear'
  | 'single_early_then_recover';

interface SimRunResult {
  cleared: boolean;
  metrics: RunMetrics;
  sim: MarbleSimulation;
  maxSpeed: number;
  maxAngularSpeed: number;
  observedGrounded: boolean;
  observedAirborne: boolean;
  finalCanHorizDist: number;
  finalY: number;
}

function runHeadlessStrategy(
  courseId: CourseId,
  strategy: StrategyName,
  config: BalanceConfig,
  maxSeconds = 35,
  marbleCount: MarbleCount = 1
): SimRunResult {
  const sim = new MarbleSimulation(courseId, config, marbleCount);
  sim.startCourse(courseId, 'third', marbleCount);
  const dt = config.fixedDt;
  const totalSteps = Math.round(maxSeconds / dt);
  let spamTimer = 0;
  let skippedFirstFail = false;
  const earlyTappedGimmicks = new Set<string>();
  let maxSpeed = 0;
  let maxAngularSpeed = 0;
  let observedGrounded = false;
  let observedAirborne = false;

  const finish = (cleared: boolean): SimRunResult => {
    const [canX, , canZ] = sim.course.goalCanPos;
    const finalCanHorizDist = Math.hypot(
      sim.marblePos[0] - canX,
      sim.marblePos[2] - canZ
    );
    const finalY = sim.marblePos[1];
    return {
      cleared,
      metrics: sim.getMetrics(),
      sim,
      maxSpeed,
      maxAngularSpeed,
      observedGrounded,
      observedAirborne,
      finalCanHorizDist,
      finalY,
    };
  };

  for (let i = 0; i < totalSteps; i++) {
    sim.step(dt);
    maxSpeed = Math.max(maxSpeed, sim.marbleSpeed);
    maxAngularSpeed = Math.max(maxAngularSpeed, sim.marbleAngularSpeed);
    if (sim.marbleGrounded) observedGrounded = true;
    else observedAirborne = true;

    if (sim.phase === 'goal') {
      return finish(true);
    }

    if (sim.phase !== 'running') {
      continue;
    }

    const active = sim.getActiveGimmickInfo();

    switch (strategy) {
      case 'idle':
        break;

      case 'spam':
        spamTimer += dt;
        if (spamTimer >= 0.2) {
          spamTimer = 0;
          sim.pressPon();
        }
        break;

      case 'spam_040':
        spamTimer += dt;
        if (spamTimer >= 0.4) {
          spamTimer = 0;
          sim.pressPon();
        }
        break;

      case 'spam_045':
        spamTimer += dt;
        if (spamTimer >= 0.45) {
          spamTimer = 0;
          sim.pressPon();
        }
        break;

      case 'spam_050':
        spamTimer += dt;
        if (spamTimer >= 0.5) {
          spamTimer = 0;
          sim.pressPon();
        }
        break;

      case 'safe_nice':
        if (active && active.windowProgress >= 0.1) {
          sim.pressPon();
        }
        break;

      case 'late_perfect':
        if (active) {
          const span = active.perfectEndRatio - active.perfectStartRatio;
          const target = active.perfectStartRatio + span * 0.55;
          if (active.windowProgress >= target) {
            sim.pressPon();
          }
        }
        break;

      case 'fail_once_then_clear':
        if (active && active.windowProgress >= 0.55) {
          if (!skippedFirstFail && sim.failures.length === 0) {
            // 第1ギミックの初回はあえて押さずに見送る
          } else {
            sim.pressPon();
          }
        }
        if (sim.failures.length >= 1) {
          skippedFirstFail = true;
        }
        break;

      case 'single_early_then_recover': {
        // 各ギミックの直前で単発の早押しミスをしたあと、区間内で落ち着いて押し直す
        const upcoming = sim.getGimmickForSegment(sim.segIndex);
        if (
          upcoming &&
          !active &&
          !earlyTappedGimmicks.has(upcoming.id) &&
          sim.segT >= Math.max(0.02, upcoming.triggerStartT - 0.08) &&
          sim.segT < upcoming.triggerStartT
        ) {
          earlyTappedGimmicks.add(upcoming.id);
          sim.pressPon();
        } else if (
          active &&
          sim.earlyRechargeRemainingSec <= 0 &&
          active.windowProgress >=
            active.perfectStartRatio +
              (active.perfectEndRatio - active.perfectStartRatio) * 0.45
        ) {
          sim.pressPon();
        }
        break;
      }
    }
  }

  return finish(false);
}

describe('Headless strategy simulations (playtest hypotheses H2/H3/H4/H7/H8)', () => {
  for (const courseId of COURSE_ORDER) {
    it(`[${courseId}] idle strategy never clears and logs missed_window with auto-retry`, () => {
      const res = runHeadlessStrategy(
        courseId,
        'idle',
        SPEC_BASELINE_CONFIG,
        14
      );
      expect(res.cleared).toBe(false);
      expect(res.metrics.failCount).toBeGreaterThanOrEqual(1);
      expect(res.metrics.failures[0].reason).toBe('missed_window');
      // ゲームオーバーにならず再挑戦し続けている
      expect(res.sim.phase).not.toBe('idle');
    });

    it(`[${courseId}] safe_nice and late_perfect both clear with 3 stars`, () => {
      const niceRes = runHeadlessStrategy(
        courseId,
        'safe_nice',
        SPEC_BASELINE_CONFIG
      );
      const perfRes = runHeadlessStrategy(
        courseId,
        'late_perfect',
        SPEC_BASELINE_CONFIG
      );

      expect(niceRes.cleared).toBe(true);
      expect(niceRes.metrics.starsCollected).toBe(3);
      expect(niceRes.metrics.niceCount).toBe(3);
      expect(niceRes.metrics.perfectCount).toBe(0);
      expect(niceRes.metrics.failCount).toBe(0);
      expect(niceRes.sim.physicsEngine).toBe('rapier3d');
      expect(niceRes.sim.stuckRecoveryCount).toBe(0);
      expect(niceRes.sim.collisionCount).toBeGreaterThan(0);
      expect(niceRes.maxSpeed).toBeGreaterThan(1.5);
      expect(niceRes.maxAngularSpeed).toBeGreaterThan(1.0);
      expect(niceRes.observedGrounded).toBe(true);
      expect(niceRes.observedAirborne).toBe(true);
      expect(niceRes.finalCanHorizDist).toBeLessThan(1.08);
      expect(niceRes.finalY).toBeLessThan(1.3);

      expect(perfRes.cleared).toBe(true);
      expect(perfRes.metrics.starsCollected).toBe(3);
      expect(perfRes.metrics.perfectCount).toBe(3);
      expect(perfRes.metrics.failCount).toBe(0);
      expect(perfRes.sim.stuckRecoveryCount).toBe(0);
      expect(perfRes.sim.collisionCount).toBeGreaterThan(0);
      expect(perfRes.finalCanHorizDist).toBeLessThan(1.08);
      expect(perfRes.metrics.score).toBeGreaterThan(niceRes.metrics.score);
      niceRes.sim.dispose();
      perfRes.sim.dispose();
    });

    it(`[${courseId}] 3-marble mode completes cleanly with zero stuck and genuine marble-to-marble collisions`, () => {
      const res = runHeadlessStrategy(
        courseId,
        'late_perfect',
        DEFAULT_BALANCE_CONFIG,
        35,
        3
      );
      expect(res.cleared).toBe(true);
      expect(res.sim.marbleCount).toBe(3);
      expect(res.sim.stuckRecoveryCount).toBe(0);
      expect(res.sim.collisionCount).toBeGreaterThan(10);
      expect(res.sim.marbleCollisionCount).toBeGreaterThan(0);
      expect(res.finalCanHorizDist).toBeLessThan(1.08);
      expect(res.metrics.starsCollected).toBe(3);
      expect(res.sim.replayFrames.some((f) => (f.extraMarbles?.length ?? 0) === 2)).toBe(true);
      res.sim.dispose();
    });

    it(`[${courseId}] H2: spam clears spec-baseline, but proposal-balanced blocks mindless spam while saving single early taps`, () => {
      const spamBaseline = runHeadlessStrategy(
        courseId,
        'spam',
        SPEC_BASELINE_CONFIG
      );
      expect(spamBaseline.cleared).toBe(true);

      const spamProposed = runHeadlessStrategy(
        courseId,
        'spam',
        PROPOSAL_BALANCED_CONFIG,
        16
      );
      expect(spamProposed.cleared).toBe(false);
      expect(spamProposed.metrics.rechargeBlockedCount).toBeGreaterThan(0);
      expect(
        spamProposed.metrics.failures.some(
          (f) => f.reason === 'recharge_locked_miss'
        )
      ).toBe(true);

      // 単発の早押しミスは0.30sで回復し、区間内に押し直して全コース100%クリアできる
      const recoverRes = runHeadlessStrategy(
        courseId,
        'single_early_then_recover',
        PROPOSAL_BALANCED_CONFIG
      );
      expect(recoverRes.cleared).toBe(true);
      expect(recoverRes.metrics.earlyTapCount).toBe(3);
      expect(recoverRes.metrics.failCount).toBe(0);

      // 中速連打（0.40 / 0.45 / 0.50s）も連続早押しペナルティで遮断される
      for (const slowSpam of ['spam_040', 'spam_045', 'spam_050'] as const) {
        const res = runHeadlessStrategy(
          courseId,
          slowSpam,
          DEFAULT_BALANCE_CONFIG,
          16
        );
        expect(res.cleared, `${courseId} ${slowSpam}`).toBe(false);
        expect(
          res.metrics.failures.some((f) => f.reason === 'recharge_locked_miss'),
          `${courseId} ${slowSpam} should log recharge_locked_miss`
        ).toBe(true);
      }
    });

    it(`[${courseId}] H3: proposal-balanced resolves time inversion between safe_nice and late_perfect`, () => {
      const niceBase = runHeadlessStrategy(
        courseId,
        'safe_nice',
        SPEC_BASELINE_CONFIG
      );
      const perfBase = runHeadlessStrategy(
        courseId,
        'late_perfect',
        SPEC_BASELINE_CONFIG
      );
      // 仕様ベースラインでは早押しナイスの方が速くなってしまう（H3の再現）
      expect(perfBase.metrics.cleanRunTimeSec).toBeGreaterThan(
        niceBase.metrics.cleanRunTimeSec
      );

      const niceProp = runHeadlessStrategy(
        courseId,
        'safe_nice',
        PROPOSAL_BALANCED_CONFIG
      );
      const perfProp = runHeadlessStrategy(
        courseId,
        'late_perfect',
        PROPOSAL_BALANCED_CONFIG
      );
      // 提案2適用後はぴったんこの方が速くなり、タイム逆転が解消される（かつスタック0＆空き缶イン）
      expect(niceProp.cleared).toBe(true);
      expect(niceProp.sim.stuckRecoveryCount).toBe(0);
      expect(niceProp.finalCanHorizDist).toBeLessThan(1.08);
      expect(perfProp.cleared).toBe(true);
      expect(perfProp.sim.stuckRecoveryCount).toBe(0);
      expect(perfProp.finalCanHorizDist).toBeLessThan(1.08);
      expect(perfProp.metrics.perfectCount).toBe(3);
      expect(perfProp.metrics.cleanRunTimeSec).toBeLessThan(
        niceProp.metrics.cleanRunTimeSec
      );
      expect(perfProp.metrics.score).toBeGreaterThan(niceProp.metrics.score);
      niceBase.sim.dispose();
      perfBase.sim.dispose();
      niceProp.sim.dispose();
      perfProp.sim.dispose();
    });

    it(`[${courseId}] H4 & H7: failing once auto-recovers and produces a clean seamless replay`, () => {
      const res = runHeadlessStrategy(
        courseId,
        'fail_once_then_clear',
        SPEC_BASELINE_CONFIG
      );
      expect(res.cleared).toBe(true);
      expect(res.metrics.failCount).toBe(1);
      expect(res.metrics.starsCollected).toBe(3);
      expect(res.metrics.cleanRunTimeSec).toBeLessThan(res.metrics.elapsedSec);

      // リプレイのタイムラインが単調増加＆物理クォータニオンが記録され、失敗区間が綺麗にカットされていること
      const frames = res.sim.replayFrames;
      expect(frames.length).toBeGreaterThan(100);
      let rotChanged = false;
      for (let i = 1; i < frames.length; i++) {
        expect(frames[i].timeSec).toBeGreaterThanOrEqual(frames[i - 1].timeSec);
        const q = frames[i].quat;
        const qLen = Math.hypot(q[0], q[1], q[2], q[3]);
        expect(qLen).toBeGreaterThan(0.99);
        expect(qLen).toBeLessThan(1.01);
        if (Math.abs(q[3]) < 0.98) rotChanged = true;
      }
      expect(rotChanged).toBe(true);

      // リプレイ再生が最後まで完了し goal に戻ること
      expect(res.sim.startReplay()).toBe(true);
      let finished = false;
      for (let step = 0; step < 3000; step++) {
        res.sim.step(SPEC_BASELINE_CONFIG.fixedDt);
        const evs = res.sim.drainEvents();
        if (evs.some((e) => e.type === 'replay_finished')) {
          finished = true;
          break;
        }
      }
      expect(finished).toBe(true);
      expect(res.sim.phase).toBe('goal');
    });
  }

  it('H8 option (4-B): starRequiresPerfect differentiates stars between nice and perfect strategies', () => {
    const cfg4B = createBalanceConfig('proposal-balanced', {
      starRequiresPerfect: true,
      niceLowJumpLiftScale: 0.35,
    });
    const niceRes = runHeadlessStrategy('desk', 'safe_nice', cfg4B);
    const perfRes = runHeadlessStrategy('desk', 'late_perfect', cfg4B);
    expect(niceRes.cleared).toBe(true);
    expect(perfRes.cleared).toBe(true);
    expect(niceRes.metrics.starsCollected).toBe(0);
    expect(perfRes.metrics.starsCollected).toBe(3);
  });

  it('ignores extra double-taps harmlessly on an already-succeeded gimmick segment (both default and null exit)', () => {
    for (const cfg of [
      DEFAULT_BALANCE_CONFIG,
      createBalanceConfig('proposal-balanced', { niceExitDurationSec: null }),
    ]) {
      const sim = new MarbleSimulation('desk', cfg);
      sim.startCourse('desk', 'third');
      sim.seekToGimmick(0, 0.15); // 前半ナイス帯
      const first = sim.pressPon();
      expect(first?.type).toBe('nice');
      // 直後の2度押し（80ms以内）
      sim.step(cfg.fixedDt * 3);
      const second = sim.pressPon();
      expect(second).toBeNull();
      expect(sim.earlyTapCount).toBe(0);
      expect(sim.earlyRechargeRemainingSec).toBe(0);
    }
  });

  it('prevents any single fixed cue delay (0.50-0.80s) from scoring 9/9 perfect in tuned default while allowing safe clear', () => {
    const runFixedDelay = (
      courseId: CourseId,
      delaySec: number,
      cfg: BalanceConfig
    ) => {
      const sim = new MarbleSimulation(courseId, cfg);
      sim.startCourse(courseId, 'third');
      const dt = cfg.fixedDt;
      let curKey = '';
      let winElapsed = 0;
      let pressed = false;
      for (let i = 0; i < Math.round(35 / dt); i++) {
        sim.step(dt);
        if (sim.phase === 'goal') {
          return { cleared: true, metrics: sim.getMetrics() };
        }
        if (sim.phase !== 'running') continue;
        const active = sim.getActiveGimmickInfo();
        if (active) {
          if (curKey !== active.id) {
            curKey = active.id;
            winElapsed = 0;
            pressed = false;
          }
          winElapsed += dt;
          if (!pressed && winElapsed >= delaySec) {
            pressed = true;
            sim.pressPon();
          }
        }
      }
      return { cleared: false, metrics: sim.getMetrics() };
    };

    for (const delay of [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8]) {
      let basePerfect = 0;
      let tunedPerfect = 0;
      for (const cid of COURSE_ORDER) {
        const b = runFixedDelay(cid, delay, SPEC_BASELINE_CONFIG);
        const t = runFixedDelay(cid, delay, DEFAULT_BALANCE_CONFIG);
        expect(t.cleared, `fixed delay ${delay}s on ${cid} should clear`).toBe(
          true
        );
        expect(t.metrics.starsCollected).toBe(3);
        basePerfect += b.metrics.perfectCount;
        tunedPerfect += t.metrics.perfectCount;
      }
      expect(basePerfect).toBe(9);
      expect(tunedPerfect).toBeLessThan(9);
    }
  });

  it('defaults to tuned proposal-balanced preset while allowing ?preset=spec-baseline', () => {
    expect(resolvePresetFromSearch('')).toBe('proposal-balanced');
    expect(resolvePresetFromSearch('?preset=proposal-balanced')).toBe(
      'proposal-balanced'
    );
    expect(resolvePresetFromSearch('?preset=spec-baseline')).toBe(
      'spec-baseline'
    );
    expect(DEFAULT_BALANCE_CONFIG.niceExitDurationSec).not.toBeNull();
    expect(DEFAULT_BALANCE_CONFIG.niceExitDurationSec!).toBeLessThan(0.4);
  });
});
