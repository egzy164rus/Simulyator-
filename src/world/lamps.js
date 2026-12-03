// Street lamps: 8 m post with a short arm over the kerb, instanced per 800 m chunk.
import * as THREE from 'three';
import { V, pointAt, cumulative, distToSegment } from '../core/math2d.js';
import { Y_WALK } from './roads.js';

const CHUNK = 800, SPACING = 40;

function lampGeometry() {
  const P = [], N = [], C = [], I = [];
  const POLE = [0.2, 0.22, 0.24], HEAD = [0.15, 0.16, 0.17], LENS = [0.92, 0.9, 0.82];
  const quad = (a, b, c, d, n, col) => {
    const k = P.length / 3;
    for (const q of [a, b, c, d]) { P.push(q[0], q[1], q[2]); N.push(n[0], n[1], n[2]); C.push(col[0], col[1], col[2]); }
    I.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  // tube along a list of points (with per-point radius), `sides` sides
  const tube = (pts, sides, col, cap) => {
    const rings = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const u = new THREE.Vector3(0, 0, 1), w = new THREE.Vector3().crossVectors(t, u).normalize();
      const ring = [];
      for (let k = 0; k < sides; k++) {
        const an = (k / sides) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an);
        const n = [w.x * c + u.x * s, w.y * c + u.y * s, w.z * c + u.z * s];
        ring.push({ p: [pts[i][0] + n[0] * pts[i][3], pts[i][1] + n[1] * pts[i][3], pts[i][2] + n[2] * pts[i][3]], n });
      }
      rings.push(ring);
    }
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sides; k++) {
      const a = rings[i][k], b = rings[i][(k + 1) % sides], c = rings[i + 1][(k + 1) % sides], d = rings[i + 1][k];
      const base = P.length / 3;
      for (const v of [a, b, c, d]) { P.push(...v.p); N.push(...v.n); C.push(...col); }
      I.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    if (cap) {
      const r = rings[rings.length - 1], base = P.length / 3, p = pts[pts.length - 1];
      P.push(p[0], p[1], p[2]); N.push(0, 1, 0); C.push(...col);
      for (const v of r) { P.push(...v.p); N.push(0, 1, 0); C.push(...col); }
      for (let k = 0; k < sides; k++) I.push(base, base + 1 + ((k + 1) % sides), base + 1 + k);
    }
  };
  tube([[0, 0, 0, 0.11], [0, 1.1, 0, 0.1], [0, 1.15, 0, 0.07], [0, 8.1, 0, 0.048]], 8, POLE, false);
  const arm = [];
  for (let k = 0; k <= 5; k++) { const t = k / 5; arm.push([1.9 * t, 8.1 + 0.6 * (1 - (1 - t) * (1 - t)), 0, 0.04 - 0.008 * t]); }
  tube(arm, 5, POLE, false);
  // lamp head: flat box at the end of the arm, lens underneath
  const hx = 2.1, hy = 8.72, hz = 0.14, hxx = 0.36, hyy = 0.05;
  const c = (sx, sy, sz) => [hx + sx * hxx, hy + sy * hyy - sx * 0.02, sz * hz];
  quad(c(-1, 1, -1), c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1), [0, 1, 0], HEAD);
  quad(c(-1, -1, 1), c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), [0, -1, 0], LENS);
  quad(c(1, -1, 1), c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), [1, 0, 0], HEAD);
  quad(c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1), [-1, 0, 0], HEAD);
  quad(c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1), [0, 0, 1], HEAD);
  quad(c(1, -1, -1), c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1), [0, 0, -1], HEAD);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

// where the lamps stand: [{ p: [x, z], dir: [dx, dz] (unit vector from the post towards the road) }]
export function placeLamps(city, stops, wires, density = 1) {
  const cell = 20, grid = new Map();
  const key = (x, z) => (Math.floor(x / cell) + 4096) * 8192 + Math.floor(z / cell) + 4096;
  for (const pl of wires.poles) {
    const k = key(pl.p[0], pl.p[1]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(pl.p);
  }
  const nearPole = (p, d) => {
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      for (const q of grid.get(key(p[0] + ix * cell, p[1] + iz * cell)) || []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < d) return true;
    }
    return false;
  };
  const out = [];
  for (const e of city.edges) {
    if (e.kind !== 'road' || e.length < 50) continue;
    const cum = cumulative(e.path);
    const sides = e.median >= 3 ? [1, -1] : [1, -1];
    let flip = (e.id % 2) === 0;
    for (let s0 = 18; s0 < e.length - 14; s0 += SPACING / density) {
      const side = sides[flip ? 0 : 1];
      flip = !flip;
      for (const ds of [0, 8, 16, -8]) {
        const s = s0 + ds;
        if (s < 12 || s > e.length - 12) continue;
        const q = pointAt(e.path, s, cum);
        const r = V.right(q.t);
        const p = V.add(q.p, V.mul(r, side * (e.hw + 0.45)));
        if (nearPole(p, 2.6)) continue;
        // keep clear of stops (sign post and shelter) on the same side
        if (stops.some((st) => st.kind !== 'terminal' && Math.hypot(st.p[0] - p[0], st.p[1] - p[1]) < 17 && V.dot(V.sub(p, st.p), V.right(st.t)) > 0)) continue;
        out.push({ p, dir: V.mul(r, -side), edge: e, s });
        break;
      }
    }
  }
  return out;
}

export function buildLamps(list) {
  const group = new THREE.Group();
  group.name = 'lamps';
  const geo = lampGeometry();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.55 });
  const chunks = new Map();
  for (const l of list) {
    const k = Math.floor(l.p[0] / CHUNK) * 8192 + Math.floor(l.p[1] / CHUNK);
    if (!chunks.has(k)) chunks.set(k, []);
    chunks.get(k).push(l);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  for (const arr of chunks.values()) {
    const m = new THREE.InstancedMesh(geo, mat, arr.length);
    arr.forEach((l, i) => {
      q.setFromAxisAngle(up, -Math.atan2(l.dir[1], l.dir[0]));
      m.setMatrixAt(i, m4.compose(pos.set(l.p[0], Y_WALK, l.p[1]), q, one));
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.matrixAutoUpdate = false;
    m.castShadow = true;
    group.add(m);
  }
  return { group, stats: { lamps: list.length, tris: list.length * (geo.index.count / 3) } };
}
