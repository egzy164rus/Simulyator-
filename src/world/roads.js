// Road surfaces, sidewalks, kerbs, medians and road markings (GOST R 51256-2018 style).
import * as THREE from 'three';
import { V, offsetPolyline, cumulative, pointAt, slicePolyline, segIntersect } from '../core/math2d.js';
import { Geo } from './geo.js';
import { Y_GROUND, DECK_BOTTOM } from './ground.js';

export const Y_ROAD = 0;
export const Y_MARK = 0.015;
export const Y_WALK = 0.15;
// distances from the junction boundary (the trim line of a leg) along the road, metres
export const CROSS_T0 = 1.0, CROSS_T1 = 4.0; // pedestrian crossing
export const STOP_T0 = 5.5, STOP_T1 = 5.9; // stop line
export const SIGNAL_T = 4.75; // traffic light pole

const worldUV = (tile) => (x, z) => [x / tile, z / tile];

export function buildRoads(city, stops, M) {
  const asphalt = new Geo(), walk = new Geo(), kerb = new Geo(), white = new Geo(), yellow = new Geo(), grass = new Geo();
  const tactile = new Geo(), tactileDots = new Geo();
  let tactilePads = 0;
  const TA = M.asphalt.tile, TW = M.pavement.tile, TK = M.kerb.tile, TG = M.grass.tile;
  const kerbUV = (p, len) => [len / TK, 0];

  // zones where the edge line is left out: bus stops (edge id -> [{ s0, s1, side }])
  const stopZones = new Map();
  for (const st of stops) {
    if (st.kind !== 'stop') continue;
    const half = 10;
    if (!stopZones.has(st.edge.id)) stopZones.set(st.edge.id, []);
    stopZones.get(st.edge.id).push({ s0: Math.max(0, st.s - half + 2), s1: Math.min(st.lane.length, st.s + half + 2), side: st.dir === 'fwd' ? 1 : -1 });
  }

  // ---- marking helpers (path = polyline in travel order, offsets to the right) ----
  const band = (geo, P, off, w, s0, s1, y = Y_MARK) => {
    if (s1 - s0 < 0.05) return;
    const sub = slicePolyline(P, s0, s1);
    geo.strip(offsetPolyline(sub, off - w / 2), offsetPolyline(sub, off + w / 2), y, worldUV(1));
  };
  const dashed = (geo, P, off, w, s0, s1, dash, gap) => {
    for (let s = s0; s < s1 - 0.3; s += dash + gap) band(geo, P, off, w, s, Math.min(s + dash, s1));
  };
  const flatQuad = (geo, points, y, tile = 1) => {
    const a = points[0], b = points[1], c = points[2];
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    const P = up >= 0 ? points : [points[0], points[3], points[2], points[1]];
    const base = geo.n;
    for (const p of P) geo.v(p[0], y, p[1], 0, 1, 0, p[0] / tile, p[1] / tile);
    geo.quad(base, base + 1, base + 2, base + 3);
  };
  const addTactilePad = (P, cum, s, side, e) => {
    const half = 0.52, near = 0.04, depth = Math.min(0.82, e.sw - 0.3);
    const q0 = pointAt(P, s - half, cum), q1 = pointAt(P, s + half, cum);
    const r0 = V.right(q0.t), r1 = V.right(q1.t);
    const inner = e.hw + near, outer = inner + depth;
    flatQuad(tactile, [
      V.add(q0.p, V.mul(r0, side * inner)),
      V.add(q1.p, V.mul(r1, side * inner)),
      V.add(q1.p, V.mul(r1, side * outer)),
      V.add(q0.p, V.mul(r0, side * outer)),
    ], Y_WALK + 0.006, 1);
    tactilePads++;
    for (let along = -0.36; along <= 0.36 + 1e-6; along += 0.18) {
      const q = pointAt(P, s + along, cum), r = V.right(q.t);
      for (let across = 0.13; across < depth - 0.04; across += 0.18) {
        const centre = V.add(q.p, V.mul(r, side * (inner + across)));
        const u = V.mul(q.t, 0.04), v = V.mul(r, 0.04);
        flatQuad(tactileDots, [
          V.add(V.add(centre, V.mul(u, -1)), V.mul(v, -1)),
          V.add(V.add(centre, u), V.mul(v, -1)),
          V.add(V.add(centre, u), v),
          V.add(V.add(centre, V.mul(u, -1)), v),
        ], Y_WALK + 0.015, 1);
      }
    }
  };

  for (const e of city.edges) {
    const P = e.path;
    if (e.kind === 'loop') {
      asphalt.strip(offsetPolyline(P, -e.hw), offsetPolyline(P, e.hw), Y_ROAD, worldUV(TA));
      // right-hand sidewalk all the way round; the left-hand one only inside the loop (the island)
      const cum = cumulative(P), total = cum[cum.length - 1];
      const R0 = offsetPolyline(P, e.hw), R1 = offsetPolyline(P, e.hw + e.sw);
      walk.strip(R0, R1, Y_WALK, (x, z, k, s) => [(s ? e.sw : 0) / TW, cum[k] / TW]);
      kerb.wall(R0, Y_ROAD - 0.02, Y_WALK, false, kerbUV);
      const Lc = offsetPolyline(P, -e.hw);
      let sa = 0, sb = total;
      search: for (let i = 0; i < Lc.length - 1; i++) for (let j = Lc.length - 2; j > i + 1; j--) {
        const hit = segIntersect(Lc[i], Lc[i + 1], Lc[j], Lc[j + 1]);
        if (hit) { sa = cum[i] + hit.t * (cum[i + 1] - cum[i]); sb = cum[j] + hit.u * (cum[j + 1] - cum[j]); break search; }
      }
      if (sb - sa > 1) {
        const sub = slicePolyline(P, sa, sb), sc = cumulative(sub);
        const I0 = offsetPolyline(sub, -(e.hw + e.sw)), I1 = offsetPolyline(sub, -e.hw);
        walk.strip(I0, I1, Y_WALK, (x, z, k, s) => [(s ? e.sw : 0) / TW, sc[k] / TW]);
        kerb.wall(I1, Y_ROAD - 0.02, Y_WALK, true, kerbUV);
      }
      continue;
    }

    const L = e.length, cum = cumulative(P);
    asphalt.strip(offsetPolyline(P, -e.hw), offsetPolyline(P, e.hw), Y_ROAD, worldUV(TA));
    for (const side of [-1, 1]) {
      const inner = offsetPolyline(P, side * e.hw), outer = offsetPolyline(P, side * (e.hw + e.sw));
      walk.strip(side > 0 ? inner : outer, side > 0 ? outer : inner, Y_WALK, (x, z, k, s) => [(s ? e.sw : 0) / TW, cum[k] / TW]);
      kerb.wall(inner, Y_ROAD - 0.02, Y_WALK, side < 0, kerbUV);
      if (e.bridge) kerb.wall(outer, DECK_BOTTOM, Y_WALK, side > 0, kerbUV);
    }

    // ---- markings ----
    const n = e.lanesFwd, m = e.median;
    const crossA = e.a.kind === 'cross', crossB = e.b.kind === 'cross';
    const zebraA = crossA && L >= 10, zebraB = crossB && L >= 10;
    const stopA = crossA && L >= 12.5, stopB = crossB && L >= 12.5;
    const jA = stopA ? STOP_T1 : zebraA ? CROSS_T1 : 0, jB = stopB ? STOP_T1 : zebraB ? CROSS_T1 : 0;
    const s0 = jA, s1 = L - jB;
    if (s1 - s0 > 1) {
      // edge lines 1.2 (interrupted at stop zones)
      for (const side of [-1, 1]) {
        const zones = (stopZones.get(e.id) || []).filter((z) => z.side === side && z.s1 > s0 && z.s0 < s1).sort((p, q) => p.s0 - q.s0);
        let from = s0;
        for (const z of zones) {
          if (z.s0 - from > 0.5) band(white, P, side * (e.hw - 0.25), 0.15, from, z.s0);
          from = Math.max(from, z.s1);
        }
        if (s1 - from > 0.5) band(white, P, side * (e.hw - 0.25), 0.15, from, s1);
      }
      // centre line: 1.1 (single) or 1.3 (double)
      if (m === 0) {
        if (n === 1) band(white, P, 0, 0.1, s0, s1);
        else for (const o of [-0.1, 0.1]) band(white, P, o, 0.1, s0, s1);
      } else if (m < 3) {
        for (const o of [-0.15, 0.15]) band(white, P, o, 0.1, s0, s1);
      }
      // lane lines 1.5, solid 1.1 for the last 20 m before a junction
      for (const side of [-1, 1]) for (let i = 1; i < n; i++) {
        const off = side * (m / 2 + i * e.laneW);
        const solidA = stopA && s1 - s0 > 30 ? 20 : 0, solidB = stopB && s1 - s0 > 30 ? 20 : 0;
        if (solidA) band(white, P, off, 0.1, s0, s0 + solidA);
        if (solidB) band(white, P, off, 0.1, s1 - solidB, s1);
        dashed(white, P, off, 0.1, s0 + solidA, s1 - solidB, 3, 3);
      }
    }
    // stop lines 1.12 on the approach side
    if (stopA) band(white, P, -(m / 2 + e.hw) / 2, e.hw - m / 2, STOP_T0, STOP_T1);
    if (stopB) band(white, P, (m / 2 + e.hw) / 2, e.hw - m / 2, L - STOP_T1, L - STOP_T0);
    // pedestrian crossings 1.14.1
    for (const [on, a, b] of [[zebraA, CROSS_T0, CROSS_T1], [zebraB, L - CROSS_T1, L - CROSS_T0]]) {
      if (!on) continue;
      for (let x = -e.hw + 0.5; x <= e.hw - 0.25; x += 1.0) {
        if (m >= 3 && Math.abs(x) < m / 2 + 0.3) continue;
        band(white, P, x, 0.5, a, b);
      }
    }
    // High-contrast tactile warning pads at both curb edges, aligned with each zebra crossing.
    if (zebraA) for (const side of [-1, 1]) addTactilePad(P, cum, (CROSS_T0 + CROSS_T1) / 2, side, e);
    if (zebraB) for (const side of [-1, 1]) addTactilePad(P, cum, L - (CROSS_T0 + CROSS_T1) / 2, side, e);
    // raised median with a grass strip
    if (m >= 3 && L - jA - jB > 8) {
      const a = jA + 0.6, b = L - jB - 0.6, w0 = m / 2 - 0.05, nose = 3;
      const st = [a, a + nose * 0.35, a + nose, b - nose, b - nose * 0.35, b];
      const hw = [0.12, w0 * 0.55, w0, w0, w0 * 0.55, 0.12];
      const pts = (inset) => {
        const left = [], right = [];
        for (let k = 0; k < st.length; k++) {
          const q = pointAt(P, st[k], cum);
          const r = V.right(q.t), h = Math.max(0.02, hw[k] - inset);
          const c = inset ? V.add(q.p, V.mul(q.t, k === 0 ? inset : k === st.length - 1 ? -inset : 0)) : q.p;
          left.push(V.add(c, V.mul(r, -h)));
          right.push(V.add(c, V.mul(r, h)));
        }
        return [...left, ...right.reverse()];
      };
      const outline = pts(0), innerPts = pts(0.22);
      grass.polygon(innerPts, Y_WALK + 0.01, TG);
      // kerb ring on top of the median
      const base = kerb.n, n2 = outline.length;
      for (let k = 0; k < n2; k++) {
        const o = outline[k], i = innerPts[k];
        kerb.v(o[0], Y_WALK, o[1], 0, 1, 0, o[0] / TK, o[1] / TK);
        kerb.v(i[0], Y_WALK + 0.01, i[1], 0, 1, 0, i[0] / TK, i[1] / TK);
      }
      for (let k = 0; k < n2; k++) { const a2 = base + 2 * k, b2 = base + 2 * ((k + 1) % n2); kerb.quad(a2, b2, b2 + 1, a2 + 1); }
      kerb.wall([...outline, outline[0]], Y_ROAD - 0.02, Y_WALK, false, kerbUV);
    }
  }

  // ---- junctions ----
  for (const nd of city.nodes) {
    if (nd.kind !== 'cross' || !nd.geom) continue;
    const g = nd.geom;
    asphalt.polygon(g.poly, Y_ROAD, TA);
    for (const c of g.corners) {
      if (c.piece) {
        walk.polygon(c.piece, Y_WALK, TW);
        kerb.wall(c.kerb, Y_ROAD - 0.02, Y_WALK, true, kerbUV);
      }
    }
    for (const leg of g.legs) {
      for (const side of [-1, 1]) {
        const pieces = leg.strips[side > 0 ? 1 : 0];
        const s0 = Math.min(side * leg.hw, side * leg.fw), s1 = Math.max(side * leg.hw, side * leg.fw);
        const at = (t, s) => V.add(V.add(nd.p, V.mul(leg.d, t)), V.mul(leg.r, s));
        for (const [t0, t1] of pieces) {
          const A = at(t0, s0), B = at(t1, s0), C = at(t1, s1), D = at(t0, s1);
          walk.strip(side > 0 ? [A, B] : [D, C], side > 0 ? [D, C] : [A, B], Y_WALK, worldUV(TW));
          kerb.wall([at(t0, side * leg.hw), at(t1, side * leg.hw)], Y_ROAD - 0.02, Y_WALK, side < 0, kerbUV);
        }
      }
    }
  }

  // ---- stop zones: yellow zigzag 1.17 ----
  for (const st of stops) {
    const lane = st.lane, half = st.kind === 'terminal' ? 7 : 10;
    const sA = Math.max(0.5, st.s - half + 2), sB = Math.min(lane.length - 0.5, st.s + half + 2);
    if (sB - sA < 4) continue;
    const off = lane.edge.laneW / 2 - 0.35;
    const pts = [];
    const n = Math.round((sB - sA) / 0.5);
    for (let k = 0; k <= n; k++) {
      const q = pointAt(lane.pts, sA + ((sB - sA) * k) / n, lane.cum);
      pts.push(V.add(q.p, V.mul(V.right(q.t), off + (k % 2 ? 0.25 : -0.25))));
    }
    yellow.strip(offsetPolyline(pts, -0.05), offsetPolyline(pts, 0.05), Y_MARK, worldUV(1));
  }

  const group = new THREE.Group();
  group.name = 'roads';
  const add = (geo, mat, name, cast = false) => {
    const m = new THREE.Mesh(geo.build(), mat);
    m.name = name;
    m.receiveShadow = true;
    m.castShadow = cast;
    m.matrixAutoUpdate = false;
    group.add(m);
    return m;
  };
  const meshes = {
    asphalt: add(asphalt, M.asphalt, 'asphalt'),
    sidewalk: add(walk, M.pavement, 'sidewalk', true),
    kerb: add(kerb, M.kerb, 'kerb'),
    white: add(white, M.markWhite, 'markings-white'),
    yellow: add(yellow, M.markYellow, 'markings-yellow'),
    median: add(grass, M.grass, 'median'),
    tactilePads: add(tactile, M.tactile, 'tactile-crossing-pads'),
    tactileDots: add(tactileDots, M.tactileDots, 'tactile-dots'),
  };
  const stats = { asphalt: asphalt.triangles, sidewalk: walk.triangles, kerb: kerb.triangles, white: white.triangles, yellow: yellow.triangles, median: grass.triangles, tactilePads, tactileTriangles: tactile.triangles + tactileDots.triangles };
  void Y_GROUND;
  return { group, meshes, stats };
}
