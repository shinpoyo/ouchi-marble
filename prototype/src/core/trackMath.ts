import type {
  BalanceConfig,
  CourseDef,
  GimmickDef,
  MutableVec3,
  SegmentDef,
  Vec3,
} from '../types';

const DEG2RAD = Math.PI / 180;

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function dist3(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.hypot(dx, dy, dz);
}

export function normalize3(v: Vec3): MutableVec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-6) return [1, 0, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function evaluateSegment(
  seg: SegmentDef,
  rawT: number,
  jumpLiftScale = 1.0
): MutableVec3 {
  const t = clamp(rawT, 0, 1);
  switch (seg.kind) {
    case 'line':
      return [
        lerp(seg.from[0], seg.to[0], t),
        lerp(seg.from[1], seg.to[1], t),
        lerp(seg.from[2], seg.to[2], t),
      ];
    case 'arcXZ': {
      const theta = lerp(seg.angleStartDeg, seg.angleEndDeg, t) * DEG2RAD;
      return [
        seg.center[0] + seg.radius * Math.cos(theta),
        lerp(seg.yStart, seg.yEnd, t),
        seg.center[1] + seg.radius * Math.sin(theta),
      ];
    }
    case 'arcXY': {
      const theta = lerp(seg.angleStartDeg, seg.angleEndDeg, t) * DEG2RAD;
      return [
        seg.center[0] + seg.radius * Math.cos(theta),
        seg.center[1] + seg.radius * Math.sin(theta),
        seg.z,
      ];
    }
    case 'jump': {
      const lift = seg.jumpLift * jumpLiftScale;
      return [
        lerp(seg.from[0], seg.to[0], t),
        lerp(seg.from[1], seg.to[1], t) + 4 * lift * t * (1 - t),
        lerp(seg.from[2], seg.to[2], t),
      ];
    }
    case 'ferry': {
      return [
        lerp(seg.from[0], seg.to[0], t),
        lerp(seg.from[1], seg.to[1], t) +
          Math.sin(t * Math.PI * seg.bobFreq) * seg.bobAmp,
        lerp(seg.from[2], seg.to[2], t),
      ];
    }
  }
}

export function evaluateSegmentTangent(
  seg: SegmentDef,
  rawT: number,
  jumpLiftScale = 1.0
): MutableVec3 {
  const t = clamp(rawT, 0, 1);
  const eps = 0.002;
  const t0 = clamp(t - eps, 0, 1);
  const t1 = clamp(t + eps, 0, 1);
  const p0 = evaluateSegment(seg, t0, jumpLiftScale);
  const p1 = evaluateSegment(seg, t1, jumpLiftScale);
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dz = p1[2] - p0[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) {
    return [1, 0, 0];
  }
  return [dx / len, dy / len, dz / len];
}

export function evaluateHorizontalTangent(
  seg: SegmentDef,
  rawT: number,
  fallback: Vec3 = [1, 0, 0]
): MutableVec3 {
  const tan = evaluateSegmentTangent(seg, rawT);
  const hLen = Math.hypot(tan[0], tan[2]);
  if (hLen < 1e-4) {
    const fLen = Math.hypot(fallback[0], fallback[2]);
    if (fLen < 1e-4) return [1, 0, 0];
    return [fallback[0] / fLen, 0, fallback[2] / fLen];
  }
  return [tan[0] / hLen, 0, tan[2] / hLen];
}

export function getSegmentLength(seg: SegmentDef): number {
  switch (seg.kind) {
    case 'line':
      return dist3(seg.from, seg.to);
    case 'arcXZ': {
      const dTheta = Math.abs(seg.angleEndDeg - seg.angleStartDeg) * DEG2RAD;
      return Math.hypot(seg.radius * dTheta, seg.yEnd - seg.yStart);
    }
    case 'arcXY': {
      const dTheta = Math.abs(seg.angleEndDeg - seg.angleStartDeg) * DEG2RAD;
      return seg.radius * dTheta;
    }
    case 'jump':
    case 'ferry': {
      const steps = 24;
      let total = 0;
      let prev = evaluateSegment(seg, 0);
      for (let i = 1; i <= steps; i++) {
        const cur = evaluateSegment(seg, i / steps);
        total += dist3(prev, cur);
        prev = cur;
      }
      return Math.max(total, 0.01);
    }
  }
}

export function getSegmentBaseSpeed(seg: SegmentDef): number {
  switch (seg.kind) {
    case 'line':
    case 'arcXZ':
    case 'arcXY':
      return seg.speed;
    case 'jump':
    case 'ferry':
      return getSegmentLength(seg) / Math.max(seg.durationSec, 0.05);
  }
}

export function evaluateMissArc(
  from: Vec3,
  to: Vec3,
  lift: number,
  rawT: number
): MutableVec3 {
  const t = clamp(rawT, 0, 1);
  return [
    lerp(from[0], to[0], t),
    lerp(from[1], to[1], t) + 4 * lift * t * (1 - t),
    lerp(from[2], to[2], t),
  ];
}

/**
 * 減速ランプ（decelDurationSec）を考慮して、ギミック判定区間 [triggerStartT, triggerEndT] の
 * 実猶予時間（秒）を計算する。
 */
export function computeGimmickWindowSec(
  course: CourseDef,
  gimmick: GimmickDef,
  config: Pick<BalanceConfig, 'decelDurationSec' | 'courseApproachScale'>
): number {
  const seg = course.segments[gimmick.segIndex];
  const segLen = getSegmentLength(seg);
  const baseSpeed = getSegmentBaseSpeed(seg);
  const scale = config.courseApproachScale[course.id] ?? 1.0;
  const targetSpeed = gimmick.approachSpeed * scale;
  const windowDist = (gimmick.triggerEndT - gimmick.triggerStartT) * segLen;

  const decelSec = Math.max(0, config.decelDurationSec);
  const avgDecelSpeed = (baseSpeed + targetSpeed) * 0.5;
  const decelDist = avgDecelSpeed * decelSec;

  if (windowDist <= decelDist && decelSec > 0) {
    // 減速完了前に窓が終わるケースを厳密解で算出
    const a = (targetSpeed - baseSpeed) / decelSec;
    if (Math.abs(a) < 1e-6) {
      return windowDist / Math.max(baseSpeed, 0.01);
    }
    const disc = baseSpeed * baseSpeed + 2 * a * windowDist;
    return (-baseSpeed + Math.sqrt(Math.max(0, disc))) / a;
  }

  const remainingDist = Math.max(0, windowDist - decelDist);
  return decelSec + remainingDist / Math.max(targetSpeed, 0.01);
}

/**
 * チェックポイント復帰位置 (checkpointSegIndex, checkpointT) から
 * 判定開始点 (segIndex, triggerStartT) までの助走時間（秒）を算出する。
 */
export function computeCheckpointRunupSec(
  course: CourseDef,
  gimmick: GimmickDef
): number {
  if (gimmick.checkpointSegIndex !== gimmick.segIndex) {
    return 1.0;
  }
  const seg = course.segments[gimmick.segIndex];
  const segLen = getSegmentLength(seg);
  const baseSpeed = getSegmentBaseSpeed(seg);
  const runupT = Math.max(0, gimmick.triggerStartT - gimmick.checkpointT);
  return (runupT * segLen) / Math.max(baseSpeed, 0.01);
}

export function getCourseTotalLength(course: CourseDef): number {
  let sum = 0;
  for (const seg of course.segments) {
    sum += getSegmentLength(seg);
  }
  return Math.max(sum, 0.01);
}

export function computeCourseProgressRatio(
  course: CourseDef,
  segIndex: number,
  segT: number
): number {
  const total = getCourseTotalLength(course);
  let acc = 0;
  for (let i = 0; i < course.segments.length; i++) {
    const len = getSegmentLength(course.segments[i]);
    if (i < segIndex) {
      acc += len;
    } else if (i === segIndex) {
      acc += len * clamp(segT, 0, 1);
      break;
    }
  }
  return clamp(acc / total, 0, 1);
}

export function getGimmickMarkerRatios(course: CourseDef): number[] {
  return course.gimmicks.map((g) =>
    computeCourseProgressRatio(course, g.segIndex, g.triggerEndT)
  );
}

/**
 * 現在位置からセグメントを跨いで lookAheadDist 分先の軌道座標をサンプリングする。
 * めせんカメラのスムーズな前方注視に使用する。
 */
export function sampleLookAhead(
  course: CourseDef,
  segIndex: number,
  segT: number,
  lookAheadDist: number
): MutableVec3 {
  let idx = clamp(segIndex, 0, course.segments.length - 1);
  let t = clamp(segT, 0, 1);
  let rem = Math.max(0, lookAheadDist);

  while (idx < course.segments.length) {
    const seg = course.segments[idx];
    const len = Math.max(getSegmentLength(seg), 0.01);
    const remainSegDist = (1 - t) * len;
    if (rem <= remainSegDist) {
      const targetT = clamp(t + rem / len, 0, 1);
      return evaluateSegment(seg, targetT);
    }
    rem -= remainSegDist;
    idx += 1;
    t = 0;
  }

  const lastSeg = course.segments[course.segments.length - 1];
  const endPos = evaluateSegment(lastSeg, 1);
  const endTan = evaluateSegmentTangent(lastSeg, 1);
  return [
    endPos[0] + endTan[0] * rem,
    endPos[1] + endTan[1] * rem,
    endPos[2] + endTan[2] * rem,
  ];
}

export interface SegmentFrame {
  pos: MutableVec3;
  tangent: MutableVec3;
  right: MutableVec3;
  up: MutableVec3;
}

function cross3(a: Vec3, b: Vec3): MutableVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function computeSegmentFrame(seg: SegmentDef, rawT: number): SegmentFrame {
  const t = clamp(rawT, 0, 1);
  const pos = evaluateSegment(seg, t);
  const tangent = evaluateSegmentTangent(seg, t);
  const worldUp: Vec3 = [0, 1, 0];
  let right = cross3(tangent, worldUp);
  const rLen = Math.hypot(right[0], right[1], right[2]);
  if (rLen < 1e-4) {
    right = [0, 0, 1];
  } else {
    right = [right[0] / rLen, right[1] / rLen, right[2] / rLen];
  }
  const up = normalize3(cross3(right, tangent));
  return { pos, tangent, right, up };
}

export interface SegmentProjection {
  t: number;
  rawT: number;
  dist: number;
  closestPos: MutableVec3;
}

function unwrapAngleNear(angle: number, reference: number): number {
  let a = angle;
  while (a - reference > Math.PI) a -= Math.PI * 2;
  while (a - reference < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * 3D空間座標をセグメント中心線へ射影して進行度 t (0..1) と中心距離を返す。
 */
export function projectPointOntoSegment(
  seg: SegmentDef,
  pos: Vec3
): SegmentProjection {
  switch (seg.kind) {
    case 'line':
    case 'jump':
    case 'ferry': {
      const abx = seg.to[0] - seg.from[0];
      const aby = seg.to[1] - seg.from[1];
      const abz = seg.to[2] - seg.from[2];
      const lenSq = abx * abx + aby * aby + abz * abz;
      let rawT = 0;
      if (lenSq > 1e-6) {
        if (seg.kind === 'jump' || seg.kind === 'ferry') {
          const hLenSq = abx * abx + abz * abz;
          if (hLenSq > 1e-4) {
            rawT =
              ((pos[0] - seg.from[0]) * abx + (pos[2] - seg.from[2]) * abz) /
              hLenSq;
          } else {
            rawT =
              ((pos[0] - seg.from[0]) * abx +
                (pos[1] - seg.from[1]) * aby +
                (pos[2] - seg.from[2]) * abz) /
              lenSq;
          }
        } else {
          rawT =
            ((pos[0] - seg.from[0]) * abx +
              (pos[1] - seg.from[1]) * aby +
              (pos[2] - seg.from[2]) * abz) /
            lenSq;
        }
      }
      const t = clamp(rawT, 0, 1);
      const closestPos = evaluateSegment(seg, t);
      return { t, rawT, dist: dist3(pos, closestPos), closestPos };
    }
    case 'arcXZ': {
      const startRad = seg.angleStartDeg * DEG2RAD;
      const endRad = seg.angleEndDeg * DEG2RAD;
      const midRad = (startRad + endRad) * 0.5;
      const rawAngle = Math.atan2(pos[2] - seg.center[1], pos[0] - seg.center[0]);
      const angle = unwrapAngleNear(rawAngle, midRad);
      const span = endRad - startRad;
      const rawT = Math.abs(span) > 1e-6 ? (angle - startRad) / span : 0;
      const t = clamp(rawT, 0, 1);
      const closestPos = evaluateSegment(seg, t);
      return { t, rawT, dist: dist3(pos, closestPos), closestPos };
    }
    case 'arcXY': {
      const startRad = seg.angleStartDeg * DEG2RAD;
      const endRad = seg.angleEndDeg * DEG2RAD;
      const midRad = (startRad + endRad) * 0.5;
      const rawAngle = Math.atan2(pos[1] - seg.center[1], pos[0] - seg.center[0]);
      const angle = unwrapAngleNear(rawAngle, midRad);
      const span = endRad - startRad;
      const rawT = Math.abs(span) > 1e-6 ? (angle - startRad) / span : 0;
      const t = clamp(rawT, 0, 1);
      const closestPos = evaluateSegment(seg, t);
      return { t, rawT, dist: dist3(pos, closestPos), closestPos };
    }
  }
}

export interface BallisticSolution {
  vel: MutableVec3;
  durationSec: number;
  apexY: number;
}

/**
 * 重力下（g > 0）で from から to へ到達し、中間時刻 t=T/2 で中点高さ (y0+y1)/2 + lift を
 * 正確に通過する厳密物理放物線の初速を算出する。
 * evaluateSegment(jump, 0.5) の頂点位置・スター配置と数学的に完全一致する。
 */
export function computeBallisticVelocity(
  from: Vec3,
  to: Vec3,
  lift: number,
  gravity = 9.81
): BallisticSolution {
  const g = Math.max(gravity, 0.1);
  const dy = to[1] - from[1];
  // 発射直後に上向きになる安全な最小持ち上げ量
  const minSafeLift = Math.max(0.16, Math.abs(dy) * 0.28 + 0.12);
  const effectiveLift = Math.max(lift, minSafeLift);
  const durationSec = Math.max(0.12, Math.sqrt((8 * effectiveLift) / g));
  const vx = (to[0] - from[0]) / durationSec;
  const vz = (to[2] - from[2]) / durationSec;
  const vy = dy / durationSec + 0.5 * g * durationSec;
  const tApex = Math.max(0, vy / g);
  const apexY = from[1] + vy * tApex - 0.5 * g * tApex * tApex;
  return {
    vel: [vx, vy, vz],
    durationSec,
    apexY,
  };
}
