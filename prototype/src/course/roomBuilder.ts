import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import { buildMachine } from './machineModels';
import { buildUpperScenery } from './upperScenery';
import * as THREE from 'three';
import {
  clamp,
  computeSegmentFrame,
  evaluateSegment,
  lerp,
} from '../core/trackMath';
import type { TextureLibrary } from '../graphics/textures';
import type {
  BumperDef,
  CourseDef,
  LineSegmentDef,
  ArcXZSegmentDef,
  Vec3,
} from '../types';

export interface GimmickVisualHandle {
  applyAnim(progress: number, timeSec: number, state: Record<string, number>): void;
}

export interface BuiltRoom {
  group: THREE.Group;
  goalCanGroup: THREE.Group;
  starMeshes: THREE.Mesh[];
  gimmicks: Map<string, GimmickVisualHandle>;
  updateAmbient(timeSec: number, dt: number): void;
  updateVisibility: ReturnType<typeof buildUpperScenery>;
  updateGimmicks(
    animMap: Record<string, number>,
    timeSec: number
  ): void;
  updateStars(collected: boolean[], timeSec: number, dt: number): void;
  triggerGoalCanWobble(): void;
  dispose(): void;
}

const MARBLE_R = 0.25;
const TRACK_W = DEFAULT_BALANCE_CONFIG.trackWidth;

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
  // A pair of bright window reflections keeps the glass legible in shadow.
  outerMat.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.0);
      float windowLight = 1.0 - smoothstep(0.08, 0.19, length((normal.xy - vec2(-0.36, 0.46)) * vec2(0.75, 1.15)));
      float glint = 1.0 - smoothstep(0.04, 0.085, length(normal.xy - vec2(0.02, 0.61)));
      outgoingLight += vec3(0.44, 0.59, 0.68) * rim + vec3(1.5) * (windowLight + glint);
      #include <opaque_fragment>
    `);
  };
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

  return group;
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

  const updateVisibility = buildUpperScenery(course, group, trackGeo, trackMat);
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
        trackGeo(new THREE.BoxGeometry(segLen + 0.08, 0.14, TRACK_W)),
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
      outerRail.position.set(0, 0.08, outSign * (TRACK_W / 2 + 0.04));
      piece.add(outerRail);

      group.add(piece);
    }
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
  const lower = course.segments.slice(course.upperCount);
  for (const seg of lower) {
    if (seg.kind === 'line' && seg.visualStyle === 'chute') {
      addLineTrack(seg, { bedColor: course.id === 'bath' ? 0xcaf6ff : 0xffdf9f, railColor: 0x24b6ac, addSupport: false });
    }
  }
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

    // 背景壁 (Z = -6.5)
    const wall = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(160, 96)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.wallpaper, roughness: 0.92 }))
    );
    wall.position.set(0, 14, -6.5);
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
    addLineTrack(lower[0] as LineSegmentDef, {
      bedMap: textures.ruler,
      roughness: 0.7,
      railColor: 0xf9a825,
    });
    addLineTrack(lower[1] as LineSegmentDef, {
      bedMap: textures.notebook,
      roughness: 0.9,
      railColor: 0x90caf9,
    });
    addArcXZTrack(lower[3] as ArcXZSegmentDef, 0xffcdd2);
    addLineTrack(lower[4] as LineSegmentDef, {
      bedMap: textures.ruler,
      roughness: 0.7,
      railColor: 0xf57f17,
    });
    addLineTrack(lower[6] as LineSegmentDef, {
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
      const trackY = evaluateSegment(lower[1], t)[1] - MARBLE_R;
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

    // 赤い水玉マグカップ（中心 [6.0, 0, 0.25], 半径 1.21, 高 4.2）
    const mugBody = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.21, 1.18, 4.2, 32)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.mugRedDots, roughness: 0.24 }))
    );
    mugBody.position.set(6.0, 2.1, 0.25);
    mugBody.castShadow = true;
    mugBody.receiveShadow = true;
    group.add(mugBody);
    // マグカップ内側コーヒー面
    const coffee = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.11, 1.11, 0.08, 28)),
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
      trackGeo(new THREE.PlaneGeometry(160, 96)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.wallpaper, roughness: 0.9 }))
    );
    wall.position.set(0, 14, -6.5);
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
    addLineTrack(lower[0] as LineSegmentDef, {
      bedColor: 0xfafafa,
      roughness: 0.24,
      railColor: 0xffd54f,
    });
    // Seg 1 はバターナイフはねばし（ギミック1が橋本体になる）
    addLineTrack(lower[2] as LineSegmentDef, {
      bedMap: textures.wood,
      roughness: 0.72,
      railColor: 0xbc8a52,
    });
    addArcXZTrack(lower[4] as ArcXZSegmentDef, 0xfff8e1);
    addLineTrack(lower[5] as LineSegmentDef, {
      bedColor: 0xfafafa,
      roughness: 0.24,
      railColor: 0xe0e0e0,
    });

    // 角砂糖6個（Seg 5の左右ガイド）
    const sugarMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 })
    );
    const seg5 = lower[5] as LineSegmentDef;
    for (let i = 0; i < 3; i++) {
      const t = 0.2 + i * 0.28;
      const p = evaluateSegment(seg5, t);
      for (const side of [-1, 1]) {
        const cube = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.32, 0.32)), sugarMat);
        cube.position.set(p[0], p[1] - 0.05, p[2] + side * (TRACK_W / 2 + 0.15));
        cube.castShadow = true;
        group.add(cube);
      }
    }

    // 巨大パステルイエローマグカップ (中心 [4.0, 0, -1.5], 半径 1.55, 高 4.6)
    const mug = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.55, 1.52, 4.6, 32)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.mugYellowStripe, roughness: 0.24 }))
    );
    mug.position.set(4.0, 2.3, -1.5);
    mug.castShadow = true;
    mug.receiveShadow = true;
    group.add(mug);
    const cocoa = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.45, 1.45, 0.08, 28)),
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
      const g = course.gimmicks.find(item => item.id === 'bf_g1')!;
      const seg1 = lower[1] as LineSegmentDef;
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
        trackGeo(new THREE.BoxGeometry(knifeLen * 0.78, 0.14, TRACK_W)),
        bladeMat
      );
      blade.position.set(knifeLen * 0.61, -0.07, 0);
      blade.castShadow = true;
      knifeGroup.add(blade);

      const handleMesh = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(knifeLen * 0.28, 0.15, TRACK_W)),
        handleMat
      );
      handleMesh.position.set(knifeLen * 0.11, -0.07, 0);
      handleMesh.castShadow = true;
      knifeGroup.add(handleMesh);

      // The plate retracts the red pawl from the hinge so gravity can lower the bridge.
      const input = evaluateSegment(lower[0], g.triggerT);
      const base = new THREE.Vector3(input[0], input[1] - MARBLE_R, input[2]);
      const red = trackMat(new THREE.MeshStandardMaterial({color: 0xe84139}));
      const brass = trackMat(new THREE.MeshStandardMaterial({color: 0xffba36}));
      const plate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.34, 0.07, TRACK_W)), red);
      plate.position.copy(base);
      const f = computeSegmentFrame(lower[0], g.triggerT);
      plate.rotation.z = Math.atan2(f.tangent[1], f.tangent[0]);
      const linkage = new THREE.Group();
      linkage.position.copy(base);
      const linkageLength = pivot.position.distanceTo(base);
      const rod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(linkageLength, 0.09, 0.09)), brass);
      rod.position.set((pivot.position.x - base.x) / 2, (pivot.position.y - base.y) / 2, -0.56);
      rod.rotation.z = plate.rotation.z;
      const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.13, 0.09, 0.6)), brass);
      arm.position.z = -0.3;
      const pawl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.22, 0.16)), red);
      pawl.position.set(pivot.position.x - base.x - 0.08, pivot.position.y - base.y + 0.085, -0.56);
      linkage.add(rod, arm, pawl);
      const hinge = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.17, 0.17, 0.15, 20)), brass);
      hinge.rotation.x = Math.PI / 2;
      hinge.position.z = -0.55;
      const dog = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.065, 0.17)), red);
      dog.position.z = -0.55;
      pivot.add(hinge, dog);
      group.add(plate, linkage);

      pivot.add(knifeGroup);
      pivot.rotation.z = baseSlope + 0.59; // +34° 跳ね上がり待機
      group.add(pivot);

      // 受皿: 黄色バター塊
      const butter = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.5, 0.6, 1.2)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xfff176, roughness: 0.45 }))
      );
      butter.position.set(-5.2, 0.7, -1.2);
      group.add(butter);

      gimmicks.set(g.id, {
        applyAnim(p) {
          const eased = clamp(p, 0, 1);
          const pressed = Math.min(1, eased * 5);
          plate.position.y = base.y - 0.05 * pressed;
          linkage.position.y = base.y - 0.05 * pressed;
          linkage.position.x = base.x - 0.24 * pressed;
          pivot.rotation.z = lerp(baseSlope + 0.59, baseSlope, eased);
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

    // 水色タイル背景壁 (Z = -6.5)
    const wall = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(160, 96)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.bathTile, roughness: 0.32 }))
    );
    wall.position.set(0, 14, -6.5);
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
    addLineTrack(lower[0] as LineSegmentDef, {
      bedColor: 0xf8bbd0,
      roughness: 0.18,
      railColor: 0xffffff,
    });
    addLineTrack(lower[2] as LineSegmentDef, {
      bedColor: 0xf8bbd0,
      roughness: 0.18,
      railColor: 0xe0f7fa,
    });
    addLineTrack(lower[4] as LineSegmentDef, {
      bedColor: 0xe1f5fe,
      roughness: 0.24,
      railColor: 0x81d4fa,
    });
    addLineTrack(lower[7] as LineSegmentDef, {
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

    // --- ギミック2: bath_g2 黄色アヒルボート ---
    {
      const g = course.gimmicks.find(item => item.id === 'bath_g2')!;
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
      body.scale.set(1.45, 0.5, 1.05);
      body.castShadow = true;
      duckGroup.add(body);
      const deck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.88, 0.12, TRACK_W)), duckMat);
      deck.position.y = 0.28;
      duckGroup.add(deck);

      // 頭（前方 +X 寄り）
      const headGroup = new THREE.Group();
      headGroup.position.set(0.75, 0.52, -0.48);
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

      // Side paddles share the boat's displacement, including braking at the pier.
      const paddles = new THREE.Group();
      paddles.position.set(-0.08, -0.02, 0);
      const paddleGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.057, 0.18));
      const hubGeo = trackGeo(new THREE.CylinderGeometry(0.125, 0.125, 0.22, 14));
      for (const side of [-1, 1]) {
        const hub = new THREE.Mesh(hubGeo, beakMat);
        hub.rotation.x = Math.PI / 2;
        hub.position.z = side * 0.74;
        paddles.add(hub);
        for (let i = 0; i < 6; i++) {
          const angle = i * Math.PI / 3;
          const paddle = new THREE.Mesh(paddleGeo, i % 2 ? duckMat : beakMat);
          paddle.rotation.z = angle;
          paddle.position.set(Math.cos(angle) * 0.19, Math.sin(angle) * 0.19, side * 0.74);
          paddles.add(paddle);
        }
      }
      duckGroup.add(paddles);

      // 左右の翼
      for (const wz of [-0.68, 0.68]) {
        const wing = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.32, 12, 10)), duckMat);
        wing.scale.set(1.3, 0.55, 0.4);
        wing.position.set(-0.05, 0.08, wz);
        duckGroup.add(wing);
      }

      group.add(duckGroup);

      gimmicks.set(g.id, {
        applyAnim(p, timeSec) {
          const t = clamp(p, 0, 1);
          const x = lerp(-1.0, 2.8, t);
          paddles.rotation.z = -(x + 1) / 0.33;
          const bob =
            t > 0 && t < 1
              ? Math.sin(t * Math.PI * 6) * 0.035
              : Math.sin(timeSec * 2.5) * 0.04;
          duckGroup.position.set(x, 0.26 + bob, 0.6);
          headGroup.position.z = -0.48 - 0.38 * THREE.MathUtils.smoothstep(t, 0.82, 0.96);
          headGroup.rotation.y = Math.sin(timeSec * 5.0) * 0.22;
        },
      });
    }

    // --- ギミック3: bath_g3 シャワーすいしゃ（6枚羽根トイ水車） ---
    {
      const g = course.gimmicks.find(item => item.id === 'bath_g3')!;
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
      hub.position.z = -0.89;
      wheelGroup.add(hub);

      const rim = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(1.9, 0.1, 10, 36)),
        bladeMat
      );
      rim.position.z = -0.89;
      wheelGroup.add(rim);

      // The carrier stays horizontal while the spokes turn around the axle.
      const tray = new THREE.Group();
      const platform = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.88, 0.12, TRACK_W)), hubMat);
      platform.position.y = -MARBLE_R - 0.06;
      tray.add(platform);
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.88, 0.19, 0.08)), bladeMat);
        rail.position.set(0, -0.16, side * 0.68);
        tray.add(rail);
      }
      group.add(tray);
      // 6枚羽根＋バケット（下端 -90° に1枚目がちょうど来る角度配置）
      for (let i = 0; i < 6; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / 6;
        const spokeGroup = new THREE.Group();
        spokeGroup.rotation.z = angle;

        const arm = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(1.85, 0.14, 0.2)),
          bladeMat
        );
        arm.position.set(0.95, 0, -0.89);
        spokeGroup.add(arm);

        wheelGroup.add(spokeGroup);
        if (i === 0) continue;
        const bucketMesh = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.42, 0.16, 1.05)),
          hubMat
        );
        bucketMesh.position.set(1.9, -0.05, -1.29);
        bucketMesh.castShadow = true;
        spokeGroup.add(bucketMesh);
      }

      group.add(wheelGroup);

      // 泡バスマット
      const matMesh = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.6, 0.2, 1.4)),
        trackMat(new THREE.MeshStandardMaterial({ color: 0xe0f7fa, roughness: 0.85 }))
      );
      matMesh.position.set(4.1, 0.04, 1.1);
      group.add(matMesh);

      gimmicks.set(g.id, {
        applyAnim(p) {
          // Seg 5: deg -90 -> -270 (時計回り 180°) と完全同期
          wheelGroup.rotation.z = -clamp(p, 0, 1) * Math.PI;
          tray.position.set(...evaluateSegment(lower[5], p));
        },
      });
    }

    goalCanGroup = buildGoalCan(course.goalCanPos, textures.canBath, true);
  }

  for (const g of course.gimmicks) {
    if (g.machine) {
      gimmicks.set(g.id, { applyAnim: buildMachine(course.segments[g.segIndex], g, group, trackGeo, trackMat) });
    }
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
    updateVisibility,
    updateGimmicks(animMap, timeSec) {
      for (const [id, handle] of gimmicks.entries()) {
        const p = animMap[id] ?? 0;
        handle.applyAnim(p, timeSec, animMap);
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
      group.traverse(obj => { if (obj instanceof THREE.InstancedMesh) obj.dispose(); });
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
