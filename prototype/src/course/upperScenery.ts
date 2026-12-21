import * as THREE from 'three';
import { computeSegmentFrame, getSegmentLength } from '../core/trackMath';
import type { CameraMode, CourseDef, Vec3 } from '../types';

const palettes = {
  desk: { bed: 0xffdc93, edge: 0xa8663a, rails: [0xf85e58, 0x2cb6a8, 0xffb72b, 0x617bce] },
  breakfast: { bed: 0xffefcf, edge: 0xcf803d, rails: [0xf77558, 0xfbb52c, 0x86b74b] },
  bath: { bed: 0xaff2ff, edge: 0x2694cb, rails: [0x41c5de, 0x6584e8, 0x22bea5] },
};

export function buildUpperScenery(
  course: CourseDef,
  group: THREE.Group,
  geometry: <T extends THREE.BufferGeometry>(g: T) => T,
  material: <T extends THREE.Material>(m: T) => T
) {
  const palette = palettes[course.id];
  const pieces: { index: number; samples: THREE.Vector3[]; mat: THREE.MeshStandardMaterial }[] = [];
  const towers = new Set<string>();
  const props: { center: THREE.Vector3; radius: number; mat: THREE.MeshStandardMaterial }[] = [];
  const setupProp = (mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>) => {
    mesh.material = material(mesh.material.clone());
    mesh.geometry.computeBoundingSphere();
    const bounds = mesh.geometry.boundingSphere!;
    const center = mesh.position.clone().add(bounds.center.clone().applyQuaternion(mesh.quaternion));
    props.push({ center, radius: bounds.radius, mat: mesh.material });
    group.add(mesh);
  };
  const paint = (color: number) => material(new THREE.MeshStandardMaterial({ color, roughness: 0.48 }));
  const white = paint(0xfff8e7);
  const trim = palette.rails.map(paint);
  const timber = paint(palette.edge);
  const glass = material(new THREE.MeshStandardMaterial({
    color: 0xa8eaff, transparent: true, opacity: 0.45, roughness: 0.15, depthWrite: false,
  }));

  function cylinder(x: number, y: number, z: number, top: number, base: number,
                    height: number, mat: THREE.MeshStandardMaterial, sides = 24) {
    const mesh = new THREE.Mesh(geometry(new THREE.CylinderGeometry(top, base, height, sides)), mat);
    mesh.position.set(x, y, z);
    setupProp(mesh);
  }

  // Toy-sized objects inside the spiral turns. Keep the lower tracks clear.
  function tower(x: number, z: number, top: number) {
    const key = x.toFixed(2) + '/' + z.toFixed(2);
    if (towers.has(key)) return;
    towers.add(key);
    if (course.id === 'desk') {
      if (x < 0) return;
      cylinder(x, top / 2, z, 0.49, 0.49, top, trim[2], 6);
      cylinder(x, top + 0.49, z, 0.115, 0.49, 1, white, 6);
      cylinder(x, top + 1.15, z, 0, 0.115, 0.32, trim[0], 6);
      for (let i = 0; i < 3; i++) cylinder(x, top - 0.4 - i * 0.22, z, 0.5, 0.5, 0.09, trim[0], 6);
    } else if (course.id === 'breakfast') {
      cylinder(x, (top - 1.5) / 2, z, 0.34, 0.47, top - 1.5, white);
      cylinder(x, top - 1.5, z, 1.55, 1.28, 0.17, white);
      for (let i = 0; i < 4; i++) {
        cylinder(x, top - 1.25 + i * 0.35, z, 1.13, 1.16, 0.28, timber);
        cylinder(x, top - 1.08 + i * 0.35, z, 1.07, 1.13, 0.09, trim[1]);
      }
      const butter = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.72, 0.15, 0.6)), paint(0xffeb81));
      butter.position.set(x, top + 0.1, z);
      butter.rotation.y = 0.45;
      setupProp(butter);
    } else {
      const color = trim[towers.size % trim.length];
      cylinder(x, (top - 1) / 2, z, 0.52, 0.55, top - 1, color);
      cylinder(x, top - 0.8, z, 0.35, 0.52, 0.4, color);
      cylinder(x, top - 0.38, z, 0.32, 0.32, 0.45, white);
      const pump = new THREE.Mesh(geometry(new THREE.BoxGeometry(1.26, 0.19, 0.4)), white);
      pump.position.set(x + 0.35, top - 0.08, z);
      setupProp(pump);
      for (let i = 0; i < 7; i++) {
        const bubble = new THREE.Mesh(geometry(new THREE.SphereGeometry(0.12 + i % 3 * 0.09, 12, 8)), glass);
        bubble.position.set(x + Math.sin(i * 3.8), top + 0.35 + i * 0.27, z + Math.cos(i * 2));
        group.add(bubble);
      }
    }
  }

  course.segments.slice(0, course.upperCount).forEach((seg, index) => {
    if (seg.kind !== 'arcXZ' && seg.kind !== 'line') return;
    if (seg.kind === 'arcXZ' && Math.abs(seg.angleEndDeg - seg.angleStartDeg) > 179) {
      tower(seg.center[0], seg.center[1], seg.yStart);
    }

    // A single mesh per piece including the channel, two rails and painted ticks.
    const steps = Math.ceil(getSegmentLength(seg) / 0.15);
    const samples: THREE.Vector3[] = [];
    const vertices: number[] = [];
    const colors: number[] = [];
    const rail = new THREE.Color(palette.rails[index % palette.rails.length]);
    const edge = new THREE.Color(palette.edge);
    const bed = new THREE.Color(palette.bed);
    const stripe = new THREE.Color(0xfffcf0);
    const profile = [
      [-0.67, -0.43], [-0.67, 0.025], [-0.59, 0.025], [-0.59, -0.18],
      [-0.44, -0.23], [-0.32, -0.244], [0, -0.25], [0.32, -0.244],
      [0.44, -0.23], [0.59, -0.18], [0.59, 0.025], [0.67, 0.025], [0.67, -0.43],
    ];
    let prev: THREE.Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
      const frame = computeSegmentFrame(seg, i / steps);
      const center = new THREE.Vector3(...frame.pos);
      const right = new THREE.Vector3(...frame.right);
      const up = new THREE.Vector3(...frame.up);
      if (i % 3 === 0) samples.push(center);
      const row = profile.map(([w, h]) => center.clone().addScaledVector(right, w).addScaledVector(up, h));
      if (i > 0) {
        const dash = i % 9 < 3;
        const shades = [rail, dash ? stripe : rail, rail, bed, dash ? stripe : bed, bed, bed,
          dash ? stripe : bed, bed, rail, dash ? stripe : rail, rail, edge];
        for (let j = 0; j < row.length; j++) {
          const k = (j + 1) % row.length;
          const c = shades[j];
          for (const v of [prev[j], prev[k], row[k], prev[j], row[k], row[j]]) {
            vertices.push(v.x, v.y, v.z);
            colors.push(c.r, c.g, c.b);
          }
        }
      }
      prev = row;
    }
    const geo = geometry(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = material(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.43, side: THREE.DoubleSide,
    }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
    pieces.push({ index, samples, mat });

    if (seg.kind === 'line') {
      // Wall brackets under straightaways keep the takeoffs supported.
      if (index === 0 || course.segments[index + 1]?.kind === 'jump' || course.segments[index - 1]?.kind === 'jump') {
        const frame = computeSegmentFrame(seg, index === 0 ? 0.12 : 0.7);
        const [x, y, z] = frame.pos;
        const bracket = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.19, 0.19, 7.03 + z)), timber);
        bracket.position.set(x, y - 0.51, (z - 5.97) / 2);
        group.add(bracket);
        const foot = new THREE.Mesh(geometry(new THREE.BoxGeometry(0.55, 0.87, 0.12)), trim[index % trim.length]);
        foot.position.set(x, y - 0.51, -6.4);
        group.add(foot);
      }

      // An alternating set of hoops marks each takeoff and landing.
      const launch = course.segments[index + 1]?.kind === 'jump';
      const landing = course.segments[index - 1]?.kind === 'jump';
      if (launch || landing || index === 0) {
        const hoop = geometry(new THREE.TorusGeometry(0.95, 0.061, 8, 24, Math.PI));
        for (let j = 0; j < 3; j++) {
          const frame = computeSegmentFrame(seg, launch ? 0.95 - j * 0.13 : 0.08 + j * 0.13);
          const arch = new THREE.Mesh(hoop, trim[j % trim.length]);
          arch.position.set(...frame.pos);
          arch.position.y -= 0.24;
          arch.rotation.y = Math.PI / 2;
          setupProp(arch);
        }
      }
    }
  });

  const ray = new THREE.Ray();
  return (index: number, mode: CameraMode, camera: THREE.Vector3, marble: Vec3) => {
    ray.origin.set(...marble);
    ray.direction.subVectors(camera, ray.origin);
    const distance = ray.direction.length();
    ray.direction.normalize();
    // Fade individual arches behind the marble, and supports across the sightline.
    for (const {center, radius, mat} of props) {
      const dx = center.x - marble[0], dz = center.z - marble[2];
      const along = dx * ray.direction.x + dz * ray.direction.z;
      const horizontalSq = 1 - ray.direction.y ** 2;
      const t = along / Math.max(0.01, horizontalSq);
      const gap = Math.hypot(dx - t * ray.direction.x, dz - t * ray.direction.z);
      const hides = mode !== 'overview' && t > 0 && t < distance + 0.35 &&
        gap < 1.15 && Math.abs(marble[1] + t * ray.direction.y - center.y) < radius + 0.35;
      if (mat.transparent === hides) continue;
      mat.transparent = hides;
      mat.depthWrite = !hides;
      mat.opacity = hides ? 0.08 : 1;
      mat.needsUpdate = true;
    }
    for (const piece of pieces) {
      const between = mode !== 'overview' && mode !== 'first' && piece.index !== index &&
        piece.samples.some(p => {
          const d = p.distanceTo(ray.origin);
          return d > 1.1 && d < distance + 0.7 && ray.distanceSqToPoint(p) < 0.76;
        });
      if (piece.mat.transparent === between) continue;
      piece.mat.transparent = between;
      piece.mat.depthWrite = !between;
      piece.mat.opacity = between ? 0.13 : 1;
      piece.mat.needsUpdate = true;
    }
  };
}
