import type { BalanceConfig, BalancePresetName } from './types';

/**
 * 仕様書（spec.md v1）の数値そのままのベースライン設定。
 * AC1〜AC12の基準および docs/playtest.md の仮説 H1〜H8 の初期検証に使う。
 */
export const SPEC_BASELINE_CONFIG: BalanceConfig = {
  presetName: 'spec-baseline',
  marbleRadius: 0.25,
  trackWidth: 1.2,
  fixedDt: 1 / 60,
  startIntroSec: 0.8,
  decelDurationSec: 0.18,
  perfectThresholdRatio: 0.45,
  gimmickPerfectZones: {},
  // 仕様4.1: 成功後は残りアプローチ距離を 0.12s で抜けて次セグメントへ接続
  niceExitDurationSec: 0.12,
  perfectExitDurationSec: 0.12,
  perfectNextSegTimeScale: 1.0,
  perfectBoostMultiplier: 1.0,
  // 仕様4.1ベースライン: 区間前タップにリチャージ制限なし
  earlyTapRechargeSec: 0,
  earlyTapStreakPenaltySec: 0,
  earlyTapMaxRechargeSec: 0,
  earlyTapStreakWindowSec: 0,
  earlyTapExtendOnSpam: false,
  earlyBannerDurationSec: 0.45,
  retryLandingDurationSec: 0.45,
  retryWaitAfterLandSec: 0.5,
  shortRunupThresholdSec: 0.75,
  shortRunupBreathSec: 0,
  goalDelaySec: 0.7,
  starCollectRadius: 0.85,
  starRequiresPerfect: false,
  niceLowJumpLiftScale: 1.0,
  courseApproachScale: {
    desk: 1.0,
    breakfast: 1.0,
    bath: 1.0,
  },
  scoring: {
    starPoints: 100,
    perfectPoints: 150,
    nicePoints: 80,
    goalBonus: 100,
    noMissBonus: 150,
  },
  camera: {
    smoothDurationSec: 0.25,
    firstPersonHideRadius: 0.6,
    first: { fov: 68, near: 0.08, far: 120, posLambda: 0, lookLambda: 8.0 },
    third: { fov: 54, near: 0.15, far: 120, posLambda: 7.0, lookLambda: 9.0 },
    side: { fov: 42, near: 0.2, far: 120, posLambda: 6.0, lookLambda: 8.0 },
    overview: { fov: 40, near: 0.3, far: 140, posLambda: 5.0, lookLambda: 5.0 },
  },
};

/**
 * 試作検証・バランス調整を反映した新既定プリセット（AC4・AC6・AC11準拠）。
 * - 連打対策: 単発早押しは 0.30s リチャージで窓内押し直し100%救済しつつ、
 *   1.05s以内の連続早押しはペナルティ加算（+0.30s、上限0.85s）＋延長で高速(0.2s)・中速(0.40〜0.50s)連打を遮断
 * - 因果一致＋タイム優位: ナイス時は 0.26s でしかけアニメ中に滑らか離陸、
 *   ぴったんこ時は 0.10s 離陸＋次しかけ前まで 1.25x ブーストで高得点かつ最速
 * - 序盤安全性＆短助走救済: desk は 1.00 基準維持、shortRunupThresholdSec を 0.85s（0.42s ひと呼吸）へ拡張し
 *   bf_g2 / bf_g3 / desk_g3 / bath_g2 / bath_g3 の連続失敗を抑制
 * - 単一固定ディレイ対策＆3部屋リズム変化: AC11(0.85〜1.05s)厳守のまま部屋別テンポ＋ギミック別ピーク帯を設定
 * - スター設計: 案4-A（AC4準拠、完走で3/3維持、ぴったんこ・スコア・タイムがやり込み軸）
 */
export const PROPOSAL_BALANCED_CONFIG: BalanceConfig = {
  ...SPEC_BASELINE_CONFIG,
  presetName: 'proposal-balanced',
  gimmickPerfectZones: {
    // べんきょうづくえ（序盤: やさしく広め＋緩やかなリズム変化）
    desk_g1: [0.38, 0.72],
    desk_g2: [0.48, 0.86],
    desk_g3: [0.60, 1.0],
    // あさごはん（中盤: しかけ別にメリハリのある3リズム）
    bf_g1: [0.38, 0.63],
    bf_g2: [0.5, 0.82],
    bf_g3: [0.66, 1.0],
    // おふろば（終盤: 泡の軽快さ→アヒル・水車の深い引きつけ）
    bath_g1: [0.38, 0.64],
    bath_g2: [0.62, 0.96],
    bath_g3: [0.68, 1.0],
  },
  niceExitDurationSec: 0.26,
  perfectExitDurationSec: 0.1,
  perfectNextSegTimeScale: 1.0,
  perfectBoostMultiplier: 1.25,
  earlyTapRechargeSec: 0.3,
  earlyTapStreakPenaltySec: 0.3,
  earlyTapMaxRechargeSec: 0.85,
  earlyTapStreakWindowSec: 1.05,
  earlyTapExtendOnSpam: true,
  shortRunupThresholdSec: 0.85,
  shortRunupBreathSec: 0.42,
  courseApproachScale: {
    desk: 1.0,
    breakfast: 0.98,
    bath: 0.94,
  },
  scoring: { ...SPEC_BASELINE_CONFIG.scoring },
  camera: {
    ...SPEC_BASELINE_CONFIG.camera,
    first: { ...SPEC_BASELINE_CONFIG.camera.first },
    third: { ...SPEC_BASELINE_CONFIG.camera.third },
    side: { ...SPEC_BASELINE_CONFIG.camera.side },
    overview: { ...SPEC_BASELINE_CONFIG.camera.overview },
  },
};

export const DEFAULT_BALANCE_CONFIG: BalanceConfig = PROPOSAL_BALANCED_CONFIG;

export const BALANCE_PRESETS: Record<BalancePresetName, BalanceConfig> = {
  'spec-baseline': SPEC_BASELINE_CONFIG,
  'proposal-balanced': PROPOSAL_BALANCED_CONFIG,
};

function clonePerfectZones(
  zones: BalanceConfig['gimmickPerfectZones']
): BalanceConfig['gimmickPerfectZones'] {
  const out: BalanceConfig['gimmickPerfectZones'] = {};
  for (const [k, v] of Object.entries(zones)) {
    if (v) out[k] = [v[0], v[1]];
  }
  return out;
}

export function cloneBalanceConfig(cfg: BalanceConfig): BalanceConfig {
  return {
    ...cfg,
    gimmickPerfectZones: clonePerfectZones(cfg.gimmickPerfectZones ?? {}),
    courseApproachScale: { ...cfg.courseApproachScale },
    scoring: { ...cfg.scoring },
    camera: {
      ...cfg.camera,
      first: { ...cfg.camera.first },
      third: { ...cfg.camera.third },
      side: { ...cfg.camera.side },
      overview: { ...cfg.camera.overview },
    },
  };
}

export function createBalanceConfig(
  preset: BalancePresetName = 'proposal-balanced',
  overrides?: Partial<BalanceConfig>
): BalanceConfig {
  const base = cloneBalanceConfig(BALANCE_PRESETS[preset]);
  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    presetName: overrides.presetName ?? 'custom',
    gimmickPerfectZones: {
      ...base.gimmickPerfectZones,
      ...clonePerfectZones(overrides.gimmickPerfectZones ?? {}),
    },
    courseApproachScale: {
      ...base.courseApproachScale,
      ...(overrides.courseApproachScale ?? {}),
    },
    scoring: {
      ...base.scoring,
      ...(overrides.scoring ?? {}),
    },
    camera: {
      ...base.camera,
      ...(overrides.camera ?? {}),
      first: { ...base.camera.first, ...(overrides.camera?.first ?? {}) },
      third: { ...base.camera.third, ...(overrides.camera?.third ?? {}) },
      side: { ...base.camera.side, ...(overrides.camera?.side ?? {}) },
      overview: { ...base.camera.overview, ...(overrides.camera?.overview ?? {}) },
    },
  };
}

export function resolvePresetFromSearch(search: string): BalancePresetName {
  try {
    const params = new URLSearchParams(search);
    const p = params.get('preset');
    if (p === 'spec-baseline') return 'spec-baseline';
    if (p === 'proposal-balanced') return 'proposal-balanced';
  } catch {
    // ignore
  }
  return 'proposal-balanced';
}
