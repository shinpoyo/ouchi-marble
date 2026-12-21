import type RAPIER from '@dimforge/rapier3d-compat';
import type {
  CollisionImpactEvent,
  CollisionSurfaceKind,
  CourseDef,
  MarbleCount,
  MutableVec3,
  MutableVec4,
  SegmentDef,
  SurfaceType,
  Vec3,
} from '../types';
import { getRapier } from './physicsRuntime';
import {
  clamp,
  computeSegmentFrame,
  evaluateSegment,
  getSegmentLength,
  lerp,
  normalize3,
} from './trackMath';

export const PHYSICS_GRAVITY = 9.81;
export const PHYSICS_SUBSTEPS = 2;

export type ColliderRole =
  | 'track'
  | 'bridge'
  | 'bumper'
  | 'can'
  | 'catcher'
  | 'floor'
  | 'ferry'
  | 'wheel'
  | 'marble';

export interface ColliderMeta {
  role: ColliderRole;
  surface: CollisionSurfaceKind;
  segIndex?: number;
  gimmickId?: string;
  marbleIndex?: number;
}

export interface MarbleBodyState {
  index: number;
  pos: MutableVec3;
  quat: MutableVec4;
  linvel: MutableVec3;
  angvel: MutableVec3;
  speed: number;
  angularSpeed: number;
  grounded: boolean;
  groundSurface: SurfaceType;
  touchedCan: boolean;
  touchedCatcherOrFloor: boolean;
}

interface MarblePhysicsEntry {
  index: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  grounded: boolean;
  groundSurface: SurfaceType;
  touchedCan: boolean;
  touchedCatcherOrFloor: boolean;
}

interface CrossSectionSample {
  pos: MutableVec3;
  right: MutableVec3;
  up: MutableVec3;
  halfWidth: number;
  wallLeft: number;
  wallRight: number;
}

interface TrackGroupSpec {
  segIndices: number[];
  isBridge?: boolean;
  startBackWall: boolean;
  startFunnel: boolean;
  startExtendBack: number;
}

function addVec3(a: Vec3, b: Vec3, scale = 1): MutableVec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * 連続するトラックサンプル列から継ぎ目段差ゼロのU字樋 Trimesh を構築する。
 * 断面は 7 点（左壁上・左壁下・左床・中央底・右床・右壁下・右壁上）。
 */
function buildUChannelMesh(
  samples: CrossSectionSample[],
  marbleRadius: number,
  addBackWall: boolean,
  backWallHeight: number
): { vertices: Float32Array; indices: Uint32Array } {
  const verts: number[] = [];
  const inds: number[] = [];
  const profileCount = 7;

  const pushPt = (p: Vec3): number => {
    const idx = verts.length / 3;
    verts.push(p[0], p[1], p[2]);
    return idx;
  };

  for (const s of samples) {
    const hw = s.halfWidth;
    const innerShoulder = Math.min(hw * 0.45, 0.28);
    const floorY = -marbleRadius;
    // 断面7点（左から右）
    const profile: Array<[number, number]> = [
      [-hw, floorY + s.wallLeft],
      [-hw, floorY + 0.08],
      [-innerShoulder, floorY + 0.008],
      [0, floorY],
      [innerShoulder, floorY + 0.008],
      [hw, floorY + 0.08],
      [hw, floorY + s.wallRight],
    ];
    for (const [u, v] of profile) {
      const p: MutableVec3 = [
        s.pos[0] + s.right[0] * u + s.up[0] * v,
        s.pos[1] + s.right[1] * u + s.up[1] * v,
        s.pos[2] + s.right[2] * u + s.up[2] * v,
      ];
      pushPt(p);
    }
  }

  for (let i = 0; i < samples.length - 1; i++) {
    const rowA = i * profileCount;
    const rowB = (i + 1) * profileCount;
    for (let j = 0; j < profileCount - 1; j++) {
      const a0 = rowA + j;
      const a1 = rowA + j + 1;
      const b0 = rowB + j;
      const b1 = rowB + j + 1;
      // 進行方向と右方向に対して上向き（内側向き）法線になるワインディング
      inds.push(a0, a1, b1);
      inds.push(a0, b1, b0);
    }
  }

  // 始点の後ろ止めバックストップ壁
  if (addBackWall && samples.length > 0) {
    const s0 = samples[0];
    const hw = s0.halfWidth;
    const floorY = -marbleRadius;
    const topY = floorY + Math.max(backWallHeight, s0.wallLeft, s0.wallRight);
    const bl = pushPt([
      s0.pos[0] - s0.right[0] * hw + s0.up[0] * floorY,
      s0.pos[1] - s0.right[1] * hw + s0.up[1] * floorY,
      s0.pos[2] - s0.right[2] * hw + s0.up[2] * floorY,
    ]);
    const br = pushPt([
      s0.pos[0] + s0.right[0] * hw + s0.up[0] * floorY,
      s0.pos[1] + s0.right[1] * hw + s0.up[1] * floorY,
      s0.pos[2] + s0.right[2] * hw + s0.up[2] * floorY,
    ]);
    const tr = pushPt([
      s0.pos[0] + s0.right[0] * hw + s0.up[0] * topY,
      s0.pos[1] + s0.right[1] * hw + s0.up[1] * topY,
      s0.pos[2] + s0.right[2] * hw + s0.up[2] * topY,
    ]);
    const tl = pushPt([
      s0.pos[0] - s0.right[0] * hw + s0.up[0] * topY,
      s0.pos[1] - s0.right[1] * hw + s0.up[1] * topY,
      s0.pos[2] - s0.right[2] * hw + s0.up[2] * topY,
    ]);
    inds.push(bl, tl, tr);
    inds.push(bl, tr, br);
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(inds),
  };
}

function getCourseTrackGroups(course: CourseDef): TrackGroupSpec[] {
  const groups: TrackGroupSpec[] = [];
  let current: number[] = [];

  const flush = () => {
    if (current.length === 0) return;
    const firstIdx = current[0];
    const prevSeg = firstIdx > 0 ? course.segments[firstIdx - 1] : null;
    const isStart = firstIdx === 0;
    const afterJump = prevSeg?.kind === 'jump';
    const afterWheel = prevSeg?.kind === 'arcXY';
    const afterFerry = prevSeg?.kind === 'ferry';
    const afterBridge = prevSeg?.visualStyle === 'butter_knife';

    groups.push({
      segIndices: [...current],
      isBridge: false,
      // 後ろ止め壁はコース開始台のみ（ジャンプ着地先や水車出口の進入路を塞がない！）
      startBackWall: isStart,
      startFunnel: afterJump || afterWheel || afterFerry,
      startExtendBack: afterBridge
        ? 0
        : afterJump
          ? 0.45
          : afterWheel
            ? 0
            : isStart
              ? 0.35
              : 0.12,
    });
    current = [];
  };

  for (let i = 0; i < course.segments.length; i++) {
    const seg = course.segments[i];
    if (seg.kind !== 'line' && seg.kind !== 'arcXZ') {
      flush();
      continue;
    }

    // breakfast の butter_knife は独立した可動ブリッジコライダーにする
    if (seg.visualStyle === 'butter_knife') {
      flush();
      groups.push({
        segIndices: [i],
        isBridge: true,
        startBackWall: false,
        startFunnel: false,
        startExtendBack: 0.04,
      });
      continue;
    }

    // 直前が可動ブリッジなら新しい通常グループを開始（後ろ壁なし）
    const prevSeg = i > 0 ? course.segments[i - 1] : null;
    if (prevSeg && prevSeg.visualStyle === 'butter_knife') {
      flush();
    }

    // 直前セグメントにギミックがあれば終端開放のため分割
    if (current.length > 0) {
      const prevIdx = current[current.length - 1];
      const hasPrevGimmick = course.gimmicks.some((g) => g.segIndex === prevIdx);
      if (hasPrevGimmick) {
        flush();
      }
    }

    current.push(i);
  }
  flush();
  return groups;
}

export class PhysicsCourseWorld {
  private RAPIER: typeof RAPIER;
  public readonly world: RAPIER.World;
  private eventQueue: RAPIER.EventQueue;
  private course: CourseDef;
  private marbleRadius: number;
  private trackHalfWidth: number;

  private colliderMeta = new Map<number, ColliderMeta>();
  private marbles: MarblePhysicsEntry[] = [];

  // 可動ギミック物理要素
  private bridgeColliders: RAPIER.Collider[] = [];
  private ferryBody: RAPIER.RigidBody | null = null;
  private ferryColliders: RAPIER.Collider[] = [];
  private ferryFrontGate: RAPIER.Collider | null = null;
  private wheelBody: RAPIER.RigidBody | null = null;
  private wheelColliders: RAPIER.Collider[] = [];
  private wheelFrontGate: RAPIER.Collider | null = null;

  // 統計・衝突イベント
  public collisionCount = 0;
  public marbleCollisionCount = 0;
  private stepCollisions: CollisionImpactEvent[] = [];
  private lastImpactTimeByKey = new Map<string, number>();
  private simClockSec = 0;
  private disposed = false;

  constructor(
    course: CourseDef,
    marbleRadius: number,
    trackWidth: number,
    marbleCount: MarbleCount = 1,
    fixedDt = 1 / 60
  ) {
    this.RAPIER = getRapier();
    this.course = course;
    this.marbleRadius = marbleRadius;
    this.trackHalfWidth = trackWidth * 0.5;

    this.world = new this.RAPIER.World({ x: 0, y: -PHYSICS_GRAVITY, z: 0 });
    this.world.timestep = fixedDt / PHYSICS_SUBSTEPS;
    this.eventQueue = new this.RAPIER.EventQueue(true);

    this.buildStaticTracks();
    this.buildBumpers();
    this.buildGoalCan();
    this.buildCatchersAndFloor();
    this.buildDynamicGimmicks();
    this.buildMarbles(marbleCount);
  }

  private registerCollider(col: RAPIER.Collider, meta: ColliderMeta): void {
    this.colliderMeta.set(col.handle, meta);
  }

  private buildStaticTracks(): void {
    const groups = getCourseTrackGroups(this.course);

    for (const grp of groups) {
      const samples: CrossSectionSample[] = [];
      let totalDist = 0;
      const groupBaseSurface = this.course.segments[grp.segIndices[0]].surface;

      // 始点の後方延長（ハの字受けポケット / スタート後ろ余裕）
      if (grp.startExtendBack > 0) {
        const firstSeg = this.course.segments[grp.segIndices[0]];
        const f0 = computeSegmentFrame(firstSeg, 0);
        const backPos = addVec3(f0.pos, f0.tangent, -grp.startExtendBack);
        const startHalfW = grp.startFunnel
          ? this.trackHalfWidth * 1.48
          : this.trackHalfWidth;
        const wallH = grp.startFunnel ? 0.92 : 0.62;
        samples.push({
          pos: backPos,
          right: f0.right,
          up: f0.up,
          halfWidth: startHalfW,
          wallLeft: wallH,
          wallRight: wallH,
        });
      }

      for (let gIdx = 0; gIdx < grp.segIndices.length; gIdx++) {
        const segIndex = grp.segIndices[gIdx];
        const seg = this.course.segments[segIndex];
        const segLen = getSegmentLength(seg);
        const stepCount =
          seg.kind === 'arcXZ'
            ? 28
            : Math.max(8, Math.ceil(segLen / 0.45));

        const startI = gIdx === 0 ? 0 : 1;
        for (let i = startI; i <= stepCount; i++) {
          const t = i / stepCount;
          const frame = computeSegmentFrame(seg, t);
          const distFromGroupStart = totalDist + t * segLen;

          let halfW = this.trackHalfWidth;
          let wallLeft = 0.56;
          let wallRight = 0.56;

          // ジャンプ着地先のハの字ファンネル（最初の 1.1m で滑らかに絞る）
          if (grp.startFunnel && distFromGroupStart < 1.15) {
            const k = clamp(distFromGroupStart / 1.15, 0, 1);
            halfW = lerp(this.trackHalfWidth * 1.42, this.trackHalfWidth, k);
            wallLeft = lerp(0.92, 0.56, k);
            wallRight = lerp(0.92, 0.56, k);
          }

          // カーブ外周バンク壁（遠心力で絶対に飛び出さない高め壁）
          if (seg.kind === 'arcXZ') {
            const outVec: Vec3 = [
              frame.pos[0] - seg.center[0],
              0,
              frame.pos[2] - seg.center[1],
            ];
            const outRightDot = dot3(outVec, frame.right);
            if (outRightDot >= 0) {
              wallRight = Math.max(wallRight, 1.05);
              wallLeft = Math.max(wallLeft, 0.6);
            } else {
              wallLeft = Math.max(wallLeft, 1.05);
              wallRight = Math.max(wallRight, 0.6);
            }
          }

          samples.push({
            pos: frame.pos,
            right: frame.right,
            up: frame.up,
            halfWidth: halfW,
            wallLeft,
            wallRight,
          });
        }
        totalDist += segLen;
      }

      const mesh = buildUChannelMesh(
        samples,
        this.marbleRadius,
        grp.startBackWall,
        grp.startFunnel ? 1.1 : 0.72
      );

      const desc = this.RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices)
        .setFriction(
          groupBaseSurface === 'soap'
            ? 0.08
            : groupBaseSurface === 'ceramic' || groupBaseSurface === 'metal'
              ? 0.16
              : 0.24
        )
        .setRestitution(0.28)
        .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS);

      if (grp.isBridge) {
        desc.setEnabled(false);
      }

      const col = this.world.createCollider(desc);
      this.registerCollider(col, {
        role: grp.isBridge ? 'bridge' : 'track',
        surface: groupBaseSurface,
        segIndex: grp.segIndices[0],
      });
      if (grp.isBridge) {
        this.bridgeColliders.push(col);
      }
    }
  }

  private buildBumpers(): void {
    for (const bumper of this.course.bumpers) {
      const seg = this.course.segments[bumper.segIndex];
      if (!seg) continue;
      const frame = computeSegmentFrame(seg, bumper.segT);
      const centerPos: MutableVec3 = [
        frame.pos[0] +
          frame.right[0] * bumper.lateralOffset +
          frame.up[0] * (-this.marbleRadius + bumper.height * 0.5),
        frame.pos[1] +
          frame.right[1] * bumper.lateralOffset +
          frame.up[1] * (-this.marbleRadius + bumper.height * 0.5),
        frame.pos[2] +
          frame.right[2] * bumper.lateralOffset +
          frame.up[2] * (-this.marbleRadius + bumper.height * 0.5),
      ];

      const desc = this.RAPIER.ColliderDesc.cylinder(
        bumper.height * 0.5,
        bumper.radius
      )
        .setTranslation(centerPos[0], centerPos[1], centerPos[2])
        .setRestitution(0.76)
        .setFriction(0.05)
        .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS);

      const col = this.world.createCollider(desc);
      this.registerCollider(col, {
        role: 'bumper',
        surface: 'bumper',
        segIndex: bumper.segIndex,
      });
    }
  }

  /**
   * ゴール空き缶（底＋12面円筒内壁）コライダーを構築する。
   * roomBuilder.ts の buildGoalCan と寸法完全一致（半径 1.05, 高 1.70, 底 Y=0.10）。
   */
  private buildGoalCan(): void {
    const [cx, , cz] = this.course.goalCanPos;
    const canRadius = 1.05;
    const wallHeight = 1.72;
    const wallThickness = 0.08;

    // 缶の底（上面 Y = 0.12）
    const bottomCol = this.world.createCollider(
      this.RAPIER.ColliderDesc.cylinder(0.06, canRadius + 0.04)
        .setTranslation(cx, 0.06, cz)
        .setRestitution(0.56)
        .setFriction(0.28)
        .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS)
    );
    this.registerCollider(bottomCol, { role: 'can', surface: 'can' });

    // 12面の円筒内壁（内面半径 1.05）
    const sides = 12;
    const ringRadius = canRadius + wallThickness * 0.5;
    const panelHalfWidth = ringRadius * Math.tan(Math.PI / sides) + 0.04;
    for (let i = 0; i < sides; i++) {
      const theta = (i / sides) * Math.PI * 2;
      const wx = cx + Math.cos(theta) * ringRadius;
      const wz = cz + Math.sin(theta) * ringRadius;
      // パネル法線を内側へ向ける Y軸回転クォータニオン
      const halfAngle = (-theta) * 0.5;
      const qy = Math.sin(halfAngle);
      const qw = Math.cos(halfAngle);

      const wallCol = this.world.createCollider(
        this.RAPIER.ColliderDesc.cuboid(
          wallThickness * 0.5,
          wallHeight * 0.5,
          panelHalfWidth
        )
          .setTranslation(wx, wallHeight * 0.5, wz)
          .setRotation({ x: 0, y: qy, z: 0, w: qw })
          .setRestitution(0.6)
          .setFriction(0.2)
          .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS)
      );
      this.registerCollider(wallCol, { role: 'can', surface: 'can' });
    }
  }

  /**
   * 各ギミックの失敗受け皿コライダー＋部屋の安全床を構築する。
   */
  private buildCatchersAndFloor(): void {
    const floorSurface: SurfaceType =
      this.course.id === 'bath' ? 'water' : 'wood';

    for (const g of this.course.gimmicks) {
      const [mx, my, mz] = g.missTarget;
      const catcherTopY = my - this.marbleRadius;
      const halfH = 0.16;
      const col = this.world.createCollider(
        this.RAPIER.ColliderDesc.cuboid(1.15, halfH, 1.05)
          .setTranslation(mx, catcherTopY - halfH, mz)
          .setRestitution(this.course.id === 'bath' ? 0.25 : 0.48)
          .setFriction(0.55)
          .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS)
      );
      this.registerCollider(col, {
        role: 'catcher',
        surface: this.course.id === 'bath' ? 'water' : 'catcher',
        gimmickId: g.id,
      });
    }

    // 部屋全体の床（机天板 / 食卓天板 / お風呂の水面）
    const floorCol = this.world.createCollider(
      this.RAPIER.ColliderDesc.cuboid(16, 0.25, 10)
        .setTranslation(0, -0.25, -0.5)
        .setRestitution(this.course.id === 'bath' ? 0.2 : 0.42)
        .setFriction(0.5)
        .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS)
    );
    this.registerCollider(floorCol, {
      role: 'floor',
      surface: floorSurface,
    });
  }

  /**
   * 可動物理ギミック（bath のアヒルボート Kinematic トレイ & シャワー水車 Kinematic ゴンドラ）
   */
  private buildDynamicGimmicks(): void {
    const ferrySeg = this.course.segments.find((s) => s.kind === 'ferry');
    if (ferrySeg && ferrySeg.kind === 'ferry') {
      const p0 = ferrySeg.from;
      this.ferryBody = this.world.createRigidBody(
        this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
          p0[0],
          p0[1],
          p0[2]
        )
      );
      const floorY = -this.marbleRadius;
      const parts: Array<{
        hx: number;
        hy: number;
        hz: number;
        ox: number;
        oy: number;
        oz: number;
        isFrontGate?: boolean;
      }> = [
        // 底板
        { hx: 0.72, hy: 0.06, hz: 0.66, ox: 0, oy: floorY - 0.06, oz: 0 },
        // 左右壁
        { hx: 0.72, hy: 0.36, hz: 0.05, ox: 0, oy: floorY + 0.3, oz: 0.68 },
        { hx: 0.72, hy: 0.36, hz: 0.05, ox: 0, oy: floorY + 0.3, oz: -0.68 },
        // 後ろ壁
        { hx: 0.05, hy: 0.36, hz: 0.68, ox: -0.72, oy: floorY + 0.3, oz: 0 },
        // 前ゲート壁
        {
          hx: 0.05,
          hy: 0.36,
          hz: 0.68,
          ox: 0.72,
          oy: floorY + 0.3,
          oz: 0,
          isFrontGate: true,
        },
      ];
      for (const p of parts) {
        const col = this.world.createCollider(
          this.RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz)
            .setTranslation(p.ox, p.oy, p.oz)
            .setFriction(0.65)
            .setRestitution(0.15)
            .setEnabled(false)
            .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS),
          this.ferryBody
        );
        this.registerCollider(col, { role: 'ferry', surface: 'water' });
        this.ferryColliders.push(col);
        if (p.isFrontGate) {
          this.ferryFrontGate = col;
        }
      }
    }

    const wheelSeg = this.course.segments.find((s) => s.kind === 'arcXY');
    if (wheelSeg && wheelSeg.kind === 'arcXY') {
      const p0 = evaluateSegment(wheelSeg, 0);
      this.wheelBody = this.world.createRigidBody(
        this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
          p0[0],
          p0[1],
          p0[2]
        )
      );
      const floorY = -this.marbleRadius;
      const parts: Array<{
        hx: number;
        hy: number;
        hz: number;
        ox: number;
        oy: number;
        oz: number;
        isFrontGate?: boolean;
      }> = [
        // ゴンドラ底板
        { hx: 0.64, hy: 0.06, hz: 0.66, ox: 0, oy: floorY - 0.06, oz: 0 },
        // 上昇減速時の飛び出しを防ぐ天井ガイド（頂点到達まで安全に保持）
        { hx: 0.64, hy: 0.05, hz: 0.66, ox: 0, oy: floorY + 0.66, oz: 0 },
        // 左右壁
        { hx: 0.64, hy: 0.36, hz: 0.05, ox: 0, oy: floorY + 0.3, oz: 0.68 },
        { hx: 0.64, hy: 0.36, hz: 0.05, ox: 0, oy: floorY + 0.3, oz: -0.68 },
        // 後ろ壁 (-X)
        { hx: 0.05, hy: 0.36, hz: 0.68, ox: -0.64, oy: floorY + 0.3, oz: 0 },
        // 前ゲート壁 (+X: 頂点で開放してシャンプースライダーへ送り出す)
        {
          hx: 0.05,
          hy: 0.36,
          hz: 0.68,
          ox: 0.64,
          oy: floorY + 0.3,
          oz: 0,
          isFrontGate: true,
        },
      ];
      for (const p of parts) {
        const col = this.world.createCollider(
          this.RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz)
            .setTranslation(p.ox, p.oy, p.oz)
            .setFriction(0.75)
            .setRestitution(0.1)
            .setEnabled(false)
            .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS),
          this.wheelBody
        );
        this.registerCollider(col, { role: 'wheel', surface: 'water' });
        this.wheelColliders.push(col);
        if (p.isFrontGate) {
          this.wheelFrontGate = col;
        }
      }
    }
  }

  private buildMarbles(marbleCount: MarbleCount): void {
    const startSeg = this.course.segments[0];
    const startFrame = computeSegmentFrame(startSeg, 0);

    for (let i = 0; i < marbleCount; i++) {
      const spawnPos = this.computeStartDropPosition(startFrame, i);
      const body = this.world.createRigidBody(
        this.RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(spawnPos[0], spawnPos[1], spawnPos[2])
          .setCcdEnabled(true)
          .setLinearDamping(0.04)
          .setAngularDamping(0.06)
          .setCanSleep(false)
      );
      const col = this.world.createCollider(
        this.RAPIER.ColliderDesc.ball(this.marbleRadius)
          .setDensity(2.5)
          .setFriction(0.32)
          .setRestitution(0.42)
          .setActiveEvents(this.RAPIER.ActiveEvents.COLLISION_EVENTS),
        body
      );
      this.registerCollider(col, {
        role: 'marble',
        surface: 'marble',
        marbleIndex: i,
      });
      this.marbles.push({
        index: i,
        body,
        collider: col,
        grounded: false,
        groundSurface: startSeg.surface,
        touchedCan: false,
        touchedCatcherOrFloor: false,
      });
    }
  }

  private computeStartDropPosition(
    frame: ReturnType<typeof computeSegmentFrame>,
    index: number
  ): MutableVec3 {
    if (index === 0) {
      return [frame.pos[0], frame.pos[1] + 0.45, frame.pos[2]];
    }
    const side = index === 1 ? -0.34 : 0.34;
    const forward = index === 1 ? 0.24 : -0.14;
    const extraY = index === 1 ? 0.62 : 0.78;
    return [
      frame.pos[0] + frame.right[0] * side + frame.tangent[0] * forward,
      frame.pos[1] + extraY,
      frame.pos[2] + frame.right[2] * side + frame.tangent[2] * forward,
    ];
  }

  public getMarbleCount(): number {
    return this.marbles.length;
  }

  public getCourseId(): CourseDef['id'] {
    return this.course.id;
  }

  public getMarbleRadius(): number {
    return this.marbleRadius;
  }

  public getTrackHalfWidth(): number {
    return this.trackHalfWidth;
  }

  /**
   * 同一コースのリトライ用高速リセット（静的U字樋Trimeshコライダーを再利用しつつ全動的状態を初期化）
   */
  public resetToStart(): void {
    if (this.disposed) return;
    this.collisionCount = 0;
    this.marbleCollisionCount = 0;
    this.stepCollisions = [];
    this.lastImpactTimeByKey.clear();
    this.simClockSec = 0;
    this.eventQueue.clear();

    this.setBridgeEnabled(false);

    const ferrySeg = this.course.segments.find((s) => s.kind === 'ferry');
    if (ferrySeg && ferrySeg.kind === 'ferry') {
      this.setFerryState(false, ferrySeg.from, false, true);
    }
    const wheelSeg = this.course.segments.find((s) => s.kind === 'arcXY');
    if (wheelSeg && wheelSeg.kind === 'arcXY') {
      this.setWheelState(false, evaluateSegment(wheelSeg, 0), false, true);
    }

    const startSeg = this.course.segments[0];
    const startFrame = computeSegmentFrame(startSeg, 0);
    for (const entry of this.marbles) {
      const spawnPos = this.computeStartDropPosition(startFrame, entry.index);
      entry.body.setTranslation(
        { x: spawnPos[0], y: spawnPos[1], z: spawnPos[2] },
        true
      );
      entry.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      entry.body.setLinearDamping(0.04);
      entry.body.setAngularDamping(0.06);
      entry.grounded = false;
      entry.groundSurface = startSeg.surface;
      entry.touchedCan = false;
      entry.touchedCatcherOrFloor = false;
    }

    this.world.propagateModifiedBodyPositionsToColliders();
  }

  public setBridgeEnabled(enabled: boolean): void {
    for (const col of this.bridgeColliders) {
      col.setEnabled(enabled);
    }
  }

  public setFerryState(
    enabled: boolean,
    pos?: Vec3,
    frontGateOpen = false,
    teleport = false
  ): void {
    for (const col of this.ferryColliders) {
      if (col === this.ferryFrontGate) {
        col.setEnabled(enabled && !frontGateOpen);
      } else {
        col.setEnabled(enabled);
      }
    }
    if (this.ferryBody && pos) {
      const vec = { x: pos[0], y: pos[1], z: pos[2] };
      if (teleport) {
        this.ferryBody.setTranslation(vec, true);
      } else {
        this.ferryBody.setNextKinematicTranslation(vec);
      }
    }
  }

  public setWheelState(
    enabled: boolean,
    pos?: Vec3,
    frontGateOpen = false,
    teleport = false
  ): void {
    for (const col of this.wheelColliders) {
      if (col === this.wheelFrontGate) {
        col.setEnabled(enabled && !frontGateOpen);
      } else {
        col.setEnabled(enabled);
      }
    }
    if (this.wheelBody && pos) {
      const vec = { x: pos[0], y: pos[1], z: pos[2] };
      if (teleport) {
        this.wheelBody.setTranslation(vec, true);
      } else {
        this.wheelBody.setNextKinematicTranslation(vec);
      }
    }
  }

  public setMarbleBodyPose(
    index: number,
    pos: Vec3,
    linvel: Vec3 = [0, 0, 0],
    angvel: Vec3 = [0, 0, 0],
    resetRotation = false
  ): void {
    const entry = this.marbles[index];
    if (!entry) return;
    entry.body.setTranslation({ x: pos[0], y: pos[1], z: pos[2] }, true);
    entry.body.setLinvel({ x: linvel[0], y: linvel[1], z: linvel[2] }, true);
    entry.body.setAngvel({ x: angvel[0], y: angvel[1], z: angvel[2] }, true);
    if (resetRotation) {
      entry.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    }
    entry.touchedCan = false;
    entry.touchedCatcherOrFloor = false;
  }

  public setMarbleLinearVelocity(index: number, vel: Vec3): void {
    const entry = this.marbles[index];
    if (!entry) return;
    entry.body.setLinvel({ x: vel[0], y: vel[1], z: vel[2] }, true);
  }

  public setMarbleLinearDamping(index: number, damping: number): void {
    const entry = this.marbles[index];
    if (!entry) return;
    entry.body.setLinearDamping(damping);
  }

  public applyMarbleVelocityWithRoll(index: number, vel: Vec3): void {
    const entry = this.marbles[index];
    if (!entry) return;
    entry.body.setLinvel({ x: vel[0], y: vel[1], z: vel[2] }, true);
    // 転がり条件 omega = (up × v) / R に合わせた自然な初期角速度
    const invR = 1 / Math.max(this.marbleRadius, 0.05);
    entry.body.setAngvel(
      { x: vel[2] * invR, y: 0, z: -vel[0] * invR },
      true
    );
  }

  public applyMarbleImpulse(index: number, impulse: Vec3): void {
    const entry = this.marbles[index];
    if (!entry) return;
    entry.body.applyImpulse(
      { x: impulse[0], y: impulse[1], z: impulse[2] },
      true
    );
  }

  public clearMarbleContactFlags(index: number): void {
    const entry = this.marbles[index];
    if (!entry) return;
    entry.touchedCan = false;
    entry.touchedCatcherOrFloor = false;
  }

  /**
   * 接地走行中のビー玉へ接線方向の穏やかな物理推進／減速制御を加える。
   * 位置の書き換えは一切行わず、剛体の速度ベクトルのみを滑らかに物理調整する。
   */
  public applyTrackVelocityGuidance(
    index: number,
    tangent: Vec3,
    targetSpeed: number,
    blendRate: number,
    dt: number,
    maxSpeed = targetSpeed * 1.45
  ): void {
    const entry = this.marbles[index];
    if (!entry) return;
    const v = entry.body.linvel();
    const tan = normalize3(tangent);
    const along = v.x * tan[0] + v.y * tan[1] + v.z * tan[2];

    const alpha = 1 - Math.exp(-blendRate * dt);
    const desiredAlong = clamp(
      along + (targetSpeed - along) * alpha,
      -0.4,
      maxSpeed
    );
    const deltaAlong = desiredAlong - along;
    const nx = v.x + tan[0] * deltaAlong;
    const ny = v.y + tan[1] * deltaAlong;
    const nz = v.z + tan[2] * deltaAlong;
    entry.body.setLinvel({ x: nx, y: ny, z: nz }, true);
  }

  /**
   * 固定サブステップで Rapier 物理ワールドを1ティック前進させる。
   */
  public step(dt: number): CollisionImpactEvent[] {
    if (this.disposed) return [];
    const subDt = dt / PHYSICS_SUBSTEPS;
    this.world.timestep = subDt;
    this.stepCollisions = [];

    for (let s = 0; s < PHYSICS_SUBSTEPS; s++) {
      this.simClockSec += subDt;
      this.world.step(this.eventQueue);
      this.processCollisionEvents();
    }

    this.refreshGroundedStates();
    return this.stepCollisions;
  }

  private processCollisionEvents(): void {
    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const m1 = this.colliderMeta.get(h1);
      const m2 = this.colliderMeta.get(h2);
      if (!m1 || !m2) return;

      const isMarble1 = m1.role === 'marble';
      const isMarble2 = m2.role === 'marble';
      if (!isMarble1 && !isMarble2) return;

      this.collisionCount += 1;

      if (isMarble1 && isMarble2) {
        this.marbleCollisionCount += 1;
        const e1 = this.marbles[m1.marbleIndex ?? 0];
        const e2 = this.marbles[m2.marbleIndex ?? 0];
        if (!e1 || !e2) return;
        const v1 = e1.body.linvel();
        const v2 = e2.body.linvel();
        const relSpeed = Math.hypot(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z);
        const p1 = e1.body.translation();
        this.pushImpact('marble', relSpeed, [p1.x, p1.y, p1.z], `mm_${h1}_${h2}`);
        return;
      }

      const marbleMeta = isMarble1 ? m1 : m2;
      const otherMeta = isMarble1 ? m2 : m1;
      const entry = this.marbles[marbleMeta.marbleIndex ?? 0];
      if (!entry) return;

      if (otherMeta.role === 'can') {
        entry.touchedCan = true;
      } else if (otherMeta.role === 'catcher' || otherMeta.role === 'floor') {
        entry.touchedCatcherOrFloor = true;
      }

      const v = entry.body.linvel();
      const p = entry.body.translation();
      const speed = Math.hypot(v.x, v.y, v.z);

      // バンパー衝突時は小気味よい前方寄りマイクロキックを少し足す
      if (otherMeta.role === 'bumper' && speed < 3.2) {
        entry.body.setLinvel(
          { x: v.x * 1.12, y: Math.min(v.y + 0.35, 1.4), z: v.z * 1.12 },
          true
        );
      }

      this.pushImpact(
        otherMeta.surface,
        speed,
        [p.x, p.y, p.z],
        `${marbleMeta.marbleIndex ?? 0}_${otherMeta.role}`
      );
    });
  }

  private pushImpact(
    surface: CollisionSurfaceKind,
    impactSpeed: number,
    pos: MutableVec3,
    dedupKey: string
  ): void {
    const minThreshold =
      surface === 'can' || surface === 'marble' || surface === 'bumper'
        ? 0.25
        : 0.75;
    if (impactSpeed < minThreshold) return;
    const prevTime = this.lastImpactTimeByKey.get(dedupKey) ?? -10;
    if (this.simClockSec - prevTime < 0.045) return;
    this.lastImpactTimeByKey.set(dedupKey, this.simClockSec);
    this.stepCollisions.push({
      surface,
      impactSpeed,
      pos,
    });
  }

  private refreshGroundedStates(): void {
    for (const entry of this.marbles) {
      let grounded = false;
      let surface: SurfaceType = entry.groundSurface;

      this.world.contactPairsWith(entry.collider, (other) => {
        const meta = this.colliderMeta.get(other.handle);
        if (!meta || meta.role === 'marble') return;
        grounded = true;
        if (meta.role === 'can') {
          entry.touchedCan = true;
          surface = 'metal';
        } else if (meta.role === 'catcher' || meta.role === 'floor') {
          entry.touchedCatcherOrFloor = true;
          surface = meta.surface === 'water' ? 'water' : 'paper';
        } else if (
          meta.surface === 'wood' ||
          meta.surface === 'paper' ||
          meta.surface === 'ceramic' ||
          meta.surface === 'metal' ||
          meta.surface === 'soap' ||
          meta.surface === 'water'
        ) {
          surface = meta.surface;
        }
      });

      entry.grounded = grounded;
      entry.groundSurface = grounded ? surface : 'air';
    }
  }

  public getMarbleState(index: number): MarbleBodyState {
    const entry = this.marbles[index] ?? this.marbles[0];
    const t = entry.body.translation();
    const r = entry.body.rotation();
    const lv = entry.body.linvel();
    const av = entry.body.angvel();
    return {
      index: entry.index,
      pos: [t.x, t.y, t.z],
      quat: [r.x, r.y, r.z, r.w],
      linvel: [lv.x, lv.y, lv.z],
      angvel: [av.x, av.y, av.z],
      speed: Math.hypot(lv.x, lv.y, lv.z),
      angularSpeed: Math.hypot(av.x, av.y, av.z),
      grounded: entry.grounded,
      groundSurface: entry.groundSurface,
      touchedCan: entry.touchedCan,
      touchedCatcherOrFloor: entry.touchedCatcherOrFloor,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.colliderMeta.clear();
    this.marbles = [];
    this.bridgeColliders = [];
    this.ferryColliders = [];
    this.wheelColliders = [];
    this.eventQueue.free();
    this.world.free();
  }
}

export function getSegmentSurfaceAt(seg: SegmentDef | undefined): SurfaceType {
  return seg ? seg.surface : 'wood';
}
