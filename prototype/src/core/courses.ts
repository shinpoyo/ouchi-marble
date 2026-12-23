import type { ArcXZSegmentDef, CourseDef, CourseId, Vec3 } from '../types';
import { FERRY, LIFT } from './bathRigs';
import { addUpperTrack } from './upperTrack';
import { UI_STRINGS } from '../ui/strings';

export const COURSE_ORDER: readonly CourseId[] = ['desk', 'breakfast', 'bath'];

/** Two arcs that move the lane sideways without a kink. The lane runs along X at both ends. */
function sBend(from: Vec3, dz: number, radius: number, drop: number, piece: Omit<ArcXZSegmentDef, 'kind' | 'center' | 'radius' | 'yStart' | 'yEnd' | 'angleStartDeg' | 'angleEndDeg'>) {
  const angle = Math.acos(1 - Math.abs(dz) / (2 * radius));
  const deg = angle * 180 / Math.PI, side = Math.sign(dz);
  const [x, y, z] = from;
  const arcs: ArcXZSegmentDef[] = [
    { ...piece, id: piece.id + 'a', kind: 'arcXZ', radius, center: [x, z + side * radius],
      angleStartDeg: -90 * side, angleEndDeg: (deg - 90) * side, yStart: y, yEnd: y - drop / 2 },
    { ...piece, id: piece.id + 'b', kind: 'arcXZ', radius, center: [x + 2 * radius * Math.sin(angle), z + dz - side * radius],
      angleStartDeg: (90 + deg) * side, angleEndDeg: 90 * side, yStart: y - drop / 2, yEnd: y - drop },
  ];
  const to: Vec3 = [x + 2 * radius * Math.sin(angle), y - drop, z + dz];
  return { arcs, to };
}

export const DESK_COURSE: CourseDef = addUpperTrack({
  id: 'desk',
  name: UI_STRINGS.course_desk,
  accentColor: '#FBC02D',
  cardBg: '#FFF8E1',
  iconKind: 'desk',
  goalCanPos: [-9.8, 0.85, 2.1],
  segments: [
    {
      id: 'desk_s0',
      kind: 'line',
      from: [-10.0, 6.6, -1.6],
      to: [-3.2, 4.98, -1.6],
      surface: 'wood',
      speed: 2.0,
      label: '30cm じょうぎ スロープ',
      visualStyle: 'ruler_top',
    },
    {
      id: 'desk_s1',
      kind: 'line',
      from: [-3.2, 4.98, -1.6],
      to: [1.8, 4.55, -1.6],
      surface: 'paper',
      speed: 1.9,
      label: 'ノートと えんぴつ トンネル',
      visualStyle: 'notebook_bridge',
    },
    {
      id: 'desk_s2',
      kind: 'line',
      from: [1.8, 4.55, -1.6],
      to: [6.0, 4.2, -1.6],
      surface: 'wood',
      speed: 1.95,
      label: 'おんぷの はし',
      visualStyle: 'chute',
    },
    {
      id: 'desk_s3',
      kind: 'arcXZ',
      center: [6.0, 0.25],
      radius: 1.85,
      yStart: 4.2,
      yEnd: 3.62,
      angleStartDeg: -90,
      angleEndDeg: 90,
      surface: 'ceramic',
      speed: 2.0,
      label: 'あかい マグカップ らせん',
      visualStyle: 'mug_rim_red',
    },
    {
      id: 'desk_s4',
      kind: 'line',
      from: [6.0, 3.62, 2.1],
      to: [-0.8, 3.08, 2.1],
      surface: 'wood',
      speed: 1.9,
      label: 'しただん じょうぎ スロープ',
      visualStyle: 'ruler_low',
    },
    {
      id: 'desk_s5',
      kind: 'line',
      from: [-0.8, 3.08, 2.1],
      to: [-4.4, 2.72, 2.1],
      surface: 'paper',
      speed: 1.95,
      label: 'いろがみ ロード',
      visualStyle: 'chute',
    },
    {
      id: 'desk_s6',
      kind: 'line',
      from: [-4.4, 2.72, 2.1],
      to: [-7.4, 2.38, 2.1],
      surface: 'wood',
      speed: 1.8,
      label: 'クレヨン ガード レーン',
      visualStyle: 'crayon_lane',
    },
    {
      id: 'desk_s7',
      kind: 'line',
      from: [-7.4, 2.38, 2.1],
      to: [-9.22, 2.18, 2.1],
      surface: 'metal',
      speed: 1.35,
      label: 'ゴールの とい',
      visualStyle: 'chute',
    },
    {
      id: 'desk_s8',
      kind: 'drop',
      from: [-9.22, 2.18, 2.1],
      to: [-9.8, 0.45, 2.1],
      surface: 'metal',
      label: 'あきかん ゴール',
      visualStyle: 'can_drop',
    },
  ],
  gimmicks: [],
  stars: [
    { id: 'desk_star1', pos: [7.85, 4.25, 0.25], segIndex: 3, segT: 0.5 },
    { id: 'desk_star2', pos: [-2.6, 3.25, 2.1], segIndex: 5, segT: 0.5 },
    { id: 'desk_star3', pos: [-8.31, 2.64, 2.1], segIndex: 7, segT: 0.5 },
  ],
  bumpers: [
    {
      id: 'desk_b1',
      segIndex: 0,
      segT: 0.34,
      lateralOffset: 0.39,
      radius: 0.105,
      height: 0.36,
      style: 'pushpin_red',
    },
    {
      id: 'desk_b2',
      segIndex: 0,
      segT: 0.68,
      lateralOffset: -0.39,
      radius: 0.105,
      height: 0.36,
      style: 'pushpin_blue',
    },
    {
      id: 'desk_b3',
      segIndex: 4,
      segT: 0.32,
      lateralOffset: 0.39,
      radius: 0.105,
      height: 0.36,
      style: 'pushpin_yellow',
    },
  ],
});

export const BREAKFAST_COURSE: CourseDef = addUpperTrack({
  id: 'breakfast',
  name: UI_STRINGS.course_breakfast,
  accentColor: '#FF8A65',
  cardBg: '#FFF3E0',
  iconKind: 'breakfast',
  goalCanPos: [10.4, 0.85, 0.6],
  segments: [
    {
      id: 'bf_s0',
      kind: 'line',
      from: [-10.4, 5.8, -1.2],
      to: [-6.2, 4.6, -1.2],
      surface: 'ceramic',
      speed: 1.9,
      label: 'しろい おさら スロープ',
      visualStyle: 'plate_slope',
    },
    {
      id: 'bf_s1',
      kind: 'line',
      from: [-6.2, 4.6, -1.2],
      to: [-2.2, 4.2, -1.2],
      surface: 'metal',
      speed: 2.0,
      label: 'バターナイフの はし',
      visualStyle: 'butter_knife',
      gap: true,
    },
    {
      id: 'bf_s2',
      kind: 'line',
      from: [-2.2, 4.2, -1.2],
      to: [0.4, 3.92, -1.2],
      surface: 'wood',
      speed: 1.9,
      label: 'カッティングボード さか',
      visualStyle: 'cutting_board',
    },
    {
      id: 'bf_s3',
      kind: 'line',
      from: [0.4, 3.92, -1.2],
      to: [2.834, 3.56, 0.366],
      surface: 'wood',
      speed: 1.8,
      label: 'トーストの はし',
      visualStyle: 'chute',
    },
    {
      id: 'bf_s4',
      kind: 'arcXZ',
      center: [4.0, -1.5],
      radius: 2.2,
      yStart: 3.56,
      yEnd: 3.30,
      angleStartDeg: 122,
      angleEndDeg: 80,
      surface: 'ceramic',
      speed: 1.8,
      label: 'きいろい マグカップ らせん',
      visualStyle: 'mug_rim_yellow',
    },
    {
      id: 'bf_s5',
      kind: 'line',
      from: [4.382, 3.30, 0.667],
      to: [8.4, 2.46, 0.6],
      surface: 'ceramic',
      speed: 1.8,
      label: 'かくざとう ロード',
      visualStyle: 'sugar_road',
    },
    {
      id: 'bf_s6',
      kind: 'line',
      from: [8.4, 2.46, 0.6],
      to: [9.82, 2.18, 0.6],
      surface: 'metal',
      speed: 1.3,
      label: 'ゴールの とい',
      visualStyle: 'chute',
    },
    {
      id: 'bf_s7',
      kind: 'drop',
      from: [9.82, 2.18, 0.6],
      to: [10.4, 0.45, 0.6],
      surface: 'metal',
      label: 'あきかん ゴール',
      visualStyle: 'can_drop',
    },
  ],
  gimmicks: [],
  stars: [
    { id: 'bf_star1', pos: [-4.2, 4.65, -1.2], segIndex: 1, segT: 0.5 },
    { id: 'bf_star2', pos: [3.58, 3.78, 0.66], segIndex: 4, segT: 0.5 },
    { id: 'bf_star3', pos: [9.11, 2.68, 0.6], segIndex: 6, segT: 0.5 },
  ],
  bumpers: [
    {
      id: 'bf_b1',
      segIndex: 0,
      segT: 0.34,
      lateralOffset: 0.39,
      radius: 0.105,
      height: 0.3,
      style: 'sugar_cube',
    },
    {
      id: 'bf_b2',
      segIndex: 2,
      segT: 0.28,
      lateralOffset: -0.39,
      radius: 0.105,
      height: 0.3,
      style: 'sugar_cube',
    },
    {
      id: 'bf_b3',
      segIndex: 5,
      segT: 0.24,
      lateralOffset: 0.39,
      radius: 0.105,
      height: 0.3,
      style: 'sugar_cube',
    },
  ],
});

const lagoon = sBend([-5.9, 1.51, -1], 1.6, 2.4, 0.385, {
  id: 'bath_s1', surface: 'soap', speed: 2, label: 'あわの くねくね', visualStyle: 'chute',
});
const dock: Vec3 = [FERRY.dock, FERRY.floor + 0.25, 0.6];
const quay: Vec3 = [FERRY.dock + FERRY.deck + FERRY.travel + 0.31, FERRY.pier + 0.24, 0.6];
const doorway: Vec3 = [LIFT.entry, 0.53, 0.6];
const cageX = LIFT.entry + LIFT.length - 0.25;
const upstairs: Vec3 = [LIFT.entry + LIFT.length + 0.06, LIFT.high + 0.25, 0.6];

export const BATH_COURSE: CourseDef = addUpperTrack({
  id: 'bath',
  name: UI_STRINGS.course_bath,
  accentColor: '#29B6F6',
  cardBg: '#E1F5FE',
  iconKind: 'bath',
  goalCanPos: [10.0, 0.85, 0.6],
  segments: [
    {
      id: 'bath_s0', kind: 'line', from: [-10.2, 2, -1], to: [-5.9, 1.51, -1],
      surface: 'soap', speed: 2.1, label: 'せっけん すべりだい', visualStyle: 'soap_slide',
    },
    ...lagoon.arcs,
    {
      id: 'bath_s2', kind: 'line', from: lagoon.to, to: dock,
      surface: 'soap', speed: 1.8, label: 'みずべの せっけん さか', visualStyle: 'soap_pier',
    },
    {
      id: 'bath_s3', kind: 'line', gap: true, from: dock, to: quay,
      surface: 'water', speed: 1, label: 'アヒル ボート わたし', visualStyle: 'duck_ferry',
    },
    {
      id: 'bath_s4', kind: 'line', from: quay, to: doorway,
      surface: 'ceramic', speed: 1.7, label: 'タイル さんばし', visualStyle: 'tile_pier',
    },
    {
      id: 'bath_s5', kind: 'line', gap: true, from: doorway, to: [cageX, LIFT.low + 0.27, 0.6],
      surface: 'metal', speed: 1, label: 'てんびんの かご', visualStyle: 'cage',
    },
    {
      id: 'bath_s6', kind: 'line', gap: true, from: [cageX, LIFT.low + 0.27, 0.6], to: [cageX, LIFT.high + 0.27, 0.6],
      surface: 'metal', speed: 1, label: 'シャワー てんびん リフト', visualStyle: 'cage',
    },
    {
      id: 'bath_s7', kind: 'line', gap: true, from: [cageX, LIFT.high + 0.27, 0.6], to: upstairs,
      surface: 'metal', speed: 1, label: 'リフトの でぐち', visualStyle: 'cage',
    },
    {
      id: 'bath_s8', kind: 'line', from: upstairs, to: [8.1, 2.36, 0.6],
      surface: 'soap', speed: 1.8, label: 'シャンプー スライダー', visualStyle: 'shampoo_slide',
    },
    {
      id: 'bath_s9', kind: 'line', from: [8.1, 2.36, 0.6], to: [9.42, 2.18, 0.6],
      surface: 'metal', speed: 1.6, label: 'ゴールの とい', visualStyle: 'chute',
    },
    {
      id: 'bath_s10', kind: 'drop', from: [9.42, 2.18, 0.6], to: [10, 0.45, 0.6],
      surface: 'metal', label: 'あきかん ゴール', visualStyle: 'can_drop',
    },
  ],
  gimmicks: [],
  stars: [
    { id: 'bath_star1', pos: [-4.1, 1.75, -0.2], segIndex: 1, segT: 1 },
    { id: 'bath_star2', pos: [1.4, 1.25, 0.6], segIndex: 4, segT: 0.5 },
    { id: 'bath_star3', pos: [7, 2.95, 0.6], segIndex: 9, segT: 0.5 },
  ],
  bumpers: [
    { id: 'bath_b1', segIndex: 2, segT: 0.5, lateralOffset: 0.39, radius: 0.11, height: 0.32, style: 'foam_bubble' },
    { id: 'bath_b2', segIndex: 9, segT: 0.35, lateralOffset: -0.39, radius: 0.11, height: 0.32, style: 'foam_bubble' },
    { id: 'bath_b3', segIndex: 9, segT: 0.7, lateralOffset: 0.39, radius: 0.11, height: 0.32, style: 'foam_bubble' },
  ],
});

export const COURSES: Record<CourseId, CourseDef> = {
  desk: DESK_COURSE,
  breakfast: BREAKFAST_COURSE,
  bath: BATH_COURSE,
};

export function getCourse(id: CourseId): CourseDef {
  return COURSES[id];
}

export function getNextCourseId(current: CourseId): CourseId {
  const idx = COURSE_ORDER.indexOf(current);
  return COURSE_ORDER[(idx + 1) % COURSE_ORDER.length];
}
