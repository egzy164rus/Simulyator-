// Trolleybus routes: path-finding over the road graph, the driving line (with lane changes)
// through lanes and junction connectors, stops, and the set of track pieces for the wire network.
import { V, cumulative, polylineLength, pointAt, slicePolyline } from '../core/math2d.js';
import { ROUTES } from './citydata.js';

const round = (v, k = 10) => Math.round(v * k) / k;

// shortest path over junctions; `banned` nodes may not be used as intermediate stops
function dijkstra(city, from, to, banned) {
  const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
  const open = [from];
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (dist.get(open[i]) < dist.get(open[bi])) bi = i;
    const n = open.splice(bi, 1)[0];
    if (n === to) break;
    if (done.has(n)) continue;
    done.add(n);
    for (const e of n.edges) {
      if (e.kind !== 'road') continue;
      const o = e.a === n ? e.b : e.a;
      if (done.has(o) || (banned.has(o) && o !== to)) continue;
      const nd = dist.get(n) + e.length;
      if (!dist.has(o) || nd < dist.get(o)) { dist.set(o, nd); prev.set(o, { n, e }); open.push(o); }
    }
  }
  if (from !== to && !prev.has(to)) return null;
  const out = [];
  for (let n = to; n !== from;) {
    const pr = prev.get(n);
    out.unshift({ edge: pr.e, dir: pr.e.a === pr.n ? 'fwd' : 'back', from: pr.n, to: n });
    n = pr.n;
  }
  return out;
}

// kind of the manoeuvre at `node` when going from edge e1 (travelled as dir1) onto e2 (dir2)
function turnKind(e1, dir1, e2, dir2) {
  const tIn = dir1 === 'fwd' ? e1.dirA : V.mul(e1.dirA, -1);
  const tOut = dir2 === 'fwd' ? e2.dirA : V.mul(e2.dirA, -1);
  let turn = Math.atan2(tOut[1], tOut[0]) - Math.atan2(tIn[1], tIn[0]);
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn <= -Math.PI) turn += 2 * Math.PI;
  return Math.abs(turn) < 0.35 ? 'straight' : turn > 0 ? 'right' : 'left';
}

// point of a lane that corresponds to arc length u on the (directed) edge centreline
function lanePoint(lane, base, baseCum, u) {
  const q = pointAt(base, u, baseCum);
  const f = (u - baseCum[q.i]) / ((baseCum[q.i + 1] - baseCum[q.i]) || 1);
  return { i: q.i, f, p: V.lerp(lane.pts[q.i], lane.pts[q.i + 1], f), s: lane.cum[q.i] + f * (lane.cum[q.i + 1] - lane.cum[q.i]) };
}

// driving line along one edge between the chosen lanes
function edgePieces(e, dir, iStart, iEnd) {
  const lanes = e.lanes[dir];
  const base = dir === 'fwd' ? e.path : [...e.path].reverse();
  const baseCum = cumulative(base);
  const Lb = baseCum[baseCum.length - 1];
  const A = lanes[iStart], B = lanes[iEnd];
  if (iStart === iEnd) return [{ kind: 'lane', lane: A, edge: e, dir, sA: 0, sB: A.length, pts: A.pts.map((p) => p.slice()) }];
  const d = Math.abs(iEnd - iStart);
  let m = 12;
  let Lc = Math.min(16 + 14 * d, Lb - 2 * m);
  if (Lc < 15) { Lc = Math.max(8, Lb * 0.6); m = (Lb - Lc) / 2; }
  const ua = iEnd < iStart ? Lb - m - Lc : m, ub = ua + Lc;
  const a0 = lanePoint(A, base, baseCum, ua), b1 = lanePoint(B, base, baseCum, ub);
  const change = [];
  const steps = Math.max(4, Math.ceil(Lc / 2.5));
  for (let k = 0; k <= steps; k++) {
    const t = k / steps, u = ua + (ub - ua) * t;
    const pa = lanePoint(A, base, baseCum, u).p, pb = lanePoint(B, base, baseCum, u).p;
    const w = t * t * t * (t * (t * 6 - 15) + 10);
    change.push(V.lerp(pa, pb, w));
  }
  return [
    { kind: 'lane', lane: A, edge: e, dir, sA: 0, sB: a0.s, pts: slicePolyline(A.pts, 0, a0.s) },
    { kind: 'change', lane: A, to: B, edge: e, dir, ua, ub, pts: change },
    { kind: 'lane', lane: B, edge: e, dir, sA: b1.s, sB: B.length, pts: slicePolyline(B.pts, b1.s, B.length) },
  ];
}

// pieces from the end of `loopStart`'s lane to the start of `loopEnd`'s lane
function pathPieces(city, seq, loopStart, loopEnd) {
  const pieces = [];
  // kind of the manoeuvre that leads onto each edge ('start' = leaving the turning loop)
  // (at a bend the road simply curves on, so lanes keep their index)
  const kinds = seq.map((st, k) => (k === 0 ? 'start' : st.from.kind === 'bend' ? 'straight' : turnKind(seq[k - 1].edge, seq[k - 1].dir, st.edge, st.dir)));
  let prevIndex = 0;
  seq.forEach((st, k) => {
    const kind = kinds[k];
    st.lanes = st.edge.lanes[st.dir];
    // enter: left turns from the inner lane, right turns and the loop exit from the kerb lane,
    // straight on from the same lane when the road continues with at least as many lanes
    st.iStart = kind === 'left' ? 0 : kind === 'right' || kind === 'start' ? st.lanes.length - 1 : Math.min(prevIndex, st.lanes.length - 1);
    // leave: inner lane for a left turn ahead, kerb lane otherwise
    const exit = k + 1 < seq.length ? kinds[k + 1] : 'end';
    st.iEnd = exit === 'left' ? 0 : st.lanes.length - 1;
    prevIndex = st.iEnd;
  });
  seq.forEach((st, k) => {
    const last = k === seq.length - 1;
    const laneIn = st.lanes[st.iStart], laneOut = st.lanes[st.iEnd];
    if (k === 0) pieces.push({ kind: 'conn', conn: city.connector(loopStart.lanes.fwd[0], laneIn), pts: city.connector(loopStart.lanes.fwd[0], laneIn).pts });
    pieces.push(...edgePieces(st.edge, st.dir, st.iStart, st.iEnd));
    const next = last ? loopEnd.lanes.fwd[0] : seq[k + 1].lanes[seq[k + 1].iStart];
    const c = city.connector(laneOut, next);
    if (c) pieces.push({ kind: 'conn', conn: c, pts: c.pts });
    else if (!last && st.to.kind === 'bend') {
      // the two edges are spliced at the middle of the bend: join the lanes directly
      pieces.push({ kind: 'link', from: laneOut, to: next, pts: [laneOut.pts[laneOut.pts.length - 1].slice(), next.pts[0].slice()] });
    } else throw new Error('no connector from ' + laneOut.key + ' to ' + next.key + ' at ' + st.to.p);
  });
  return pieces;
}

function assemble(pieces) {
  const pts = [];
  for (const pc of pieces) {
    for (const p of pc.pts) {
      if (!pts.length || V.dist(pts[pts.length - 1], p) > 1e-4) pts.push(p.slice());
    }
  }
  while (pts.length > 2 && V.dist(pts[0], pts[pts.length - 1]) < 1e-4) pts.pop();
  pts.push(pts[0].slice()); // closed line: the last point repeats the first one
  return pts;
}

export function buildRoutes(city) {
  const routes = [];
  for (const R of ROUTES) {
    const A = city.gates[R.from], B = city.gates[R.to];
    if (!A || !B) throw new Error('route ' + R.n + ': unknown terminal');
    const via = R.via.map((p) => {
      const n = city.nearestNode(p);
      const d = V.dist(n.p, p);
      if (d > 5) throw new Error(`route ${R.n}: via point ${p} is not a junction (nearest ${n.p.map((v) => v.toFixed(0))} at ${d.toFixed(1)} m)`);
      return n;
    });
    const nodes = [A, ...via, B];
    const fwd = [];
    for (let k = 0; k + 1 < nodes.length; k++) {
      const part = dijkstra(city, nodes[k], nodes[k + 1], new Set(nodes.slice(k + 2)));
      if (!part) throw new Error(`route ${R.n}: no path from ${nodes[k].p} to ${nodes[k + 1].p}`);
      fwd.push(...part);
    }
    const back = fwd.slice().reverse().map((st) => ({ edge: st.edge, dir: st.dir === 'fwd' ? 'back' : 'fwd', from: st.to, to: st.from }));
    const loopA = A.edges.find((e) => e.kind === 'loop'), loopB = B.edges.find((e) => e.kind === 'loop');
    const pieces = [
      { kind: 'loop', lane: loopA.lanes.fwd[0], edge: loopA, pts: loopA.lanes.fwd[0].pts },
      ...pathPieces(city, fwd, loopA, loopB),
      { kind: 'loop', lane: loopB.lanes.fwd[0], edge: loopB, pts: loopB.lanes.fwd[0].pts },
      ...pathPieces(city, back, loopB, loopA),
    ];
    // arc lengths along the closed line
    const pts = assemble(pieces);
    const cum = cumulative(pts);
    const total = cum[cum.length - 1];
    let s = 0, prev = pts[pts.length - 1];
    for (const pc of pieces) {
      pc.s0 = s;
      s += polylineLength(pc.pts);
      pc.len = polylineLength(pc.pts);
      prev = pc.pts[pc.pts.length - 1];
    }
    void prev;
    const turns = pieces.filter((p) => p.kind === 'conn' && p.conn.kind !== 'loop' && p.conn.kind !== 'straight').length;
    routes.push({
      n: R.n, name: R.name, color: R.color, from: R.from, to: R.to, loop: !!R.loop,
      pieces, pts, cum, length: total, turns,
      edges: [...new Set(fwd.map((st) => st.edge.id))],
      stops: [],
    });
  }
  return { routes };
}

// ---- stops ---------------------------------------------------------------
// One stop per used (edge, direction), in the kerb-side lane, where every route on that edge is
// in that lane; plus the terminal stops on the turning loops. A route serves a stop only if it
// is at least MIN_GAP away from the previous one it serves.
const MIN_GAP = 280;

export function buildStops(city, routes) {
  const stops = [];
  const stopAt = new Map(); // edge id + dir -> stop
  const used = new Map();
  for (const R of routes) for (const pc of R.pieces) {
    if (pc.kind !== 'lane' && pc.kind !== 'change') continue;
    const k = pc.edge.id + ':' + pc.dir;
    if (!used.has(k)) used.set(k, { edge: pc.edge, dir: pc.dir, lanes: pc.edge.lanes[pc.dir] });
  }
  for (const { edge, dir, lanes } of used.values()) {
    if (edge.service) continue; // no stops on terminal spurs
    const kerb = lanes[lanes.length - 1];
    const users = routes.filter((R) => R.pieces.some((pc) => (pc.kind === 'lane' || pc.kind === 'change') && pc.edge === edge && pc.dir === dir));
    // arc range of the kerb lane in which every user drives in that lane
    let lo = 0, hi = kerb.length;
    for (const R of users) {
      const iv = R.pieces.filter((pc) => pc.kind === 'lane' && pc.edge === edge && pc.dir === dir && pc.lane === kerb).map((pc) => [pc.sA, pc.sB]);
      if (!iv.length) { lo = 1; hi = 0; break; }
      lo = Math.max(lo, ...iv.map((x) => x[0]));
      hi = Math.min(hi, ...iv.map((x) => x[1]));
    }
    if (hi - lo < 40) continue;
    const s = (lo + hi) / 2;
    const q = pointAt(kerb.pts, s, kerb.cum);
    const st = {
      id: stops.length, kind: 'stop', edge, dir, s, lane: kerb, p: q.p, t: q.t,
      side: V.add(q.p, V.mul(V.right(q.t), edge.laneW / 2)), // kerb point
      routes: users.map((R) => R.n), serves: [], name: '',
    };
    stops.push(st);
    stopAt.set(edge.id + ':' + dir, st);
  }
  // terminals
  const termAt = new Map();
  for (const R of routes) for (const pc of R.pieces) {
    if (pc.kind !== 'loop') continue;
    const lane = pc.lane;
    if (!termAt.has(lane)) {
      const s = lane.length / 2;
      const q = pointAt(lane.pts, s, lane.cum);
      const st = {
        id: stops.length, kind: 'terminal', lane, s, p: q.p, t: q.t, side: V.add(q.p, V.mul(V.right(q.t), lane.edge.laneW / 2)),
        routes: [], serves: [], name: lane.edge.loopOf.name, terminal: lane.edge.loopOf,
      };
      stops.push(st);
      termAt.set(lane, st);
    }
    const st = termAt.get(lane);
    if (!st.routes.includes(R.n)) st.routes.push(R.n);
  }
  // per route: stops in driving order, thinned by MIN_GAP
  for (const R of routes) {
    const seq = [];
    const add = (st, sRoute) => {
      const last = seq[seq.length - 1];
      if (last && last.st === st) return;
      if (st.kind === 'terminal' || !last || sRoute - last.s >= MIN_GAP) seq.push({ st, s: sRoute });
    };
    for (const pc of R.pieces) {
      if (pc.kind === 'loop') add(termAt.get(pc.lane), pc.s0 + pc.lane.length / 2);
      else if (pc.kind === 'lane') {
        const st = stopAt.get(pc.edge.id + ':' + pc.dir);
        if (st && st.s >= pc.sA - 1e-6 && st.s <= pc.sB + 1e-6) add(st, pc.s0 + (st.s - pc.sA));
      }
    }
    R.stops = seq.map((x) => x.st);
    for (const st of R.stops) st.serves.push(R.n);
  }
  return stops;
}
