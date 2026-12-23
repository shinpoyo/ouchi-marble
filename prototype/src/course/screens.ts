import * as THREE from 'three';
import type { Vec3 } from '../types';

/** A line of sight from something to be seen to the camera. */
interface Sight { origin: THREE.Vector3; distance: number; ray: THREE.Ray }

/** Something that fades while it stands between the camera and what is to be seen. */
export interface Screen {
  blocks(sight: Sight): boolean;
  mats: THREE.MeshStandardMaterial[];
  /** Panes disappear altogether. */
  glass?: THREE.Object3D[];
  /** Opacity that is left. */
  faint: number;
  /** Never fades while the marble is on this piece of the route. */
  index?: number;
  /** Never fades while something to be seen is inside. */
  box?: THREE.Box3;
}

/** Does a line of sight pass close to one of these points? */
export const nearPoints = (points: readonly THREE.Vector3[], reach: number) => ({ origin, distance, ray }: Sight) =>
  points.some(p => {
    const away = p.distanceTo(origin);
    return away > 1.1 && away < distance + 0.7 && ray.distanceSqToPoint(p) < reach * reach;
  });

/** Does a line of sight pass through a mesh or close to it? Or is the camera about to run into it? */
export function nearMesh(mesh: THREE.Mesh) {
  mesh.updateMatrix();
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox!.clone().expandByScalar(0.45), room = box.clone().expandByScalar(1.5);
  const inside = mesh.matrix.clone().invert();
  const line = new THREE.Ray(), hit = new THREE.Vector3();
  return ({ distance, ray }: Sight) => {
    line.copy(ray).applyMatrix4(inside);
    if (room.containsPoint(line.at(distance, hit))) return true;
    line.recast(0.9);
    return line.intersectBox(box, hit) !== null && hit.distanceTo(line.origin) < distance - 0.9;
  };
}

/** Thin out a cloud of points to about one per cell. */
export function spread(points: Iterable<Vec3>, cell = 0.6): THREE.Vector3[] {
  const cells = new Map<string, THREE.Vector3>();
  for (const p of points) {
    const key = p.map(v => Math.round(v / cell)).join();
    if (!cells.has(key)) cells.set(key, new THREE.Vector3(...p));
  }
  return [...cells.values()];
}

export function createScreens(screens: Screen[]) {
  const levels = screens.map(() => 1);

  function show(i: number, level: number) {
    levels[i] = level;
    const { mats, glass, faint } = screens[i];
    const whole = level > 0.99;
    for (const mat of mats) {
      if (mat.transparent === whole) {
        mat.transparent = !whole;
        mat.depthWrite = whole;
        mat.needsUpdate = true;
      }
      mat.opacity = whole ? 1 : faint + (1 - faint) * level;
    }
    for (const pane of glass ?? []) pane.visible = level > 0.5;
  }

  return {
    /** Let everything fade at once, or show it again. */
    fadeAll(hidden: boolean) {
      screens.forEach((_, i) => show(i, hidden ? 0 : 1));
    },

    /** `index` is the piece of the route the marble is on. Without subjects nothing fades. */
    update(index: number, camera: THREE.Vector3, subjects: readonly Vec3[], dt: number) {
      const sights = subjects.map(subject => {
        const origin = new THREE.Vector3(...subject);
        const distance = origin.distanceTo(camera);
        return { origin, distance, ray: new THREE.Ray(origin, camera.clone().sub(origin).divideScalar(distance)) };
      });
      screens.forEach((screen, i) => {
        const { index: own, box } = screen;
        const blocks = own !== index && !(box && sights.some(({ origin }) => box.containsPoint(origin))) &&
          sights.some(sight => screen.blocks(sight));
        const goal = blocks ? 0 : 1;
        if (levels[i] === goal) return;
        const next = levels[i] + Math.sign(goal - levels[i]) * dt * 7;
        show(i, THREE.MathUtils.clamp(next, 0, 1));
      });
    },
  };
}
