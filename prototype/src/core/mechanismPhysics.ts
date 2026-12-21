import type { GimmickDef, SegmentDef } from '../types';
import { GATE_T, hasGate, keyOffsets, strikeCount } from './machines';
import { clamp, getSegmentLength } from './trackMath';

const gravity = 9.81;
const tileHeight = 0.78;
export const jetSpeed = Math.sqrt(2 * gravity * 1.18);
export const jetFlight = (speed: number) => 2 * speed / gravity;
export const waterFall = 1.13;

class Axis {
  x = 0;
  v = 0;
  step(dt: number, acceleration: number, damping: number) {
    this.v = (this.v + acceleration * dt) / (1 + damping * dt);
    this.x += this.v * dt;
  }
  stop(limit: number) {
    if (this.x >= limit) {
      this.x = limit;
      this.v = 0;
    }
  }
}

// Independent constrained coordinates. Rapier supplies the marble contacts and
// takes the barrier height back on each substep. No animation clock is used.
export class Mechanism {
  private axes: Axis[];
  private jetVelocities: number[] = [];
  private pressed = new Set<number>();
  private drive = new Axis();
  private gate = new Axis();
  private lever = new Axis();
  private released = false;
  private impacts = 0;
  private length: number;
  private slope: number;
  private resting = false;

  constructor(readonly def: GimmickDef, seg: SegmentDef) {
    this.length = getSegmentLength(seg);
    this.slope = seg.kind === 'line' ? Math.asin((seg.from[1] - seg.to[1]) / this.length) : 0;
    this.axes = Array.from({ length: def.machine ? strikeCount[def.machine] : 1 }, () => new Axis());
  }

  get lift() { return this.gate.x; }
  get started() { return this.pressed.size > 0; }
  get closedBridge() { return this.def.soundKind === 'bridge' && this.lever.x >= 0.59; }

  contact(index: number, speed: number, mass: number) {
    if (this.pressed.has(index)) return 0;
    // Inelastic engagement with the reflected mass of the pressure key.
    // Springs and gravity power the rest of the mechanism.
    const keyMass = hasGate(this.def.machine) ? 0.006 : 0.0018;
    const transferred = mass * keyMass * speed / (mass + keyMass);
    this.pressed.add(index);
    const kind = this.def.machine;
    const impulse = clamp(transferred / keyMass, 0.3, 5);
    if (hasGate(kind) || !kind) {
      // Pressure lever, with a preloaded return spring.
      this.lever.v = 1.2 * impulse;
      return transferred;
    }
    const a = this.axes[index];
    this.impacts++;
    if (kind === 'toast') a.v = 4.65 + impulse * 0.17;
    if (kind === 'chimes') a.v = 1.9 * impulse;
    if (kind === 'flags') a.v = impulse;
    if (kind === 'fountains') {
      a.v = jetSpeed + 0.08 * (impulse - 3);
      this.jetVelocities[index] = a.v;
    }
    return transferred;
  }

  private dominoes(dt: number) {
    const spacing = (this.length * (GATE_T - this.def.triggerT) - 0.27) / this.axes.length;
    // Rotation about the lower edge. The tip must reach the next face before
    // angular momentum can transfer. Equal inertias, restitution 0.6.
    const contact = Math.asin((spacing - 0.125) / tileHeight);
    for (let i = 0; i < this.impacts; i++) {
      const tile = this.axes[i];
      if (tile.x >= 1.3) continue;
      tile.step(dt, 1.5 * gravity / tileHeight * Math.sin(tile.x + this.slope), 0.32);
      if (i === this.impacts - 1 && tile.x >= contact) {
        const next = this.axes[i + 1];
        if (next) {
          next.v = tile.v * 0.8;
          tile.v *= 0.2;
          this.impacts++;
        } else this.released = true;
      }
      tile.stop(1.3);
    }
  }

  private gearTrain(dt: number) {
    // Gear ratios 1:-1:1, reflected inertia of three solid disks.
    const r = (this.length * (GATE_T - this.def.triggerT) - 0.38) / 6;
    const inertia = 3 * 0.5 * 0.08 * r * r;
    if (this.def.machine === 'bucket') {
      // Successive parcels leave the tilting lip, then transfer momentum to a paddle.
      for (let i = 0; i < this.axes.length; i++) {
        const drop = this.axes[i];
        if (this.lever.x < 0.76 + i * 0.21 || drop.x >= waterFall) continue;
        drop.step(dt, gravity, 0);
        if (drop.x >= waterFall) {
          this.drive.v += 0.032 * r * Math.max(0, drop.v - this.drive.v * r) / inertia;
          this.impacts++;
          drop.stop(waterFall);
        }
      }
    }
    this.drive.step(dt, 0, 0.98);
    if (this.def.machine === 'gears') this.impacts = Math.min(10, Math.floor(this.drive.x / (Math.PI / 6)));
    if (this.drive.x >= 2.3) this.released = true;
  }

  step(dt: number, out: Record<string, number>) {
    if (!this.started || this.resting) return;
    const { id, machine: kind } = this.def;
    if (!kind) {
      // Gravity torque on the butter knife about its handle.
      this.lever.step(dt, 1.5 * gravity / 4.02 * Math.cos(0.49 - this.lever.x), 1.4);
      this.lever.stop(0.59);
      out[id] = this.lever.x / 0.59;
      this.resting = this.closedBridge;
      return;
    }
    if (hasGate(kind)) {
      const wet = kind === 'bucket';
      const limit = wet ? 1.91 : 1.12;
      const old = this.lever.x;
      this.lever.step(dt, 48 * (limit - old), 3.8);
      this.lever.stop(limit);
      if (old < 0.4 && this.lever.x >= 0.4) {
        if (kind === 'domino') {
          this.axes[0].v = this.lever.v * 1.45;
          this.impacts = 1;
        } else if (!wet) this.drive.v = this.lever.v * 1.18;
      }
      if (kind === 'domino') this.dominoes(dt);
      else this.gearTrain(dt);
      if (this.released) {
        // Spring assisted counterweight with a stop at the top of the posts.
        this.gate.step(dt, 74 * (0.95 - this.gate.x) + gravity * 0.32, 12);
        this.gate.stop(0.95);
      }
      out[id + ':lever'] = this.lever.x;
      out[id + ':spin'] = this.drive.x;
      out[id + ':lift'] = this.gate.x;
      this.resting = this.gate.x === 0.95 && (kind === 'domino'
        ? this.axes.every(a => a.x === 1.3) : this.drive.v < 0.008);
    } else {
      let moving = false;
      for (const i of this.pressed) {
        const a = this.axes[i];
        if (kind === 'chimes') a.step(dt, -360 * a.x, 10);
        if (kind === 'flags') a.step(dt, 155 * (1 - a.x), 14);
        if (kind === 'toast') {
          a.step(dt, -gravity, 0.14);
          if (a.v < 0 && a.x < 0.54) {
            a.x = 0.54;
            a.v = Math.abs(a.v) > 0.5 ? -a.v * 0.23 : 0;
          }
        }
        if (kind === 'fountains') {
          // Horizontal and vertical launch speeds in the nozzle frame.
          a.step(dt, 0, 0);
          const speed = this.jetVelocities[i];
          a.stop(speed * (jetFlight(speed) + 0.22));
          out[id + ':jet' + i] = speed;
        }
        if (Math.abs(a.v) > 0.001 || (kind === 'flags' && Math.abs(a.x - 1) > 0.001)) moving = true;
      }
      this.resting = !moving && this.pressed.size === keyOffsets[kind].length;
    }
    out[id] = this.impacts / strikeCount[kind];
    for (let i = 0; i < this.axes.length; i++) out[id + ':' + i] = this.axes[i].x;
  }
}
