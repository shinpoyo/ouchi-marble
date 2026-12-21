import * as THREE from 'three';
import {
  clamp,
  computeSegmentFrame,
  evaluateSegment,
  lerp,
} from '../core/trackMath';
import type { TextureLibrary } from '../graphics/textures';
import type {
  ActiveGimmickInfo,
  BumperDef,
  CourseDef,
  GimmickDef,
  LineSegmentDef,
  ArcXZSegmentDef,
  Vec3,
} from '../types';

export interface GimmickVisualHandle {
  def: GimmickDef;
  emissiveMaterials: THREE.MeshStandardMaterial[];
  ringGroup: THREE.Group;
  outerRing: THREE.Mesh;
  outerRingMat: THREE.MeshBasicMaterial;
  zoneBandGeo: THREE.RingGeometry;
  zoneBandMat: THREE.MeshBasicMaterial;
  zoneOuterRing: THREE.Mesh;
  zoneInnerRing: THREE.Mesh;
  zoneGuideMat: THREE.MeshBasicMaterial;
  flashGroup: THREE.Group;
  flashRing: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  lastPerfectStart: number;
  lastPerfectEnd: number;
  applyAnim(progress: number, timeSec: number): void;
}

export interface BuiltRoom {
  group: THREE.Group;
  goalCanGroup: THREE.Group;
  starMeshes: THREE.Mesh[];
  gimmicks: Map<string, GimmickVisualHandle>;
  updateAmbient(timeSec: number, dt: number): void;
  updateGimmicks(
    animMap: Record<string, number>,
    activeGimmick: ActiveGimmickInfo | null,
    cameraPos: THREE.Vector3,
    timeSec: number
  ): void;
  updateStars(collected: boolean[], timeSec: number, dt: number): void;
  triggerGoalCanWobble(): void;
  dispose(): void;
}

const MARBLE_R = 0.25;
const TRACK_W = 1.2;
const RING_MAX_R = 1.24;
const RING_MIN_R = 0.36;

interface MarbleGlowUserData {
  outerMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshStandardMaterial;
  auraMesh: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
}

export type MarbleColorVariant = 'blue' | 'red' | 'yellow';

const MARBLE_PALETTES: Record<
  MarbleColorVariant,
  { outer: number; outerEmissive: number; core: number; coreEmissive: number }
> = {
  blue: {
    outer: 0x29b6f6,
    outerEmissive: 0x0277bd,
    core: 0x81d4fa,
    coreEmissive: 0x4fc3f7,
  },
  red: {
    outer: 0xff5252,
    outerEmissive: 0xc62828,
    core: 0xff8a80,
    coreEmissive: 0xff5252,
  },
  yellow: {
    outer: 0xffca28,
    outerEmissive: 0xf57f17,
    core: 0xfff59d,
    coreEmissive: 0xffd54f,
  },
};

export function createMarbleMesh(
  radius = MARBLE_R,
  variant: MarbleColorVariant = 'blue'
): THREE.Group {
  const palette = MARBLE_PALETTES[variant];
  const group = new THREE.Group();

  const outerGeo = new THREE.SphereGeometry(radius, 28, 20);
  const outerMat = new THREE.MeshStandardMaterial({
    color: palette.outer,
    transparent: true,
    opacity: 0.84,
    roughness: 0.08,
    metalness: 0.12,
    emissive: palette.outerEmissive,
    emissiveIntensity: 0.12,
  });
  const outer = new THREE.Mesh(outerGeo, outerMat);
  outer.castShadow = true;
  group.add(outer);

  // 内部の白いねじれ羽根2枚（本物の物理回転をはっきり見せる！）
  const vaneMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe1f5fe,
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  const vaneGeo1 = new THREE.BoxGeometry(radius * 1.48, radius * 0.28, radius * 0.06);
  const vane1 = new THREE.Mesh(vaneGeo1, vaneMat);
  vane1.rotation.set(0.35, 0.2, 0.55);
  group.add(vane1);

  const vane2 = new THREE.Mesh(vaneGeo1, vaneMat);
  vane2.rotation.set(-0.4, Math.PI / 2 + 0.2, -0.5);
  group.add(vane2);

  // 中心の淡いガラスコア
  const coreGeo = new THREE.SphereGeometry(radius * 0.32, 12, 10);
  const coreMat = new THREE.MeshStandardMaterial({
    color: palette.core,
    emissive: palette.coreEmissive,
    emissiveIntensity: 0.3,
    roughness: 0.15,
  });
  const core = new THREE.Mesh(coreGeo, coreMat);
  group.add(core);

  // ぴったんこ加速中の金色オーラ球＆回転光輪（明るい陽だまり背景でも映える通常ブレンド）
  const auraGeo = new THREE.SphereGeometry(radius * 1.55, 20, 14);
  const auraMat = new THREE.MeshBasicMaterial({
    color: 0xffb300,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  auraMesh.visible = false;
  group.add(auraMesh);

  const haloGeo = new THREE.TorusGeometry(radius * 1.42, 0.04, 8, 28);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xff8f00,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.visible = false;
  group.add(haloMesh);

  group.userData.marbleGlow = {
    outerMat,
    coreMat,
    auraMesh,
    auraMat,
    haloMesh,
    haloMat,
  } satisfies MarbleGlowUserData;

  return group;
}

export function updateMarbleBoostGlow(
  marbleGroup: THREE.Group,
  intensity: number,
  timeSec: number
): void {
  const data = marbleGroup.userData.marbleGlow as MarbleGlowUserData | undefined;
  if (!data) return;
  const clamped = clamp(intensity, 0, 1);
  if (clamped <= 0.01) {
    data.outerMat.emissive.setHex(0x0277bd);
    data.outerMat.emissiveIntensity = 0.12;
    data.coreMat.emissive.setHex(0x4fc3f7);
    data.coreMat.emissiveIntensity = 0.3;
    data.auraMesh.visible = false;
    data.haloMesh.visible = false;
    return;
  }

  const pulse = 0.85 + Math.sin(timeSec * 16) * 0.15;
  data.outerMat.emissive.setHex(0xffca28);
  data.outerMat.emissiveIntensity = lerp(0.12, 0.52 * pulse, clamped);
  data.coreMat.emissive.setHex(0xfff59d);
  data.coreMat.emissiveIntensity = lerp(0.3, 0.9, clamped);

  data.auraMesh.visible = true;
  data.auraMesh.scale.setScalar(0.96 + Math.sin(timeSec * 14) * 0.12);
  data.auraMat.opacity = 0.34 * clamped * pulse;

  data.haloMesh.visible = true;
  data.haloMesh.rotation.set(timeSec * 5.2, timeSec * 4.1, 0);
  data.haloMesh.scale.setScalar(0.98 + Math.cos(timeSec * 18) * 0.1);
  data.haloMat.opacity = 0.85 * clamped;
}

function updateRingBandRadii(
  geo: THREE.RingGeometry,
  innerR: number,
  outerR: number
): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const half = pos.count / 2;
  const safeInner = Math.max(0.08, Math.min(innerR, outerR - 0.03));
  const safeOuter = Math.max(safeInner + 0.03, outerR);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const len = Math.hypot(x, y);
    if (len < 1e-6) continue;
    const targetR = i < half ? safeInner : safeOuter;
    pos.setXY(i, (x / len) * targetR, (y / len) * targetR);
  }
  pos.needsUpdate = true;
}

function createStarGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const outerR = 0.34;
  const innerR = 0.15;
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 5 + Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

export function buildRoom(course: CourseDef, textures: TextureLibrary): BuiltRoom {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const gimmicks = new Map<string, GimmickVisualHandle>();
  const starMeshes: THREE.Mesh[] = [];
  const starCollectAnim: number[] = course.stars.map(() => 0);

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  let goalWobbleTime = -1;

  // --- ヘルパー: 直線トラック＋ガードレール＋支柱 ---
  const addLineTrack = (
    seg: LineSegmentDef,
    opts: {
      bedColor?: number;
      bedMap?: THREE.Texture;
      roughness?: number;
      metalness?: number;
      railColor?: number;
      crayonRails?: boolean;
      addSupport?: boolean;
      skipBed?: boolean;
      extraHeightOffset?: number;
    }
  ) => {
    const start = new THREE.Vector3(seg.from[0], seg.from[1] - MARBLE_R, seg.from[2]);
    const end = new THREE.Vector3(seg.to[0], seg.to[1] - MARBLE_R, seg.to[2]);
    const delta = new THREE.Vector3().subVectors(end, start);
    const len = delta.length();
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);

    const trackGroup = new THREE.Group();
    trackGroup.position.copy(mid);
    // ローカル +X を進行方向に合わせる
    const dir = delta.clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
    // 上向きをできる限り +Y 側に揃える
    const horiz = new THREE.Vector3(dir.x, 0, dir.z);
    if (horiz.lengthSq() > 1e-4) {
      const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(right, dir).normalize();
      const mat4 = new THREE.Matrix4().makeBasis(dir, up, right);
      trackGroup.quaternion.setFromRotationMatrix(mat4);
    } else {
      trackGroup.quaternion.copy(q);
    }

    if (!opts.skipBed) {
      const thickness = 0.16;
      const bedGeo = trackGeo(new THREE.BoxGeometry(len + 0.12, thickness, TRACK_W));
      const bedMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: opts.bedMap ? 0xffffff : (opts.bedColor ?? 0xfbc02d),
          map: opts.bedMap ?? null,
          roughness: opts.roughness ?? 0.65,
          metalness: opts.metalness ?? 0.05,
        })
      );
      const bed = new THREE.Mesh(bedGeo, bedMat);
      bed.position.y = -thickness / 2 + (opts.extraHeightOffset ?? 0);
      bed.receiveShadow = true;
      bed.castShadow = true;
      trackGroup.add(bed);

      // 左右ガードレール
      const railH = 0.18;
      const railW = 0.09;
      if (opts.crayonRails) {
        const crayonColors = [0xef5350, 0xffca28, 0x66bb6a];
        const pieceLen = len / 3;
        for (const side of [-1, 1]) {
          for (let c = 0; c < 3; c++) {
            const cGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, pieceLen - 0.04, 12));
            cGeo.rotateZ(Math.PI / 2);
            const cMat = trackMat(
              new THREE.MeshStandardMaterial({
                color: crayonColors[(c + (side > 0 ? 1 : 0)) % 3],
                roughness: 0.45,
              })
            );
            const cMesh = new THREE.Mesh(cGeo, cMat);
            cMesh.position.set(
              -len / 2 + pieceLen * (c + 0.5),
              railH / 2 - 0.02,
              side * (TRACK_W / 2 + 0.03)
            );
            cMesh.castShadow = true;
            trackGroup.add(cMesh);
          }
        }
      } else {
        const railGeo = trackGeo(new THREE.BoxGeometry(len + 0.06, railH, railW));
        const railMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: opts.railColor ?? 0xffe082,
            roughness: 0.55,
          })
        );
        for (const side of [-1, 1]) {
          const rail = new THREE.Mesh(railGeo, railMat);
          rail.position.set(0, railH / 2 - 0.02, side * (TRACK_W / 2 + railW / 2 - 0.02));
          rail.castShadow = true;
          rail.receiveShadow = true;
          trackGroup.add(rail);
        }
      }
    }

    group.add(trackGroup);

    // 支柱（宙に浮きすぎない工作感）
    if (opts.addSupport !== false) {
      const pillarMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xe6cfa8, roughness: 0.78 })
      );
      for (const ratio of [0.15, 0.85]) {
        const px = lerp(start.x, end.x, ratio);
        const py = lerp(start.y, end.y, ratio) - 0.14;
        const pz = lerp(start.z, end.z, ratio);
        if (py > 0.25) {
          const pGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.14, py, 10));
          const pillar = new THREE.Mesh(pGeo, pillarMat);
          pillar.position.set(px, py / 2, pz);
          pillar.receiveShadow = true;
          group.add(pillar);
        }
      }
    }
  };

  // --- ヘルパー: 螺旋弧トラック (arcXZ) ---
  const addArcXZTrack = (seg: ArcXZSegmentDef, colorHex: number) => {
    const steps = 20;
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.28,
      })
    );
    const railMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.25,
      })
    );
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      const p0 = evaluateSegment(seg, t0);
      const p1 = evaluateSegment(seg, t1);
      const v0 = new THREE.Vector3(p0[0], p0[1] - MARBLE_R, p0[2]);
      const v1 = new THREE.Vector3(p1[0], p1[1] - MARBLE_R, p1[2]);
      const dir = new THREE.Vector3().subVectors(v1, v0);
      const segLen = dir.length();
      const mid = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
      const dirNorm = dir.clone().normalize();
      const right = new THREE.Vector3().crossVectors(dirNorm, new THREE.Vector3(0, 1, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(right, dirNorm).normalize();

      const piece = new THREE.Group();
      piece.position.copy(mid);
      piece.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dirNorm, up, right));

      const bed = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(segLen + 0.08, 0.14, 1.05)),
        mat
      );
      bed.position.y = -0.07;
      bed.receiveShadow = true;
      bed.castShadow = true;
      piece.add(bed);

      // 外周ガードレール（カップの外側を判定して配置）
      const toCenter = new THREE.Vector3(seg.center[0] - mid.x, 0, seg.center[1] - mid.z);
      const outSign = right.dot(toCenter) > 0 ? -1 : 1;
      const outerRail = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(segLen + 0.08, 0.22, 0.1)),
        railMat
      );
      outerRail.position.set(0, 0.08, outSign * 0.5);
      piece.add(outerRail);

      group.add(piece);
    }
  };

  // --- ヘルパー: 3Dタイミングリング作成（gimmickPerfectZones 完全同期） ---
  const createTimingRing = (gimmick: GimmickDef) => {
    const seg = course.segments[gimmick.segIndex];
    const endP = evaluateSegment(seg, gimmick.triggerEndT);
    const ringGroup = new THREE.Group();
    ringGroup.position.set(endP[0], endP[1] + 0.25, endP[2]);
    ringGroup.visible = false;

    // ぴったんこ帯（ドーナツ面：各ギミックの [perfectStartRatio, perfectEndRatio] に同期）
    const zoneBandGeo = trackGeo(new THREE.RingGeometry(0.45, 0.78, 40, 1));
    const zoneBandMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffd54f,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const zoneBand = new THREE.Mesh(zoneBandGeo, zoneBandMat);
    zoneBand.position.z = -0.01;
    ringGroup.add(zoneBand);

    // ぴったんこ帯の境界ガイド輪（外縁・内縁）
    const guideGeo = trackGeo(new THREE.TorusGeometry(1.0, 0.032, 8, 36));
    const zoneGuideMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfffde7,
        transparent: true,
        opacity: 0.9,
      })
    );
    const zoneOuterRing = new THREE.Mesh(guideGeo, zoneGuideMat);
    const zoneInnerRing = new THREE.Mesh(guideGeo, zoneGuideMat);
    ringGroup.add(zoneOuterRing, zoneInnerRing);

    // 収縮する主タイミングリング
    const outerGeo = trackGeo(new THREE.TorusGeometry(1.0, 0.072, 10, 36));
    const outerRingMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfff176,
        transparent: true,
        opacity: 0.96,
      })
    );
    const outerRing = new THREE.Mesh(outerGeo, outerRingMat);
    outerRing.position.z = 0.02;
    ringGroup.add(outerRing);

    // ぴったんこ帯突入時の金色閃光ハロー＆星形フラッシュ（明るい空・壁背景でも鮮明に映える金色）
    const flashGroup = new THREE.Group();
    flashGroup.visible = false;
    flashGroup.position.z = 0.03;

    const flashMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffab00,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const flashRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.0, 0.06, 8, 36)),
      flashMat
    );
    flashGroup.add(flashRing);

    const sparkGeo = trackGeo(new THREE.PlaneGeometry(0.14, 2.2));
    for (let i = 0; i < 4; i++) {
      const ray = new THREE.Mesh(sparkGeo, flashMat);
      ray.rotation.z = (i * Math.PI) / 4;
      flashGroup.add(ray);
    }
    ringGroup.add(flashGroup);

    group.add(ringGroup);
    return {
      ringGroup,
      outerRing,
      outerRingMat,
      zoneBandGeo,
      zoneBandMat,
      zoneOuterRing,
      zoneInnerRing,
      zoneGuideMat,
      flashGroup,
      flashRing,
      flashMat,
      lastPerfectStart: -1,
      lastPerfectEnd: -1,
    };
  };

  // --- ヘルパー: ゴール空き缶＋旗 ---
  const buildGoalCan = (
    pos: Vec3,
    labelTex: THREE.Texture,
    withFloatRing: boolean
  ): THREE.Group => {
    const canGroup = new THREE.Group();
    canGroup.position.set(pos[0], 0, pos[2]);

    const bodyGeo = trackGeo(new THREE.CylinderGeometry(1.05, 1.05, 1.7, 32, 1, true));
    const bodyMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: labelTex,
        roughness: 0.28,
        metalness: 0.35,
        side: THREE.DoubleSide,
      })
    );
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.85;
    body.castShadow = true;
    body.receiveShadow = true;
    canGroup.add(body);

    const metalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcfd8dc,
        roughness: 0.22,
        metalness: 0.78,
      })
    );
    const bottom = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.04, 1.04, 0.1, 32)), metalMat);
    bottom.position.y = 0.05;
    canGroup.add(bottom);

    const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.05, 0.06, 12, 32)), metalMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 1.7;
    canGroup.add(rim);

    // 旗ポールと「ゴール！」旗
    const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 8)), metalMat);
    pole.position.set(0, 2.55, -0.95);
    canGroup.add(pole);

    const flagMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.goalFlag,
        roughness: 0.5,
        side: THREE.DoubleSide,
      })
    );
    const flag = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.5, 0.75)), flagMat);
    flag.position.set(0.75, 3.25, -0.95);
    canGroup.add(flag);

    if (withFloatRing) {
      const floatMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffca28, roughness: 0.25 })
      );
      const floatRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(1.45, 0.32, 14, 32)),
        floatMat
      );
      floatRing.rotation.x = Math.PI / 2;
      floatRing.position.y = 0.32;
      floatRing.castShadow = true;
      canGroup.add(floatRing);
    }

    group.add(canGroup);
    return canGroup;
  };

  // --- 環境アニメコールバック配列 ---
  const ambientUpdaters: Array<(timeSec: number, dt: number) => void> = [];

  // =========================================================================
  // コース別 3D 造形（仕様書 5.3 / 5.4 / 5.5 準拠・+Z側完全開放）
  // =========================================================================
  let goalCanGroup: THREE.Group;

  if (course.id === 'desk') {
    // 机天板
    const deskTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(28, 0.8, 16)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.wood, roughness: 0.72 }))
    );
    deskTop.position.set(0, -0.4, -1.0);
    deskTop.receiveShadow = true;
    group.add(deskTop);

    // 背景壁 (Z = -4.5)
    const wall = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(34, 16)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xfff6e5, roughness: 0.92 }))
    );
    wall.position.set(0, 7.2, -4.5);
    wall.receiveShadow = true;
    group.add(wall);

    // 窓枠 + 青空 + 陽だまりビーム (Z = -4.4)
    const sky = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(9.0, 6.6)),
      trackMat(new THREE.MeshBasicMaterial({ color: 0xbce3ff }))
    );
    sky.position.set(-0.5, 5.5, -4.42);
    group.add(sky);

    const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }));
    const frameBars: Array<[number, number, number, number]> = [
      [-0.5, 8.8, 9.4, 0.3],
      [-0.5, 2.2, 9.4, 0.3],
      [-5.0, 5.5, 0.3, 6.8],
      [4.0, 5.5, 0.3, 6.8],
      [-0.5, 5.5, 9.0, 0.18],
      [-0.5, 5.5, 0.18, 6.6],
    ];
    for (const [fx, fy, fw, fh] of frameBars) {
      const bar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(fw, fh, 0.18)), frameMat);
      bar.position.set(fx, fy, -4.35);
      group.add(bar);
    }

    // 斜め差し込み光ビーム
    const sunBeam = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(8.5, 9.0)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfff9c4,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      )
    );
    sunBeam.position.set(0.5, 4.2, -3.2);
    sunBeam.rotation.set(0.22, 0, -0.35);
    group.add(sunBeam);

    // 左奥の積んだ教科書3冊 (Z = -3.4 <= -3.3)
    const bookColors = [0x5c6bc0, 0x66bb6a, 0xffa726];
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(3.2 - i * 0.15, 2.0, 2.1)),
        trackMat(new THREE.MeshStandardMaterial({ color: bookColors[i], roughness: 0.78 }))
      );
      b.position.set(-9.8, 1.0 + i * 2.02, -3.4);
      b.rotation.y = (i - 1) * 0.08;
      b.receiveShadow = true;
      group.add(b);
    }

    // 右奥のペン立て (Z = -3.5)
    const penStand = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.95, 0.85, 2.8, 20)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x80cbc4, roughness: 0.45 }))
    );
    penStand.position.set(9.2, 1.4, -3.5);
    group.add(penStand);
    // ペン立ての中の色鉛筆飾り
    for (const [ox, col, rot] of [
      [-0.3, 0xff7043, 0.15],
      [0.25, 0xffca28, -0.18],
      [0.0, 0x42a5f5, 0.05],
    ] as const) {
      const pen = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 2.6, 6)),
        trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 }))
      );
      pen.position.set(9.2 + ox, 3.0, -3.5);
      pen.rotation.z = rot;
      group.add(pen);
    }

    // トラック構築
    addLineTrack(course.segments[0] as LineSegmentDef, {
      bedMap: textures.ruler,
      roughness: 0.7,
      railColor: 0xf9a825,
    });
    addLineTrack(course.segments[1] as LineSegmentDef, {
      bedMap: textures.notebook,
      roughness: 0.9,
      railColor: 0x90caf9,
    });
    addArcXZTrack(course.segments[3] as ArcXZSegmentDef, 0xffcdd2);
    addLineTrack(course.segments[4] as LineSegmentDef, {
      bedMap: textures.ruler,
      roughness: 0.7,
      railColor: 0xf57f17,
    });
    addLineTrack(course.segments[6] as LineSegmentDef, {
      bedColor: 0xd8a46f,
      bedMap: textures.wood,
      roughness: 0.72,
      crayonRails: true,
    });

    // 緑の六角えんぴつアーチ5本（Seg 1の上、めせん視点で頭上にズラッと並ぶ！）
    const pencilBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x43a047, roughness: 0.52 })
    );
    const pencilWoodMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf5d08a, roughness: 0.7 })
    );
    const pencilLeadMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.4 })
    );
    const pencilXs = [-2.4, -1.4, -0.4, 0.6, 1.4];
    for (const px of pencilXs) {
      const t = (px - -3.2) / (1.8 - -3.2);
      const trackY = lerp(4.6, 3.9, t) - MARBLE_R;
      const colH = 2.15;
      for (const side of [-1, 1]) {
        const col = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.19, 0.19, colH, 6)),
          pencilBodyMat
        );
        // うしろ視点トンネル通過時の遮蔽を避けつつ、めせん視点の迫力を保つ門幅
        col.position.set(px, trackY + colH / 2 - 0.1, -1.6 + side * 0.86);
        col.castShadow = true;
        group.add(col);
      }
      // 横梁の六角えんぴつ
      const beam = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 2.1, 6)),
        pencilBodyMat
      );
      beam.rotation.x = Math.PI / 2;
      beam.position.set(px, trackY + 1.95, -1.6);
      beam.castShadow = true;
      group.add(beam);

      // 削り先＋芯（-Z奥側に尖らせる）
      const tip = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.22, 0.48, 6)),
        pencilWoodMat
      );
      tip.rotation.x = -Math.PI / 2;
      tip.position.set(px, trackY + 1.95, -2.89);
      group.add(tip);

      const lead = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.08, 0.18, 6)),
        pencilLeadMat
      );
      lead.rotation.x = -Math.PI / 2;
      lead.position.set(px, trackY + 1.95, -3.17);
      group.add(lead);
    }

    // 赤い水玉マグカップ（中心 [6.0, 0, 0.25], 半径 1.55, 高 4.2）
    const mugBody = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.55, 1.48, 4.2, 32)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.mugRedDots, roughness: 0.24 }))
    );
    mugBody.position.set(6.0, 2.1, 0.25);
    mugBody.castShadow = true;
    mugBody.receiveShadow = true;
    group.add(mugBody);
    // マグカップ内側コーヒー面
    const coffee = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.38, 1.38, 0.08, 28)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x5d4037, roughness: 0.15 }))
    );
    coffee.position.set(6.0, 4.18, 0.25);
    group.add(coffee);
    // マグ取っ手（-Z背面に配置して視界妨害ゼロ）
    const mugHandle = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.72, 0.16, 12, 24, Math.PI)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xe55b5b, roughness: 0.24 }))
    );
    mugHandle.position.set(6.0, 2.4, -1.25);
    mugHandle.rotation.y = Math.PI / 2;
    mugHandle.rotation.z = Math.PI / 2;
    group.add(mugHandle);

    // G2 飛び越える横倒し赤えんぴつ障害 (X = -2.6, Y = 1.6, Z = 2.1)
    const redPencil = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 2.0, 6)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.5 }))
    );
    redPencil.rotation.x = Math.PI / 2;
    redPencil.position.set(-2.6, 1.55, 2.1);
    redPencil.castShadow = true;
    group.add(redPencil);

    // --- ギミック1: desk_g1 ばねじょうぎ + ピンクけしごむクッション ---
    {
      const g = course.gimmicks[0];
      const pivot = new THREE.Group();
      pivot.position.set(1.1, 3.65, -1.6);
      const springMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffb74d, roughness: 0.42 })
      );
      const blade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 0.14, 1.1)), springMat);
      blade.position.x = 0.65;
      blade.castShadow = true;
      pivot.add(blade);
      pivot.rotation.z = -0.21; // -12°
      group.add(pivot);

      // 受皿: ピンクけしごむクッション
      const catcher = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.6, 0.45, 1.2)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xf8bbd0, roughness: 0.8 }))
      );
      catcher.position.set(g.missTarget[0], g.missTarget[1] - 0.45, g.missTarget[2]);
      catcher.receiveShadow = true;
      group.add(catcher);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [springMat],
        ...ring,
        applyAnim(p) {
          if (p <= 0) {
            pivot.rotation.z = -0.21;
          } else if (p < 0.45) {
            pivot.rotation.z = lerp(-0.21, 0.49, p / 0.45);
          } else {
            pivot.rotation.z = lerp(0.49, 0.0, (p - 0.45) / 0.55);
          }
        },
      });
    }

    // --- ギミック2: desk_g2 けしごむフリッパー + ふせんクッション ---
    {
      const g = course.gimmicks[1];
      const eraserGroup = new THREE.Group();
      eraserGroup.position.set(-0.9, 1.1, 2.1);
      const eraserMat = trackMat(
        new THREE.MeshStandardMaterial({ map: textures.eraserSleeve, roughness: 0.6 })
      );
      const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 0.52, 1.05)), eraserMat);
      body.position.y = 0.26;
      body.castShadow = true;
      eraserGroup.add(body);
      group.add(eraserGroup);

      // 受皿: ふせんクッション
      const catcher = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.5, 0.3, 1.3)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xfff59d, roughness: 0.85 }))
      );
      catcher.position.set(g.missTarget[0], g.missTarget[1] - 0.35, g.missTarget[2]);
      catcher.receiveShadow = true;
      group.add(catcher);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [eraserMat],
        ...ring,
        applyAnim(p) {
          if (p <= 0) {
            eraserGroup.scale.set(1, 1, 1);
          } else if (p < 0.25) {
            eraserGroup.scale.set(1.12, lerp(1, 0.7, p / 0.25), 1.12);
          } else if (p < 0.65) {
            eraserGroup.scale.set(0.92, lerp(0.7, 1.35, (p - 0.25) / 0.4), 0.92);
          } else {
            eraserGroup.scale.set(1, lerp(1.35, 1.0, (p - 0.65) / 0.35), 1);
          }
        },
      });
    }

    // --- ギミック3: desk_g3 さんかくじょうぎ ばね + ミニノート座布団 ---
    {
      const g = course.gimmicks[2];
      const pivot = new THREE.Group();
      pivot.position.set(-7.1, 0.65, 2.1);
      const triShape = new THREE.Shape();
      triShape.moveTo(0, 0);
      triShape.lineTo(-1.35, 0);
      triShape.lineTo(-1.35, 0.72);
      triShape.closePath();
      const triGeo = trackGeo(
        new THREE.ExtrudeGeometry(triShape, { depth: 1.0, bevelEnabled: false })
      );
      triGeo.translate(0, 0, -0.5);
      const triMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x81d4fa,
          transparent: true,
          opacity: 0.82,
          roughness: 0.2,
        })
      );
      const triMesh = new THREE.Mesh(triGeo, triMat);
      triMesh.castShadow = true;
      pivot.add(triMesh);
      group.add(pivot);

      const catcher = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.4, 0.24, 1.3)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xc5e1a5, roughness: 0.85 }))
      );
      catcher.position.set(g.missTarget[0], g.missTarget[1] - 0.28, g.missTarget[2]);
      group.add(catcher);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [triMat],
        ...ring,
        applyAnim(p) {
          if (p <= 0) {
            pivot.rotation.z = 0;
          } else if (p < 0.45) {
            pivot.rotation.z = lerp(0, -0.56, p / 0.45);
          } else {
            pivot.rotation.z = lerp(-0.56, 0, (p - 0.45) / 0.55);
          }
        },
      });
    }

    goalCanGroup = buildGoalCan(course.goalCanPos, textures.canDesk, false);
  } else if (course.id === 'breakfast') {
    // ギンガムチェック食卓天板
    const tableTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(28, 0.8, 16)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.gingham, roughness: 0.86 }))
    );
    tableTop.position.set(0, -0.4, -1.0);
    tableTop.receiveShadow = true;
    group.add(tableTop);

    // キッチン壁 + 棚板 + ジャム瓶2本 (Z <= -4.0)
    const wall = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(34, 16)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xfffde7, roughness: 0.9 }))
    );
    wall.position.set(0, 7.2, -4.5);
    group.add(wall);

    const shelf = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(12, 0.25, 0.9)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xd7a86e, roughness: 0.72 }))
    );
    shelf.position.set(-1.0, 5.5, -4.1);
    group.add(shelf);

    for (const [jx, col] of [
      [-2.8, 0xef5350],
      [-0.8, 0xffb300],
    ] as const) {
      const jar = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.45, 0.45, 1.05, 18)),
        trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.2 }))
      );
      jar.position.set(jx, 6.15, -4.1);
      group.add(jar);
      const lid = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.48, 0.48, 0.18, 18)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }))
      );
      lid.position.set(jx, 6.72, -4.1);
      group.add(lid);
    }

    // 左奥の牛乳パック (Z = -3.4)
    const milk = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.0, 5.2, 2.0)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }))
    );
    milk.position.set(-9.8, 2.6, -3.4);
    group.add(milk);
    const milkBand = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.04, 1.5, 2.04)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x42a5f5, roughness: 0.5 }))
    );
    milkBand.position.set(-9.8, 3.3, -3.4);
    group.add(milkBand);

    // 中央奥の果物バスケット (Z = -3.5)
    const basket = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.7, 1.2, 1.2, 20)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xc89355, roughness: 0.85 }))
    );
    basket.position.set(-1.2, 0.6, -3.5);
    group.add(basket);
    for (const [fx, fy, fz, fc] of [
      [-1.7, 1.4, -3.4, 0xff9800],
      [-0.7, 1.45, -3.5, 0xe53935],
      [-1.2, 1.75, -3.6, 0xffb300],
    ] as const) {
      const fruit = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.55, 16, 14)),
        trackMat(new THREE.MeshStandardMaterial({ color: fc, roughness: 0.35 }))
      );
      fruit.position.set(fx, fy, fz);
      group.add(fruit);
    }

    // トラック構築
    addLineTrack(course.segments[0] as LineSegmentDef, {
      bedColor: 0xfafafa,
      roughness: 0.24,
      railColor: 0xffd54f,
    });
    // Seg 1 はバターナイフはねばし（ギミック1が橋本体になる）
    addLineTrack(course.segments[2] as LineSegmentDef, {
      bedMap: textures.wood,
      roughness: 0.72,
      railColor: 0xbc8a52,
    });
    addArcXZTrack(course.segments[4] as ArcXZSegmentDef, 0xfff8e1);
    addLineTrack(course.segments[5] as LineSegmentDef, {
      bedColor: 0xfafafa,
      roughness: 0.24,
      railColor: 0xe0e0e0,
    });

    // 角砂糖6個（Seg 5の左右ガイド）
    const sugarMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 })
    );
    const seg5 = course.segments[5] as LineSegmentDef;
    for (let i = 0; i < 3; i++) {
      const t = 0.2 + i * 0.28;
      const p = evaluateSegment(seg5, t);
      for (const side of [-1, 1]) {
        const cube = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.32, 0.32)), sugarMat);
        cube.position.set(p[0] - side * 0.22, p[1] - 0.05, p[2] + side * 0.68);
        cube.castShadow = true;
        group.add(cube);
      }
    }

    // 巨大パステルイエローマグカップ (中心 [4.0, 0, -1.5], 半径 1.90, 高 4.6)
    const mug = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.9, 1.82, 4.6, 32)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.mugYellowStripe, roughness: 0.24 }))
    );
    mug.position.set(4.0, 2.3, -1.5);
    mug.castShadow = true;
    mug.receiveShadow = true;
    group.add(mug);
    const cocoa = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.72, 1.72, 0.08, 28)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x6d4c41, roughness: 0.18 }))
    );
    cocoa.position.set(4.0, 4.58, -1.5);
    group.add(cocoa);
    const handle = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.85, 0.18, 12, 24, Math.PI)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xffd54f, roughness: 0.24 }))
    );
    handle.position.set(4.0, 2.5, -3.35);
    handle.rotation.y = Math.PI / 2;
    handle.rotation.z = Math.PI / 2;
    group.add(handle);

    // マグカップ上部の白い湯気
    const steamSpheres: THREE.Mesh[] = [];
    const steamMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.55,
        roughness: 0.9,
      })
    );
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.32, 10, 8)), steamMat);
      s.position.set(4.0 + Math.cos(i) * 0.6, 5.0 + i * 0.45, -1.5 + Math.sin(i) * 0.5);
      group.add(s);
      steamSpheres.push(s);
    }
    ambientUpdaters.push((timeSec) => {
      steamSpheres.forEach((s, i) => {
        const cyc = (timeSec * 0.45 + i / 6) % 1;
        s.position.y = 4.8 + cyc * 2.4;
        s.position.x = 4.0 + Math.sin(timeSec * 1.6 + i) * 0.45;
        s.scale.setScalar(0.5 + cyc * 0.8);
      });
    });

    // --- ギミック1: bf_g1 バターナイフはねばし ---
    {
      const g = course.gimmicks[0];
      const seg1 = course.segments[1] as LineSegmentDef;
      const pivot = new THREE.Group();
      pivot.position.set(seg1.from[0], seg1.from[1] - MARBLE_R, seg1.from[2]);
      const bladeMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xcfd8dc,
          roughness: 0.22,
          metalness: 0.78,
        })
      );
      const handleMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x8d6e63, roughness: 0.68 })
      );
      const dx = seg1.to[0] - seg1.from[0];
      const dy = seg1.to[1] - seg1.from[1];
      const knifeLen = Math.hypot(dx, dy);
      const baseSlope = Math.atan2(dy, dx);

      const knifeGroup = new THREE.Group();
      const blade = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(knifeLen * 0.78, 0.14, 1.18)),
        bladeMat
      );
      blade.position.set(knifeLen * 0.61, -0.07, 0);
      blade.castShadow = true;
      knifeGroup.add(blade);

      const handleMesh = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(knifeLen * 0.28, 0.22, 0.9)),
        handleMat
      );
      handleMesh.position.set(knifeLen * 0.11, -0.07, 0);
      handleMesh.castShadow = true;
      knifeGroup.add(handleMesh);

      pivot.add(knifeGroup);
      pivot.rotation.z = baseSlope + 0.59; // +34° 跳ね上がり待機
      group.add(pivot);

      // 受皿: 黄色バター塊
      const butter = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.5, 0.6, 1.2)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xfff176, roughness: 0.45 }))
      );
      butter.position.set(g.missTarget[0], g.missTarget[1] - 0.5, g.missTarget[2]);
      group.add(butter);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [bladeMat],
        ...ring,
        applyAnim(p) {
          const eased = clamp(p, 0, 1);
          pivot.rotation.z = lerp(baseSlope + 0.59, baseSlope, eased);
        },
      });
    }

    // --- ギミック2: bf_g2 しょくパントランポリン（ミント色トースター） ---
    {
      const g = course.gimmicks[1];
      const toasterGroup = new THREE.Group();
      toasterGroup.position.set(0.55, 1.45, -1.2);
      const toasterMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x80cbc4, roughness: 0.28, metalness: 0.2 })
      );
      const toasterBody = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.9, 1.55, 1.45)),
        toasterMat
      );
      toasterBody.castShadow = true;
      toasterGroup.add(toasterBody);

      const slot = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.45, 0.1, 0.55)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.9 }))
      );
      slot.position.y = 0.78;
      toasterGroup.add(slot);

      // 焼き色付き食パン
      const toastGroup = new THREE.Group();
      const crustMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xb87333, roughness: 0.85 })
      );
      const crumbMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xf5d08a, roughness: 0.88 })
      );
      const toastCrust = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.35, 1.05, 0.36)),
        crustMat
      );
      const toastCrumb = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.18, 0.9, 0.4)),
        crumbMat
      );
      toastGroup.add(toastCrust, toastCrumb);
      toastGroup.position.set(0, 0.45, 0);
      toasterGroup.add(toastGroup);
      group.add(toasterGroup);

      // 受皿: ピンク布ナプキン
      const napkin = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.7, 0.22, 1.5)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xffcdd2, roughness: 0.9 }))
      );
      napkin.position.set(g.missTarget[0], g.missTarget[1] - 0.32, g.missTarget[2]);
      group.add(napkin);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [toasterMat, crumbMat],
        ...ring,
        applyAnim(p) {
          const lift = Math.sin(clamp(p, 0, 1) * Math.PI) * 1.15;
          toastGroup.position.y = 0.45 + lift;
        },
      });
    }

    // --- ギミック3: bf_g3 スプーン・カタパルト ---
    {
      const g = course.gimmicks[2];
      const pivot = new THREE.Group();
      pivot.position.set(8.2, 0.78, 0.6);
      const spoonMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xb0bec5,
          roughness: 0.22,
          metalness: 0.78,
        })
      );
      const handle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 0.14, 0.32)), spoonMat);
      handle.position.set(-0.2, 0, 0);
      const bowl = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.56, 18, 12)), spoonMat);
      bowl.scale.set(1.25, 0.38, 1.0);
      bowl.position.set(0.62, 0.02, 0);
      pivot.add(handle, bowl);
      group.add(pivot);

      // 受皿: ロールパン布団
      const roll = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.75, 16, 12)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xf5cba7, roughness: 0.78 }))
      );
      roll.scale.set(1.3, 0.55, 1.0);
      roll.position.set(g.missTarget[0], g.missTarget[1] - 0.25, g.missTarget[2]);
      group.add(roll);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [spoonMat],
        ...ring,
        applyAnim(p) {
          if (p <= 0) pivot.rotation.z = 0;
          else if (p < 0.45) pivot.rotation.z = lerp(0, 0.61, p / 0.45);
          else pivot.rotation.z = lerp(0.61, 0, (p - 0.45) / 0.55);
        },
      });
    }

    goalCanGroup = buildGoalCan(course.goalCanPos, textures.canBreakfast, false);
  } else {
    // =========================================================================
    // コース3: bath（おふろば）
    // =========================================================================
    // 浴槽底白タイル
    const tubBottom = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(28, 0.4, 16)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xf5fbff, roughness: 0.35 }))
    );
    tubBottom.position.set(0, -0.8, -1.0);
    tubBottom.receiveShadow = true;
    group.add(tubBottom);

    // 半透明アクア水面
    const waterMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4fc3f7,
        transparent: true,
        opacity: 0.78,
        roughness: 0.14,
        metalness: 0.08,
      })
    );
    const waterSurface = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(28, 16)), waterMat);
    waterSurface.rotation.x = -Math.PI / 2;
    waterSurface.position.set(0, 0.0, -1.0);
    waterSurface.receiveShadow = true;
    group.add(waterSurface);

    ambientUpdaters.push((timeSec) => {
      waterSurface.position.y = Math.sin((timeSec / 3.0) * Math.PI * 2) * 0.04;
    });

    // 水色タイル背景壁 (Z = -4.5)
    const wall = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(34, 16)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.bathTile, roughness: 0.32 }))
    );
    wall.position.set(0, 7.2, -4.5);
    group.add(wall);

    // 左奥の石けんラック棚 (Z = -3.3)
    const rack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(3.2, 0.22, 1.1)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }))
    );
    rack.position.set(-9.6, 5.8, -3.3);
    group.add(rack);
    const decoSoap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.2, 0.45, 0.75)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xf8bbd0, roughness: 0.2 }))
    );
    decoSoap.position.set(-9.6, 6.15, -3.3);
    group.add(decoSoap);

    // 中央奥の黄色風呂おけ飾り (Z = -3.5)
    const bucket = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.15, 0.95, 1.2, 24)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xffee58, roughness: 0.32 }))
    );
    bucket.position.set(-2.0, 0.6, -3.5);
    group.add(bucket);

    // 右奥の壁掛けシャワーヘッド (Z = -3.2) + キラキラ水滴
    const showerMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xeceff1, roughness: 0.2, metalness: 0.75 })
    );
    const showerArm = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.12, 0.12, 1.8, 12)),
      showerMat
    );
    showerArm.rotation.x = Math.PI / 2;
    showerArm.position.set(4.8, 7.2, -3.7);
    group.add(showerArm);
    const showerHead = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.55, 0.28, 0.55, 18)),
      showerMat
    );
    showerHead.rotation.x = 0.5;
    showerHead.position.set(4.8, 7.05, -2.9);
    group.add(showerHead);

    // シャワー水滴パーティクル（水車背面へ降り注ぐ）
    const drops: THREE.Mesh[] = [];
    const dropMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xe1f5fe, transparent: true, opacity: 0.85 })
    );
    for (let i = 0; i < 12; i++) {
      const d = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.08, 6, 6)), dropMat);
      group.add(d);
      drops.push(d);
    }
    ambientUpdaters.push((timeSec) => {
      drops.forEach((d, i) => {
        const cyc = (timeSec * 1.45 + i / 12) % 1;
        d.position.set(
          4.8 + Math.sin(i * 2.1) * 0.45,
          lerp(6.8, 2.8, cyc),
          lerp(-2.7, -0.45, cyc)
        );
      });
    });

    // トラック構築
    addLineTrack(course.segments[0] as LineSegmentDef, {
      bedColor: 0xf8bbd0,
      roughness: 0.18,
      railColor: 0xffffff,
    });
    addLineTrack(course.segments[2] as LineSegmentDef, {
      bedColor: 0xf8bbd0,
      roughness: 0.18,
      railColor: 0xe0f7fa,
    });
    addLineTrack(course.segments[4] as LineSegmentDef, {
      bedColor: 0xe1f5fe,
      roughness: 0.24,
      railColor: 0x81d4fa,
    });
    addLineTrack(course.segments[6] as LineSegmentDef, {
      bedColor: 0x80cbc4,
      roughness: 0.2,
      railColor: 0xe0f2f1,
    });

    // シャンプーボトル装飾（Seg 6 始点脇にポンプヘッド）
    const pumpNeck = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.7, 14)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 }))
    );
    pumpNeck.position.set(5.3, 4.9, -0.25);
    group.add(pumpNeck);
    const pumpNozzle = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.85, 0.18, 0.25)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 }))
    );
    pumpNozzle.position.set(5.6, 5.25, -0.25);
    group.add(pumpNozzle);

    // --- ギミック1: bath_g1 あわあわせっけん台 + 黄色スポンジ ---
    {
      const g = course.gimmicks[0];
      const bubblePad = new THREE.Group();
      bubblePad.position.set(-5.7, 3.48, -0.42);
      const foamMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22 })
      );
      for (const [bx, by, bz, br] of [
        [0, 0, 0, 0.42],
        [-0.3, -0.05, 0.25, 0.28],
        [0.32, -0.04, -0.22, 0.3],
        [0.15, 0.06, 0.3, 0.24],
      ] as const) {
        const s = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(br, 12, 10)), foamMat);
        s.position.set(bx, by, bz);
        bubblePad.add(s);
      }
      group.add(bubblePad);

      // 黄色スポンジ受皿
      const sponge = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.6, 0.5, 1.3)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xfff176, roughness: 0.92 }))
      );
      sponge.position.set(g.missTarget[0], g.missTarget[1] - 0.38, g.missTarget[2]);
      group.add(sponge);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [foamMat],
        ...ring,
        applyAnim(p) {
          const s = 1 + Math.sin(clamp(p, 0, 1) * Math.PI) * 0.4;
          bubblePad.scale.setScalar(s);
        },
      });
    }

    // --- ギミック2: bath_g2 黄色アヒルボート ---
    {
      const g = course.gimmicks[1];
      const duckGroup = new THREE.Group();
      duckGroup.position.set(-1.0, 0.42, 0.6);

      const duckMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffd54f, roughness: 0.24 })
      );
      const beakMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xff7043, roughness: 0.3 })
      );
      const eyeMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.2 })
      );

      // 胴体（ビー玉を乗せる平らな背中）
      const body = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.68, 20, 14)), duckMat);
      body.scale.set(1.45, 0.65, 1.05);
      body.castShadow = true;
      duckGroup.add(body);

      // 頭（前方 +X 寄り）
      const headGroup = new THREE.Group();
      headGroup.position.set(0.75, 0.52, 0);
      const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.38, 16, 14)), duckMat);
      headGroup.add(head);
      const beak = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.18, 0.38, 12)), beakMat);
      beak.rotation.z = -Math.PI / 2;
      beak.position.set(0.42, -0.04, 0);
      headGroup.add(beak);
      for (const ez of [-0.2, 0.2]) {
        const eye = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.06, 8, 8)), eyeMat);
        eye.position.set(0.25, 0.12, ez);
        headGroup.add(eye);
      }
      duckGroup.add(headGroup);

      // 左右の翼
      for (const wz of [-0.68, 0.68]) {
        const wing = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.32, 12, 10)), duckMat);
        wing.scale.set(1.3, 0.55, 0.4);
        wing.position.set(-0.05, 0.08, wz);
        duckGroup.add(wing);
      }

      group.add(duckGroup);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [duckMat],
        ...ring,
        applyAnim(p, timeSec) {
          const t = clamp(p, 0, 1);
          const x = lerp(-1.0, 2.8, t);
          const bob =
            t > 0 && t < 1
              ? Math.sin(t * Math.PI * 6) * 0.1
              : Math.sin(timeSec * 2.5) * 0.04;
          duckGroup.position.set(x, 0.42 + bob, 0.6);
          headGroup.rotation.y = Math.sin(timeSec * 5.0) * 0.22;
        },
      });
    }

    // --- ギミック3: bath_g3 シャワーすいしゃ（6枚羽根トイ水車） ---
    {
      const g = course.gimmicks[2];
      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(4.8, 2.75, 0.6);

      const hubMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffca28, roughness: 0.25 })
      );
      const bladeMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x26c6da, roughness: 0.24 })
      );

      // ハブと背面支柱（めせん視界中央を覆わないようリムと同じ背面側へ配置）
      const hub = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.3, 0.3, 0.48, 20)),
        hubMat
      );
      hub.rotation.x = Math.PI / 2;
      hub.position.z = -0.42;
      wheelGroup.add(hub);

      const rim = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(1.9, 0.1, 10, 36)),
        bladeMat
      );
      rim.position.z = -0.45;
      wheelGroup.add(rim);

      // 6枚羽根＋バケット（下端 -90° に1枚目がちょうど来る角度配置）
      for (let i = 0; i < 6; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / 6;
        const spokeGroup = new THREE.Group();
        spokeGroup.rotation.z = angle;

        const arm = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(1.85, 0.14, 0.2)),
          bladeMat
        );
        arm.position.set(0.95, 0, -0.42);
        spokeGroup.add(arm);

        const bucketMesh = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.42, 0.16, 1.05)),
          hubMat
        );
        bucketMesh.position.set(1.9, -0.05, 0);
        bucketMesh.castShadow = true;
        spokeGroup.add(bucketMesh);

        wheelGroup.add(spokeGroup);
      }

      group.add(wheelGroup);

      // 泡バスマット受皿
      const matMesh = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.6, 0.2, 1.4)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xe0f7fa, roughness: 0.85 }))
      );
      matMesh.position.set(g.missTarget[0], g.missTarget[1] - 0.16, g.missTarget[2]);
      group.add(matMesh);

      const ring = createTimingRing(g);
      gimmicks.set(g.id, {
        def: g,
        emissiveMaterials: [bladeMat, hubMat],
        ...ring,
        applyAnim(p) {
          // Seg 5: deg -90 -> -270 (時計回り 180°) と完全同期
          wheelGroup.rotation.z = -clamp(p, 0, 1) * Math.PI;
        },
      });
    }

    goalCanGroup = buildGoalCan(course.goalCanPos, textures.canBath, true);
  }

  // --- 物理バンパー3D造形（physicsWorld.ts のバンパーコライダーと座標完全一致） ---
  const addBumperVisual = (bumper: BumperDef) => {
    const seg = course.segments[bumper.segIndex];
    if (!seg) return;
    const frame = computeSegmentFrame(seg, bumper.segT);
    const bx =
      frame.pos[0] +
      frame.right[0] * bumper.lateralOffset +
      frame.up[0] * (-MARBLE_R);
    const by =
      frame.pos[1] +
      frame.right[1] * bumper.lateralOffset +
      frame.up[1] * (-MARBLE_R);
    const bz =
      frame.pos[2] +
      frame.right[2] * bumper.lateralOffset +
      frame.up[2] * (-MARBLE_R);

    const bGroup = new THREE.Group();
    bGroup.position.set(bx, by, bz);

    if (bumper.style === 'sugar_cube') {
      const side = bumper.radius * 1.9;
      const cube = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(side, bumper.height, side)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.82,
            emissive: 0xfff8e1,
            emissiveIntensity: 0.08,
          })
        )
      );
      cube.position.y = bumper.height * 0.5;
      cube.rotation.y = 0.35;
      cube.castShadow = true;
      cube.receiveShadow = true;
      bGroup.add(cube);
    } else if (bumper.style === 'foam_bubble') {
      const foamMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.86,
          roughness: 0.14,
          emissive: 0xe1f5fe,
          emissiveIntensity: 0.18,
        })
      );
      const mainBubble = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(bumper.radius * 1.15, 14, 12)),
        foamMat
      );
      mainBubble.position.y = bumper.radius * 1.1;
      mainBubble.castShadow = true;
      bGroup.add(mainBubble);

      const subBubble = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(bumper.radius * 0.72, 10, 8)),
        foamMat
      );
      subBubble.position.set(bumper.radius * 0.45, bumper.radius * 1.85, 0);
      bGroup.add(subBubble);
    } else {
      // 押しピン（机コース）
      const headColor =
        bumper.style === 'pushpin_red'
          ? 0xef5350
          : bumper.style === 'pushpin_blue'
            ? 0x42a5f5
            : 0xffca28;
      const pinMat = trackMat(
        new THREE.MeshStandardMaterial({ color: headColor, roughness: 0.28 })
      );
      const neck = new THREE.Mesh(
        trackGeo(
          new THREE.CylinderGeometry(
            bumper.radius * 0.55,
            bumper.radius * 0.9,
            bumper.height * 0.65,
            14
          )
        ),
        pinMat
      );
      neck.position.y = bumper.height * 0.325;
      neck.castShadow = true;
      bGroup.add(neck);

      const cap = new THREE.Mesh(
        trackGeo(
          new THREE.CylinderGeometry(
            bumper.radius * 1.15,
            bumper.radius * 1.05,
            bumper.height * 0.32,
            16
          )
        ),
        pinMat
      );
      cap.position.y = bumper.height * 0.82;
      cap.castShadow = true;
      bGroup.add(cap);
    }

    group.add(bGroup);
  };

  for (const bumper of course.bumpers) {
    addBumperVisual(bumper);
  }

  // --- スター3個を生成 ---
  const starGeo = trackGeo(createStarGeometry());
  for (const sDef of course.stars) {
    const sMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd54f,
        emissive: 0xffa000,
        emissiveIntensity: 0.35,
        roughness: 0.22,
        metalness: 0.25,
      })
    );
    const mesh = new THREE.Mesh(starGeo, sMat);
    mesh.position.set(sDef.pos[0], sDef.pos[1], sDef.pos[2]);
    mesh.castShadow = true;
    group.add(mesh);
    starMeshes.push(mesh);
  }

  return {
    group,
    goalCanGroup,
    starMeshes,
    gimmicks,
    updateAmbient(timeSec, dt) {
      for (const fn of ambientUpdaters) fn(timeSec, dt);
      if (goalWobbleTime >= 0) {
        goalWobbleTime += dt;
        const decay = Math.exp(-goalWobbleTime * 3.5);
        goalCanGroup.rotation.z = Math.sin(goalWobbleTime * 22) * (6 * Math.PI / 180) * decay;
        if (goalWobbleTime > 1.8) {
          goalCanGroup.rotation.z = 0;
          goalWobbleTime = -1;
        }
      }
    },
    updateGimmicks(animMap, activeGimmick, cameraPos, timeSec) {
      for (const [id, handle] of gimmicks.entries()) {
        const p = animMap[id] ?? 0;
        handle.applyAnim(p, timeSec);

        const isActive = activeGimmick?.id === id;
        // 予告金色点滅（6.0Hz, emissiveIntensity 0.25〜0.65）
        const flash = isActive
          ? 0.45 + Math.sin(timeSec * Math.PI * 2 * 6.0) * 0.2
          : 0;
        for (const mat of handle.emissiveMaterials) {
          if (isActive) {
            mat.emissive.setHex(0xffd54f);
            mat.emissiveIntensity = flash;
          } else {
            mat.emissive.setHex(0x000000);
            mat.emissiveIntensity = 0;
          }
        }

        // 3D収縮タイミングリング（gimmickPerfectZones 完全同期＆金色閃光）
        handle.ringGroup.visible = isActive;
        if (isActive && activeGimmick) {
          handle.ringGroup.lookAt(cameraPos);
          const ps = activeGimmick.perfectStartRatio;
          const pe = activeGimmick.perfectEndRatio;
          const rZoneOuter = lerp(RING_MAX_R, RING_MIN_R, ps);
          const rZoneInner = lerp(RING_MAX_R, RING_MIN_R, pe);

          if (handle.lastPerfectStart !== ps || handle.lastPerfectEnd !== pe) {
            handle.lastPerfectStart = ps;
            handle.lastPerfectEnd = pe;
            updateRingBandRadii(handle.zoneBandGeo, rZoneInner, rZoneOuter);
            handle.zoneOuterRing.scale.setScalar(rZoneOuter);
            handle.zoneInnerRing.scale.setScalar(rZoneInner);
          }

          const radius = lerp(RING_MAX_R, RING_MIN_R, activeGimmick.windowProgress);
          handle.outerRing.scale.setScalar(radius);

          if (activeGimmick.isPerfectZone) {
            const sparkle = 0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * 12.0);
            handle.outerRingMat.color.setHex(sparkle > 0.5 ? 0xff6d00 : 0xffb300);
            handle.zoneBandMat.color.setHex(0xff9100);
            handle.zoneBandMat.opacity = 0.42 + sparkle * 0.22;
            handle.zoneGuideMat.color.setHex(0xfff59d);
            handle.zoneGuideMat.opacity = 1.0;

            handle.flashGroup.visible = true;
            handle.flashGroup.rotation.z = timeSec * 3.4;
            const flashScale = radius * (1.08 + sparkle * 0.16);
            handle.flashRing.scale.setScalar(flashScale);
            handle.flashMat.color.setHex(sparkle > 0.5 ? 0xffab00 : 0xffd54f);
            handle.flashMat.opacity = 0.62 + sparkle * 0.3;
          } else {
            const passed = activeGimmick.windowProgress > pe;
            handle.outerRingMat.color.setHex(passed ? 0xffe082 : 0xffd54f);
            handle.zoneBandMat.color.setHex(0xffca28);
            handle.zoneBandMat.opacity = passed ? 0.14 : 0.3;
            handle.zoneGuideMat.color.setHex(0xffffff);
            handle.zoneGuideMat.opacity = passed ? 0.55 : 0.92;
            handle.flashGroup.visible = false;
          }
        }
      }
    },
    updateStars(collected, timeSec, dt) {
      for (let i = 0; i < starMeshes.length; i++) {
        const mesh = starMeshes[i];
        const base = course.stars[i].pos;
        if (!collected[i]) {
          starCollectAnim[i] = 0;
          mesh.visible = true;
          mesh.position.set(
            base[0],
            base[1] + Math.sin(timeSec * 3.0 + i) * 0.1,
            base[2]
          );
          mesh.rotation.y = timeSec * 2.2 + i;
          mesh.scale.setScalar(1);
        } else {
          starCollectAnim[i] = Math.min(1, starCollectAnim[i] + dt * 3.2);
          const a = starCollectAnim[i];
          if (a >= 1) {
            mesh.visible = false;
          } else {
            mesh.visible = true;
            mesh.position.set(base[0], base[1] + a * 0.85, base[2]);
            mesh.rotation.y += dt * 10;
            mesh.scale.setScalar(Math.max(0.01, 1 - a));
          }
        }
      }
    },
    triggerGoalCanWobble() {
      goalWobbleTime = 0;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
