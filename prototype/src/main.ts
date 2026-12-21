import './style.css';
import { initRapier } from './core/physicsRuntime';
import { ProgressStore } from './core/progress';
import { GameEngine } from './game/gameEngine';
import { HudController } from './ui/hud';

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

  const engine = new GameEngine(canvasContainer, new ProgressStore());
  const hud = new HudController(uiRoot, engine);

  engine.subscribeUi((snap) => {
    hud.render(snap);
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    engine.sound.unlock();
    const snap = engine.getUiSnapshot();

    switch (e.code) {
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
