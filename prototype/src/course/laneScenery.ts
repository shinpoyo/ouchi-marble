import * as THREE from 'three';
import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import { laneSections, type LaneSection } from '../core/machines';
import { laneProfile, laneRuns, WALL_HEIGHT } from '../core/physicsWorld';
import { computeSegmentFrame, getSegmentLength } from '../core/trackMath';
import type { TextureLibrary } from '../graphics/textures';
import type { CourseDef, MutableVec3, SegmentDef } from '../types';
import { nearMesh, nearPoints, type Screen } from './screens';

const palettes = {
  desk: { bed: 0xffdc93, edge: 0xa8663a, rails: [0xf85e58, 0x2cb6a8, 0xffb72b, 0x617bce] },
  breakfast: { bed: 0xffefcf, edge: 0xcf803d, rails: [0xf77558, 0xfbb52c, 0x86b74b] },
  bath: { bed: 0xaff2ff, edge: 0x2694cb, rails: [0x41c5de, 0x6584e8, 0x22bea5] },
};

interface LanePaint {
  bed: number;
  edge: number;
  rail: number;
  map?: THREE.Texture;
}

/** Paint of the lanes in the lower part of each room. */
function lowerPaint(style: string, textures: TextureLibrary, fallback: LanePaint): LanePaint {
  const white = 0xffffff, edge = fallback.edge;
  const paints: Record<string, LanePaint> = {
    ruler_top: { bed: white, edge, rail: 0xf9a825, map: textures.ruler },
    ruler_low: { bed: white, edge, rail: 0xf57f17, map: textures.ruler },
    notebook_bridge: { bed: white, edge, rail: 0x90caf9, map: textures.notebook },
    crayon_lane: { bed: white, edge, rail: 0xffe0a8, map: textures.wood },
    mug_rim_red: { bed: 0xffcdd2, edge: 0xe57373, rail: white },
    plate_slope: { bed: 0xfafafa, edge: 0xd9b45b, rail: 0xffd54f },
    cutting_board: { bed: white, edge, rail: 0xbc8a52, map: textures.wood },
    mug_rim_yellow: { bed: 0xfff8e1, edge: 0xe0b94a, rail: white },
    sugar_road: { bed: 0xfafafa, edge: 0xc9c9c9, rail: 0xe0e0e0 },
    soap_slide: { bed: 0xf8bbd0, edge: 0xe58aa8, rail: white },
    soap_pier: { bed: 0xf8bbd0, edge: 0xe58aa8, rail: 0xe0f7fa },
    tile_pier: { bed: 0xe1f5fe, edge: 0x5fb0d8, rail: 0x81d4fa },
    shampoo_slide: { bed: 0x80cbc4, edge: 0x4a9c94, rail: 0xe0f2f1 },
  };
  return paints[style] ?? { ...fallback, rail: 0x24b6ac };
}

/** Everything the marble rolls on, drawn from the same cross-sections as the solver's lane. Returns what may fade. */
export function buildLaneScenery(
  course: CourseDef,
  textures: TextureLibrary,
  group: THREE.Group,
  geometry: <T extends THREE.BufferGeometry>(g: T) => T,
  material: <T extends THREE.Material>(m: T) => T
): Screen[] {
  const palette = palettes[course.id];
  const screens: Screen[] = [];
  /** Add something that can fade as a whole. */
  const addProp = (meshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[], index?: number) => {
    for (const mesh of meshes) mesh.material = material(mesh.material.clone());
    const tests = meshes.map(nearMesh);
    screens.push({ blocks: sight => tests.some(test => test(sight)), mats: meshes.map(m => m.material), faint: 0.08, index });
    group.add(...meshes);
  };
  const paint = (color: number) => material(new THREE.MeshStandardMaterial({ color, roughness: 0.48 }));
  const white = paint(0xfff8e7);
  const trim = palette.rails.map(paint);
  const timber = paint(palette.edge);
  const post = paint(0xe6cfa8);
  const glass = material(new THREE.MeshStandardMaterial({
    color: 0xa8eaff, transparent: true, opacity: 0.45, roughness: 0.15, depthWrite: false,
  }));

  function cylinder(x: number, y: number, z: number, top: number, base: number,
                    height: number, mat: THREE.MeshStandardMaterial, sides = 24) {
    const mesh = new THREE.Mesh(geometry(new THREE.CylinderGeometry(top, base, height, sides)), mat);
    mesh.position.set(x, y, z);
    return mesh;
  }

  /** A toy inside a spiral. High up it stands on a wall shelf, so nothing passes the lanes below. */
  function tower([x, z]: readonly [number, number], top: number, bottom: number) {
    const shelf = bottom > 6 ? bottom - 0.95 : 0;
    if (shelf) {
      const board = new THREE.Mesh(geometry(new THREE.BoxGeometry(2.5, 0.16, 7.7 + z)), timber);
      board.position.set(x, shelf - 0.08, (z - 5.3) / 2);
      addProp([board]);
      for (const side of [-0.85, 0.85]) {
        const brace = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.16, 0.9, 0.16)), trim[0]);
        brace.position.set(x + side, shelf - 0.55, -6.35);
        group.add(brace);
      }
    }
    const toy: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
    if (course.id === 'desk') {
      toy.push(
        cylinder(x, (shelf + top) / 2, z, 0.49, 0.49, top - shelf, trim[2], 6),
        cylinder(x, top + 0.49, z, 0.115, 0.49, 1, white, 6),
        cylinder(x, top + 1.15, z, 0, 0.115, 0.32, trim[0], 6),
        ...[0, 1, 2].map(i => cylinder(x, top - 0.4 - i * 0.22, z, 0.5, 0.5, 0.09, trim[0], 6)));
    } else if (course.id === 'breakfast') {
      const plate = shelf ? shelf + 0.09 : top - 1.5;
      if (!shelf) toy.push(cylinder(x, plate / 2, z, 0.34, 0.47, plate, white));
      toy.push(cylinder(x, plate, z, 1.55, 1.28, 0.17, white));
      const layers = Math.round((top - plate - 0.1) / 0.35);
      for (let i = 0; i < layers; i++) {
        toy.push(cylinder(x, plate + 0.25 + i * 0.35, z, 1.13, 1.16, 0.28, timber),
          cylinder(x, plate + 0.42 + i * 0.35, z, 1.07, 1.13, 0.09, trim[1]));
      }
      const butter = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.72, 0.15, 0.6)), paint(0xffeb81));
      butter.position.set(x, plate + 0.19 + layers * 0.35, z);
      butter.rotation.y = 0.45;
      toy.push(butter);
    } else {
      const color = trim[shelf ? 1 : 2];
      const pump = new THREE.Mesh(geometry(new THREE.BoxGeometry(1.26, 0.19, 0.4)), white);
      pump.position.set(x + 0.35, top - 0.08, z);
      toy.push(pump,
        cylinder(x, (shelf + top - 1) / 2, z, 0.52, 0.55, top - 1 - shelf, color),
        cylinder(x, top - 0.8, z, 0.35, 0.52, 0.4, color),
        cylinder(x, top - 0.38, z, 0.32, 0.32, 0.45, white));
      for (let i = 0; i < 7; i++) {
        const bubble = new THREE.Mesh(geometry(new THREE.SphereGeometry(0.12 + i % 3 * 0.09, 12, 8)), glass);
        bubble.position.set(x + Math.sin(i * 3.8), top + 0.35 + i * 0.27, z + Math.cos(i * 2));
        group.add(bubble);
      }
    }
    addProp(toy);
  }

  const half = DEFAULT_BALANCE_CONFIG.trackWidth / 2, radius = DEFAULT_BALANCE_CONFIG.marbleRadius;
  const thick = 0.055, under = 0.08;
  const stripe = new THREE.Color(0xfffcf0);
  // The walls are clear between the sill and the handrail, so the marble stays visible.
  const sill = 0.12, handrail = 0.25;
  const pane = material(new THREE.MeshStandardMaterial({
    color: 0xdff6ff, transparent: true, opacity: 0.2, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide,
  }));

  /** Corners of one cross-section: along the inside from lip to lip, then back around the outside. */
  function ringOf({ pos, right, up, sink }: LaneSection) {
    const [r, u] = [new THREE.Vector3(...right), new THREE.Vector3(...up)];
    const corner = (x: number, y: number) =>
      new THREE.Vector3(...pos).addScaledVector(r, x).addScaledVector(u, y - radius);
    const floor = laneProfile(half).slice(1, -1).map(([x, y]) => corner(x, y - sink));
    const out = half + thick;
    return [
      corner(-half, WALL_HEIGHT), corner(-half, handrail), corner(-half, sill), ...floor,
      corner(half, sill), corner(half, handrail), corner(half, WALL_HEIGHT),
      corner(out, WALL_HEIGHT), corner(out, handrail), corner(out, sill), corner(out, -under - sink),
      corner(-out, -under - sink), corner(-out, sill), corner(-out, handrail), corner(-out, WALL_HEIGHT),
    ];
  }
  type Strip = readonly [a: number, b: number, paint: 'rail' | 'bed' | 'tick' | 'top' | 'edge'];
  const strips: Strip[] = [
    [0, 1, 'rail'], [2, 3, 'rail'], [3, 4, 'tick'], [4, 5, 'bed'], [5, 6, 'bed'], [6, 7, 'tick'],
    [7, 8, 'rail'], [9, 10, 'rail'], [10, 11, 'top'], [11, 12, 'rail'], [13, 14, 'rail'], [14, 15, 'edge'],
    [15, 16, 'rail'], [17, 18, 'rail'], [18, 0, 'top'],
    [1, 17, 'rail'], [16, 2, 'rail'], [12, 9, 'rail'], [8, 13, 'rail'],
  ];

  const runs = laneRuns(course);
  for (const run of runs) for (const index of run) {
    const seg = course.segments[index];
    const upper = index < course.upperCount;
    const fallback: LanePaint = { bed: palette.bed, edge: palette.edge, rail: palette.rails[index % palette.rails.length] };
    const style = upper ? fallback : lowerPaint(seg.visualStyle, textures, fallback);
    const [bed, edge, rail] = [style.bed, style.edge, style.rail].map(c => new THREE.Color(c));

    const sections = laneSections(course, index, 0.16);
    if (index === 0) {
      const { pos, tangent } = sections[0];
      sections.unshift({ ...sections[0], pos: [0, 1, 2].map(k => pos[k] - 1.56 * tangent[k]) as MutableVec3 });
    }
    const rings = sections.map(ringOf);
    const shell = { vertices: [] as number[], colors: [] as number[] };
    const strip = { vertices: [] as number[], uvs: [] as number[] };
    const clear: number[] = [];
    const push = (out: number[], corners: THREE.Vector3[]) => {
      for (const k of [0, 1, 2, 0, 2, 3]) out.push(...corners[k].toArray());
    };
    const quad = (corners: THREE.Vector3[], color: THREE.Color) => {
      push(shell.vertices, corners);
      for (let k = 0; k < 6; k++) shell.colors.push(color.r, color.g, color.b);
    };
    const length = getSegmentLength(seg);
    let reach = 0;
    for (let i = 1; i < rings.length; i++) {
      const [last, ring] = [rings[i - 1], rings[i]];
      const before = reach;
      reach += last[5].distanceTo(ring[5]);
      const shades = {
        rail, bed, edge, tick: i % 4 ? bed : stripe,
        top: Math.floor(before / 0.45) % 3 ? rail : stripe,
      };
      for (const [a, b, paint] of strips) {
        const corners = [last[a], last[b], ring[b], ring[a]];
        if (!style.map || (paint !== 'bed' && paint !== 'tick')) { quad(corners, shades[paint]); continue; }
        push(strip.vertices, corners);
        const [va, vb] = [a, b].map(k => 0.5 - laneProfile(half)[k - 2][0] / (2 * half));
        const uv = [[before, va], [before, vb], [reach, vb], [reach, va]];
        for (const c of [0, 1, 2, 0, 2, 3]) strip.uvs.push(uv[c][0] / length, uv[c][1]);
      }
      for (const [a, b] of [[1, 2], [8, 9]]) push(clear, [last[a], last[b], ring[b], ring[a]]);
    }
    // Close the cut where a lane begins or ends in the air.
    for (const [open, r] of [[index === run[0], rings[0]], [index === run.at(-1), rings.at(-1)!]] as const) {
      if (!open) continue;
      for (const corners of [[18, 0, 3, 15], [15, 3, 4, 5], [15, 5, 14, 14], [14, 5, 6, 7], [14, 7, 10, 11]]) {
        quad(corners.map(k => r[k]), edge);
      }
    }
    if (index === 0) {
      const [r] = rings;
      const lift = new THREE.Vector3(...sections[0].up).multiplyScalar(0.42);
      quad([r[15], r[14], r[11].clone().add(lift), r[18].clone().add(lift)], rail);
    }

    const finish = (vertices: number[], mat: THREE.MeshStandardMaterial) => {
      const geo = geometry(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = !upper;
      group.add(mesh);
      return mesh;
    };
    const mats = [material(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.43, side: THREE.DoubleSide }))];
    finish(shell.vertices, mats[0]).geometry.setAttribute('color', new THREE.Float32BufferAttribute(shell.colors, 3));
    if (style.map) {
      mats.push(material(new THREE.MeshStandardMaterial({ map: style.map, roughness: 0.7, side: THREE.DoubleSide })));
      finish(strip.vertices, mats[1]).geometry.setAttribute('uv', new THREE.Float32BufferAttribute(strip.uvs, 2));
    }
    const wall = finish(clear, pane);
    wall.renderOrder = 3;
    wall.castShadow = wall.receiveShadow = false;
    const samples = sections.filter((_, i) => i % 3 === 0).map(section => new THREE.Vector3(...section.pos));
    screens.push({ index, blocks: nearPoints(samples, 0.87), mats, glass: [wall], faint: 0.13 });
    support(seg, index, upper);
  }

  /** Wall brackets hold the upper lanes, pillars the lower ones. */
  function support(seg: SegmentDef, index: number, upper: boolean) {
    if (seg.kind === 'arcXZ') {
      const { center } = seg, { segments } = course;
      const inSpiral = (s: SegmentDef | undefined) => s?.kind === 'arcXZ' && s.center.every((v, k) => Math.abs(v - center[k]) < 0.01);
      if (!upper || Math.abs(seg.angleEndDeg - seg.angleStartDeg) < 179 || inSpiral(segments[index - 1])) return;
      // The books of the desk fill the space inside its left turn.
      if (course.id === 'desk' && center[0] < 0) return;
      let last = index;
      while (inSpiral(segments[last + 1])) last++;
      tower(center, seg.yStart, computeSegmentFrame(segments[last], 1).pos[1]);
    }
    if (seg.kind !== 'line') return;
    if (!upper) {
      const base = course.id === 'bath' ? -0.6 : 0;
      const floats = course.id === 'bath' && seg.visualStyle === 'chute';
      // The floating ring of the goal can needs the water below the last piece.
      if (floats) return;
      // Keep the view out of the lift cage free.
      const spots = seg.visualStyle === 'shampoo_slide' ? [0.88] : getSegmentLength(seg) > 2 ? [0.15, 0.85] : [0.5];
      for (const t of spots) {
        const { pos: [x, y, z] } = computeSegmentFrame(seg, t);
        const top = y - radius - under;
        if (top - base < 0.25) continue;
        const pillar = new THREE.Mesh(geometry(new THREE.CylinderGeometry(0.11, 0.14, top - base, 12)), post);
        pillar.position.set(x, (top + base) / 2, z);
        pillar.receiveShadow = true;
        group.add(pillar);
      }
    } else if (index === 0 || getSegmentLength(seg) > 5) {
      const { pos: [x, y, z] } = computeSegmentFrame(seg, index === 0 ? 0.12 : 0.7);
      const bracket = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.19, 0.19, 7.03 + z)), timber);
      bracket.position.set(x, y - 0.6, (z - 5.97) / 2);
      addProp([bracket], index);
      const foot = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.55, 0.87, 0.12)), trim[index % trim.length]);
      foot.position.set(x, y - 0.6, -6.4);
      group.add(foot);
    }
  }

  return screens;
}
