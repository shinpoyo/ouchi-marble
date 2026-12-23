import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import * as THREE from 'three';
import type { Rig } from '../core/rig';
import type { Snapshot } from '../core/simulation';
import { computeSegmentFrame, evaluateSegment } from '../core/trackMath';
import type { TextureLibrary } from '../graphics/textures';
import type { BumperDef, CourseDef, LineSegmentDef, Vec3 } from '../types';
import { buildLaneScenery } from './laneScenery';
import { buildMachines } from './machineModels';
import { createScreens } from './screens';

export interface BuiltRoom {
  group: THREE.Group;
  updateAmbient(timeSec: number, dt: number): void;
  /** Whatever stands in the way of the picture fades. */
  screens: ReturnType<typeof createScreens>;
  /** Put every moving part where the solver has it, `alpha` of the way from one step to the next. */
  updateMachines(before: Snapshot, now: Snapshot, alpha: number): void;
  updateStars(collected: boolean[], timeSec: number, dt: number): void;
  dispose(): void;
}

const MARBLE_R = DEFAULT_BALANCE_CONFIG.marbleRadius;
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

export function buildRoom(course: CourseDef, rigs: readonly Rig[], textures: TextureLibrary): BuiltRoom {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const starMeshes: THREE.Mesh[] = [];
  const starCollectAnim: number[] = course.stars.map(() => 0);

  const track = <T extends { dispose(): void }>(resource: T): T => {
    if (resource instanceof THREE.BufferGeometry) geometries.push(resource);
    else if (resource instanceof THREE.Material) materials.push(resource);
    return resource;
  };
  const trackGeo = track, trackMat = track;

  const laneScreens = buildLaneScenery(course, textures, group, track, track);

  // --- ヘルパー: ゴール空き缶＋旗 ---
  const buildGoalCan = (labelTex: THREE.Texture, withFloatRing: boolean): THREE.Group => {
    const canGroup = new THREE.Group();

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
      // The can keeps the bath water out: an unseen disc stops the water surface from being drawn inside.
      const lid = new THREE.Mesh(
        trackGeo(new THREE.CircleGeometry(1.04, 32).rotateX(-Math.PI / 2)),
        trackMat(new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }))
      );
      lid.position.y = 0.72;
      lid.renderOrder = 1;
      canGroup.add(lid);
    }

    return canGroup;
  };

  // --- 環境アニメコールバック配列 ---
  const ambientUpdaters: Array<(timeSec: number, dt: number) => void> = [];

  // =========================================================================
  // コース別 3D 造形（仕様書 5.3 / 5.4 / 5.5 準拠・+Z側完全開放）
  // =========================================================================
  const lower = course.segments.slice(course.upperCount);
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

    // クレヨンの手すり（レーンの壁の上に寝かせる）
    const crayons = lower[6] as LineSegmentDef;
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      const f = computeSegmentFrame(crayons, (i + 0.5) / 3);
      const crayon = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.07, 0.07, 0.93, 12)),
        trackMat(new THREE.MeshStandardMaterial({ color: [0xef5350, 0xffca28, 0x66bb6a][(i + (side > 0 ? 1 : 0)) % 3], roughness: 0.45 })));
      crayon.position.set(...f.pos).addScaledVector(new THREE.Vector3(...f.right), side * (TRACK_W / 2 + 0.03))
        .addScaledVector(new THREE.Vector3(...f.up), 0.36 - MARBLE_R);
      crayon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...f.tangent));
      crayon.castShadow = true;
      group.add(crayon);
    }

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
    // The pencils stand on a board under the lane.
    const slope = Math.atan2(4.55 - 4.98, 5);
    const board = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.7, 0.12, 2.3)),
      trackMat(new THREE.MeshStandardMaterial({ map: textures.wood, roughness: 0.72 })));
    board.position.set(-0.5, evaluateSegment(lower[1], 0.54)[1] - MARBLE_R - 0.19, -1.6);
    board.rotation.z = slope;
    board.castShadow = board.receiveShadow = true;
    group.add(board);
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
        col.position.set(px, trackY + colH / 2 - 0.14, -1.6 + side * 0.86);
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

    goalCanGroup = buildGoalCan(textures.canDesk, false);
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
        cube.position.set(p[0], p[1] - 0.05, p[2] + side * (TRACK_W / 2 + 0.23));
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

    goalCanGroup = buildGoalCan(textures.canBreakfast, false);
  } else {
    // =========================================================================
    // コース3: bath（おふろば）
    // =========================================================================
    // 浴槽底白タイル
    const tubBottom = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(120, 0.4, 60)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xf5fbff, roughness: 0.35 }))
    );
    tubBottom.position.set(0, -0.8, 23);
    tubBottom.receiveShadow = true;
    group.add(tubBottom);

    // 半透明アクア水面
    const waterMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4fc3f7,
        transparent: true,
        opacity: 0.78,
        roughness: 0.42,
      })
    );
    const waterSurface = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(120, 60)), waterMat);
    waterSurface.rotation.x = -Math.PI / 2;
    waterSurface.position.set(0, 0, 23);
    waterSurface.receiveShadow = true;
    waterSurface.renderOrder = 2;
    group.add(waterSurface);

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
      trackMat(new THREE.MeshStandardMaterial({ color: 0xff9fb8, roughness: 0.32 }))
    );
    bucket.position.set(-2.0, 0.6, -3.5);
    group.add(bucket);

    goalCanGroup = buildGoalCan(textures.canBath, true);
  }

  const machines = buildMachines(rigs, group, track, new Map([['can', goalCanGroup]]));
  const screens = createScreens([...laneScreens, ...machines.screens]);
  const liftGate = buildStartGate();

  // --- 物理バンパー3D造形（physicsWorld.ts のバンパーコライダーと座標完全一致） ---
  /** The starter's gate. The plate is the only thing a cue moves: it slides up and gravity does the rest. */
  function buildStartGate() {
    const f = computeSegmentFrame(course.segments[0], 0);
    const [tangent, up, right] = [f.tangent, f.up, f.right].map(v => new THREE.Vector3(...v));
    const gate = new THREE.Group();
    gate.position.set(...f.pos).addScaledVector(tangent, MARBLE_R + 0.04);
    gate.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(tangent, up, right));
    const red = trackMat(new THREE.MeshStandardMaterial({ color: 0xf54c40, roughness: 0.4 }));
    const cream = trackMat(new THREE.MeshStandardMaterial({ color: 0xfff7df, roughness: 0.4 }));
    const box = (parent: THREE.Group, mat: THREE.Material, at: Vec3, size: Vec3) => {
      const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(...size)), mat);
      mesh.position.set(...at);
      parent.add(mesh);
    };
    for (const side of [-1, 1]) box(gate, red, [0, 0.42, side * 0.52], [0.12, 1.7, 0.1]);
    box(gate, cream, [0, 1.29, 0], [0.16, 0.14, 1.26]);
    const plate = new THREE.Group();
    box(plate, cream, [0, 0, 0], [0.07, 0.4, 0.8]);
    for (const z of [-0.26, 0, 0.26]) box(plate, red, [0, 0, z], [0.076, 0.402, 0.12]);
    gate.add(plate);
    group.add(gate);
    return (travel: number) => { plate.position.y = travel; };
  }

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
    updateAmbient(timeSec, dt) {
      for (const fn of ambientUpdaters) fn(timeSec, dt);
    },
    screens,
    updateMachines(before, now, alpha) {
      machines.update(before.parts, now.parts, alpha);
      liftGate(before.gate + (now.gate - before.gate) * alpha);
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
    dispose() {
      group.traverse(obj => { if (obj instanceof THREE.InstancedMesh) obj.dispose(); });
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
