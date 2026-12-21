import * as THREE from 'three';
import { cues, GATE_T, hasGate, MACHINE_SPAN, UNLATCH } from '../core/machines';
import { computeSegmentFrame, getSegmentLength } from '../core/trackMath';
import type { GimmickDef, SegmentDef } from '../types';

const colors = [0xf54c40, 0xff8926, 0xffce28, 0x75c943, 0x05bbaa, 0x4389e3, 0x955dc5];
const cream = 0xfff7df, ink = 0x334566, gold = 0xffbd25, water = 0x35cfff;
const { smoothstep } = THREE.MathUtils;

// Model in track coordinates. The marble centre follows X, with its contact at Y = -0.25.
export function buildMachine(
  seg: SegmentDef, g: GimmickDef, parent: THREE.Group,
  geometry: <T extends THREE.BufferGeometry>(geo: T) => T,
  material: <T extends THREE.Material>(mat: T) => T
) {
  const kind = g.machine!;
  const timing = cues[kind];
  const f = computeSegmentFrame(seg, 0);
  const length = getSegmentLength(seg);
  const side = f.right[2] > 0 ? -1 : 1;
  const z = side * 1.04;
  const start = length * g.triggerT, end = length * GATE_T;
  const motions: ((p: number) => void)[] = [];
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

  if (hasGate(kind)) {
    box(root, 0xd99357, (end + start) / 2, -0.33, z, end - start + 0.65, 0.18, 0.98);
    const pad = pivot(root, start, -0.22, 0);
    box(pad, gold, 0, 0, z * 0.45, 0.32, 0.075, 1.91);
    box(pad, colors[0], 0, 0.046, 0, 0.19, 0.018, 0.77);
    const striker = pivot(root, start - 0.04, -0.18, z);
    box(striker, ink, 0, 0.27, 0, 0.09, 0.54, 0.14);
    shape(striker, bead, colors[0], 0, 0.54, 0, 0.15, 0.15, 0.15);

    // Sliding barrier with a counterweight and red/green signal.
    for (const post of [-0.66, 0.66]) {
      box(root, ink, end, 0.54, post, 0.13, 1.7, 0.13);
      box(root, gold, end, 1.38, post, 0.19, 0.15, 0.19);
    }
    const gate = pivot(root, end, 0, 0);
    box(gate, cream, 0, 0.12, 0, 0.12, 0.38, 1.36);
    for (let i = -2; i <= 2; i++) {
      box(gate, colors[0], 0, 0.12, i * 0.27, 0.13, 0.36, 0.12).rotation.x = 0.31;
    }
    const stop = disc(root, colors[0], end, 1.18, z, 0.18, 0.13);
    const go = disc(root, colors[3], end, 1.18, z, 0.18, 0.13);
    box(root, ink, end, 1.18, z * 0.83, 0.09, 0.09, 0.47);
    const weight = box(root, gold, end, 0.94, z, 0.19, 0.29, 0.21);
    const cord = box(root, ink, end, 1, z, 0.035, 1, 0.035);
    motions.push(p => {
      pad.position.y = -0.22 - 0.07 * smoothstep(p, 0, 0.055);
      striker.rotation.z = -1.12 * smoothstep(p, 0, 0.095);
      const lift = smoothstep(p, 0.72, 0.96);
      gate.position.y = 0.95 * lift;
      weight.position.y = 0.94 - lift * 0.98;
      cord.scale.y = 1.18 - weight.position.y;
      cord.position.y = 1.18 - cord.scale.y / 2;
      go.visible = p >= UNLATCH;
      stop.visible = !go.visible;
    });
  }

  if (kind === 'domino') {
    const pitch = (end - start - 0.27) / timing.length;
    timing.forEach((at, i) => {
      const tile = pivot(root, start + 0.27 + i * pitch, -0.215, z);
      box(tile, colors[i % colors.length], 0, 0.39, 0, 0.125, 0.78, 0.48);
      for (const y of [0.19, 0.6]) {
        shape(tile, bead, cream, 0, y, 0, 0.077, 0.057, 0.057);
      }
      motions.push(p => { tile.rotation.z = -1.28 * smoothstep(p, at, at + 0.14); });
    });
  } else if (kind === 'gears' || kind === 'bucket') {
    const wet = kind === 'bucket';
    const radius = (end - start - 0.38) / 6;
    const cy = radius + 0.025;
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
      disc(wheel, cream, 0, 0, 0, 0.17, 0.29);
      disc(wheel, ink, 0, 0, 0, 0.075, 0.33);
      motions.push(p => {
        const spin = smoothstep(p, wet ? 0.26 : 0.05, 0.91) * Math.PI * 2;
        wheel.rotation.z = i % 2 ? Math.PI / 12 + spin : -spin;
      });
    }
    if (wet) {
      const bucket = pivot(root, start + 0.2, cy + radius + 0.62, z);
      box(root, ink, start + 0.2, bucket.position.y / 2, z + side * 0.36, 0.08, bucket.position.y + 0.48, 0.09);
      shape(bucket, drum, colors[0], 0, 0, 0, 0.33, 0.6, 0.33);
      shape(bucket, drum, cream, 0, 0.28, 0, 0.36, 0.08, 0.36);
      const pool = shape(bucket, drum, water, 0, 0.32, 0, 0.3, 0.02, 0.3);
      motions.push(p => {
        bucket.rotation.z = -1.87 * (smoothstep(p, 0, 0.23) - smoothstep(p, 0.68, 0.95));
        pool.visible = p < 0.65;
      });
      timing.forEach(at => {
        const drop = shape(root, bead, water, 0, 0, z, 0.105, 0.17, 0.105);
        motions.push(p => {
          const t = (p - at) / 0.16;
          drop.visible = t >= 0 && t < 1;
          if (drop.visible) drop.position.set(start + 0.55 + t * 0.57, bucket.position.y - t * t * 1.13, z - side * 0.21);
        });
      });
    }
  } else {
    timing.forEach((at, i) => {
      const x = start + length * MACHINE_SPAN * at;
      const color = colors[i];
      const width = length * MACHINE_SPAN / timing.length;
      const key = box(root, color, x, -0.247, 0, width * 0.65, 0.065, 1.1);
      motions.push(p => { key.position.y = -0.247 - 0.045 * Math.sin(Math.PI * smoothstep(p, at, at + 0.12)); });
      if (kind === 'chimes') {
        const bar = pivot(root, x, -0.1, z);
        box(bar, color, 0, 0.35, 0, width * 0.69, 1.19 - i * 0.093, 0.14);
        disc(bar, cream, 0, 0.36, 0, 0.065, 0.16);
        const hammer = pivot(root, x, -0.17, z * 0.62);
        box(hammer, 0xb86a31, 0, 0.29, 0, 0.046, 0.56, 0.046);
        shape(hammer, bead, gold, 0, 0.62, 0, 0.105, 0.105, 0.105);
        motions.push(p => {
          hammer.rotation.x = side * 0.42 * Math.sin(Math.PI * smoothstep(p, at - 0.04, at + 0.04));
          bar.rotation.x = -side * 0.29 * Math.sin(Math.PI * smoothstep(p, at, at + 0.105));
        });
      } else if (kind === 'flags') {
        const flag = pivot(root, x, -0.18, z * 0.74);
        box(flag, ink, 0, 0.54, 0, 0.045, 1.08, 0.045);
        box(flag, color, 0.23, 0.88, 0, 0.48, 0.37, 0.05);
        disc(flag, cream, 0.23, 0.88, 0, 0.11, 0.06);
        motions.push(p => { flag.scale.y = 0.15 + smoothstep(p, at, at + 0.1); });
      } else if (kind === 'toast') {
        const oven = pivot(root, x, 0, z);
        oven.scale.setScalar(Math.min(1, width * 0.95));
        box(oven, [0x20baa9, colors[0], gold][i], 0, 0.02, 0, 0.95, 0.74, 0.69);
        box(oven, ink, 0, 0.39, 0, 0.82, 0.04, 0.3);
        disc(oven, cream, -0.23, 0.02, -side * 0.35, 0.11, 0.09);
        const toast = pivot(oven, 0, 0, 0);
        box(toast, 0xac531e, 0, 0, 0, 0.69, 0.68, 0.18);
        box(toast, 0xffd681, 0, 0, 0, 0.57, 0.56, 0.2);
        box(toast, 0xfff5ac, 0, 0, 0, 0.23, 0.2, 0.22).rotation.z = 0.35;
        motions.push(p => {
          const t = smoothstep(p, at, at + 0.31);
          toast.position.y = 0.09 + 0.54 * t + 3.4 * t * (1 - t);
          toast.rotation.z = 0.23 * Math.sin(Math.PI * t);
        });
      } else if (kind === 'fountains') {
        const sign = i % 2 ? -1 : 1;
        shape(root, drum, gold, x, -0.14, sign * 0.65, 0.105, 0.32, 0.105);
        for (let j = 0; j < 9; j++) {
          const drop = shape(root, bead, j % 3 ? water : 0xb6f6ff, x, 0, 0, 0.076, 0.103, 0.076);
          motions.push(p => {
            const t = (p - at - j * 0.011) / 0.15;
            drop.visible = t >= 0 && t < 1;
            if (drop.visible) drop.position.set(x, 4.8 * t * (1 - t), sign * 0.65 * (1 - 2 * t));
          });
        }
      }
    });
  }

  let last = -1;
  return (progress: number) => {
    if (last === progress) return;
    for (const move of motions) move(progress);
    last = progress;
  };
}
