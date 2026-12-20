import * as THREE from 'three';
import type { Vec3 } from '../types';

interface ParticleItem {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  age: number;
  maxAge: number;
  gravity: number;
  baseScale: number;
  kind: 'star' | 'bubble' | 'confetti' | 'ripple' | 'trail';
}

export class ParticleSystem {
  public readonly group = new THREE.Group();
  private items: ParticleItem[] = [];
  private readonly maxItems = 180;

  private starGeo = new THREE.OctahedronGeometry(0.14, 0);
  private bubbleGeo = new THREE.SphereGeometry(0.1, 10, 8);
  private trailGeo = new THREE.OctahedronGeometry(0.095, 0);
  private confettiGeo = new THREE.PlaneGeometry(0.18, 0.12);
  private rippleGeo = new THREE.RingGeometry(0.18, 0.28, 24);

  constructor() {
    this.rippleGeo.rotateX(-Math.PI / 2);
  }

  public spawnStarBurst(pos: Vec3, count: number, colorHex: number): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.45,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(this.starGeo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      const angle = (i / Math.max(count, 1)) * Math.PI * 2 + Math.random() * 0.4;
      const speed = 1.6 + Math.random() * 2.4;
      const vy = 1.6 + Math.random() * 2.2;
      this.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(angle) * speed, vy, Math.sin(angle) * speed),
        rotSpeed: new THREE.Vector3(4, 6, 5),
        age: 0,
        maxAge: 0.55 + Math.random() * 0.35,
        gravity: 6.2,
        baseScale: 0.75 + Math.random() * 0.55,
        kind: 'star',
      });
    }
  }

  public spawnBubbleBurst(pos: Vec3, count: number, rainbow = false): void {
    const palette = [0xffffff, 0xe1f5fe, 0xb3e5fc, 0xf8bbd0, 0xfff59d];
    for (let i = 0; i < count; i++) {
      const colorHex = rainbow ? palette[i % palette.length] : 0xffffff;
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.15,
        transparent: true,
        opacity: 0.72,
        roughness: 0.1,
      });
      const mesh = new THREE.Mesh(this.bubbleGeo, mat);
      mesh.position.set(
        pos[0] + (Math.random() - 0.5) * 0.4,
        pos[1] + (Math.random() - 0.5) * 0.2,
        pos[2] + (Math.random() - 0.5) * 0.4
      );
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.6 + Math.random() * 1.8;
      this.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * speed,
          1.2 + Math.random() * 2.2,
          Math.sin(angle) * speed
        ),
        rotSpeed: new THREE.Vector3(0, 0, 0),
        age: 0,
        maxAge: 0.7 + Math.random() * 0.55,
        gravity: -1.1, // 泡はふわっと浮かぶ
        baseScale: 0.55 + Math.random() * 0.75,
        kind: 'bubble',
      });
    }
  }

  public spawnSoapTrailBubble(pos: Vec3): void {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.68,
      roughness: 0.12,
    });
    const mesh = new THREE.Mesh(this.bubbleGeo, mat);
    mesh.position.set(
      pos[0] + (Math.random() - 0.5) * 0.16,
      pos[1] - 0.1,
      pos[2] + (Math.random() - 0.5) * 0.16
    );
    this.push({
      mesh,
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 0.3,
        0.55 + Math.random() * 0.45,
        (Math.random() - 0.5) * 0.3
      ),
      rotSpeed: new THREE.Vector3(0, 0, 0),
      age: 0,
      maxAge: 0.6,
      gravity: -0.4,
      baseScale: 0.6 + Math.random() * 0.4,
      kind: 'bubble',
    });
  }

  public spawnWaterRipple(pos: Vec3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.rippleGeo, mat);
    mesh.position.set(pos[0], Math.max(0.04, pos[1] - 0.1), pos[2]);
    this.push({
      mesh,
      vel: new THREE.Vector3(0, 0, 0),
      rotSpeed: new THREE.Vector3(0, 0, 0),
      age: 0,
      maxAge: 0.65,
      gravity: 0,
      baseScale: 1.0,
      kind: 'ripple',
    });
  }

  public spawnBoostTrail(
    pos: Vec3,
    tangent: Vec3,
    isFirstPerson = false
  ): void {
    const palette = [0xffb300, 0xff8f00, 0xffd54f, 0x29b6f6];
    const count = isFirstPerson ? 2 : 3;
    const tx = tangent[0];
    const tz = tangent[2];
    const hLen = Math.hypot(tx, tz) || 1;
    // 進行方向の右ベクトル
    const rx = -tz / hLen;
    const rz = tx / hLen;

    for (let i = 0; i < count; i++) {
      const colorHex = palette[Math.floor(Math.random() * palette.length)];
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.trailGeo, mat);
      const sideSign = i % 2 === 0 ? 1 : -1;
      const sideSpread = isFirstPerson
        ? sideSign * (0.32 + Math.random() * 0.22)
        : (Math.random() - 0.5) * 0.24;
      const backOffset = isFirstPerson ? 0.12 : 0.2;
      mesh.position.set(
        pos[0] - (tx / hLen) * backOffset + rx * sideSpread,
        pos[1] + (isFirstPerson ? 0.14 + Math.random() * 0.18 : (Math.random() - 0.5) * 0.18),
        pos[2] - (tz / hLen) * backOffset + rz * sideSpread
      );
      this.push({
        mesh,
        vel: new THREE.Vector3(
          -(tx / hLen) * (0.55 + Math.random() * 0.45) + (Math.random() - 0.5) * 0.25,
          0.2 + Math.random() * 0.35,
          -(tz / hLen) * (0.55 + Math.random() * 0.45) + (Math.random() - 0.5) * 0.25
        ),
        rotSpeed: new THREE.Vector3(6, 8, 5),
        age: 0,
        maxAge: 0.36 + Math.random() * 0.16,
        gravity: 0.15,
        baseScale: isFirstPerson ? 0.72 + Math.random() * 0.35 : 0.9 + Math.random() * 0.45,
        kind: 'trail',
      });
    }
  }

  public spawnGoalCelebration(pos: Vec3, isBath: boolean): void {
    if (isBath) {
      this.spawnBubbleBurst(pos, 36, true);
      return;
    }
    const colors = [0xff5252, 0xffd54f, 0x29b6f6, 0x66bb6a, 0xab47bc, 0xff8a65];
    for (let i = 0; i < 36; i++) {
      const color = colors[i % colors.length];
      const mat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.confettiGeo, mat);
      mesh.position.set(pos[0], pos[1] + 0.9, pos[2]);
      const angle = (i / 36) * Math.PI * 2 + Math.random() * 0.3;
      const speed = 1.4 + Math.random() * 2.8;
      this.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * speed,
          3.2 + Math.random() * 2.8,
          Math.sin(angle) * speed
        ),
        rotSpeed: new THREE.Vector3(
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10
        ),
        age: 0,
        maxAge: 1.4 + Math.random() * 0.7,
        gravity: 3.4,
        baseScale: 0.8 + Math.random() * 0.6,
        kind: 'confetti',
      });
    }
  }

  private push(item: ParticleItem): void {
    while (this.items.length >= this.maxItems) {
      const oldest = this.items.shift();
      if (oldest) this.removeItem(oldest);
    }
    item.mesh.scale.setScalar(item.baseScale);
    this.group.add(item.mesh);
    this.items.push(item);
  }

  private removeItem(item: ParticleItem): void {
    this.group.remove(item.mesh);
    if (Array.isArray(item.mesh.material)) {
      for (const m of item.mesh.material) m.dispose();
    } else {
      item.mesh.material.dispose();
    }
  }

  public update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += dt;
      if (it.age >= it.maxAge) {
        this.removeItem(it);
        this.items.splice(i, 1);
        continue;
      }
      const ratio = it.age / it.maxAge;
      it.vel.y -= it.gravity * dt;
      it.mesh.position.addScaledVector(it.vel, dt);
      it.mesh.rotation.x += it.rotSpeed.x * dt;
      it.mesh.rotation.y += it.rotSpeed.y * dt;
      it.mesh.rotation.z += it.rotSpeed.z * dt;

      if (it.kind === 'ripple') {
        it.mesh.scale.setScalar(it.baseScale * (1 + ratio * 3.8));
        const mat = it.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = (1 - ratio) * 0.8;
      } else if (it.kind === 'trail') {
        const s = it.baseScale * (1 - ratio * 0.85);
        it.mesh.scale.setScalar(Math.max(0.01, s));
        const mat = it.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = (1 - ratio) * 0.9;
      } else {
        const s = it.baseScale * (1 - ratio * 0.65);
        it.mesh.scale.setScalar(Math.max(0.01, s));
      }
    }
  }

  public clear(): void {
    for (const it of this.items) {
      this.removeItem(it);
    }
    this.items = [];
  }

  public dispose(): void {
    this.clear();
    this.starGeo.dispose();
    this.bubbleGeo.dispose();
    this.trailGeo.dispose();
    this.confettiGeo.dispose();
    this.rippleGeo.dispose();
  }
}
