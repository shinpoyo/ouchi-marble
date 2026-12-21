import { hasGate } from '../core/machines';
import * as THREE from 'three';
import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import {
  clamp,
  evaluateHorizontalTangent,
  lerp,
  sampleLookAhead,
} from '../core/trackMath';
import type {
  BalanceConfig,
  CameraMode,
  CourseDef,
  MutableVec3,
} from '../types';

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

export interface CameraTargetState {
  pos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
  near: number;
  far: number;
}

export class CameraRig {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'third';
  public smoothSwitch = true;
  private config: BalanceConfig;

  private currentPos = new THREE.Vector3(0, 10, 20);
  private currentLook = new THREE.Vector3(0, 3, 0);
  private currentFov = 54;
  private renderedPos = new THREE.Vector3(0, 10, 20);
  private renderedLook = new THREE.Vector3(0, 3, 0);
  private renderedFov = 54;
  private lastHorizTan: MutableVec3 = [1, 0, 0];

  // モード切替トランジション用
  private transitionElapsed = 1;
  private transitionDuration = 0.25;
  private transitionFromPos = new THREE.Vector3();
  private transitionFromLook = new THREE.Vector3();
  private transitionFromFov = 54;
  private snapNextUpdate = false;

  // デモカメラ用
  private demoTime = 0;
  private initialized = false;

  constructor(aspect: number, config: BalanceConfig = DEFAULT_BALANCE_CONFIG) {
    this.config = config;
    this.camera = new THREE.PerspectiveCamera(54, aspect, 0.15, 140);
    this.camera.up.set(0, 1, 0);
  }

  public setConfig(config: BalanceConfig): void {
    this.config = config;
  }

  public setAspect(width: number, height: number): void {
    const safeH = Math.max(height, 1);
    this.camera.aspect = width / safeH;
    this.camera.updateProjectionMatrix();
  }

  public setSmoothSwitch(smooth: boolean): void {
    this.smoothSwitch = smooth;
  }

  public setMode(mode: CameraMode, instant = false): void {
    if (this.mode === mode && this.initialized && !instant) return;
    this.mode = mode;
    if (instant || !this.smoothSwitch || !this.initialized) {
      this.transitionElapsed = 1;
      this.transitionDuration = 0;
      this.snapNextUpdate = true;
    } else {
      this.transitionFromPos.copy(this.renderedPos);
      this.transitionFromLook.copy(this.renderedLook);
      this.transitionFromFov = this.renderedFov;
      this.transitionElapsed = 0;
      this.transitionDuration = Math.max(this.config.camera.smoothDurationSec, 0.01);
      // 追従平滑との二重遅延を防ぎ、0.25sイージングで正確に目標位置へ到達させる
      this.snapNextUpdate = true;
    }
  }

  public snapToCourseStart(
    course: CourseDef,
    marblePos: MutableVec3,
    segIndex: number,
    segT: number,
  ): void {
    const target = this.computeTarget(
      course,
      marblePos,
      segIndex,
      segT,
    );
    this.currentPos.copy(target.pos);
    this.currentLook.copy(target.lookAt);
    this.currentFov = target.fov;
    this.transitionElapsed = 1;
    this.transitionDuration = 0;
    this.snapNextUpdate = false;
    this.initialized = true;
    this.applyCameraPose(
      this.currentPos,
      this.currentLook,
      this.currentFov,
      target.near,
      target.far
    );
  }

  /**
   * タイトル画面の背景デモカメラ（俯瞰 X: -1.8 <-> +1.8, 周期 16.0秒の正弦移動）
   */
  public updateTitleDemo(dt: number): void {
    this.demoTime += dt;
    const aspect = this.camera.aspect;
    const fov = this.applyPortraitFov(
      this.config.camera.overview.fov,
      aspect,
      'overview'
    );
    const panX = Math.sin((this.demoTime / 16.0) * Math.PI * 2) * 1.8;
    const span = Math.max(11, 12 / aspect) / Math.tan(THREE.MathUtils.degToRad(fov) / 2);
    const pos = new THREE.Vector3(panX, 8 + span * 0.28, span);
    const look = new THREE.Vector3(panX * 0.25, 8, 0.5);

    this.currentPos.copy(pos);
    this.currentLook.copy(look);
    this.currentFov = fov;
    this.snapNextUpdate = false;
    this.initialized = true;
    this.applyCameraPose(pos, look, fov, 0.3, 140);
  }

  /**
   * プレイ中・リプレイ中の4視点カメラ更新
   */
  public updatePlay(
    dt: number,
    course: CourseDef,
    marblePos: MutableVec3,
    segIndex: number,
    segT: number,
  ): void {
    const target = this.computeTarget(
      course,
      marblePos,
      segIndex,
      segT,
    );
    const profile = this.config.camera[this.mode];

    if (!this.initialized || this.snapNextUpdate) {
      this.currentPos.copy(target.pos);
      this.currentLook.copy(target.lookAt);
      this.currentFov = target.fov;
      this.initialized = true;
      this.snapNextUpdate = false;
    } else {
      // 追従平滑（指数平滑 1 - exp(-lambda * dt)）
      if (profile.posLambda <= 0) {
        this.currentPos.copy(target.pos);
      } else {
        const alphaP = 1 - Math.exp(-profile.posLambda * dt);
        this.currentPos.lerp(target.pos, alphaP);
      }

      if (profile.lookLambda <= 0) {
        this.currentLook.copy(target.lookAt);
      } else {
        const alphaL = 1 - Math.exp(-profile.lookLambda * dt);
        this.currentLook.lerp(target.lookAt, alphaL);
      }

      const alphaF = 1 - Math.exp(-10 * dt);
      this.currentFov += (target.fov - this.currentFov) * alphaF;
    }

    // 視点切替中の 0.25s イージング補間
    if (this.transitionDuration > 0 && this.transitionElapsed < this.transitionDuration) {
      this.transitionElapsed = Math.min(
        this.transitionDuration,
        this.transitionElapsed + dt
      );
      const t = easeOutCubic(this.transitionElapsed / this.transitionDuration);
      const blendPos = new THREE.Vector3().lerpVectors(
        this.transitionFromPos,
        this.currentPos,
        t
      );
      const blendLook = new THREE.Vector3().lerpVectors(
        this.transitionFromLook,
        this.currentLook,
        t
      );
      const blendFov =
        this.transitionFromFov + (this.currentFov - this.transitionFromFov) * t;

      this.applyCameraPose(blendPos, blendLook, blendFov, target.near, target.far);
      return;
    }

    this.applyCameraPose(
      this.currentPos,
      this.currentLook,
      this.currentFov,
      target.near,
      target.far
    );
  }

  /**
   * ビー玉本体を非表示にすべきか（めせんモード時、カメラ〜ビー玉距離 < 0.60）
   */
  public shouldHideMarble(marblePos: MutableVec3): boolean {
    if (this.mode !== 'first') return false;
    const d = this.camera.position.distanceTo(
      new THREE.Vector3(marblePos[0], marblePos[1], marblePos[2])
    );
    return d < this.config.camera.firstPersonHideRadius;
  }

  /**
   * カメラのロール角（度）を返す（検証用：常にほぼ 0° であるべき）
   */
  public getRollDegrees(): number {
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    return Math.round(((euler.z * 180) / Math.PI) * 100) / 100;
  }

  public getCurrentLookAt(): MutableVec3 {
    return [this.renderedLook.x, this.renderedLook.y, this.renderedLook.z];
  }

  private applyPortraitFov(
    baseFov: number,
    aspect: number,
    mode: CameraMode = this.mode
  ): number {
    if (aspect >= 1.0) return baseFov;
    if (mode === 'overview') {
      return Math.min(62, baseFov * (1.0 + (1.0 - aspect) * 0.65));
    }
    return Math.min(82, baseFov * (1.0 + (1.0 - aspect) * 0.55));
  }

  private computeDeskTunnelWeight(
    course: CourseDef,
    segIndex: number,
    segT: number
  ): number {
    if (course.id !== 'desk') return 0;
    segIndex -= course.upperCount;
    if (segIndex === 1) return 1;
    if (segIndex === 0 && segT >= 0.78) {
      return clamp((segT - 0.78) / 0.22, 0, 1);
    }
    if (segIndex === 2 && segT <= 0.22) {
      return clamp(1 - segT / 0.22, 0, 1);
    }
    return 0;
  }

  private computeTarget(
    course: CourseDef,
    marblePos: MutableVec3,
    segIndex: number,
    segT: number,
  ): CameraTargetState {
    const safeSegIdx = clamp(segIndex, 0, course.segments.length - 1);
    const seg = course.segments[safeSegIdx];
    // The lift changes horizontal direction twice. Keep looking toward its exit.
    const th: MutableVec3 = seg.kind === 'arcXY' ? [1, 0, 0]
      : evaluateHorizontalTangent(seg, segT, this.lastHorizTan);
    this.lastHorizTan = th;

    const aspect = this.camera.aspect;
    const isPortrait = aspect < 1.0;
    const portraitFactor = isPortrait ? clamp((1.0 - aspect) / 0.55, 0, 1) : 0;
    const elevated = safeSegIdx < course.upperCount;
    const profile = this.config.camera[this.mode];
    const fov = this.applyPortraitFov(profile.fov, aspect, this.mode);
    const [px, py, pz] = marblePos;

    switch (this.mode) {
      case 'first': {
        if (seg.kind === 'arcXY') {
          // 仕様4.2 & 12: 水車上昇中の天頂フリップ防止＋黄色ハブ遮蔽回避
          const pos = new THREE.Vector3(
            px + th[0] * 0.1,
            py + 0.34,
            pz + 0.26
          );
          const lookAt = new THREE.Vector3(
            px + 2.8,
            py + 1.12 - 0.12 * portraitFactor,
            pz + 0.52
          );
          return { pos, lookAt, fov, near: profile.near, far: profile.far };
        }

        const pos = new THREE.Vector3(
          px + th[0] * 0.12,
          py + 0.34,
          pz + th[2] * 0.12
        );
        const ahead = sampleLookAhead(course, safeSegIdx, segT, elevated ? 1.8 : 3.0);
        // 縦画面時は下部親指ドックと手前コースが重ならないよう注視Yを微調整
        const lookAt = new THREE.Vector3(
          ahead[0],
          ahead[1] + 0.18 - 0.2 * portraitFactor,
          ahead[2]
        );
        return { pos, lookAt, fov, near: profile.near, far: profile.far };
      }

      case 'third': {
        // Keep the input and the output in the same shot until the gate clears.
        const station = course.gimmicks.find(g => g.segIndex === safeSegIdx);
        const entering = safeSegIdx === 0 ? 1 : THREE.MathUtils.smoothstep(segT, 0, 0.29);
        const wide = hasGate(station?.machine) ? entering * (1 - THREE.MathUtils.smoothstep(segT, 0.58, 1)) : 0;
        const liftView = seg.kind === 'arcXY' ? Math.sin(segT * Math.PI) : 0;
        const tunnelW = this.computeDeskTunnelWeight(course, safeSegIdx, segT);
        const backDist = elevated ? 2.95 :
          lerp(3.4, 2.35, tunnelW) +
          lerp(0.55, 0.15, tunnelW) * portraitFactor;
        const heightOffset = elevated ? 1.6 : lerp(2.0, 1.02, tunnelW);
        const zSideOffset = elevated ? 0 : lerp(1.0, 0.14, tunnelW);
        // 縦画面時は下部親指ドックとビー玉が重ならないよう注視Yを少し下げる
        const lookYOffset =
          lerp(0.2, 0.08, tunnelW) -
          lerp(0.42, 0.22, tunnelW) * portraitFactor;

        const focus = seg.kind === 'line' ? wide * (0.47 - segT) * (seg.to[0] - seg.from[0]) : 0;
        let cx = px - th[0] * (backDist + wide * 1.6 * portraitFactor) * (1 - 0.7 * liftView) + focus * 0.48;
        const bucketView = station?.machine === 'bucket' ? wide : 0;
        const cy = py + heightOffset + (0.95 + 0.8 * portraitFactor) * wide + bucketView * 0.7;
        let cz = pz - th[2] * backDist + zSideOffset + (3.6 + 1.1 * portraitFactor) * wide + 0.7 * bucketView + 3.2 * liftView;
        cz = Math.max(cz, elevated ? -5.7 : -2.5);
        // ゴール落下中などで水平方向が小さくなったときの安定化
        if (!Number.isFinite(cx)) cx = px;
        const pos = new THREE.Vector3(cx, cy, cz);
        const lookAt = new THREE.Vector3(
          px + th[0] * (elevated ? 0.9 : 1.6) * (1 - wide * 0.74) + focus * 0.61,
          py + lookYOffset + (0.37 + portraitFactor * 0.34) * wide + 0.24 * bucketView,
          pz + th[2] * (elevated ? 0.9 : 1.6) - 0.42 * wide
        );
        return { pos, lookAt, fov, near: profile.near, far: profile.far };
      }

      case 'side': {
        // 縦画面時は水平視野が狭くなるため、距離引き＋前方リード拡大＋注視Y微調整
        const leadScale = lerp(1.4, 2.2, portraitFactor);
        const leadMax = lerp(1.2, 2.0, portraitFactor);
        const lookLeadScale = lerp(1.0, 1.8, portraitFactor);
        const lookLeadMax = lerp(0.8, 1.6, portraitFactor);
        const leadX = clamp(th[0] * leadScale, -leadMax, leadMax);
        const lookLeadX = clamp(th[0] * lookLeadScale, -lookLeadMax, lookLeadMax);
        const zDist = lerp(9.5, 13.8, portraitFactor);
        const yPosOffset = lerp(1.4, 1.65, portraitFactor);
        const lookYOffset = lerp(0.4, -0.15, portraitFactor);
        const pos = new THREE.Vector3(px + leadX, py + yPosOffset, pz + zDist);
        const lookAt = new THREE.Vector3(px + lookLeadX, py + lookYOffset, pz);
        return { pos, lookAt, fov, near: profile.near, far: profile.far };
      }

      case 'overview': {
        // Leave space for the top bar, including on short landscape screens.
        const top = course.segments[0];
        const height = top.kind === 'line' ? top.from[1] : 16;
        const tan = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
        const distance = Math.max(14.5 / aspect, height * 0.69 + 1.6) / tan + 4;
        const lookAt = new THREE.Vector3(-0.7, height * 0.54, 0.9);
        const pos = lookAt.clone().add(new THREE.Vector3(0, 0.27, 0.963).multiplyScalar(distance));
        return { pos, lookAt, fov, near: profile.near, far: profile.far };
      }
    }
  }

  private applyCameraPose(
    pos: THREE.Vector3,
    lookAt: THREE.Vector3,
    fov: number,
    near: number,
    far: number
  ): void {
    this.renderedPos.copy(pos);
    this.renderedLook.copy(lookAt);
    this.renderedFov = fov;
    this.camera.position.copy(pos);
    this.camera.fov = fov;
    this.camera.near = near;
    this.camera.far = far;
    // ロール角 0° を常に厳守
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(lookAt);
    this.camera.updateProjectionMatrix();
  }
}
