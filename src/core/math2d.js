// 2D geometry helpers. Points are [x, z] in metres.
// World axes: x = east, z = south (north is -z), y = up.
// "Right" of a direction is the kerb side for right-hand traffic.

export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
  mul: (a, s) => [a[0] * s, a[1] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1],
  cross: (a, b) => a[0] * b[1] - a[1] * b[0],
  len: (a) => Math.hypot(a[0], a[1]),
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1]) || 1;
    return [a[0] / l, a[1] / l];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
  right: (d) => [-d[1], d[0]],
  left: (d) => [d[1], -d[0]],
  angle: (d) => Math.atan2(d[1], d[0]),
  rot: (d, a) => {
    const c = Math.cos(a), s = Math.sin(a);
    return [d[0] * c - d[1] * s, d[0] * s + d[1] * c];
  },
  // unit direction from a to b
  dir: (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  },
};

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

// angle difference wrapped to (-PI, PI]
export function angDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

export function polylineLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += V.dist(pts[i - 1], pts[i]);
  return l;
}

// cumulative lengths
export function cumulative(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + V.dist(pts[i - 1], pts[i]));
  return c;
}

// point + unit tangent at arc length s along polyline
export function pointAt(pts, s, cum = cumulative(pts)) {
  const total = cum[cum.length - 1];
  if (s <= 0) return { p: pts[0].slice(), t: V.dir(pts[0], pts[1]), i: 0 };
  if (s >= total) {
    const n = pts.length;
    return { p: pts[n - 1].slice(), t: V.dir(pts[n - 2], pts[n - 1]), i: n - 2 };
  }
  let i = 0;
  // linear scan is fine for short polylines; binary search for long ones
  if (cum.length > 32) {
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid; else hi = mid;
    }
    i = lo;
  } else {
    while (i < cum.length - 2 && cum[i + 1] < s) i++;
  }
  const seg = cum[i + 1] - cum[i] || 1;
  const t = (s - cum[i]) / seg;
  return { p: V.lerp(pts[i], pts[i + 1], t), t: V.dir(pts[i], pts[i + 1]), i };
}

// perpendicular offset of a polyline to the right by distance d (mitred)
export function offsetPolyline(pts, d) {
  const n = pts.length;
  if (n < 2) return pts.map((p) => p.slice());
  const out = [];
  for (let i = 0; i < n; i++) {
    let nrm;
    if (i === 0) nrm = V.right(V.dir(pts[0], pts[1]));
    else if (i === n - 1) nrm = V.right(V.dir(pts[n - 2], pts[n - 1]));
    else {
      const d0 = V.dir(pts[i - 1], pts[i]);
      const d1 = V.dir(pts[i], pts[i + 1]);
      const r0 = V.right(d0), r1 = V.right(d1);
      const m = V.norm([r0[0] + r1[0], r0[1] + r1[1]]);
      const cosHalf = Math.max(0.5, V.dot(m, r0));
      nrm = [m[0] / cosHalf, m[1] / cosHalf];
    }
    out.push([pts[i][0] + nrm[0] * d, pts[i][1] + nrm[1] * d]);
  }
  return out;
}

// cut a sub-polyline between arc lengths s0..s1
export function slicePolyline(pts, s0, s1) {
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  s0 = clamp(s0, 0, total);
  s1 = clamp(s1, 0, total);
  if (s1 <= s0) return [pointAt(pts, s0, cum).p, pointAt(pts, s1, cum).p];
  const out = [pointAt(pts, s0, cum).p];
  for (let i = 1; i < pts.length - 1; i++) {
    if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) out.push(pts[i].slice());
  }
  out.push(pointAt(pts, s1, cum).p);
  return out;
}

// remove near-duplicate consecutive points
export function dedupe(pts, eps = 1e-4) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (V.dist(pts[i], out[out.length - 1]) > eps) out.push(pts[i]);
  }
  return out;
}

// resample polyline with roughly uniform spacing (keeps endpoints)
export function resample(pts, step) {
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  const n = Math.max(1, Math.ceil(total / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push(pointAt(pts, (total * i) / n, cum).p);
  return out;
}

export function cubicBezier(p0, p1, p2, p3, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push([
      a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
      a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    ]);
  }
  return out;
}

// intersection of two infinite lines p + t*d and q + u*e; returns [t, u] or null
export function lineIntersect(p, d, q, e) {
  const den = V.cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const w = V.sub(q, p);
  return [V.cross(w, e) / den, V.cross(w, d) / den];
}

// segment/segment intersection: returns {t, u, p} or null
export function segIntersect(p1, p2, p3, p4) {
  const d = V.sub(p2, p1), e = V.sub(p4, p3);
  const den = V.cross(d, e);
  if (Math.abs(den) < 1e-12) return null;
  const w = V.sub(p3, p1);
  const t = V.cross(w, e) / den;
  const u = V.cross(w, d) / den;
  return { t, u, p: [p1[0] + d[0] * t, p1[1] + d[1] * t] };
}

// distance from point p to segment a-b
export function distToSegment(p, a, b) {
  const ab = V.sub(b, a);
  const l2 = V.dot(ab, ab);
  let t = l2 > 0 ? V.dot(V.sub(p, a), ab) / l2 : 0;
  t = clamp(t, 0, 1);
  return V.dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]);
}

export function distToPolyline(p, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const d = distToSegment(p, pts[i - 1], pts[i]);
    if (d < best) best = d;
  }
  return best;
}

// signed area (positive when the ring is clockwise on a north-up map, i.e. increasing angle)
export function signedArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
