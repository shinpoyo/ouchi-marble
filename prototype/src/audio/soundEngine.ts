import type {
  CollisionSurfaceKind,
  GimmickSoundKind,
  Machine,
  SurfaceType,
} from '../types';

/**
 * Web Audio API による完全手続き合成サウンドエンジン（外部音声ファイルなし）
 * 仕様書 6.2 準拠
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private rollGain: GainNode | null = null;
  private rollStarted = false;
  private muted = false;
  private ceramicChimeAcc = 0;
  private lastImpactMs = 0;
  private silentPrimed = false;
  private lifecycleBound = false;

  constructor() {
    this.bindLifecycleListeners();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : 0.9,
        this.ctx.currentTime,
        0.015
      );
    }
    if (muted) {
      this.stopRolling();
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.9;
        this.masterGain.connect(this.ctx.destination);
        this.initRollLoop();
      }
      const state = this.ctx.state as AudioContextState | 'interrupted';
      if (state === 'suspended' || state === 'interrupted') {
        void this.ctx.resume().catch(() => {
          // ignore resume rejection before user gesture
        });
      }
      if (!this.silentPrimed || state !== 'running') {
        this.playSilentSample();
      }
    } catch {
      // AudioContext非対応環境では無音のまま安全継続
    }
  }

  /**
   * iOS Safari 向け: ユーザー操作イベント内で同期的に無音1サンプルを再生してオーディオを解除
   */
  private playSilentSample(): void {
    if (!this.ctx) return;
    try {
      const sampleRate = Math.min(Math.max(this.ctx.sampleRate || 22050, 8000), 48000);
      const buf = this.ctx.createBuffer(1, 1, sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.ctx.destination);
      src.start(0);
      if (this.ctx.state === 'running') {
        this.silentPrimed = true;
      }
    } catch {
      // ignore
    }
  }

  public resumeIfPossible(): void {
    if (!this.ctx) return;
    try {
      const state = this.ctx.state as AudioContextState | 'interrupted';
      if (state === 'suspended' || state === 'interrupted') {
        void this.ctx.resume().catch(() => {
          // ignore
        });
      }
    } catch {
      // ignore
    }
  }

  public onBackground(): void {
    this.stopRolling(true);
  }

  public onForeground(): void {
    this.resumeIfPossible();
  }

  private handleGestureUnlock = (): void => {
    this.unlock();
    if (this.ctx && this.ctx.state === 'running' && this.silentPrimed) {
      this.unbindGestureUnlock();
    }
  };

  private handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.onBackground();
    } else {
      this.onForeground();
    }
  };

  private handlePageShow = (): void => {
    this.onForeground();
  };

  private bindLifecycleListeners(): void {
    if (typeof window === 'undefined' || this.lifecycleBound) return;
    this.lifecycleBound = true;
    window.addEventListener('touchstart', this.handleGestureUnlock, {
      capture: true,
      passive: true,
    });
    window.addEventListener('touchend', this.handleGestureUnlock, {
      capture: true,
      passive: true,
    });
    window.addEventListener('pointerdown', this.handleGestureUnlock, {
      capture: true,
      passive: true,
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    window.addEventListener('pageshow', this.handlePageShow);
  }

  private unbindGestureUnlock(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('touchstart', this.handleGestureUnlock, {
      capture: true,
    });
    window.removeEventListener('touchend', this.handleGestureUnlock, {
      capture: true,
    });
    window.removeEventListener('pointerdown', this.handleGestureUnlock, {
      capture: true,
    });
  }

  public dispose(): void {
    this.stopRolling(true);
    if (typeof window !== 'undefined' && this.lifecycleBound) {
      this.unbindGestureUnlock();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      }
      window.removeEventListener('pageshow', this.handlePageShow);
      this.lifecycleBound = false;
    }
  }

  private initRollLoop(): void {
    if (!this.ctx || !this.masterGain || this.rollStarted) return;
    try {
      const sampleRate = this.ctx.sampleRate;
      const len = sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      // 簡易ピンクノイズ生成
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.08) * 1.4;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      this.rollFilter = this.ctx.createBiquadFilter();
      this.rollFilter.type = 'lowpass';
      this.rollFilter.frequency.value = 300;

      this.rollGain = this.ctx.createGain();
      this.rollGain.gain.value = 0;

      src.connect(this.rollFilter);
      this.rollFilter.connect(this.rollGain);
      this.rollGain.connect(this.masterGain);
      src.start();
      this.rollStarted = true;
    } catch {
      // ignore
    }
  }

  public updateRolling(
    surface: SurfaceType,
    speed: number,
    dt: number,
    grounded = true
  ): void {
    if (!this.ctx || !this.rollFilter || !this.rollGain || this.muted) {
      return;
    }
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const speedFactor = Math.min(1.8, Math.max(0, speed / 2.2));
    if (!grounded || surface === 'air' || speedFactor < 0.05) {
      this.rollGain.gain.setTargetAtTime(0, now, 0.03);
      return;
    }

    switch (surface) {
      case 'wood':
        this.rollFilter.type = 'lowpass';
        this.rollFilter.frequency.setTargetAtTime(200 + speedFactor * 180, now, 0.04);
        this.rollFilter.Q.value = 1.0;
        this.rollGain.gain.setTargetAtTime(0.06 * Math.min(speedFactor, 1.3), now, 0.04);
        break;
      case 'paper':
        this.rollFilter.type = 'lowpass';
        this.rollFilter.frequency.setTargetAtTime(460 + speedFactor * 140, now, 0.04);
        this.rollFilter.Q.value = 0.8;
        this.rollGain.gain.setTargetAtTime(0.042 * Math.min(speedFactor, 1.3), now, 0.04);
        break;
      case 'ceramic':
        this.rollFilter.type = 'bandpass';
        this.rollFilter.frequency.setTargetAtTime(880 + speedFactor * 240, now, 0.04);
        this.rollFilter.Q.value = 4.0;
        this.rollGain.gain.setTargetAtTime(0.05 * Math.min(speedFactor, 1.3), now, 0.04);
        this.stepChimeGrain(dt, 1420 + speedFactor * 160);
        break;
      case 'metal':
        this.rollFilter.type = 'bandpass';
        this.rollFilter.frequency.setTargetAtTime(1450 + speedFactor * 300, now, 0.04);
        this.rollFilter.Q.value = 6.0;
        this.rollGain.gain.setTargetAtTime(0.05 * Math.min(speedFactor, 1.3), now, 0.04);
        this.stepChimeGrain(dt, 2000 + speedFactor * 220);
        break;
      case 'soap':
        this.rollFilter.type = 'highpass';
        this.rollFilter.frequency.setTargetAtTime(1250 + speedFactor * 260, now, 0.04);
        this.rollFilter.Q.value = 1.0;
        this.rollGain.gain.setTargetAtTime(0.045 * Math.min(speedFactor, 1.3), now, 0.04);
        break;
      case 'water':
        this.rollFilter.type = 'bandpass';
        this.rollFilter.frequency.setTargetAtTime(
          620 + speedFactor * 120 + Math.sin(now * 9) * 140,
          now,
          0.04
        );
        this.rollFilter.Q.value = 1.6;
        this.rollGain.gain.setTargetAtTime(0.06 * Math.min(speedFactor, 1.3), now, 0.04);
        break;
    }
  }

  /**
   * 物理衝突インパルス（速度）に応じたリアルタイム衝突音合成
   * - 空き缶: カラン！コロン！（金属倍音）
   * - ビー玉同士: カチッ！チリン！（ガラス玉高音）
   * - バンパー: コツン！カツン！
   * - 床/壁/受け皿: 材質別インパクト音
   */
  public playCollisionImpact(
    surface: CollisionSurfaceKind,
    impactSpeed: number
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state !== 'running') return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastImpactMs < 35) return;
    this.lastImpactMs = nowMs;

    const strength = Math.min(1, Math.max(0.1, (impactSpeed - 0.2) / 5.2));
    const jitter = 0.94 + Math.random() * 0.12;

    switch (surface) {
      case 'can': {
        // 金属空き缶「カラン！コロン！」
        const gain = 0.07 + strength * 0.14;
        this.playTone('sine', 740 * jitter, 710 * jitter, 0.2, gain, 0);
        this.playTone('sine', 1190 * jitter, 1140 * jitter, 0.17, gain * 0.75, 0);
        this.playTone('sine', 1940 * jitter, 1860 * jitter, 0.13, gain * 0.5, 0);
        this.playTone('sine', 2680 * jitter, 2550 * jitter, 0.08, gain * 0.28, 0.01);
        break;
      }
      case 'marble': {
        // ガラス玉同士「カチッ！チリン！」
        const gain = 0.06 + strength * 0.13;
        this.playTone('sine', 2480 * jitter, 2320 * jitter, 0.045, gain, 0);
        this.playTone('sine', 3920 * jitter, 3700 * jitter, 0.032, gain * 0.65, 0);
        break;
      }
      case 'bumper': {
        // 押しピン・角砂糖・あわバンパー「コツン！カツン！」
        const gain = 0.06 + strength * 0.14;
        this.playTone('triangle', 960 * jitter, 640 * jitter, 0.065, gain, 0);
        this.playTone('sine', 1860 * jitter, 1520 * jitter, 0.04, gain * 0.55, 0);
        break;
      }
      case 'metal': {
        const gain = 0.05 + strength * 0.1;
        this.playTone('sine', 1420 * jitter, 1340 * jitter, 0.09, gain, 0);
        this.playTone('sine', 2280 * jitter, 2140 * jitter, 0.06, gain * 0.5, 0);
        break;
      }
      case 'ceramic': {
        const gain = 0.05 + strength * 0.11;
        this.playTone('sine', 1240 * jitter, 1080 * jitter, 0.07, gain, 0);
        this.playTone('triangle', 620 * jitter, 520 * jitter, 0.05, gain * 0.55, 0);
        break;
      }
      case 'water': {
        const gain = 0.05 + strength * 0.1;
        this.playTone('sine', 420 * jitter, 240 * jitter, 0.1, gain, 0);
        this.playNoiseBurst(860, 0.07, gain * 0.7, 0);
        break;
      }
      case 'soap': {
        const gain = 0.04 + strength * 0.09;
        this.playTone('sine', 540 * jitter, 760 * jitter, 0.06, gain, 0);
        break;
      }
      case 'catcher':
      case 'paper': {
        const gain = 0.05 + strength * 0.1;
        this.playTone('triangle', 260 * jitter, 165 * jitter, 0.08, gain, 0);
        break;
      }
      case 'wood':
      default: {
        const gain = 0.045 + strength * 0.11;
        this.playTone('triangle', 460 * jitter, 290 * jitter, 0.06, gain, 0);
        this.playTone('sine', 880 * jitter, 680 * jitter, 0.03, gain * 0.4, 0);
        break;
      }
    }
  }

  private stepChimeGrain(dt: number, freq: number): void {
    this.ceramicChimeAcc += dt;
    if (this.ceramicChimeAcc >= 0.12) {
      this.ceramicChimeAcc -= 0.12;
      this.playTone('sine', freq + Math.random() * 140, freq, 0.03, 0.018);
    }
  }

  public stopRolling(immediate = false): void {
    if (!this.ctx || !this.rollGain) return;
    const now = this.ctx.currentTime;
    if (immediate) {
      this.rollGain.gain.cancelScheduledValues(now);
      this.rollGain.gain.setValueAtTime(0, now);
    } else {
      this.rollGain.gain.setTargetAtTime(0, now, 0.03);
    }
  }

  public playStartIntro(): void {
    this.playTone('sine', 523.25, 523.25, 0.09, 0.15, 0);
    this.playTone('sine', 783.99, 783.99, 0.18, 0.18, 0.11);
  }

  public playLatch(stage: 'trip' | 'catch' | 'clear'): void {
    if (stage === 'trip') {
      this.playNoiseBurst(760, 0.055, 0.105, 0);
      this.playTone('triangle', 320, 135, 0.074, 0.10);
    } else if (stage === 'catch') {
      this.playTone('sine', 1050, 940, 0.19, 0.13);
      this.playTone('sine', 2310, 2240, 0.11, 0.067);
    } else {
      this.playNoiseBurst(1700, 0.055, 0.068, 0);
      this.playTone('sine', 1319, 1319, 0.23, 0.092);
    }
  }

  public playMachineBeat(kind: Machine, beat: number): void {
    const note = [523, 587, 659, 784, 880, 988, 1047][beat % 7];
    switch (kind) {
      case 'domino':
        this.playNoiseBurst(1600, 0.045, 0.08, 0);
        this.playTone('triangle', 650 + beat * 32, 360, 0.055, 0.09);
        break;
      case 'gears':
        this.playNoiseBurst(2600, 0.035, 0.055, 0);
        this.playTone('sine', beat % 2 ? 890 : 1160, 750, 0.04, 0.06);
        break;
      case 'chimes':
        this.playTone('sine', note, note, 0.32, 0.16);
        this.playTone('sine', note * 3, note * 3, 0.06, 0.035);
        break;
      case 'flags':
        this.playNoiseBurst(1850, 0.07, 0.09, 0);
        this.playTone('triangle', note, note * 0.7, 0.05, 0.055);
        break;
      case 'toast':
        this.playTone('triangle', note * 0.48, note * 1.55, 0.115, 0.11);
        this.playNoiseBurst(1300, 0.05, 0.08, 0);
        break;
      case 'bucket':
      case 'fountains':
        this.playNoiseBurst(740, 0.105, 0.045, 0);
        this.playTone('sine', 0.64 * note, note * 1.23, 0.1, 0.1);
        break;
    }
  }

  public playGimmick(kind: GimmickSoundKind): void {
    switch (kind) {
      case 'bridge':
        this.playNoiseBurst(1050, 0.09, 0.1, 0);
        this.playTone('triangle', 510, 380, 0.13, 0.13, 0.12);
        break;
      case 'water':
        this.playNoiseBurst(900, 0.11, 0.14, 0);
        this.playTone('sine', 520, 860, 0.14, 0.16, 0.03);
        break;
      case 'duck':
        this.playNoiseBurst(900, 0.1, 0.1, 0);
        this.playTone('sawtooth', 520, 440, 0.08, 0.11, 0.02);
        this.playTone('sawtooth', 520, 440, 0.08, 0.11, 0.12);
        break;
    }

  }

  public playStarCollect(): void {
    this.playTone('sine', 880, 880, 0.07, 0.18, 0);
    this.playTone('sine', 1174.66, 1174.66, 0.09, 0.18, 0.07);
  }

  public playGoalFanfare(): void {
    // 金属空き缶「カラン！コロン！」
    this.playTone('sine', 740, 720, 0.22, 0.14, 0);
    this.playTone('sine', 1180, 1140, 0.2, 0.11, 0);
    this.playTone('sine', 1920, 1850, 0.18, 0.08, 0);
    // 明るい5音ファンファーレ C5-E5-G5-C6-E6
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((freq, i) => {
      this.playTone('sine', freq, freq, i === 4 ? 0.22 : 0.11, 0.2, 0.16 + i * 0.1);
    });
  }

  public playUiClick(): void {
    this.playTone('sine', 600, 760, 0.045, 0.12);
  }

  private playTone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    gainVal: number,
    delaySec = 0
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime + delaySec;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(startFreq, now);
      if (endFreq !== startFreq) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(20, endFreq),
          now + durationSec
        );
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + Math.min(0.008, durationSec * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    } catch {
      // ignore
    }
  }

  private playNoiseBurst(
    centerFreq: number,
    durationSec: number,
    gainVal: number,
    delaySec = 0
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state !== 'running') return;
    try {
      const len = Math.max(1, Math.floor(this.ctx.sampleRate * durationSec));
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = Math.random() * 2 - 1;
      }
      const now = this.ctx.currentTime + delaySec;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(centerFreq, now);
      filter.Q.value = 1.8;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(now);
      src.stop(now + durationSec + 0.02);
    } catch {
      // ignore
    }
  }
}
