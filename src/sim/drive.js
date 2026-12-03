// Vehicle state: kinematic bicycle model, route tracking and an autopilot that follows a route
// (pure pursuit), slows for curves and stops at the stops.
import { angDiff, pointAt } from '../core/math2d.js';
import { BUS, SHOE_TRAIL } from './trolleybus.js';
import { WIRE_Y, WIRE_GAUGE } from '../city/wires.js';
import { SIG } from './signals.js';

const ACC = 1.7, BRAKE = 3.4, VMAX = 22, CRUISE = 11.5;
const A_LAT = 1.4, A_DEC = 1.1; // autopilot: lateral acceleration allowed in curves, comfortable deceleration
// the rear axle stops this far before the junction boundary: front of the bus 1 m before the stop line
export const LINE_BACK = -BUS.rearAxle + BUS.length / 2 + SIG.line + 1.0;
const wrap = (s, L) => ((s % L) + L) % L;

export class Drive {
  constructor(routes) {
    this.routes = routes;
    this.x = 0; this.z = 0; this.yaw = 0; this.v = 0; this.steer = 0;
    this.auto = true;
    this.onRoute = true;
    this.odo = 0;
    this.time = 0;
    this.signals = null;
    this.setRoute(0, 0);
  }

  setRoute(i, s = 0) {
    this.ri = (i + this.routes.length) % this.routes.length;
    const R = (this.R = this.routes[this.ri]);
    if (!R.stopS) {
      const at = (st) => this.project(st.p, 0, R.pts.length - 2, R).s;
      R.stops.sort((p, q) => at(p) - at(q)); // in the order they are passed
      R.stopS = R.stops.map(at);
    }
    if (this.signals && !R.sigConns) {
      R.sigConns = R.pieces.filter((pc) => pc.kind === 'conn' && this.signals.nodes.has(pc.conn.node)).map((pc) => ({ s0: pc.s0, node: pc.conn.node, leg: this.signals.legOf(pc.conn.node, pc.conn.from.edge) }));
    }
    this.s = wrap(s, R.length);
    const q = pointAt(R.pts, this.s, R.cum);
    this.x = q.p[0]; this.z = q.p[1]; this.yaw = Math.atan2(q.t[1], q.t[0]);
    this.v = 0; this.steer = 0; this.seg = q.i; this.onRoute = true;
    this.segSet = false; // первый locate() ищет по всему маршруту, а не в узком окне
    this.dwell = 0;
    this.nextStop = R.stopS.findIndex((ss) => ss > this.s + 2);
    if (this.nextStop < 0) this.nextStop = 0;
  }

  // closest point of the route polyline to p, searching segments i0..i1
  project(p, i0, i1, R = this.R) {
    const P = R.pts, n = P.length - 1;
    let best = Infinity, bs = 0, bi = i0;
    for (let k = i0; k <= i1; k++) {
      const i = ((k % n) + n) % n, a = P[i], b = P[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
      const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]);
      if (d < best) { best = d; bs = R.cum[i] + t * Math.sqrt(l2); bi = i; }
    }
    return { s: bs, i: bi, d: best };
  }

  locate() {
    const R = this.R, n = R.pts.length - 1;
    // Wide search on the first call and whenever the bus is off the route. The narrow window is
    // only safe once the current segment is meaningful: at s ≈ 0 it wraps around the array and
    // would snap the bus to the far end of the route.
    if (!this.segSet) {
      const pr = this.project([this.x, this.z], 0, n - 1);
      this.onRoute = pr.d < 4;
      if (this.onRoute) { this.s = pr.s; this.seg = pr.i; this.segSet = true; }
      return pr;
    }
    // short window: route loops come close to themselves, a long window could jump across the loop
    const pr = this.project([this.x, this.z], this.seg - 2, this.seg + 10);
    this.onRoute = pr.d < 4;
    if (this.onRoute) { this.s = pr.s; this.seg = pr.i; }
    else this.segSet = false; // re-acquire with a full search on the next step
    return pr;
  }

  // position of the model origin (3 m ahead of the rear axle) and heading
  pose() {
    return { x: this.x + Math.cos(this.yaw) * -BUS.rearAxle, z: this.z + Math.sin(this.yaw) * -BUS.rearAxle, yaw: this.yaw };
  }

  // contact points of the two trolley poles on the contact wires, or null when off the route
  wireTips() {
    if (!this.onRoute) return null;
    const R = this.R;
    const q = pointAt(R.pts, wrap(this.s - SHOE_TRAIL, R.length), R.cum);
    // The poles are rigidly mounted on the bus, so the two shoes sit symmetric about the bus axis:
    // take the lateral direction from the heading, not from the wire under the shoe (on tight
    // turning loops the two directions differ and the poles would appear to cross).
    // Right-hand traffic: with heading t the kerb side is right(t) = (-t.z, t.x), i.e. the car's
    // LEFT. The shoes hang over the two wires, so tip[0] takes the +right side, tip[1] the −right.
    const rx = -Math.sin(this.yaw), rz = Math.cos(this.yaw);
    const h = WIRE_GAUGE / 2;
    return [[q.p[0] - rx * h, WIRE_Y + 0.03, q.p[1] - rz * h], [q.p[0] + rx * h, WIRE_Y + 0.03, q.p[1] + rz * h]];
  }

  nextStopInfo() {
    const R = this.R;
    const st = R.stops[this.nextStop];
    return st ? { stop: st, dist: wrap(R.stopS[this.nextStop] - this.s, R.length) } : null;
  }

  // input: { throttle 0..1, brake 0..1, steer -1..1 (+ = right), handbrake bool }
  step(dt, input) {
    const R = this.R, L = R.length;
    this.time += dt;
    let throttle = 0, brake = 0, steerIn = 0, hold = false;
    if (this.auto) {
      this.locate();
      // pure pursuit towards a point on the route a little ahead
      const ld = 1.8 + 0.5 * Math.abs(this.v);
      const tq = pointAt(R.pts, wrap(this.s + ld, L), R.cum);
      const dx = tq.p[0] - this.x, dz = tq.p[1] - this.z;
      // alpha — угол на цель; steer > 0 поворачивает вправо (курс уменьшается), поэтому знак обратный
      const alpha = angDiff(this.yaw, Math.atan2(dz, dx));
      steerIn = Math.max(-1, Math.min(1, -Math.atan2(2 * BUS.wheelbase * Math.sin(alpha), Math.hypot(dx, dz)) / this.maxSteer()));
      // speed: brake for the curves ahead (path curvature in 8 m windows up to 56 m ahead)
      const heading = (s) => { const q = pointAt(R.pts, wrap(s, L), R.cum); return Math.atan2(q.t[1], q.t[0]); };
      let vt = CRUISE;
      for (let k = 0; k < 7; k++) {
        const kappa = Math.abs(angDiff(heading(this.s + k * 8), heading(this.s + k * 8 + 8))) / 8;
        if (kappa > 1e-3) vt = Math.min(vt, Math.sqrt(A_LAT / kappa + 2 * A_DEC * k * 8));
      }
      if (this.dwell > 0) { this.dwell -= dt; vt = 0; hold = true; } else {
        let ds = wrap(R.stopS[this.nextStop] - this.s, L);
        if (ds > L - 10) { this.nextStop = (this.nextStop + 1) % R.stops.length; ds = wrap(R.stopS[this.nextStop] - this.s, L); } // overshot: skip
        vt = Math.min(vt, Math.sqrt(2 * 1.1 * Math.max(0, ds - 1.2)) + 0.2);
        if (ds < 1.6 && Math.abs(this.v) < 1.0) {
          this.dwell = R.stops[this.nextStop].kind === 'terminal' ? 9 : 5;
          this.served = this.nextStop;
          this.nextStop = (this.nextStop + 1) % R.stops.length;
          vt = 0; hold = true;
        }
      }
      // traffic signals: stop at the line on red, and on yellow when there is room to brake
      if (this.signals && R.sigConns) {
        let best = null, bd = Infinity;
        for (const sc of R.sigConns) { const d = wrap(sc.s0 - this.s, L); if (d < bd && d < 140) { bd = d; best = sc; } }
        if (best) {
          const dist = bd - LINE_BACK;
          if (dist > -1.5) {
            const st = this.signals.state(best.node, best.leg, this.time);
            if (st === 'r' || (st === 'y' && dist > (this.v * this.v) / 4.4)) {
              vt = Math.min(vt, Math.sqrt(2 * 1.1 * Math.max(0, dist - 0.8)) + 0.2);
              if (dist < 1.6 && Math.abs(this.v) < 1.0) hold = true;
            }
          }
        }
      }
      if (!this.onRoute) { vt = 0; hold = true; }
      const err = vt - this.v;
      if (err > 0.05) throttle = Math.min(1, err * 0.8); else if (err < -0.05) brake = Math.min(1, -err * 1.5);
    } else {
      throttle = input.throttle; brake = input.brake; steerIn = input.steer; hold = input.handbrake;
      this.locate();
    }
    // steering
    const target = steerIn * this.maxSteer();
    const ds = Math.sign(target - this.steer) * Math.min(Math.abs(target - this.steer), 1.3 * dt);
    this.steer += ds;
    // longitudinal
    let a = 0;
    if (hold) a = -Math.sign(this.v) * Math.min(BRAKE * 1.2, Math.abs(this.v) / dt);
    else if (throttle > 0) a = ACC * throttle * Math.max(0, 1 - this.v / VMAX);
    else if (brake > 0) a = this.v > 0.2 ? -BRAKE * brake : -1.0 * brake * Math.max(0, 1 + this.v / 4);
    a -= 0.006 * this.v * Math.abs(this.v) + 0.03 * Math.sign(this.v);
    const v0 = this.v;
    this.v += a * dt;
    if (hold || (throttle === 0 && brake === 0 && Math.sign(this.v) !== Math.sign(v0))) this.v = 0;
    if (this.v < -4) this.v = -4;
    // Kinematics about the rear axle. Positive steer means the front wheels are turned to the
    // driver's RIGHT, and a right turn decreases yaw: heading is (cos yaw, sin yaw) and the right
    // hand side is (sin yaw, −cos yaw), which is a decrease of the angle.
    this.yaw -= (this.v / BUS.wheelbase) * Math.tan(this.steer) * dt;
    this.x += Math.cos(this.yaw) * this.v * dt;
    this.z += Math.sin(this.yaw) * this.v * dt;
    this.odo += Math.abs(this.v) * dt;
    return { throttle, brake, hold };
  }

  // steering lock: about 47 deg at a standstill (turning radius 6.2 m), less at speed
  maxSteer() { return 0.82 / (1 + (this.v / 14) ** 2); }
}
