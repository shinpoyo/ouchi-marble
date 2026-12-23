import type { BalanceConfig } from './types';

/** Weight of one marble (kg). Air holds a heavy marble back less, so this sets how fast it rolls. */
export const MARBLE_MASS = 0.52;

export const DEFAULT_BALANCE_CONFIG: BalanceConfig = {
  marbleRadius: 0.25,
  trackWidth: 0.82,
  fixedDt: 1 / 60,
  startIntroSec: 0.8,
  goalDelaySec: 0.7,
  starCollectRadius: 0.85,
  camera: {
    smoothDurationSec: 0.25,
    firstPersonHideRadius: 0.6,
    first: { fov: 68, near: 0.08, far: 120, posLambda: 0, lookLambda: 8.0 },
    third: { fov: 54, near: 0.15, far: 120, posLambda: 7.0, lookLambda: 9.0 },
    side: { fov: 42, near: 0.2, far: 120, posLambda: 6.0, lookLambda: 8.0 },
    overview: { fov: 40, near: 0.3, far: 140, posLambda: 5.0, lookLambda: 5.0 },
  },
};

export function cloneBalanceConfig(config: BalanceConfig): BalanceConfig {
  return structuredClone(config);
}
