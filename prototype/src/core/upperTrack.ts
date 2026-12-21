import type { CourseDef, SegmentDef, Vec3 } from '../types';
import { evaluateSegment } from './trackMath';

type LowerTrack = Omit<CourseDef, 'highlight' | 'upperCount'>;

// Build uphill from the fixed room props. Reverse each piece so physics and
// rendering share the same downhill path and matching horizontal tangents through the turns.
export function addUpperTrack(room: LowerTrack): CourseDef {
  const upper: SegmentDef[] = [];
  const surface = { desk: 'wood', breakfast: 'ceramic', bath: 'soap' } as const;
  let [x, y, z] = evaluateSegment(room.segments[0], 0);
  let heading = 180;
  const rad = (a: number) => a * Math.PI / 180;
  const piece = (label: string) => ({
    id: room.id + '_upper_' + upper.length, label,
    visualStyle: 'ribbon', surface: surface[room.id],
  });

  function straight(length: number, rise: number, speed: number, label: string, lift = 0) {
    const to: Vec3 = [x, y, z];
    x += Math.cos(rad(heading)) * length;
    z += Math.sin(rad(heading)) * length;
    y += rise;
    const from: Vec3 = [x, y, z];
    if (lift) {
      upper.unshift({ ...piece(label), kind: 'jump', from, to, surface: 'air',
        visualStyle: 'air_jump', jumpLift: lift, durationSec: Math.sqrt(8 * lift / 9.81) });
    } else {
      upper.unshift({ ...piece(label), kind: 'line', from, to, speed });
    }
  }

  // Short arcs keep projection unambiguous even on a multi-storey helix.
  function turn(degrees: number, radius: number, rise: number, speed: number, label: string) {
    const n = Math.ceil(Math.abs(degrees) / 180);
    let angle = heading - Math.sign(degrees) * 90;
    const cx = x - radius * Math.cos(rad(angle));
    const cz = z - radius * Math.sin(rad(angle));
    for (let i = 0; i < n; i++) {
      upper.unshift({ ...piece(label), kind: 'arcXZ', center: [cx, cz], radius, speed,
        angleStartDeg: angle + degrees / n, angleEndDeg: angle,
        yStart: y + rise / n, yEnd: y });
      angle += degrees / n;
      y += rise / n;
    }
    x = cx + radius * Math.cos(rad(angle));
    z = cz + radius * Math.sin(rad(angle));
    heading += degrees;
  }

  function weave(angle: number, radius: number, label: string) {
    turn(angle, radius, 0.32, 2.65, label);
    turn(-2 * angle, radius, 0.64, 2.45, label);
    turn(angle, radius, 0.32, 2.65, label);
  }

  let highlight: string;
  switch (room.id) {
    case 'desk':
      highlight = 'クレヨンの くねくねみち';
      turn(-180, 2.65, 1.15, 2.55, 'じょうぎの おりかえし');
      straight(6, 0.65, 3, 'えんぴつばし');
      straight(4, 0.35, 0, 'ノートごえ ジャンプ', 1.22);
      straight(8, 0.85, 3.6, 'いろえんぴつの すべりだい');
      turn(-540, 2.65, 4.2, 2.75, 'えんぴつの ぐるぐるタワー');
      straight(4.5, 0.45, 3.3, 'ペンケース ブリッジ');
      weave(63, 2.45, highlight);
      straight(5, 1, 3.1, 'クレヨンの さか');
      break;
    case 'breakfast':
      highlight = 'おさらの つづらおり';
      turn(-180, 2.9, 1.2, 2.5, 'スプーン カーブ');
      straight(5, 0.6, 3.4, 'ジャムの はし');
      weave(-60, 2.5, 'ミルクの なみ');
      straight(5.5, 0.8, 3.5, 'バター スライド');
      turn(-180, 2.9, 1.4, 2.75, 'パンケーキ ターン');
      straight(4, 0.45, 2.8, 'いちご レーン');
      straight(4.5, 0.45, 0, 'トースト ジャンプ', 1.35);
      straight(7.5, 1.15, 3.7, 'はちみつの さか');
      turn(-180, 2.9, 1.3, 2.45, highlight);
      straight(5, 0.55, 3.1, 'たまごの はし');
      straight(3.3, 0.3, 0, 'シュガー ジャンプ', 1.05);
      straight(7, 1.1, 3.6, 'こんがり トースト');
      break;
    case 'bath':
      highlight = 'ふたつの うずまき';
      turn(-540, 2.55, 4.05, 2.85, 'あわあわ トルネード');
      straight(4.5, 0.65, 3.4, 'シャワーの はし');
      weave(-65, 2.4, 'さざなみ スラローム');
      straight(5.5, 0.75, 3.6, 'せっけんの さか');
      turn(-540, 2.55, 4.05, 3.05, 'みずいろ うずまき');
      straight(6, 0.65, 3.2, 'しずく レーン');
      straight(4.2, 0.5, 0, 'しぶき ジャンプ', 1.25);
      straight(7, 1.1, 3.8, 'おおたき スライダー');
      break;
  }
  const shift = <T extends { segIndex: number }>(item: T) =>
    ({ ...item, segIndex: item.segIndex + upper.length });
  return { ...room, highlight, upperCount: upper.length,
    segments: [...upper, ...room.segments], gimmicks: room.gimmicks.map(shift),
    stars: room.stars.map(shift), bumpers: room.bumpers.map(shift) };
}
