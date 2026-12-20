import * as THREE from 'three';
import { SPEC_BASELINE_CONFIG } from '../balanceConfig';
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
  GamePhase,
  MutableVec3,
  Vec3,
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

  constructor(aspect: number, config: BalanceConfig = SPEC_BASELINE_CONFIG) {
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
    phase: GamePhase = 'running',
    missTarget: Vec3 | null = null
  ): void {
    const target = this.computeTarget(
      course,
      marblePos,
      segIndex,
      segT,
      phase,
      missTarget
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
    let pos: THREE.Vector3;
    let look: THREE.Vector3;
    if (aspect < 1.0) {
      const scale = this.computePortraitOverviewScale(aspect, fov, 10.6);
      pos = new THREE.Vector3(panX * 0.65, 3.1 + 7.5 * scale, -0.4 + 21.6 * scale);
      look = new THREE.Vector3(panX * 0.2, 2.9, -0.4);
    } else {
      const aspectScale = this.computeOverviewScale(aspect);
      pos = new THREE.Vector3(panX, 10.6 * aspectScale, 21.2 * aspectScale);
      look = new THREE.Vector3(panX * 0.25, 3.1, -0.4);
    }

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
    phase: GamePhase = 'running',
    missTarget: Vec3 | null = null
  ): void {
    const target = this.computeTarget(
      course,
      marblePos,
      segIndex,
      segT,
      phase,
      missTarget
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

  private computeOverviewScale(aspect: number): number {
    if (aspect >= 1.6) return 1.0;
    return clamp(1.74 / Math.max(aspect, 0.85), 1.0, 1.52);
  }

  private computePortraitOverviewScale(
    aspect: number,
    fovDeg: number,
    targetHalfWidth: number
  ): number {
    const tanHalfH =
      Math.tan(THREE.MathUtils.degToRad(fovDeg) * 0.5) * Math.max(aspect, 0.35);
    const reqDist = targetHalfWidth / Math.max(tanHalfH, 0.08);
    const baseDist = Math.hypot(10.8 - 3.1, 21.5 + 0.4);
    return clamp(reqDist / baseDist, 1.25, 2.35);
  }

  private computeOverviewCenterX(course: CourseDef, aspect: number): number {
    if (aspect < 1.0) {
      switch (course.id) {
        case 'desk':
          return -0.95;
        case 'breakfast':
          return 0.0;
        case 'bath':
          return -0.1;
      }
    }
    if (aspect >= 1.6) return 0;
    switch (course.id) {
      case 'desk':
        return -0.35;
      case 'breakfast':
        return 0.55;
      case 'bath':
        return 0.35;
    }
  }

  private computePortraitOverviewHalfWidth(course: CourseDef): number {
    switch (course.id) {
      case 'desk':
        return 10.8;
      case 'breakfast':
        return 12.0;
      case 'bath':
        return 11.8;
    }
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
    phase: GamePhase,
    missTarget: Vec3 | null
  ): CameraTargetState {
    const safeSegIdx = clamp(segIndex, 0, course.segments.length - 1);
    const seg = course.segments[safeSegIdx];
    const th = evaluateHorizontalTangent(seg, segT, this.lastHorizTan);
    this.lastHorizTan = th;

    const aspect = this.camera.aspect;
    const isPortrait = aspect < 1.0;
    const portraitFactor = isPortrait ? clamp((1.0 - aspect) / 0.55, 0, 1) : 0;
    const profile = this.config.camera[this.mode];
    const fov = this.applyPortraitFov(profile.fov, aspect, this.mode);
    const [px, py, pz] = marblePos;

    switch (this.mode) {
      case 'first': {
        if (phase === 'miss_arc' || phase === 'retry_wait') {
          // 軟着陸時: 壁や天井を見上げず、着地先（クッション・水面）方向を穏やかに見る
          const pos = new THREE.Vector3(
            px + th[0] * 0.08,
            py + 0.34,
            pz + th[2] * 0.08
          );
          let lookAt: THREE.Vector3;
          if (phase === 'miss_arc' && missTarget) {
            lookAt = new THREE.Vector3(
              lerp(px + th[0] * 2.2, missTarget[0] + th[0] * 1.4, 0.6),
              Math.max(0.2, missTarget[1] - 0.1),
              lerp(pz + th[2] * 2.2, missTarget[2] + th[2] * 1.4, 0.6)
            );
          } else {
            lookAt = new THREE.Vector3(
              px + th[0] * 2.6,
              Math.max(0.15, py - 0.12),
              pz + th[2] * 2.6
            );
          }
          return { pos, lookAt, fov, near: profile.near, far: profile.far };
        }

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
        const ahead = sampleLookAhead(course, safeSegIdx, segT, 3.0);
        // 縦画面時は下部親指ドックと手前コース／3D収縮リングが重ならないよう注視Yを微調整
        const lookAt = new THREE.Vector3(
          ahead[0],
          ahead[1] + 0.18 - 0.2 * portraitFactor,
          ahead[2]
        );
        return { pos, lookAt, fov, near: profile.near, far: profile.far };
      }

      case 'third': {
        const tunnelW = this.computeDeskTunnelWeight(course, safeSegIdx, segT);
        const backDist =
          lerp(3.4, 2.35, tunnelW) +
          lerp(0.55, 0.15, tunnelW) * portraitFactor;
        const heightOffset = lerp(2.0, 1.02, tunnelW);
        const zSideOffset = lerp(1.0, 0.14, tunnelW);
        // 縦画面時は下部親指ドックとビー玉／収縮リングが重ならないよう注視Yを少し下げる
        const lookYOffset =
          lerp(0.2, 0.08, tunnelW) -
          lerp(0.42, 0.22, tunnelW) * portraitFactor;

        let cx = px - th[0] * backDist;
        const cy = py + heightOffset;
        let cz = pz - th[2] * backDist + zSideOffset;
        // 仕様4.2: 背壁貫通防止
        if (cz < pz + 0.6 && pz < -0.5) {
          cz = Math.max(cz, -2.5);
        }
        // 机の背壁（Z = -4.5）に絶対に近づきすぎないよう二重安全柵
        cz = Math.max(cz, -2.5);
        // ゴール落下中などで水平方向が小さくなったときの安定化
        if (!Number.isFinite(cx)) cx = px;
        const pos = new THREE.Vector3(cx, cy, cz);
        const lookAt = new THREE.Vector3(
          px + th[0] * 1.6,
          py + lookYOffset,
          pz + th[2] * 1.6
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
        const centerX = this.computeOverviewCenterX(course, aspect);
        if (isPortrait) {
          const halfW = this.computePortraitOverviewHalfWidth(course);
          const scale = this.computePortraitOverviewScale(aspect, fov, halfW);
          const lookY = 3.1 - 0.45 * portraitFactor;
          const pos = new THREE.Vector3(
            centerX,
            lookY + 7.7 * scale,
            -0.4 + 21.9 * scale
          );
          const lookAt = new THREE.Vector3(centerX, lookY, -0.4);
          return { pos, lookAt, fov, near: profile.near, far: profile.far };
        }
        const scale = this.computeOverviewScale(aspect);
        const pos = new THREE.Vector3(centerX, 10.8 * scale, 21.5 * scale);
        const lookAt = new THREE.Vector3(centerX, 3.1, -0.4);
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
