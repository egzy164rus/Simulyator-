// Road graph of the city: junctions, street segments (edges), lanes and turn connectors.
// Everything here is plain 2D geometry so it can run in Node for validation.
import { V, TAU, angDiff, offsetPolyline, cumulative, polylineLength, cubicBezier, segIntersect, lineIntersect, pointInPoly, distToSegment } from '../core/math2d.js';
import { CLASSES, STREETS, TERMINALS, LOOP, RIVER, riverZ } from './citydata.js';

const SNAP = 2.0; // junction snap tolerance (m)

// ---------------------------------------------------------------------------
// teardrop turning loop at the end of a spur.
// Returns the centreline: starts at p heading u, returns to p heading -u.
// ---------------------------------------------------------------------------
export function teardrop(p, u, { R2 = 9, beta = Math.PI / 4, a = 4 } = {}) {
  const R1 = R2 / (1 / Math.cos(beta) - 1);
  const pts = [p.slice()];
  let pos = p.slice();
  let h = u.slice();
  const straight = (len) => {
    pos = V.add(pos, V.mul(h, len));
    pts.push(pos.slice());
  };
  const arc = (ang, rad, right) => {
    const steps = Math.max(2, Math.ceil(Math.abs(ang) / (Math.PI / 40)));
    const c = V.add(pos, V.mul(V.right(h), right ? rad : -rad));
    const rel = V.sub(pos, c);
    const sign = right ? 1 : -1; // right turn = increasing angle
    for (let k = 1; k <= steps; k++) {
      const t = (sign * ang * k) / steps;
      pts.push(V.add(c, V.rot(rel, t)));
    }
    pos = V.add(c, V.rot(rel, sign * ang));
    h = V.rot(h, sign * ang);
  };
  straight(a);
  arc(beta, R1, true);
  arc(Math.PI + 2 * beta, R2, false);
  arc(beta, R1, true);
  straight(a);
  return pts;
}

// ---------------------------------------------------------------------------
// helpers for junction geometry
// ---------------------------------------------------------------------------
const EPS = 1e-6;

// interval of t >= 0 for which o + d*t lies inside the half-strip of leg j
function rayInStrip(N, o, d, leg) {
  let lo = 0, hi = Infinity;
  const rel = V.sub(o, N);
  const a = V.dot(d, leg.d), b = V.dot(rel, leg.d);
  if (Math.abs(a) < 1e-12) { if (b < 0) return null; } else if (a > 0) lo = Math.max(lo, -b / a); else hi = Math.min(hi, -b / a);
  const c = V.dot(d, leg.r), e = V.dot(rel, leg.r);
  if (Math.abs(c) < 1e-12) { if (Math.abs(e) > leg.hw) return null; } else {
    const t1 = (-leg.hw - e) / c, t2 = (leg.hw - e) / c;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  if (hi < lo + 1e-9) return null;
  return [lo, hi];
}

function mergeIntervals(list) {
  const v = list.filter(Boolean).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const iv of v) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

// clip convex polygon by half-plane a*x + b <= c  (2D)
function clipHalf(poly, a, b, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

// param range of the rectangle [0,len] x [s0,s1] (leg frame) that lies inside the full corridor of leg j
function stripInCorridor(N, leg, s0, s1, len, j, fw) {
  let poly = [];
  for (const t of [0, len]) for (const s of [s0, s1]) poly.push(V.add(V.add(N, V.mul(leg.d, t)), V.mul(leg.r, s)));
  // order: (0,s0) (len,s0) (len,s1) (0,s1)
  const dj = j.d, rj = j.r;
  // u >= 0  ->  -(P-N).dj <= 0
  poly = clipHalf(poly, -dj[0], -dj[1], -V.dot(N, dj));
  // s <= fw
  poly = clipHalf(poly, rj[0], rj[1], V.dot(N, rj) + fw);
  // s >= -fw
  poly = clipHalf(poly, -rj[0], -rj[1], -V.dot(N, rj) + fw);
  if (poly.length < 3) return null;
  let lo = Infinity, hi = -Infinity;
  for (const p of poly) {
    const t = V.dot(V.sub(p, N), leg.d);
    lo = Math.min(lo, t); hi = Math.max(hi, t);
  }
  if (hi - lo < 1e-6) return null;
  return [lo, hi];
}

// ---------------------------------------------------------------------------
// junction geometry
// ---------------------------------------------------------------------------
// A junction is the union of the legs' carriageway rectangles; each leg runs from the node centre
// out to its `trim`. Consecutive legs (increasing angle = clockwise on the map) meet at a kerb
// corner: leg i's right side line meets leg j's left side line. Normally the two lines cross in
// front of both legs and the corner is rounded with the larger of the two classes' fillet radii.
// When one leg is much wider than the other and the wedge is obtuse the lines cross behind the
// wide leg's base; the kerb then steps along the base line. A wedge of 180° or more (opposite or
// reflex legs) simply steps from one base corner to the other.
function computeCross(n) {
  const N = n.p;
  const legs = n.edges.map((e) => {
    const o = e.a === n ? e.b : e.a;
    const d = V.dir(N, o.p);
    return { e, o, d, r: V.right(d), hw: e.hw, fw: e.hw + e.sw, sw: e.sw, len: e.len, cls: e.cls };
  });
  legs.sort((p, q) => V.angle(p.d) - V.angle(q.d));
  const m = legs.length;
  const at = (i, t, s) => V.add(V.add(N, V.mul(legs[i].d, t)), V.mul(legs[i].r, s)); // point in leg i's frame

  // pass 1: minimal trims — a cap must lie beyond every other leg's carriageway
  let trims = legs.map((l, i) => {
    let t = 0;
    for (const side of [-1, 1]) for (let j = 0; j < m; j++) {
      if (j === i) continue;
      const iv = rayInStrip(N, at(i, 0, side * l.hw), l.d, legs[j]);
      if (iv) t = Math.max(t, iv[1]);
    }
    return Math.min(t, l.len * 0.45);
  });

  // corners between consecutive legs
  const corners = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const A = legs[i], B = legs[j];
    let delta = angDiff(V.angle(A.d), V.angle(B.d)); // 0..2π: the wedge angle between the legs
    if (delta < 0) delta += TAU;
    if (delta < 0.02) throw new Error('parallel legs at junction ' + N);
    const c = { i, j, delta };
    if (delta < Math.PI - 0.02) {
      const hit = lineIntersect(at(i, 0, A.hw), A.d, at(j, 0, -B.hw), B.d);
      c.tA = hit[0]; c.tB = hit[1];
      c.V = at(i, hit[0], A.hw);
      if (c.tA >= 0 && c.tB >= 0) {
        // the kerb arc has to stay inside the sidewalk corner
        c.rho = Math.min(Math.max(A.cls.fillet, B.cls.fillet), Math.min(A.sw, B.sw) / (1 - Math.sin(delta / 2)));
        c.l = c.rho / Math.tan(delta / 2);
      }
      const hitO = lineIntersect(at(i, 0, A.fw), A.d, at(j, 0, -B.fw), B.d);
      c.tAo = hitO[0]; c.tBo = hitO[1];
    }
    corners.push(c);
  }
  // pass 2: room for the fillets and for the sidewalk corners
  const onBase = (i, off, j) => lineIntersect(at(i, 0, off), legs[i].d, N, legs[j].r)[0]; // where leg i's side line crosses leg j's base line
  for (const c of corners) {
    if (c.tA === undefined) continue;
    const A = legs[c.i], B = legs[c.j];
    if (c.l !== undefined) {
      trims[c.i] = Math.max(trims[c.i], c.tA + c.l);
      trims[c.j] = Math.max(trims[c.j], c.tB + c.l);
    }
    trims[c.i] = Math.max(trims[c.i], c.tAo);
    trims[c.j] = Math.max(trims[c.j], c.tBo);
    if (c.tA < 0) trims[c.j] = Math.max(trims[c.j], onBase(c.j, -B.hw, c.i));
    if (c.tB < 0) trims[c.i] = Math.max(trims[c.i], onBase(c.i, A.hw, c.j));
    if (c.tAo < 0) trims[c.j] = Math.max(trims[c.j], onBase(c.j, -B.fw, c.i));
    if (c.tBo < 0) trims[c.i] = Math.max(trims[c.i], onBase(c.i, A.fw, c.j));
  }
  trims = legs.map((l, i) => Math.min(trims[i], l.len * 0.45));

  const capR = (i, off) => at(i, trims[i], off);
  const capL = (i, off) => at(i, trims[i], -off);
  const dedupe = (pts) => {
    const out = [];
    for (const p of pts) if (!out.length || V.dist(out[out.length - 1], p) > 1e-6) out.push(p);
    while (out.length > 3 && V.dist(out[0], out[out.length - 1]) < 1e-6) out.pop();
    return out;
  };

  // final kerb lines (from leg i's side to leg j's) and outer sidewalk lines (from leg j's to leg i's)
  for (const c of corners) {
    const A = legs[c.i], B = legs[c.j];
    if (c.l !== undefined) {
      let l = Math.min(c.l, trims[c.i] - c.tA, trims[c.j] - c.tB);
      if (l < 0.05) l = 0;
      c.l = l;
      c.rho = l * Math.tan(c.delta / 2);
      c.T1 = V.add(c.V, V.mul(A.d, l));
      c.T2 = V.add(c.V, V.mul(B.d, l));
      c.O = null;
      c.kerb = [c.T1];
      if (l > 0) {
        c.O = V.add(c.T1, V.mul(A.r, c.rho));
        const rel = V.sub(c.T1, c.O);
        const turn = -(Math.PI - c.delta);
        const steps = Math.max(3, Math.ceil(Math.abs(turn) / (Math.PI / 24)));
        for (let s = 1; s <= steps; s++) c.kerb.push(V.add(c.O, V.rot(rel, (turn * s) / steps)));
      }
    } else if (c.tA !== undefined && c.tA < 0) {
      c.kerb = [at(c.i, 0, A.hw), at(c.j, onBase(c.j, -B.hw, c.i), -B.hw)];
    } else if (c.tA !== undefined && c.tB < 0) {
      c.kerb = [at(c.i, onBase(c.i, A.hw, c.j), A.hw), at(c.j, 0, -B.hw)];
    } else {
      c.kerb = [at(c.i, 0, A.hw), at(c.j, 0, -B.hw)]; // opposite or reflex legs
    }
    c.outer = [];
    if (c.tA !== undefined) {
      if (c.tAo >= 0 && c.tBo >= 0) c.outer = [at(c.i, c.tAo, A.fw)];
      else if (c.tAo < 0) c.outer = [at(c.j, onBase(c.j, -B.fw, c.i), -B.fw), at(c.i, 0, A.fw)];
      else c.outer = [at(c.i, onBase(c.i, A.fw, c.j), A.fw), at(c.j, 0, -B.fw)];
    }
    c.Vout = c.outer.length === 1 ? c.outer[0] : null; // outer corner of the sidewalk (for overhead-line poles)
    // sidewalk corner: between the kerb line and the outer line
    c.piece = c.outer.length ? dedupe([...c.kerb, capL(c.j, B.hw), capL(c.j, B.fw), ...c.outer, capR(c.i, A.fw), capR(c.i, A.hw)]) : null;
  }

  // boundary of the junction surface
  const raw = [];
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    raw.push(capR(i, legs[i].hw), ...corners[i].kerb, capL(j, legs[j].hw));
  }
  const poly = dedupe(raw);

  // legs: trims, cap points, sidewalk strips that run through the junction
  const legInfo = legs.map((l, i) => {
    const cornerR = corners[i], cornerL = corners[(i + m - 1) % m];
    const strips = [-1, 1].map((side) => {
      if ((side > 0 ? cornerR : cornerL).piece) return []; // covered by the sidewalk corner piece
      const s0 = side * l.hw, s1 = side * l.fw;
      const ivs = [];
      for (let j = 0; j < m; j++) if (j !== i) ivs.push(stripInCorridor(N, l, Math.min(s0, s1), Math.max(s0, s1), trims[i], legs[j], legs[j].fw));
      const merged = mergeIntervals(ivs);
      const pieces = [];
      let from = 0;
      for (const iv of merged) {
        if (iv[1] <= from) continue;
        if (iv[0] > from + 0.05) pieces.push([from, Math.min(iv[0], trims[i])]);
        from = Math.max(from, iv[1]);
      }
      if (from < trims[i] - 0.05) pieces.push([from, trims[i]]);
      return pieces.filter((p) => p[1] - p[0] > 0.05);
    });
    return { edge: l.e, d: l.d, r: l.r, hw: l.hw, sw: l.sw, fw: l.fw, trim: trims[i], capL: capL(i, l.hw), capR: capR(i, l.hw), strips };
  });
  n.geom = { legs: legInfo, poly, corners };
  for (const li of legInfo) li.edge.trimAt[n.id] = li.trim;
  return n.geom;
}

// ---------------------------------------------------------------------------
// city builder
// ---------------------------------------------------------------------------
export function buildCity() {
  const nodes = [];
  const cell = new Map();
  const CS = 8;
  const nodeAt = (p) => {
    const cx = Math.floor(p[0] / CS), cz = Math.floor(p[1] / CS);
    let best = null, bd = SNAP;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const arr = cell.get(cx + i + '_' + (cz + j));
      if (!arr) continue;
      for (const n of arr) {
        const d = V.dist(n.p, p);
        if (d < bd) { bd = d; best = n; }
      }
    }
    if (best) return best;
    const n = { id: nodes.length, p: [p[0], p[1]], edges: [], kind: null, degree: 0, geom: null, trimAt: {} };
    nodes.push(n);
    const k = Math.floor(p[0] / CS) + '_' + Math.floor(p[1] / CS);
    if (!cell.has(k)) cell.set(k, []);
    cell.get(k).push(n);
    return n;
  };

  // 1. segments and crossings
  const segs = [];
  STREETS.forEach((st, si) => {
    st.pts.forEach((p) => nodeAt(p));
    for (let i = 0; i < st.pts.length - 1; i++) {
      segs.push({ si, i, a: st.pts[i], b: st.pts[i + 1], len: V.dist(st.pts[i], st.pts[i + 1]), splits: [] });
    }
  });
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const A = segs[i], B = segs[j];
    if (A.si === B.si && Math.abs(A.i - B.i) <= 1) continue;
    const hit = segIntersect(A.a, A.b, B.a, B.b);
    if (!hit) continue;
    const ta = hit.t * A.len, tb = hit.u * B.len;
    if (ta < -SNAP || ta > A.len + SNAP || tb < -SNAP || tb > B.len + SNAP) continue;
    const n = nodeAt(hit.p);
    A.splits.push({ t: hit.t, n });
    B.splits.push({ t: hit.u, n });
  }

  // 2. streets -> node sequences
  const streets = STREETS.map((st, si) => {
    const seq = [];
    segs.filter((s) => s.si === si).forEach((sg) => {
      const pts = [{ t: 0, n: nodeAt(sg.a) }, ...sg.splits, { t: 1, n: nodeAt(sg.b) }].sort((x, y) => x.t - y.t);
      for (const q of pts) if (!seq.length || seq[seq.length - 1] !== q.n) seq.push(q.n);
    });
    return { ...st, index: si, nodes: seq };
  });

  // 3. edges
  const edges = [];
  const addEdge = (e) => {
    e.id = edges.length;
    e.trimAt = {};
    edges.push(e);
    e.a.edges.push(e);
    if (e.b !== e.a) e.b.edges.push(e);
    return e;
  };
  for (const st of streets) {
    const cls = CLASSES[st.cls];
    for (let i = 0; i < st.nodes.length - 1; i++) {
      const a = st.nodes[i], b = st.nodes[i + 1];
      if (a === b) continue;
      const len = V.dist(a.p, b.p);
      addEdge({
        street: st, cls, a, b, len, kind: 'road',
        lanesFwd: cls.lanes, lanesBack: cls.lanes, laneW: cls.laneW, median: cls.median,
        hw: cls.median / 2 + cls.lanes * cls.laneW, sw: cls.sidewalk,
        service: st.cls === 'spur',
      });
    }
  }
  // 4. turning loops
  const gates = {};
  for (const T of TERMINALS) {
    const gate = nodeAt(T.at);
    const cls = CLASSES.spur;
    const path = teardrop(gate.p, T.dir, LOOP);
    const end = path[path.length - 1];
    if (V.dist(end, gate.p) > 0.05) throw new Error('teardrop does not close for ' + T.id + ' (' + V.dist(end, gate.p).toFixed(3) + ')');
    addEdge({
      street: { id: 'loop_' + T.id, name: T.name, cls: 'spur', terminal: T }, cls, a: gate, b: gate, len: polylineLength(path), kind: 'loop',
      lanesFwd: 1, lanesBack: 0, laneW: cls.laneW, median: 0, hw: cls.laneW, sw: cls.sidewalk, service: true, path, loopOf: T,
    });
    gate.terminal = T;
    gates[T.id] = gate;
  }

  // 5. node kinds
  for (const n of nodes) {
    n.degree = n.edges.reduce((s, e) => s + (e.kind === 'loop' ? 2 : 1), 0);
    n.kind = n.edges.some((e) => e.kind === 'loop') ? 'gate' : n.degree >= 3 ? 'cross' : n.degree === 2 ? 'bend' : 'deadend';
  }
  const dead = nodes.filter((n) => n.kind === 'deadend');
  if (dead.length) throw new Error('dead-end streets at ' + dead.map((n) => n.p.map((v) => v.toFixed(0)).join(',')).join(' | '));

  // 6. junction geometry
  for (const n of nodes) if (n.kind === 'cross') computeCross(n);

  // 7. edge paths
  for (const e of edges) {
    if (e.kind === 'loop') { e.dirA = V.dir(e.path[0], e.path[1]); e.dirB = V.dir(e.path[e.path.length - 2], e.path[e.path.length - 1]); e.length = e.len; continue; }
    const ta = e.trimAt[e.a.id] || 0, tb = e.trimAt[e.b.id] || 0;
    const d = V.dir(e.a.p, e.b.p);
    e.dirA = d; e.dirB = d;
    e.trimA = ta; e.trimB = tb;
    e.path = [V.add(e.a.p, V.mul(d, ta)), V.add(e.b.p, V.mul(d, -tb))];
    e.length = e.len - ta - tb;
  }
  // 7b. fillets at bends
  for (const n of nodes) {
    if (n.kind !== 'bend') continue;
    const [e1, e2] = n.edges;
    const u1 = V.dir(n.p, e1.a === n ? e1.b.p : e1.a.p), u2 = V.dir(n.p, e2.a === n ? e2.b.p : e2.a.p);
    // direction change when driving from e1's side through the node towards e2's side
    const v1 = V.mul(u1, -1);
    const turn = angDiff(V.angle(v1), V.angle(u2));
    if (Math.abs(turn) < 0.01) continue;
    const R = Math.max(e1.cls.bendR, e2.cls.bendR);
    let l = R * Math.tan(Math.abs(turn) / 2);
    const maxL = 0.45 * Math.min(e1.len, e2.len);
    let rad = R;
    if (l > maxL) { rad = maxL / Math.tan(Math.abs(turn) / 2); l = maxL; }
    const T1 = V.add(n.p, V.mul(u1, l)), T2 = V.add(n.p, V.mul(u2, l));
    // centre on the inside of the bend (to the right of the travel direction for a right turn)
    const O = V.add(T1, V.mul(V.right(v1), Math.sign(turn) * rad));
    const steps = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 36)));
    const arc = [];
    for (let k = 0; k <= steps; k++) arc.push(V.add(O, V.rot(V.sub(T1, O), (turn * k) / steps)));
    const mid = Math.floor(steps / 2);
    const half1 = arc.slice(0, mid + 1), half2 = arc.slice(mid);
    // splice the arc into both edges, respecting each edge's own direction
    if (e1.b === n) { e1.path.pop(); e1.path.push(...half1); } else { e1.path.shift(); e1.path.unshift(...half1.slice().reverse()); }
    if (e2.a === n) { e2.path.shift(); e2.path.unshift(...half2); } else { e2.path.pop(); e2.path.push(...half2.slice().reverse()); }
    n.bend = { O, rad, arc };
  }
  for (const e of edges) {
    if (e.kind === 'loop') continue;
    e.length = polylineLength(e.path);
    // bridge = crosses the river centreline
    const sa = Math.sign(riverZ(e.a.p[0]) - e.a.p[1]), sb = Math.sign(riverZ(e.b.p[0]) - e.b.p[1]);
    e.bridge = sa !== sb;
  }

  // 8. lanes
  for (const e of edges) {
    e.lanes = { fwd: [], back: [] };
    for (let i = 0; i < e.lanesFwd; i++) e.lanes.fwd.push(makeLane(e, 'fwd', i));
    for (let i = 0; i < e.lanesBack; i++) e.lanes.back.push(makeLane(e, 'back', i));
  }
  function makeLane(e, dir, i) {
    const off = e.median / 2 + (i + 0.5) * e.laneW;
    const base = dir === 'fwd' ? e.path : [...e.path].reverse();
    const pts = offsetPolyline(base, off);
    return { key: e.id + ':' + dir + ':' + i, edge: e, dir, index: i, pts, length: polylineLength(pts), cum: cumulative(pts), wires: false };
  }

  // 9. connectors
  const connectors = new Map();
  const incoming = (e, n) => (e.b === n ? e.lanes.fwd : e.lanes.back); // lanes that arrive at n
  const outgoing = (e, n) => (e.a === n ? e.lanes.fwd : e.lanes.back); // lanes that leave n
  for (const n of nodes) {
    if (n.kind !== 'cross') continue;
    for (const e1 of n.edges) {
      const inLanes = incoming(e1, n);
      const tIn = e1.b === n ? e1.dirB : V.mul(e1.dirA, -1); // travel direction when arriving
      for (const e2 of n.edges) {
        if (e2 === e1) continue; // no U-turns
        const outLanes = outgoing(e2, n);
        if (!outLanes.length || !inLanes.length) continue;
        const tOut = e2.a === n ? e2.dirA : V.mul(e2.dirB, -1);
        const turn = angDiff(V.angle(tIn), V.angle(tOut));
        const kind = Math.abs(turn) < 0.35 ? 'straight' : turn > 0 ? 'right' : 'left';
        const pairs = [];
        if (kind === 'straight') inLanes.forEach((l, i) => pairs.push([l, outLanes[Math.min(i, outLanes.length - 1)]]));
        else if (kind === 'right') pairs.push([inLanes[inLanes.length - 1], outLanes[outLanes.length - 1]]);
        else pairs.push([inLanes[0], outLanes[0]]);
        for (const [la, lb] of pairs) connectors.set(la.key + '>' + lb.key, makeConnector(n, la, lb, kind));
      }
    }
  }
  // terminals: the spur's kerb-side lane leads into the turning loop and back out
  for (const n of nodes) {
    if (n.kind !== 'gate') continue;
    const loop = n.edges.find((e) => e.kind === 'loop'), spur = n.edges.find((e) => e.kind !== 'loop');
    const inLanes = incoming(spur, n), outLanes = outgoing(spur, n);
    const l = loop.lanes.fwd[0];
    const a = inLanes[inLanes.length - 1], b = outLanes[outLanes.length - 1];
    connectors.set(a.key + '>' + l.key, makeConnector(n, a, l, 'loop'));
    connectors.set(l.key + '>' + b.key, makeConnector(n, l, b, 'loop'));
  }
  function makeConnector(n, la, lb, kind) {
    const E = la.pts[la.pts.length - 1], tE = V.dir(la.pts[la.pts.length - 2], E);
    const S = lb.pts[0], tS = V.dir(S, lb.pts[1]);
    const dist = V.dist(E, S);
    const turn = angDiff(V.angle(tE), V.angle(tS));
    let pts;
    if (dist < 0.02 && Math.abs(turn) < 0.02) pts = [E.slice(), S.slice()];
    else {
      const hit = lineIntersect(E, tE, S, tS);
      if (kind === 'right' && hit && Math.abs(turn) > 0.05 && hit[0] > 0.2 && hit[0] < dist * 3 && Math.abs(hit[1]) < dist * 3) {
        // Right turn: a circular arc concentric with the kerb corner, so the path keeps a constant distance
        // from the kerb. The two lanes may end at different distances from the corner (one of them can even
        // start beyond the corner), so the arc takes the shorter of the two tangent lengths and the rest is
        // straight. A Bezier between such end points hugs the kerb (or cuts across it).
        const T = Math.min(hit[0], Math.abs(hit[1]));
        const A = V.add(E, V.mul(tE, hit[0] - T));
        const B = V.add(S, V.mul(tS, hit[1] + T)); // = P + tS * T
        const R = T / Math.tan(Math.abs(turn) / 2);
        const O = V.add(A, V.mul(V.right(tE), R));
        const rel = V.sub(A, O);
        const steps = Math.max(4, Math.ceil((R * Math.abs(turn)) / 1.0));
        pts = [E.slice()];
        if (V.dist(A, E) > 0.05) pts.push(A);
        for (let k = 1; k < steps; k++) pts.push(V.add(O, V.rot(rel, (turn * k) / steps)));
        if (V.dist(B, pts[pts.length - 1]) > 0.05) pts.push(B);
        pts.push(S.slice());
      } else {
        let k1, k2;
        const kappa = Math.abs(turn) > 0.05 ? (4 / 3) * Math.tan(Math.abs(turn) / 4) / Math.tan(Math.abs(turn) / 2) : 1 / 3;
        if (hit && hit[0] > 0 && hit[1] > 0 && hit[0] < dist * 3 && hit[1] < dist * 3) { k1 = hit[0] * kappa; k2 = hit[1] * kappa; } else { k1 = k2 = dist * 0.4; }
        const steps = Math.max(4, Math.ceil((k1 + k2) / 1.2));
        pts = cubicBezier(E, V.add(E, V.mul(tE, k1)), V.sub(S, V.mul(tS, k2)), S, steps);
      }
    }
    return { key: la.key + '>' + lb.key, node: n, from: la, to: lb, kind, pts, length: polylineLength(pts), cum: cumulative(pts), wires: false };
  }

  const city = {
    nodes, edges, streets, gates, connectors,
    nodeAt,
    nearestNode(p) {
      let best = null, bd = Infinity;
      for (const n of nodes) {
        const d = V.dist(n.p, p);
        if (d < bd) { bd = d; best = n; }
      }
      return best;
    },
    connector(la, lb) { return connectors.get(la.key + '>' + lb.key); },
    // lanes of edge e that arrive at node n / leave node n
    incoming, outgoing,
  };
  return city;
}

export { pointInPoly };
