import * as THREE from 'three';
import type { Vec3 } from '../types';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  age: number;
  maxAge: number;
  gravity: number;
  scale: number;
  ripple?: boolean;
}

/** Surfaces of the particles. Each look needs one shader, whatever the colour. */
const looks = {
  spark: (color: number) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45, roughness: 0.25 }),
  bubble: (color: number) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 0.15, transparent: true, opacity: 0.7, roughness: 0.1,
  }),
  splash: (color: number) => new THREE.MeshBasicMaterial({ color }),
  confetti: (color: number) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
  ripple: (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide }),
};
type Look = keyof typeof looks;

const between = (from: number, to: number) => from + Math.random() * (to - from);
const MAX_PARTICLES = 180, MAX_RIPPLES = 6;

/** Decoration only: nothing here touches the marbles or the machines. */
export class ParticleSystem {
  public readonly group = new THREE.Group();
  private items: Particle[] = [];
  /** Kept for the whole session. A new material would mean compiling its shader in the middle of a run. */
  private readonly materials = new Map<string, THREE.Material>();
  private ripples = 0;

  private readonly shapes = {
    spark: new THREE.OctahedronGeometry(0.14, 0),
    bubble: new THREE.SphereGeometry(0.1, 10, 8),
    splash: new THREE.SphereGeometry(0.1, 8, 6),
    confetti: new THREE.PlaneGeometry(0.18, 0.12),
    ripple: new THREE.RingGeometry(0.24, 0.28, 32).rotateX(-Math.PI / 2),
  };

  constructor() {
    // Unseen samples, so that the renderer can prepare every look in advance.
    for (const look of Object.keys(looks) as Look[]) {
      const sample = new THREE.Mesh(this.shapes[look], this.material(look, 0xffffff));
      sample.visible = false;
      this.group.add(sample);
    }
  }

  private material(look: Look, color: number, copy = 0): THREE.Material {
    const key = [look, color, copy].join();
    let material = this.materials.get(key);
    if (!material) this.materials.set(key, material = looks[look](color));
    return material;
  }

  private spawn(look: Look, color: number, pos: Vec3, vel: Vec3, rest: Omit<Particle, 'mesh' | 'vel' | 'spin' | 'age'> & { spin?: Vec3 }) {
    if (this.items.length >= MAX_PARTICLES) this.group.remove(this.items.shift()!.mesh);
    // Ripples fade one by one, all others share the material of their colour.
    const mesh = new THREE.Mesh(this.shapes[look], this.material(look, color, look === 'ripple' ? this.ripples++ % MAX_RIPPLES : 0));
    mesh.position.set(...pos);
    mesh.scale.setScalar(rest.scale);
    this.group.add(mesh);
    this.items.push({ ...rest, mesh, vel: new THREE.Vector3(...vel), spin: new THREE.Vector3(...(rest.spin ?? [0, 0, 0])), age: 0 });
  }

  /** Throw a number of particles outwards in all directions. */
  private burst(count: number, out: readonly [number, number], up: readonly [number, number], each: (vel: Vec3, i: number) => void) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + between(0, 0.4), speed = between(...out);
      each([Math.cos(angle) * speed, between(...up), Math.sin(angle) * speed], i);
    }
  }

  public spawnStarBurst(pos: Vec3, count: number, color: number): void {
    this.burst(count, [1.6, 4], [1.6, 3.8], vel => this.spawn('spark', color, pos, vel,
      { spin: [4, 6, 5], maxAge: between(0.55, 0.9), gravity: 6.2, scale: between(0.75, 1.3) }));
  }

  public spawnSoapTrailBubble([x, y, z]: Vec3): void {
    const near = () => between(-0.08, 0.08), drift = () => between(-0.15, 0.15);
    this.spawn('bubble', 0xffffff, [x + near(), y - 0.1, z + near()], [drift(), between(0.55, 1), drift()],
      { maxAge: 0.6, gravity: -0.4, scale: between(0.6, 1) });
  }

  /** A drop of water bursting. */
  public spawnSplash(pos: Vec3): void {
    this.burst(3, [0.5, 1.2], [0.7, 1.5], vel => this.spawn('splash', 0x9fe6ff, pos, vel,
      { maxAge: between(0.28, 0.42), gravity: 7, scale: between(0.24, 0.44) }));
  }

  public spawnWaterRipple(pos: Vec3): void {
    this.spawn('ripple', 0xffffff, pos, [0, 0, 0], { maxAge: 1.1, gravity: 0, scale: 0.8, ripple: true });
  }

  public spawnGoalCelebration([x, y, z]: Vec3, isBath: boolean): void {
    if (isBath) {
      const colors = [0xffffff, 0xe1f5fe, 0xb3e5fc, 0xf8bbd0, 0xfff59d];
      this.burst(36, [0.6, 2.4], [1.2, 3.4], (vel, i) => this.spawn('bubble', colors[i % colors.length],
        [x + between(-0.2, 0.2), y + between(-0.1, 0.1), z + between(-0.2, 0.2)], vel,
        { maxAge: between(0.7, 1.25), gravity: -1.1, scale: between(0.55, 1.3) }));
      return;
    }
    const colors = [0xff5252, 0xffd54f, 0x29b6f6, 0x66bb6a, 0xab47bc, 0xff8a65];
    this.burst(36, [1.4, 4.2], [3.2, 6], (vel, i) => this.spawn('confetti', colors[i % colors.length], [x, y + 0.9, z], vel,
      { spin: [between(-5, 5), between(-5, 5), between(-5, 5)], maxAge: between(1.4, 2.1), gravity: 3.4, scale: between(0.8, 1.4) }));
  }

  public update(dt: number): void {
    this.items = this.items.filter(item => {
      const { mesh, vel, spin, scale } = item;
      item.age += dt;
      if (item.age >= item.maxAge) {
        this.group.remove(mesh);
        return false;
      }
      const ratio = item.age / item.maxAge;
      vel.y -= item.gravity * dt;
      mesh.position.addScaledVector(vel, dt);
      mesh.rotation.set(mesh.rotation.x + spin.x * dt, mesh.rotation.y + spin.y * dt, mesh.rotation.z + spin.z * dt);
      if (item.ripple) {
        mesh.scale.setScalar(scale * (1 + ratio * 1.6));
        (mesh.material as THREE.Material).opacity = (1 - ratio) * 0.3;
      } else {
        mesh.scale.setScalar(scale * (1 - ratio * 0.65));
      }
      return true;
    });
  }

  public clear(): void {
    for (const { mesh } of this.items) this.group.remove(mesh);
    this.items = [];
  }

  public dispose(): void {
    this.clear();
    for (const shape of Object.values(this.shapes)) shape.dispose();
    for (const material of this.materials.values()) material.dispose();
  }
}
