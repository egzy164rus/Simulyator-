// Contact network: the contact wires follow the driving lines of all routes; supports (poles with
// bracket arms) are placed every ~30 m along them, junction curves hang from span ropes.
import { V, cumulative, polylineLength, pointAt, slicePolyline } from '../core/math2d.js';

export const WIRE_Y = 5.8; // contact wire height above the road (m)
export const WIRE_GAUGE = 0.6; // distance between the two contact wires (m)
export const POLE_H = 8.6;
export const ARM_Y = WIRE_Y + 0.6; // bracket arm height
export const SPAN = 30; // nominal distance between supports (m)

const key = (p, k = 4) => Math.round(p[0] * k) + '_' + Math.round(p[1] * k);

export function buildWires(city, routes) {
  const runs = new Map();
  const laneIv = new Map();
  for (const R of routes) {
    for (const pc of R.pieces) {
      if (pc.kind === 'lane') {
        if (!laneIv.has(pc.lane)) laneIv.set(pc.lane, []);
        laneIv.get(pc.lane).push([pc.sA, pc.sB]);
      } else if (pc.kind === 'change') {
        runs.set('chg:' + pc.lane.key + '>' + pc.to.key + '@' + Math.round(pc.ua), { kind: 'change', pts: pc.pts, edge: pc.edge });
      } else if (pc.kind === 'conn') {
        runs.set('conn:' + pc.conn.key, { kind: 'conn', pts: pc.pts, conn: pc.conn });
      } else if (pc.kind === 'link') {
        runs.set('link:' + pc.from.key + '>' + pc.to.key, { kind: 'link', pts: pc.pts });
      } else if (pc.kind === 'loop') {
        runs.set('loop:' + pc.lane.key, { kind: 'loop', pts: pc.pts, lane: pc.lane });
      }
    }
  }
  for (const [lane, ivs] of laneIv) {
    ivs.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const iv of ivs) {
      const last = merged[merged.length - 1];
      if (last && iv[0] <= last[1] + 0.5) last[1] = Math.max(last[1], iv[1]);
      else merged.push(iv.slice());
    }
    lane.wires = true;
    for (const [s0, s1] of merged) {
      runs.set('lane:' + lane.key + ':' + s0.toFixed(1) + ':' + s1.toFixed(1), { kind: 'lane', lane, s0, s1, pts: slicePolyline(lane.pts, s0, s1) });
    }
  }
  for (const r of runs.values()) {
    r.cum = cumulative(r.pts);
    r.len = r.cum[r.cum.length - 1];
  }

  // poles: one per position, each with the arm tips it carries
  const poles = new Map();
  const addArm = (polePos, tip, kind) => {
    const k = key(polePos);
    if (!poles.has(k)) poles.set(k, { p: polePos, arms: new Map() });
    const pole = poles.get(k);
    const tk = key(tip);
    if (!pole.arms.has(tk)) pole.arms.set(tk, { tip, kind });
    return pole;
  };
  const tipOf = (p) => {
    for (const pole of poles.values()) for (const a of pole.arms.values()) if (V.dist(a.tip, p) < 0.3) return a.tip;
    return null;
  };
  for (const r of runs.values()) {
    if (r.kind !== 'lane' && r.kind !== 'loop') continue;
    const lane = r.lane, e = lane.edge;
    const off = e.median / 2 + (lane.index + 0.5) * e.laneW;
    const median = r.kind === 'lane' && lane.index === 0 && e.median >= 3;
    const n = Math.max(1, Math.round(r.len / (r.kind === 'loop' ? 22 : SPAN)));
    for (let k = 0; k <= n; k++) {
      const q = pointAt(r.pts, (r.len * k) / n, r.cum);
      const pole = median ? V.sub(q.p, V.mul(V.right(q.t), off)) : V.add(q.p, V.mul(V.right(q.t), e.hw + 1.0 - off));
      addArm(pole, q.p, median ? 'median' : 'side');
    }
  }

  // span ropes over junction curves, lane changes and bends
  const ropes = [];
  const rope = (a, b, run) => {
    const ta = tipOf(a), tb = tipOf(b);
    if (!ta || !tb || V.dist(ta, tb) < 0.5) return;
    const droppers = [];
    const n = Math.max(1, Math.round(run.len / 5));
    for (let k = 1; k < n; k++) {
      const f = k / n;
      const w = pointAt(run.pts, run.len * f, run.cum).p;
      droppers.push({ a: V.lerp(ta, tb, f), b: w });
    }
    ropes.push({ a: ta, b: tb, droppers });
  };
  for (const r of runs.values()) {
    if (r.kind === 'lane' || r.kind === 'loop') continue;
    const a = r.pts[0], b = r.pts[r.pts.length - 1];
    if (r.kind === 'conn' && r.conn.kind === 'right' && r.conn.node.geom) {
      // a pole on the outer sidewalk corner carries the middle of the curve
      const legs = r.conn.node.geom.legs;
      const i = legs.findIndex((l) => l.edge === r.conn.from.edge), j = legs.findIndex((l) => l.edge === r.conn.to.edge);
      const c = r.conn.node.geom.corners.find((x) => x.i === i && x.j === j);
      if (c && c.Vout) {
        const mid = pointAt(r.pts, r.len / 2, r.cum).p;
        const out = V.norm(V.sub(c.Vout, r.conn.node.p));
        addArm(V.add(c.Vout, V.mul(out, 0.3)), mid, 'corner');
        rope(a, mid, { pts: slicePolyline(r.pts, 0, r.len / 2), len: r.len / 2, cum: cumulative(slicePolyline(r.pts, 0, r.len / 2)) });
        const h = slicePolyline(r.pts, r.len / 2, r.len);
        rope(mid, b, { pts: h, len: polylineLength(h), cum: cumulative(h) });
        continue;
      }
    }
    rope(a, b, r);
  }

  return {
    runs: [...runs.values()],
    poles: [...poles.values()].map((p) => ({ p: p.p, arms: [...p.arms.values()] })),
    ropes,
  };
}
