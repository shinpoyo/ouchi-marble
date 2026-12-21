import { DEFAULT_BALANCE_CONFIG } from '../balanceConfig';
import { jetFlight, waterFall } from '../core/mechanismPhysics';
import * as THREE from 'three';
import { keyOffsets, strikeCount, GATE_T, hasGate, MACHINE_SPAN, gateClearance, pulleyRadius, reelRadius, relayLayout, relayRadius, tileHeight, tileThickness } from '../core/machines';
import { computeSegmentFrame, getSegmentLength } from '../core/trackMath';
import type { GimmickDef, SegmentDef } from '../types';

const colors = [0xf54c40, 0xff8926, 0xffce28, 0x75c943, 0x05bbaa, 0x4389e3, 0x955dc5];
const cream = 0xfff7df, ink = 0x334566, gold = 0xffbd25, water = 0x35cfff;
const lane = DEFAULT_BALANCE_CONFIG.trackWidth;

// Model in track coordinates. The marble centre follows X, with its contact at Y = -0.25.
export function buildMachine(
  seg: SegmentDef, g: GimmickDef, parent: THREE.Group,
  geometry: <T extends THREE.BufferGeometry>(geo: T) => T,
  material: <T extends THREE.Material>(mat: T) => T
) {
  const kind = g.machine!;
  const keys = keyOffsets[kind];
  let pose: Record<string, number> = {};
  const value = (channel: string | number) => pose[g.id + ':' + channel] ?? 0;
  const f = computeSegmentFrame(seg, 0);
  const length = getSegmentLength(seg);
  const side = f.right[2] > 0 ? -1 : 1;
  const z = side * (lane / 2 + 0.47);
  const start = length * g.triggerT, end = length * GATE_T;
  const motions: (() => void)[] = [];
  const cube = geometry(new THREE.BoxGeometry());
  const drum = geometry(new THREE.CylinderGeometry(1, 1, 1, 20));
  const bead = geometry(new THREE.SphereGeometry(1, 10, 8));
  const paints = new Map<number, THREE.MeshStandardMaterial>();

  function place<T extends THREE.Object3D>(base: THREE.Group, obj: T, x: number, y: number, z: number) {
    obj.position.set(x, y, z);
    base.add(obj);
    return obj;
  }
  function pivot(base: THREE.Group, x: number, y: number, z: number) {
    return place(base, new THREE.Group(), x, y, z);
  }
  function shape(base: THREE.Group, geo: THREE.BufferGeometry, color: number,
                 x: number, y: number, z: number, w: number, h: number, d: number) {
    if (!paints.has(color)) paints.set(color, material(new THREE.MeshStandardMaterial({ color, roughness: 0.38 })));
    const mesh = new THREE.Mesh(geo, paints.get(color));
    mesh.scale.set(w, h, d);
    return place(base, mesh, x, y, z);
  }
  const box = (base: THREE.Group, color: number, x: number, y: number, z: number, w: number, h: number, d: number) =>
    shape(base, cube, color, x, y, z, w, h, d);
  const disc = (base: THREE.Group, color: number, x: number, y: number, z: number, r: number, depth: number) => {
    const mesh = shape(base, drum, color, x, y, z, r, depth, r);
    mesh.rotation.x = Math.PI / 2;
    return mesh;
  };
  const root = pivot(parent, ...f.pos);
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(...f.tangent), new THREE.Vector3(...f.up), new THREE.Vector3(...f.right)
  ));

  // All lines of pull are visible. Keep the cable tangent to each sheave.
  function tie(base: THREE.Group, color: number, x: number, y: number, zz: number,
               x2: number, y2: number, zz2: number, diameter = 0.042) {
    const length = Math.hypot(x2 - x, y2 - y, zz2 - zz);
    const rod = shape(base, drum, color, (x + x2) / 2, (y + y2) / 2, (zz + zz2) / 2,
      diameter / 2, length, diameter / 2);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(x2 - x, y2 - y, zz2 - zz).normalize());
    return rod;
  }
  function vertical(x: number, high: number, zz: number, baseY: () => number) {
    const cord = box(root, ink, x, 0, zz, 0.042, 1, 0.042);
    motions.push(() => {
      const low = baseY();
      cord.scale.y = high - low;
      cord.position.y = (high + low) / 2;
    });
  }

  const domino = kind === 'domino';
  const layout = relayLayout(length, g.triggerT);
  const shelf = domino ? 0.48 : 0;
  const radius = (end - start - 0.38) / 6;
  const cy = radius + 0.025;
  const lastWheel = end - 0.19 - radius;
  const cableZ = domino ? z + side * 0.23 : z - side * 0.27;
  const high = domino ? 1.45 : Math.max(1.52, 2 * radius + 0.18);

  // Teeth, spokes and hubs rotate as a unit. Batch repeated geometry on mobile.
  function batchWheel(wheel: THREE.Group) {
    const parts = new Map<THREE.BufferGeometry, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]>();
    wheel.updateMatrixWorld(true);
    const inverse = wheel.matrixWorld.clone().invert();
    wheel.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      const list = parts.get(child.geometry) ?? [];
      list.push(child);
      parts.set(child.geometry, list);
    });
    wheel.clear();
    const white = material(new THREE.MeshStandardMaterial({ roughness: 0.38 }));
    for (const [geo, list] of parts) {
      const batch = new THREE.InstancedMesh(geo, white, list.length);
      list.forEach((part, index) => {
        batch.setMatrixAt(index, new THREE.Matrix4().multiplyMatrices(inverse, part.matrixWorld));
        batch.setColorAt(index, part.material.color);
      });
      wheel.add(batch);
    }
  }

  if (hasGate(kind)) {
    const shelfEnd = domino ? layout.ballX - 0.27 : end;
    box(root, 0xd99357, (shelfEnd + start - 0.3) / 2, shelf - 0.33, z, shelfEnd - start + 0.3, 0.18, 0.83);
    if (domino) {
      for (const x of [start, shelfEnd - 0.18]) {
        box(root, ink, x, -0.35, z / 2, 0.12, 0.13, Math.abs(z));
        box(root, ink, x, -0.14, z, 0.12, 0.5, 0.12);
      }
    }
    const pad = pivot(root, start, -0.22, 0);
    box(pad, gold, 0, 0, z * 0.45, 0.32, 0.075, lane + 0.7);
    box(pad, colors[0], 0, 0.046, 0, 0.19, 0.018, lane * 0.75);
    const striker = pivot(root, start - 0.04, shelf - 0.18, z);
    const reach = kind === 'gears' ? cy + 0.18 : 0.54;
    box(striker, ink, 0, reach / 2, 0, 0.09, reach, 0.14);
    shape(striker, bead, colors[0], 0, reach, 0, 0.14, 0.14, 0.14);
    disc(root, gold, start - 0.04, shelf - 0.18, z, 0.105, 0.39);
    // Vertical pushrod links the pad under the track rim to the trip lever.
    const pinZ = z - side * 0.43;
    box(pad, gold, -0.04, shelf / 2 + 0.12, pinZ, 0.095, shelf + 0.28, 0.095);
    const arm = pivot(root, start - 0.04, shelf - 0.18, pinZ);
    disc(root, ink, start - 0.04, shelf - 0.18, (z + pinZ) / 2, 0.08, 0.6);
    box(arm, gold, 0, 0.092, 0, 0.07, 0.19, 0.09);
    disc(arm, colors[0], 0, 0.185, 0, 0.075, 0.12);
    const post = lane / 2 + 0.065;
    for (const zz of [-post, post]) {
      box(root, ink, end, 0.55, zz, 0.12, 1.72, 0.12);
      box(root, gold, end, 1.39, zz, 0.18, 0.15, 0.18);
    }
    const gate = pivot(root, end, 0, 0);
    box(gate, cream, 0, 0.12, 0, 0.12, 0.38, lane + 0.14);
    for (let i = -2; i <= 2; i++) {
      box(gate, colors[0], 0, 0.12, i * 0.188, 0.13, 0.36, 0.085).rotation.x = 0.31;
    }
    box(gate, gold, 0, 0.22, (cableZ + post * side) / 2, 0.12, 0.12, Math.abs(cableZ) - post + 0.16);
    vertical(end, high, cableZ, () => 0.22 + value('lift'));
    const stop = disc(root, colors[0], end, 1.32, -post, 0.142, 0.14);
    const go = disc(root, colors[3], end, 1.32, -post, 0.142, 0.14);
    stop.rotation.z = go.rotation.z = Math.PI / 2;
    motions.push(() => {
      const lever = Math.min(1.12, value('lever'));
      pad.position.y = -0.22 - 0.06 * lever;
      arm.rotation.z = -lever;
      striker.rotation.z = -lever;
      gate.position.y = value('lift');
      go.visible = gate.position.y >= gateClearance;
      stop.visible = !go.visible;
    });

    const feedX = domino ? layout.basketX : lastWheel + reelRadius;
    const left = feedX + pulleyRadius, right = end - pulleyRadius;
    const supportZ = z + side * 0.4;
    box(root, ink, end, (high - 0.28) / 2, supportZ, 0.09, high + 0.37, 0.09);
    box(root, ink, end, -0.3, supportZ / 2, 0.1, 0.1, Math.abs(supportZ));
    box(root, ink, (end + left) / 2, high, supportZ, end - left + 0.16, 0.09, 0.09);
    const rollers = domino ? [right] : [left, right];
    for (const x of rollers) {
      disc(root, ink, x, high, (supportZ + cableZ) / 2, 0.052, Math.abs(supportZ - cableZ));
      const sheave = pivot(root, x, high, cableZ);
      disc(sheave, ink, 0, 0, 0, pulleyRadius + 0.02, 0.1);
      disc(sheave, gold, 0, 0, 0, pulleyRadius - 0.02, 0.12);
      disc(sheave, cream, 0.09, 0, 0, 0.039, 0.14);
      motions.push(() => { sheave.rotation.z = value('lift') / pulleyRadius; });
    }
    if (!domino) {
      vertical(feedX, high, cableZ, () => cy);
      box(root, ink, (left + right) / 2, high + pulleyRadius, cableZ, right - left, 0.04, 0.04);
    }
  }

  if (domino) {
    const { first, pitch, run, ballX, basketX, fall, startY, drop } = layout;
    for (let i = 0; i < strikeCount.domino; i++) {
      const tile = pivot(root, first + i * pitch, shelf - 0.215, z);
      box(tile, colors[i], 0, tileHeight / 2, 0, tileThickness, tileHeight, 0.44);
      for (const y of [0.19, 0.6]) shape(tile, bead, cream, 0, y, 0, 0.069, 0.05, 0.05);
      motions.push(() => { tile.rotation.z = -value(i); });
    }
    const y0 = shelf + startY;
    const bottom = y0 - fall - drop;
    const lip = basketX - relayRadius - 0.026;
    for (const dz of [-0.105, 0.105]) {
      tie(root, ink, ballX - 0.17, y0 - 0.157, z + dz,
        lip, y0 - 0.197 - (lip - ballX) * fall / run, z + dz, 0.068);
    }
    box(root, 0xb67440, ballX - 0.11, shelf - 0.07, z, 0.13, 0.3, 0.31);
    box(root, 0xb67440, ballX - 0.2, shelf - 0.24, z, 0.39, 0.1, 0.35);
    const orb = pivot(root, ballX, y0, z);
    shape(orb, geometry(new THREE.SphereGeometry(1, 20, 14)), gold, 0, 0, 0, relayRadius, relayRadius, relayRadius);
    place(orb, new THREE.Mesh(geometry(new THREE.TorusGeometry(relayRadius - 0.009, 0.016, 6, 24)), paints.get(cream)), 0, 0, 0)
      .rotation.y = Math.PI / 2;
    // Guide the ball into the basket. The backstop stays on the frame as the cup descends.
    const stopX = basketX + relayRadius + 0.035;
    box(root, colors[0], stopX, bottom + drop + 0.04, z, 0.07, 0.31, 0.41);
    tie(root, ink, stopX, bottom + drop + 0.04, z + side * 0.18,
      end, bottom + drop + 0.04, z + side * 0.4, 0.075);
    const cup = pivot(root, basketX, bottom, z);
    shape(cup, drum, colors[4], 0, -0.216, 0, 0.27, 0.075, 0.27);
    const rim = geometry(new THREE.TorusGeometry(0.25, 0.035, 6, 24));
    place(cup, new THREE.Mesh(rim, paints.get(colors[4])), 0, -0.055, 0).rotation.x = Math.PI / 2;
    for (const dx of [-0.225, 0.225]) box(cup, colors[4], dx, -0.136, 0, 0.05, 0.17, 0.06);
    box(cup, gold, 0, 0.025, cableZ - z, 0.075, 0.35, 0.07);
    vertical(basketX, high, cableZ, () => bottom + 0.18 - value('lift'));
    motions.push(() => {
      const travel = value('run');
      orb.position.x = ballX + travel;
      orb.position.y = y0 - fall * travel / run - value('drop') - value('lift');
      orb.rotation.z = -travel / relayRadius;
      cup.position.y = bottom - value('lift');
    });
  } else if (kind === 'gears' || kind === 'bucket') {
    const wet = kind === 'bucket';
    box(root, ink, (start + end) / 2, cy, z + side * 0.24, end - start, 0.16, 0.15);
    for (let i = 0; i < 3; i++) {
      const cx = start + 0.19 + (1 + 2 * i) * radius;
      const wheel = pivot(root, cx, cy, z);
      const color = wet ? [0x20bbd0, 0x3778d5, gold][i] : [colors[0], gold, colors[4]][i];
      disc(wheel, color, 0, 0, 0, radius * 0.88, 0.22);
      for (let j = 0; j < 12; j++) {
        const a = j * Math.PI / 6;
        box(wheel, color, Math.cos(a) * radius * 0.94, Math.sin(a) * radius * 0.94, 0,
          radius * 0.32, radius * 0.24, 0.2).rotation.z = a;
        if (j % 3 === 0) disc(wheel, ink, Math.cos(a) * radius * 0.56, Math.sin(a) * radius * 0.56, 0, 0.1, 0.24);
      }
      if (i === 0 && wet) {
        // The falling stream strikes the clockwise side of the paddle wheel.
        for (let j = 0; j < 8; j++) {
          const paddle = pivot(wheel, 0, 0, -side * 0.23);
          paddle.rotation.z = j * Math.PI / 4;
          box(paddle, cream, radius * 0.71, 0, 0, radius * 0.52, 0.065, 0.21);
          box(paddle, colors[5], radius * 0.96, 0.04, 0, 0.07, 0.14, 0.21);
        }
      }
      if (i === 2) {
        const dz = cableZ - z;
        disc(wheel, gold, 0, 0, dz, reelRadius, 0.22);
        disc(wheel, ink, 0, 0, dz - side * 0.12, reelRadius + 0.045, 0.05);
        box(wheel, gold, 0, 0, dz - side * 0.15, 0.33, 0.055, 0.035);
      }
      disc(wheel, cream, 0, 0, 0, 0.17, 0.29);
      disc(wheel, ink, 0, 0, 0, 0.075, 0.33);
      batchWheel(wheel);
      motions.push(() => {
        const spin = value('spin');
        wheel.rotation.z = i % 2 ? Math.PI / 12 + spin : -spin;
      });
    }
    if (wet) {
      const lipX = start + 0.19 + radius * 1.65;
      const hingeX = lipX - 0.43;
      const bucket = pivot(root, hingeX, cy + radius * 0.68 + waterFall, z - side * 0.23);
      const behind = z + side * 0.31;
      tie(root, ink, start, -0.15, behind, hingeX, bucket.position.y, behind, 0.09);
      disc(root, gold, hingeX, bucket.position.y, z, 0.092, 0.93);
      // Pushrod between the release lever and the bucket crank.
      const rod = box(root, gold, 0, 0, z + side * 0.17, 0.066, 1, 0.072);
      const crank = pivot(root, hingeX, bucket.position.y, z + side * 0.17);
      box(crank, colors[0], -0.21, 0, 0, 0.42, 0.09, 0.09);
      motions.push(() => {
        const angle = value('lever');
        crank.rotation.z = -angle;
        const x1 = start - 0.04 + 0.17 * Math.sin(Math.min(1.12, angle));
        const y1 = -0.18 + 0.17 * Math.cos(Math.min(1.12, angle));
        const x2 = hingeX - 0.42 * Math.cos(angle);
        const y2 = bucket.position.y + 0.42 * Math.sin(angle);
        rod.scale.y = Math.hypot(x2 - x1, y2 - y1);
        rod.rotation.z = -Math.atan2(x2 - x1, y2 - y1);
        rod.position.x = (x1 + x2) / 2;
        rod.position.y = (y1 + y2) / 2;
      });
      shape(bucket, drum, colors[0], 0, 0, 0, 0.33, 0.6, 0.33);
      shape(bucket, drum, cream, 0, 0.28, 0, 0.36, 0.08, 0.36);
      const pool = shape(bucket, drum, water, 0, 0.32, 0, 0.3, 0.02, 0.3);
      motions.push(() => {
        bucket.rotation.z = -value('lever');
        pool.visible = value('lever') < 1.8;
      });
      for (let i = 0; i < strikeCount.bucket; i++) {
        const drop = shape(root, bead, water, 0, 0, z, 0.105, 0.17, 0.105);
        motions.push(() => {
          const t = Math.sqrt(value(i) / waterFall);
          drop.visible = t > 0 && t < 1;
          if (drop.visible) drop.position.set(lipX - 0.17 * (1 - t), bucket.position.y - value(i), bucket.position.z);
        });
      }
    }
  } else {
    if (kind !== 'fountains') {
      box(root, 0xb97a40, start + length * MACHINE_SPAN * 0.49, -0.35, z, length * 0.86, 0.16, 0.92);
    }
    keys.forEach((at, i) => {
      const x = start + length * MACHINE_SPAN * at;
      const color = colors[i];
      const width = length * MACHINE_SPAN / keys.length;
      const key = pivot(root, x, -0.244, 0);
      const sign = kind === 'fountains' ? (i % 2 ? -1 : 1) : side;
      box(key, color, 0, 0, 0, width * 0.65, 0.065, lane);
      box(key, gold, 0, 0, sign * 0.46, 0.104, 0.08, 0.51);
      const push = () => value('key' + i);
      motions.push(() => {
        key.position.y = -0.244 - 0.05 * push();
      });
      if (kind === 'chimes') {
        const bar = pivot(root, x, -0.1, z);
        box(root, ink, x, -0.17, z * 0.62, 0.16, 0.17, 0.16);
        box(bar, color, 0, 0.35, 0, width * 0.69, 1.19 - i * 0.093, 0.14);
        disc(bar, cream, 0, 0.36, 0, 0.065, 0.16);
        const hammer = pivot(root, x, -0.17, z * 0.62);
        box(hammer, 0xb86a31, 0, 0.29, 0, 0.046, 0.56, 0.046);
        shape(hammer, bead, gold, 0, 0.62, 0, 0.105, 0.105, 0.105);
        motions.push(() => {
          hammer.rotation.x = side * Math.min(0.274, 0.37 * push());
          bar.rotation.x = -side * value(i);
        });
      } else if (kind === 'flags') {
        const flag = pivot(root, x, -0.18, z * 0.74);
        disc(root, gold, x, -0.18, z * 0.74, 0.093, 0.22);
        box(flag, ink, 0, 0.39, 0, 0.05, 0.78, 0.05);
        box(flag, color, 0.2, 0.61, 0, 0.41, 0.33, 0.05);
        disc(flag, cream, 0.2, 0.61, 0, 0.092, 0.06);
        motions.push(() => { flag.rotation.z = 1.33 * (1 - value(i)); });
      } else if (kind === 'toast') {
        const oven = pivot(root, x, 0, z);
        oven.scale.setScalar(Math.min(1, width * 0.95));
        box(oven, [0x20baa9, colors[0], gold][i], 0, 0.02, 0, 0.95, 0.74, 0.69);
        box(oven, ink, 0, 0.39, 0, 0.82, 0.04, 0.3);
        disc(oven, cream, -0.23, 0.02, -side * 0.35, 0.11, 0.09);
        const latch = pivot(oven, 0.23, -0.22, -side * 0.38);
        box(oven, ink, 0.23, 0.015, -side * 0.35, 0.08, 0.54, 0.04);
        box(latch, gold, 0, 0, 0, 0.23, 0.09, 0.18);
        const toast = pivot(oven, 0, 0, 0);
        box(toast, 0xac531e, 0, 0, 0, 0.69, 0.68, 0.18);
        box(toast, 0xffd681, 0, 0, 0, 0.57, 0.56, 0.2);
        box(toast, 0xfff5ac, 0, 0, 0, 0.23, 0.2, 0.22).rotation.z = 0.35;
        motions.push(() => {
          latch.position.y = -0.22 - 0.048 * push() + 0.49 * Math.min(1, value(i) / 0.49);
          toast.position.y = 0.09 + value(i);
          toast.rotation.z = 0.22 * Math.max(0, value(i) - 0.54);
        });
      } else if (kind === 'fountains') {
        const bellows = shape(root, bead, color, x, -0.15, sign * 0.675, 0.19, 0.19, 0.17);
        shape(root, drum, ink, x, -0.29, sign * 0.675, 0.19, 0.08, 0.19);
        shape(root, drum, water, x, -0.08, -sign * 0.5, 0.17, 0.13, 0.17);
        motions.push(() => {
          bellows.scale.y = 0.16 - 0.095 * push();
          bellows.position.y = -0.25 + bellows.scale.y;
        });
        shape(root, drum, gold, x, -0.14, sign * (lane / 2 + 0.055), 0.105, 0.32, 0.105);
        for (let j = 0; j < 9; j++) {
          const drop = shape(root, bead, j % 3 ? water : 0xb6f6ff, x, 0, 0, 0.076, 0.103, 0.076);
          motions.push(() => {
            const speed = value('jet' + i);
            const duration = jetFlight(speed);
            const t = speed > 0 ? (value(i) / speed - j * 0.025) / duration : -1;
            drop.visible = t > 0 && t < 1;
            if (drop.visible) drop.position.set(x, speed * duration * t * (1 - t), sign * (lane / 2 + 0.055) * (1 - 2 * t));
          });
        }
      }
    });
  }

  return (_progress: number, _time: number, state: Record<string, number>) => {
    pose = state;
    for (const move of motions) move();
  };
}
