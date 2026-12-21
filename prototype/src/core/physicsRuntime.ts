import RAPIER from '@dimforge/rapier3d-compat';

export type RapierModule = typeof RAPIER;

let initPromise: Promise<RapierModule> | null = null;
let ready = false;

/**
 * Rapier 3D WASM モジュールを初期化する（冪等・オフライン完結）。
 */
export function initRapier(): Promise<RapierModule> {
  if (ready) {
    return Promise.resolve(RAPIER);
  }
  if (!initPromise) {
    initPromise = RAPIER.init().then(() => {
      ready = true;
      return RAPIER;
    });
  }
  return initPromise;
}

export function isRapierReady(): boolean {
  return ready;
}

export function getRapier(): RapierModule {
  if (!ready) {
    throw new Error(
      'Rapier 3D is not initialized yet. Call `await initRapier()` before creating a physics world.'
    );
  }
  return RAPIER;
}
