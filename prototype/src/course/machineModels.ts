import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { movingParts, OFF_STAGE, outline, type Part, type Rig, type RigBody } from '../core/rig';
import type { Vec3 } from '../types';
import { nearPoints, spread, type Screen } from './screens';

type Track = <T extends { dispose(): void }>(resource: T) => T;

/** Flat-shaded solid made of convex faces around a centre. */
function solid(faces: Vec3[][], centre: Vec3 = [0, 0, 0]) {
  const vertices: number[] = [];
  const [p, q, r, c] = Array.from({ length: 4 }, () => new THREE.Vector3());
  c.set(...centre);
  for (const face of faces) {
    p.set(...face[0]); q.set(...face[1]).sub(p); r.set(...face[2]).sub(p);
    const ring = q.cross(r).dot(p.sub(c)) > 0 ? face : [...face].reverse();
    for (let i = 1; i + 1 < ring.length; i++) vertices.push(...ring[0], ...ring[i], ...ring[i + 1]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.computeVertexNormals();
  return geo;
}

/** A box whose edges are cut so that they catch the light. */
function chamferedBox(size: readonly number[]) {
  const e = Math.min(0.022, 0.24 * Math.min(...size));
  const point = (axis: number, signs: readonly number[]): Vec3 =>
    [0, 1, 2].map(k => signs[k] * (size[k] / 2 - (k === axis ? 0 : e))) as unknown as Vec3;
  const ends = [-1, 1];
  const signs = (axis: number, s: number, u: number, v: number) => {
    const out = [0, 0, 0];
    out[axis] = s; out[(axis + 1) % 3] = u; out[(axis + 2) % 3] = v;
    return out;
  };
  const faces: Vec3[][] = [];
  for (const axis of [0, 1, 2]) for (const s of ends) {
    faces.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => point(axis, signs(axis, s, u, v))));
    // The strip between this face and the next one, and the corners at both ends of it.
    const next = (axis + 1) % 3;
    for (const u of ends) faces.push([[axis, -1], [axis, 1], [next, 1], [next, -1]]
      .map(([a, v]) => point(a, signs(axis, s, u, v))));
  }
  for (const x of ends) for (const y of ends) for (const z of ends) {
    faces.push([0, 1, 2].map(axis => point(axis, [x, y, z])));
  }
  return solid(faces);
}

function rod(radius: number, length: number) {
  const sides = radius > 0.2 ? 32 : radius > 0.08 ? 20 : 10;
  if (radius < 0.08) return new THREE.CylinderGeometry(radius, radius, length, sides);
  const e = Math.min(0.02, length * 0.25);
  const ring = (top: number, bottom: number, height: number, y: number, open = true) =>
    new THREE.CylinderGeometry(top, bottom, height, sides, 1, open).translate(0, y, 0);
  return mergeGeometries([
    ring(radius, radius, length - 2 * e, 0),
    ring(radius - e, radius, e, (length - e) / 2),
    ring(radius, radius - e, e, (e - length) / 2),
    ...[1, -1].map(s => new THREE.CircleGeometry(radius - e, sides).rotateX(-s * Math.PI / 2).translate(0, s * length / 2, 0)),
  ]);
}

function shapeOf({ shape, size, points }: Part): THREE.BufferGeometry {
  switch (shape) {
    case 'box': return chamferedBox(size);
    case 'rod': return rod(size[0], size[1]);
    case 'ball': return new THREE.SphereGeometry(size[0], size[0] > 0.12 ? 24 : 14, size[0] > 0.12 ? 18 : 10);
    case 'hull': {
      // Two copies of one outline, back and front.
      const n = points!.length / 2;
      const centre = [0, 1, 2].map(k => points!.reduce((sum, p) => sum + p[k], 0) / (2 * n)) as unknown as Vec3;
      const sides = Array.from({ length: n }, (_, i) => {
        const k = (i + 1) % n;
        return [points![i], points![k], points![n + k], points![n + i]];
      });
      return solid([points!.slice(0, n), points!.slice(n), ...sides], centre);
    }
  }
}

/** Melt the visible parts of a body into one mesh, in the frame of the body. */
function melt(parts: Part[], place?: THREE.Matrix4) {
  const tint = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  return parts.map(part => {
    const raw = shapeOf(part);
    const geo = raw.index ? raw.toNonIndexed() : raw;
    geo.deleteAttribute('uv');
    matrix.compose(new THREE.Vector3(...part.at), new THREE.Quaternion(...part.turn), one);
    geo.applyMatrix4(place ? matrix.premultiply(place) : matrix);
    tint.set(part.color!);
    const count = geo.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
    return geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  });
}

export interface MachineView {
  /** Poses of all moving parts, blended between two steps of the solver. */
  update(before: Float32Array, now: Float32Array, alpha: number): void;
  /** The machines themselves, as things that may block the view. */
  screens: Screen[];
}

/** Draws the very parts the solver moves: one mesh per rigid body and nothing else. */
export function buildMachines(
  rigs: readonly Rig[], parent: THREE.Group, track: Track, skins: ReadonlyMap<string, THREE.Object3D>
): MachineView {
  // One material per machine, so that each can fade by itself.
  const screens = new Map(rigs.map(rig => {
    const seen = rig.bodies.filter(b => !b.options.drop).flatMap(outline);
    const box = new THREE.Box3().setFromPoints(seen.map(p => new THREE.Vector3(...p)));
    const mats = [track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }))];
    return [rig, { blocks: nearPoints(spread(seen), 0.8), mats, glass: [] as THREE.Object3D[], faint: 0.08, box }];
  }));
  const clear = track(new THREE.MeshStandardMaterial({
    vertexColors: true, transparent: true, opacity: 0.24, roughness: 0.08, depthWrite: false,
  }));
  const water = track(new THREE.MeshStandardMaterial({
    color: 0x3fc8ff, emissive: 0x0b74b8, emissiveIntensity: 0.3, roughness: 0.04, transparent: true, opacity: 0.86,
  }));

  function meshes(target: THREE.Object3D, rig: Rig, bodies: RigBody[], fixed: boolean) {
    const { mats: [paint], glass: panes } = screens.get(rig)!;
    for (const glass of [false, true]) {
      const parts = bodies.flatMap(body => {
        const place = fixed ? new THREE.Matrix4().compose(new THREE.Vector3(...body.position),
          new THREE.Quaternion(...body.rotation), new THREE.Vector3(1, 1, 1)) : undefined;
        return melt(body.parts.filter(p => p.color !== undefined && p.glass === glass), place);
      });
      if (!parts.length) continue;
      const mesh = new THREE.Mesh(track(mergeGeometries(parts)), glass ? clear : paint);
      mesh.receiveShadow = !glass;
      if (glass) {
        mesh.renderOrder = 3;
        panes.push(mesh);
      }
      if (fixed) { mesh.matrixAutoUpdate = false; mesh.updateMatrix(); }
      target.add(mesh);
      for (const part of parts) part.dispose();
    }
  }

  for (const rig of rigs) meshes(parent, rig, rig.bodies.filter(b => b.options.fixed), true);

  const moving = movingParts(rigs);
  const drops = moving.filter(body => body.options.drop);
  const spray = new THREE.InstancedMesh(track(new THREE.SphereGeometry(1, 14, 10)), water, Math.max(1, drops.length));
  spray.count = drops.length;
  spray.frustumCulled = false;
  parent.add(spray);

  let drop = 0;
  const actors = moving.map(body => {
    if (body.options.drop) return { slot: drop++, radius: body.parts[0].size[0] };
    const skin = skins.get(body.name);
    const node = skin ?? new THREE.Group();
    if (!skin) meshes(node, body.rig, [body], false);
    node.matrixAutoUpdate = false;
    parent.add(node);
    return { node };
  });

  const shown = new Float32Array(moving.length * 7).fill(NaN);
  const up = new THREE.Vector3(0, 1, 0);
  const path = new THREE.Vector3(), scale = new THREE.Vector3(), at = new THREE.Vector3();
  const spin = new THREE.Quaternion(), matrix = new THREE.Matrix4();
  return {
    screens: [...screens.values()],
    update(before, now, alpha) {
      actors.forEach((actor, i) => {
        const k = i * 7;
        // A drop that left the pipe or burst just now has no path to blend.
        const jump = Math.min(before[k + 1], now[k + 1]) < OFF_STAGE / 2;
        let still = true;
        for (let j = k; j < k + 7; j++) {
          const value = Math.fround(jump ? now[j] : before[j] + (now[j] - before[j]) * alpha);
          if (value !== shown[j]) { shown[j] = value; still = false; }
        }
        if (still) return;
        if (actor.node) {
          const { node } = actor;
          node.position.set(shown[k], shown[k + 1], shown[k + 2]);
          node.quaternion.set(shown[k + 3], shown[k + 4], shown[k + 5], shown[k + 6]).normalize();
          node.updateMatrix();
          return;
        }
        // Falling water stretches along its path.
        const { slot, radius } = actor;
        path.set(now[k] - before[k], now[k + 1] - before[k + 1], now[k + 2] - before[k + 2]);
        const speed = jump ? 0 : path.length() * 60;
        const long = 1 + Math.min(1, Math.max(0, speed - 0.6) * 0.16);
        spin.setFromUnitVectors(up, speed > 0.6 ? path.normalize() : up);
        scale.set(radius / Math.sqrt(long), radius * long, radius / Math.sqrt(long));
        spray.setMatrixAt(slot!, matrix.compose(at.set(shown[k], shown[k + 1], shown[k + 2]), spin, scale));
        spray.instanceMatrix.needsUpdate = true;
      });
    },
  };
}
