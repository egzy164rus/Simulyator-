// Ambient traffic on multi-lane arterials. Cars follow the lane graph, obey signals,
// and are instanced so the background traffic stays inexpensive to render.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, cumulative, pointAt, clamp } from '../core/math2d.js';
import { SIG } from '../sim/signals.js';
import { rng } from '../app/util.js';

const PAINT = [0xe9edf0, 0x26394d, 0x8b2831, 0x244b3d, 0x9b8e78, 0x3c4149, 0xc1c7cb, 0x6c7780, 0xc88632];
const UP = new THREE.Vector3(0, 1, 0);
const WHEEL_AXIS = new THREE.Vector3(1, 0, 0);
const CAR_COLORS = PAINT.map((hex) => new THREE.Color(hex));

function box(w, h, d, x, y, z, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

function merge(parts) {
  const flat = parts.map((g) => g.toNonIndexed());
  const out = mergeGeometries(flat, false);
  for (const g of parts) g.dispose();
  for (const g of flat) g.dispose();
  out.computeBoundingSphere();
  return out;
}

function makeCarGeometry() {
  const body = merge([
    box(1.84, 0.54, 4.35, 0, 0.54, 0),             // lower body
    box(1.76, 0.27, 1.15, 0, 0.88, 1.34),          // bonnet
    box(1.76, 0.27, 0.82, 0, 0.88, -1.68),         // boot
    box(1.52, 0.64, 2.25, 0, 1.08, -0.16),         // cabin
    box(1.34, 0.075, 1.52, 0, 1.435, -0.19),       // roof panel
  ]);
  const glass = merge([
    box(0.025, 0.39, 0.67, -0.766, 1.16, 0.30),
    box(0.025, 0.39, 0.67, -0.766, 1.16, -0.49),
    box(0.025, 0.39, 0.67, 0.766, 1.16, 0.30),
    box(0.025, 0.39, 0.67, 0.766, 1.16, -0.49),
    box(1.18, 0.39, 0.026, 0, 1.14, 0.91, -0.36),  // windscreen
    box(1.15, 0.35, 0.026, 0, 1.13, -1.23, 0.34), // rear window
  ]);
  const trim = merge([
    box(1.9, 0.15, 0.16, 0, 0.39, 2.19),
    box(1.9, 0.15, 0.16, 0, 0.39, -2.19),
    box(0.84, 0.19, 0.035, 0, 0.62, 2.19),         // grille
    box(0.48, 0.035, 0.035, 0, 0.80, 2.19),        // grille bright bar
    box(0.10, 0.08, 0.22, -0.92, 1.04, 0.65),
    box(0.10, 0.08, 0.22, 0.92, 1.04, 0.65),       // mirrors
  ]);
  const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14);
  wheel.rotateZ(Math.PI / 2);
  wheel.computeBoundingSphere();
  const head = merge([
    box(0.31, 0.14, 0.035, -0.62, 0.72, 2.19),
    box(0.31, 0.14, 0.035, 0.62, 0.72, 2.19),
  ]);
  const tail = merge([
    box(0.20, 0.27, 0.035, -0.68, 0.70, -2.19),
    box(0.20, 0.27, 0.035, 0.68, 0.70, -2.19),
  ]);
  return { body, glass, trim, wheel, head, tail };
}

function buildCorridors(city, signals) {
  const states = [];
  for (const edge of city.edges) {
    if (edge.kind !== 'road' || edge.service || edge.length < 90) continue;
    for (const dir of ['fwd', 'back']) {
      const lanes = edge.lanes[dir];
      // Leave the kerb-side lane clear for trolleybuses; use the next lane inward.
      if (lanes.length < 2) continue;
      const lane = lanes[lanes.length - 2];
      states.push({ edge, dir, lane, start: dir === 'fwd' ? edge.a : edge.b, end: dir === 'fwd' ? edge.b : edge.a, next: [] });
    }
  }
  const byStart = new Map();
  for (const state of states) {
    if (!byStart.has(state.start)) byStart.set(state.start, []);
    byStart.get(state.start).push(state);
  }
  const indegree = new Map(states.map((s) => [s, 0]));
  for (const state of states) {
    for (const next of byStart.get(state.end) || []) {
      if (next.edge === state.edge) continue;
      const connector = city.connector(state.lane, next.lane);
      if (!connector && state.end.kind !== 'bend') continue;
      state.next.push({ state: next, connector });
      indegree.set(next, indegree.get(next) + 1);
    }
    // Prefer a straight continuation. Turns are still used if no straight option exists.
    state.next.sort((a, b) => (a.connector?.kind === 'straight' ? 0 : 1) - (b.connector?.kind === 'straight' ? 0 : 1) || a.state.edge.id - b.state.edge.id);
  }

  const visited = new Set(), stateChains = [];
  const trace = (first) => {
    const chain = [];
    let state = first;
    while (state && !visited.has(state)) {
      visited.add(state);
      chain.push(state);
      state = state.next.find((n) => !visited.has(n.state))?.state || null;
    }
    if (chain.length) stateChains.push(chain);
  };
  for (const state of states) if (indegree.get(state) === 0 && !visited.has(state)) trace(state);
  for (const state of states) if (!visited.has(state)) trace(state);

  const corridors = [];
  for (const chain of stateChains) {
    const pts = [], signalPoints = [];
    const append = (line) => {
      for (const p of line) if (!pts.length || V.dist(pts[pts.length - 1], p) > 1e-4) pts.push(p.slice());
    };
    for (let i = 0; i < chain.length; i++) {
      const state = chain[i];
      append(state.lane.pts);
      const endIndex = pts.length - 1;
      const leg = signals.legOf(state.end, state.edge);
      if (signals.nodes.has(state.end) && leg >= 0) signalPoints.push({ endIndex, node: state.end, leg });
      const next = chain[i + 1];
      if (next) {
        const tr = state.next.find((n) => n.state === next);
        if (tr?.connector) append(tr.connector.pts);
        else if (state.end.kind === 'bend') append([state.lane.pts.at(-1), next.lane.pts[0]]);
      }
    }
    if (pts.length < 2) continue;
    const cum = cumulative(pts), length = cum.at(-1);
    if (length < 400) continue;
    const events = signalPoints.map((ev) => ({
      s: cum[ev.endIndex] - SIG.line - 2.35, node: ev.node, leg: ev.leg,
    })).filter((ev) => ev.s > 8 && ev.s < length - 8).sort((a, b) => a.s - b.s);
    corridors.push({ pts, cum, length, events });
  }
  return corridors;
}

function avoidStopLine(s, events, length) {
  for (const e of events) {
    if (Math.abs(s - e.s) < 17) {
      const ahead = e.s + 24;
      s = ahead < length - 14 ? ahead : Math.max(12, e.s - 24);
    }
  }
  return clamp(s, 10, length - 12);
}

export function buildTraffic(city, signals, quality) {
  const corridors = buildCorridors(city, signals);
  corridors.forEach((route, id) => { route.id = id; });
  const count = quality.traffic ?? 64;
  const random = rng(0x7a11cafe);
  const cars = [];
  if (corridors.length) {
    const totalLength = corridors.reduce((sum, r) => sum + r.length, 0);
    const quotas = corridors.map((r) => (r.length / totalLength) * count);
    const allocation = quotas.map(Math.floor);
    let remaining = count - allocation.reduce((sum, n) => sum + n, 0);
    const order = quotas.map((q, i) => ({ i, rest: q - allocation[i] })).sort((a, b) => b.rest - a.rest);
    for (let i = 0; i < remaining; i++) allocation[order[i].i]++;
    corridors.forEach((route, routeIndex) => {
      const n = allocation[routeIndex];
      for (let i = 0; i < n; i++) {
        const ideal = ((i + 0.5) / n) * (route.length - 28) + 14;
        const s = avoidStopLine(ideal + (random() - 0.5) * Math.min(22, route.length / n * 0.2), route.events, route.length);
        cars.push({ route, s, speed: 5.4 + random() * 3.6, cruise: 7.8 + random() * 2.4, color: CAR_COLORS[Math.floor(random() * CAR_COLORS.length)], event: 0, scale: 1, hidden: 0 });
      }
    });
  }

  const group = new THREE.Group();
  group.name = 'ambient-traffic';
  if (!cars.length) return { group, stats: { vehicles: 0, corridors: corridors.length, laneKm: 0 }, update() {}, snapshot: () => [] };
  const geo = makeCarGeometry();
  const mats = {
    body: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.28 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x17222c, roughness: 0.16, metalness: 0.4 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x252a30, roughness: 0.52, metalness: 0.18 }),
    wheel: new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.88, metalness: 0.05 }),
    head: new THREE.MeshBasicMaterial({ color: 0xffedc6, toneMapped: false }),
    tail: new THREE.MeshBasicMaterial({ color: 0xff311f, toneMapped: false }),
  };
  const body = new THREE.InstancedMesh(geo.body, mats.body, cars.length);
  const glass = new THREE.InstancedMesh(geo.glass, mats.glass, cars.length);
  const trim = new THREE.InstancedMesh(geo.trim, mats.trim, cars.length);
  const wheels = new THREE.InstancedMesh(geo.wheel, mats.wheel, cars.length * 4);
  const head = new THREE.InstancedMesh(geo.head, mats.head, cars.length);
  const tail = new THREE.InstancedMesh(geo.tail, mats.tail, cars.length);
  for (const mesh of [body, glass, trim, wheels, head, tail]) {
    mesh.castShadow = !!quality.shadows;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // the instances move across several city chunks
    group.add(mesh);
  }
  cars.forEach((car, i) => body.setColorAt(i, car.color));
  body.instanceColor.needsUpdate = true;

  const pos = new THREE.Vector3(), worldPos = new THREE.Vector3(), tangent = new THREE.Vector3(), scale = new THREE.Vector3(1, 1, 1);
  const quat = new THREE.Quaternion(), spinQ = new THREE.Quaternion(), wheelQ = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const wheelOffsets = [
    [-0.91, 0.35, 1.34], [0.91, 0.35, 1.34],
    [-0.91, 0.35, -1.34], [0.91, 0.35, -1.34],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const brake = 3.8, accel = 2.4;

  function update(dt, time) {
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      if (car.hidden > 0) car.hidden = Math.max(0, car.hidden - dt);
      let s = car.s;
      if (car.hidden <= 0) {
        while (car.event < car.route.events.length && car.route.events[car.event].s < s - 0.3) car.event++;
        const ev = car.route.events[car.event];
        const d = ev ? ev.s - s : Infinity;
        const red = ev && d >= 0 && d < 24 && signals.state(ev.node, ev.leg, time) !== 'g';
        const desired = red ? Math.min(car.cruise, Math.sqrt(Math.max(0, 2 * brake * Math.max(d, 0)))) : car.cruise;
        car.speed += clamp(desired - car.speed, -brake * dt, accel * dt);
        const next = s + car.speed * dt;
        if (red && next >= ev.s) { car.s = ev.s; car.speed = 0; }
        else car.s = next;
        s = car.s;
        if (s >= car.route.length - 9) {
          car.route = corridors[Math.floor(random() * corridors.length)];
          car.s = avoidStopLine(16 + random() * Math.max(12, Math.min(120, car.route.length - 28)), car.route.events, car.route.length);
          car.speed = 0;
          car.event = 0;
          car.hidden = 0.7; // short, off-screen hand-off at an arterial endpoint
          s = car.s;
        }
      }
      const q = pointAt(car.route.pts, clamp(s, 0, car.route.length), car.route.cum);
      pos.set(q.p[0], 0, q.p[1]);
      tangent.set(q.t[0], 0, q.t[1]).normalize();
      const heading = Math.atan2(tangent.z, tangent.x);
      quat.setFromAxisAngle(UP, Math.PI / 2 - heading);
      const fade = car.hidden > 0 ? 0 : 1;
      scale.set(fade, fade, fade);
      matrix.compose(pos, quat, scale);
      body.setMatrixAt(i, matrix);
      glass.setMatrixAt(i, matrix);
      trim.setMatrixAt(i, matrix);
      head.setMatrixAt(i, matrix);
      tail.setMatrixAt(i, matrix);
      spinQ.setFromAxisAngle(WHEEL_AXIS, -car.s / 0.34);
      for (let k = 0; k < 4; k++) {
        worldPos.copy(wheelOffsets[k]).applyQuaternion(quat).add(pos);
        wheelQ.copy(quat).multiply(spinQ);
        matrix.compose(worldPos, wheelQ, scale);
        wheels.setMatrixAt(i * 4 + k, matrix);
      }
    }
    for (const mesh of [body, glass, trim, wheels, head, tail]) mesh.instanceMatrix.needsUpdate = true;
  }

  update(0, 0);
  const laneKm = corridors.reduce((sum, r) => sum + r.length, 0) / 1000;
  function snapshot(time = 0) {
    return cars.map((car, index) => {
      const ev = car.route.events[car.event];
      return {
        index, corridor: car.route.id, s: car.s, speed: car.speed, hidden: car.hidden,
        event: ev ? { s: ev.s, distance: ev.s - car.s, node: ev.node, leg: ev.leg, state: signals.state(ev.node, ev.leg, time) } : null,
      };
    });
  }
  return { group, stats: { vehicles: cars.length, corridors: corridors.length, laneKm: +laneKm.toFixed(1) }, update, snapshot };
}
