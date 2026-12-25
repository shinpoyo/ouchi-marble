import type { CollisionImpactEvent, SurfaceType } from '../types';

/** C major, one tone bar each. */
const SCALE = [523, 587, 659, 784, 880, 988, 1047];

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
  private readonly lastImpactMs = new Map<string, number>();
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

  /** Every sound of the run is a contact the solver reported, as loud as the hit was hard and near. */
  public playImpact({ surface, impactSpeed, note }: CollisionImpactEvent, distance: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state !== 'running') return;
    // Many tiles or drops can land together. A few voices of each kind are enough.
    const nowMs = performance.now();
    const voice = surface + (note ?? '');
    if (nowMs - (this.lastImpactMs.get(voice) ?? -1000) < (surface === 'water' ? 55 : 32)) return;
    this.lastImpactMs.set(voice, nowMs);

    const near = 1 / (1 + (distance / 6) ** 2);
    if (near < 0.12) return;
    const strength = Math.min(1, Math.max(0.1, (impactSpeed - 0.2) / 5.2));
    const jitter = 0.94 + Math.random() * 0.12;

    switch (surface) {
      case 'can': {
        // 金属空き缶「カラン！コロン！」
        const gain = near * (0.07 + strength * 0.14);
        this.playTone('sine', 740 * jitter, 710 * jitter, 0.2, gain, 0);
        this.playTone('sine', 1190 * jitter, 1140 * jitter, 0.17, gain * 0.75, 0);
        this.playTone('sine', 1940 * jitter, 1860 * jitter, 0.13, gain * 0.5, 0);
        this.playTone('sine', 2680 * jitter, 2550 * jitter, 0.08, gain * 0.28, 0.01);
        break;
      }
      case 'marble': {
        // ガラス玉同士「カチッ！チリン！」
        const gain = near * (0.06 + strength * 0.13);
        this.playTone('sine', 2480 * jitter, 2320 * jitter, 0.045, gain, 0);
        this.playTone('sine', 3920 * jitter, 3700 * jitter, 0.032, gain * 0.65, 0);
        break;
      }
      case 'bumper': {
        // 押しピン・角砂糖・あわバンパー「コツン！カツン！」
        const gain = near * (0.06 + strength * 0.14);
        this.playTone('triangle', 960 * jitter, 640 * jitter, 0.065, gain, 0);
        this.playTone('sine', 1860 * jitter, 1520 * jitter, 0.04, gain * 0.55, 0);
        break;
      }
      case 'metal': {
        const gain = near * (0.05 + strength * 0.1);
        this.playTone('sine', 1420 * jitter, 1340 * jitter, 0.09, gain, 0);
        this.playTone('sine', 2280 * jitter, 2140 * jitter, 0.06, gain * 0.5, 0);
        break;
      }
      case 'ceramic': {
        const gain = near * (0.05 + strength * 0.11);
        this.playTone('sine', 1240 * jitter, 1080 * jitter, 0.07, gain, 0);
        this.playTone('triangle', 620 * jitter, 520 * jitter, 0.05, gain * 0.55, 0);
        break;
      }
      case 'water': {
        const gain = near * (0.025 + strength * 0.06);
        this.playTone('sine', (620 + Math.random() * 520) * jitter, 300 * jitter, 0.07, gain, 0);
        this.playNoiseBurst(1500 * jitter, 0.05, gain * 0.7, 0);
        break;
      }
      case 'soap': {
        const gain = near * (0.04 + strength * 0.09);
        this.playTone('sine', 540 * jitter, 760 * jitter, 0.06, gain, 0);
        break;
      }
      case 'latch': {
        const gain = near * (0.05 + strength * 0.12);
        this.playNoiseBurst(760 * jitter, 0.05, gain, 0);
        this.playTone('triangle', 330 * jitter, 150 * jitter, 0.07, gain, 0);
        break;
      }
      case 'domino': {
        const gain = near * (0.06 + strength * 0.12);
        this.playNoiseBurst(1600 * jitter, 0.04, gain * 0.8, 0);
        this.playTone('triangle', 720 * jitter, 380 * jitter, 0.055, gain, 0);
        break;
      }
      case 'relay': {
        const gain = near * (0.06 + strength * 0.12);
        this.playTone('sine', 1050 * jitter, 960 * jitter, 0.17, gain, 0);
        this.playTone('sine', 2310 * jitter, 2240 * jitter, 0.1, gain * 0.5, 0);
        break;
      }
      case 'gear': {
        const gain = near * (0.03 + strength * 0.08);
        this.playNoiseBurst(2600 * jitter, 0.03, gain, 0);
        this.playTone('sine', 1020 * jitter, 760 * jitter, 0.04, gain, 0);
        break;
      }
      case 'gate':
      case 'weight': {
        const gain = near * (0.06 + strength * 0.14);
        this.playTone('triangle', 230 * jitter, 130 * jitter, 0.1, gain, 0);
        this.playNoiseBurst(900 * jitter, 0.05, gain * 0.6, 0);
        break;
      }
      case 'note': {
        const pitch = SCALE[note ?? 0], gain = near * (0.09 + strength * 0.14);
        this.playTone('sine', pitch, pitch, 0.42, gain, 0);
        this.playTone('sine', pitch * 3.9, pitch * 3.9, 0.07, gain * 0.24, 0);
        break;
      }
      case 'flag': {
        const gain = near * (0.05 + strength * 0.08);
        this.playNoiseBurst(1850 * jitter, 0.07, gain, 0);
        this.playTone('triangle', 880 * jitter, 620 * jitter, 0.05, gain * 0.7, 0);
        break;
      }
      case 'toast': {
        const gain = near * (0.05 + strength * 0.09);
        this.playTone('triangle', 300 * jitter, 900 * jitter, 0.1, gain, 0);
        this.playNoiseBurst(1300 * jitter, 0.05, gain * 0.7, 0);
        break;
      }
      case 'piston': {
        const gain = near * (0.05 + strength * 0.09);
        this.playNoiseBurst(740 * jitter, 0.1, gain * 0.6, 0);
        this.playTone('sine', 380 * jitter, 920 * jitter, 0.1, gain, 0);
        break;
      }
      case 'knife': {
        const gain = near * (0.05 + strength * 0.12);
        this.playTone('sine', 1480 * jitter, 1460 * jitter, 0.26, gain, 0);
        this.playTone('sine', 2510 * jitter, 2490 * jitter, 0.18, gain * 0.55, 0);
        this.playTone('triangle', 420 * jitter, 250 * jitter, 0.06, gain, 0);
        break;
      }
      case 'dock': {
        const gain = near * (0.05 + strength * 0.11);
        this.playTone('triangle', 260 * jitter, 170 * jitter, 0.08, gain, 0);
        this.playNoiseBurst(520 * jitter, 0.05, gain * 0.5, 0);
        break;
      }
      case 'bell': {
        // 真鍮ベルの澄んだ鐘の音「カーン♪ チリン♪」
        const gain = near * (0.08 + strength * 0.15);
        this.playTone('sine', 1318.5 * jitter, 1312 * jitter, 0.52, gain, 0);
        this.playTone('sine', 2637 * jitter, 2620 * jitter, 0.36, gain * 0.48, 0);
        this.playTone('sine', 3951 * jitter, 3920 * jitter, 0.22, gain * 0.24, 0);
        break;
      }
      case 'windmill': {
        // 風車・羽根車の軽快な木製クリック音「カラカラ！」
        const gain = near * (0.045 + strength * 0.09);
        this.playTone('triangle', 680 * jitter, 460 * jitter, 0.05, gain, 0);
        this.playNoiseBurst(1750 * jitter, 0.032, gain * 0.65, 0);
        break;
      }
      case 'pop': {
        // びっくり箱の「ポーン！ボヨヨーン！」
        const gain = near * (0.07 + strength * 0.13);
        this.playTone('sine', 340 * jitter, 980 * jitter, 0.14, gain, 0);
        this.playTone('triangle', 520 * jitter, 760 * jitter, 0.22, gain * 0.65, 0.06);
        this.playNoiseBurst(1400 * jitter, 0.04, gain * 0.5, 0);
        break;
      }
      case 'paper': {
        const gain = near * (0.05 + strength * 0.1);
        this.playTone('triangle', 260 * jitter, 165 * jitter, 0.08, gain, 0);
        break;
      }
      case 'wood':
      default: {
        const gain = near * (0.045 + strength * 0.11);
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

  public playDuck(): void {
    this.playTone('sawtooth', 520, 440, 0.08, 0.1, 0.02);
    this.playTone('sawtooth', 520, 440, 0.08, 0.1, 0.12);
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
