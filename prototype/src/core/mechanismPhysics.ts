import type { GimmickDef, SegmentDef } from '../types';
import { GATE_T, hasGate, keyOffsets, strikeCount, gateTravel, reelRadius, relayLayout, relayRadius, tileHeight, tileThickness } from './machines';
import { clamp, getSegmentLength } from './trackMath';

const gravity = 9.81;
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
  private keys: Axis[] = [];
  private fired = new Set<number>();
  private strikes: number[] = [];
  private jetVelocities: number[] = [];
  private pressed = new Set<number>();
  private drive = new Axis();
  private gate = new Axis();
  private lever = new Axis();
  private relay: ReturnType<typeof relayLayout>;
  private ball = new Axis();
  private fall = new Axis();
  private struck = false;
  private caught = false;
  private impacts = 0;
  private length: number;
  private slope: number;
  private resting = false;

  constructor(readonly def: GimmickDef, seg: SegmentDef) {
    this.length = getSegmentLength(seg);
    this.relay = relayLayout(this.length, def.triggerT);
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
    const strikeSpeed = clamp(transferred / keyMass, 0.3, 5);
    if (hasGate(kind) || !kind) {
      // Pressure lever, with a preloaded return spring.
      this.lever.v = 1.2 * strikeSpeed;
      return transferred;
    }
    this.strikes[index] = strikeSpeed;
    const key = new Axis();
    key.v = 15 + 2.8 * strikeSpeed;
    this.keys[index] = key;
    return transferred;
  }

  private depressKey(i: number, dt: number, out: Record<string, number>) {
    const key = this.keys[i];
    const { id, machine } = this.def;
    // A rocker transfers the downstroke to a hammer, latch or pump.
    key.step(dt, -110 * key.x, 9);
    if (key.x >= 1) {
      key.x = 1;
      key.v *= -0.32;
    }
    if (key.x < 0) key.x = key.v = 0;
    out[id + ':key' + i] = key.x;
    if (key.x < 0.74 || this.fired.has(i)) return;
    this.fired.add(i);
    this.impacts++;
    const a = this.axes[i];
    const impulse = this.strikes[i];
    if (machine === 'chimes') a.v = 1.4 * impulse;
    if (machine === 'toast') a.v = 4.65 + impulse * 0.17;
    if (machine === 'flags') a.v = impulse;
    if (machine === 'fountains') {
      a.v = jetSpeed + 0.08 * (impulse - 3);
      this.jetVelocities[i] = a.v;
    }
  }

  private dominoes(dt: number) {
    const { pitch, offset, run, fall, startY, drop } = this.relay;
    // Rotation about the lower edge. The tip must reach the next face before
    // angular momentum can transfer. Equal inertias, restitution 0.6.
    const contact = Math.asin((pitch - tileThickness) / tileHeight);
    const ballHeight = startY + 0.215;
    const reach = Math.hypot(offset, ballHeight);
    const hit = Math.atan2(offset, ballHeight) - Math.asin((relayRadius + tileThickness / 2) / reach);
    for (let i = 0; i < this.impacts; i++) {
      const tile = this.axes[i];
      const limit = i < this.axes.length - 1 ? Math.acos(tileThickness / pitch) : 1.29;
      if (tile.x >= limit) continue;
      tile.step(dt, 1.5 * gravity / tileHeight * Math.sin(tile.x + this.slope), 0.32);
      if (i === this.impacts - 1 && tile.x >= contact) {
        const next = this.axes[i + 1];
        if (next) {
          next.v = tile.v * 0.8;
          tile.v *= 0.2;
          this.impacts++;
        } else if (!this.struck && tile.x >= hit) {
          // A captive ball leaves its detent only when the last tile touches it.
          this.struck = true;
          this.ball.v = 0.88 * tile.v * ballHeight;
          tile.v *= 0.25;
        }
      }
      tile.stop(limit);
    }
    if (!this.struck) return;
    if (this.ball.x < run) {
      // Solid sphere on the secondary ramp (I = 2/5 mr²).
      const angle = Math.atan2(fall, run);
      this.ball.step(dt, 5 / 7 * gravity * Math.sin(angle + this.slope) * Math.cos(angle), 0.14);
      // The padded backstop arrests forward motion above the hanging cup.
      this.ball.stop(run);
      return;
    }
    const load = 0.19, cup = 0.036, barrier = 0.066;
    const total = load + cup + barrier;
    if (!this.caught) {
      this.fall.step(dt, gravity, 0);
      if (this.fall.x < drop) return;
      this.caught = true;
      this.gate.v = this.fall.v * load / total;
      this.fall.stop(drop);
    }
    // The loaded basket and the barrier share one inextensible rope.
    this.gate.step(dt, gravity * (load + cup - barrier) / total, 1.45);
    this.gate.stop(gateTravel);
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
          this.drive.v += 0.047 * r * Math.max(0, drop.v - this.drive.v * r) / inertia;
          this.impacts++;
          drop.stop(waterFall);
        }
      }
    }
    // A ratchet holds the load between strokes. Reel travel determines clearance.
    const torque = 0.004 * gravity * reelRadius;
    if (this.drive.v > 0) {
      this.drive.v = Math.max(0, this.drive.v - dt * torque / inertia);
      this.drive.step(dt, 0, 0.58);
      this.drive.stop(gateTravel / reelRadius);
    }
    this.gate.x = Math.min(gateTravel, reelRadius * this.drive.x);
    if (this.def.machine === 'gears') {
      this.impacts = Math.min(strikeCount.gears, Math.floor(this.drive.x / (Math.PI / 6)));
    }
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
        } else if (!wet) this.drive.v = this.lever.v * 1.33;
      }
      if (kind === 'domino') {
        this.dominoes(dt);
        out[id + ':run'] = this.ball.x;
        out[id + ':drop'] = this.fall.x;
      } else this.gearTrain(dt);
      out[id + ':lever'] = this.lever.x;
      out[id + ':spin'] = this.drive.x;
      out[id + ':lift'] = this.gate.x;
      this.resting = this.gate.x >= gateTravel - 1e-6 && (kind === 'domino'
        ? this.axes.every(a => a.v === 0) : this.drive.v < 0.008);
    } else {
      let moving = false;
      for (const i of this.pressed) {
        this.depressKey(i, dt, out);
        if (this.keys[i].x > 0) moving = true;
        if (!this.fired.has(i)) continue;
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
