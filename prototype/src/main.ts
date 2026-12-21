import './style.css';
import {
  BALANCE_PRESETS,
  resolvePresetFromSearch,
} from './balanceConfig';
import { initRapier } from './core/physicsRuntime';
import { ProgressStore } from './core/progress';
import { GameEngine } from './game/gameEngine';
import type { JudgmentEvent } from './types';
import { HudController } from './ui/hud';

function spawnTapRipple(
  layer: HTMLElement,
  clientX: number,
  clientY: number,
  judgment: JudgmentEvent | null
): void {
  const rect = layer.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  const ripple = document.createElement('span');
  const tone =
    judgment?.type === 'perfect'
      ? 'tone-perfect'
      : judgment?.type === 'nice'
        ? 'tone-nice'
        : judgment?.type === 'early' || judgment?.type === 'recharge_blocked'
          ? 'tone-early'
          : 'tone-neutral';
  ripple.className = `canvas-tap-ripple ${tone}`;
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  layer.appendChild(ripple);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    ripple.remove();
  };
  ripple.addEventListener('animationend', cleanup, { once: true });
  window.setTimeout(cleanup, 450);
}

async function bootstrap(): Promise<void> {
  const appRoot = document.getElementById('app');
  const canvasContainer = document.getElementById('canvas-container');
  const uiRoot = document.getElementById('ui-root');
  if (!appRoot || !canvasContainer || !uiRoot) {
    throw new Error('Root containers missing');
  }

  // 本物の3D剛体物理エンジン（Rapier 3D WASM）をオフライン初期化
  await initRapier();

  // スマホ長押しによるコンテキストメニュー抑止
  appRoot.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  // キャンバス任意位置タップ時の軽量リップル表示レイヤー
  const rippleLayer = document.createElement('div');
  rippleLayer.className = 'tap-ripple-layer';
  rippleLayer.setAttribute('aria-hidden', 'true');
  appRoot.insertBefore(rippleLayer, uiRoot);

  const preset = resolvePresetFromSearch(window.location.search);
  const store = new ProgressStore();
  const engine = new GameEngine(
    canvasContainer,
    store,
    BALANCE_PRESETS[preset]
  );

  // ポインタ操作による「ぽん！」のマルチタッチ同時重複発火を防止（キーボード・デバッグAPIは阻害しない）
  let lastPointerPonAt = -Infinity;
  const triggerPonFromPointer = (): JudgmentEvent | null => {
    const now = performance.now();
    if (now - lastPointerPonAt < 55) {
      return null;
    }
    lastPointerPonAt = now;
    return engine.pressPon();
  };

  const hud = new HudController(uiRoot, engine, {
    onPonTap: () => {
      engine.sound.unlock();
      triggerPonFromPointer();
    },
  });

  engine.subscribeUi((snap) => {
    hud.render(snap);
  });

  // 3Dキャンバス内の任意位置タップでも「ぽん！」を発動（手元を見なくても押せる設計）
  const canvas = engine.getCanvasElement();
  const activeCanvasPointers = new Set<number>();
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    engine.sound.unlock();
    // すでにキャンバス上に別の指が触れているマルチタッチ2本目以降を無視
    if (activeCanvasPointers.size > 0) {
      activeCanvasPointers.add(e.pointerId);
      return;
    }
    activeCanvasPointers.add(e.pointerId);
    const snap = engine.getUiSnapshot();
    if (snap.screen === 'play') {
      const judgment = triggerPonFromPointer();
      if (judgment !== null || snap.phase === 'running' || snap.phase === 'intro') {
        spawnTapRipple(rippleLayer, e.clientX, e.clientY, judgment);
      }
    }
  });
  const clearCanvasPointer = (e: PointerEvent) => {
    activeCanvasPointers.delete(e.pointerId);
  };
  canvas.addEventListener('pointerup', clearCanvasPointer);
  canvas.addEventListener('pointercancel', clearCanvasPointer);

  // キーボード操作（PC補助: Space/Enter=ぽん！, 1-4=視点, R=やりなおし, M=ミュート）
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    engine.sound.unlock();
    const snap = engine.getUiSnapshot();

    switch (e.code) {
      case 'Space':
      case 'Enter':
        if (snap.screen === 'play') {
          e.preventDefault();
          engine.pressPon();
        }
        break;
      case 'Digit1':
        engine.setCameraMode('first');
        break;
      case 'Digit2':
        engine.setCameraMode('third');
        break;
      case 'Digit3':
        engine.setCameraMode('side');
        break;
      case 'Digit4':
        engine.setCameraMode('overview');
        break;
      case 'KeyR':
        if (snap.screen === 'play' || snap.screen === 'goal') {
          engine.startCourse(snap.courseId);
        } else if (snap.screen === 'replay') {
          engine.startReplay();
        }
        break;
      case 'KeyM':
        engine.setMuted(!engine.sound.isMuted());
        break;
    }
  });

  engine.start();
}

void bootstrap();
