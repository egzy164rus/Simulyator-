// Verify infill entrances connect to sidewalks with clear, building-free pedestrian paths.
import { buildCity } from '../src/city/graph.js';
import { plan } from '../src/world/buildings.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { V, distToPolyline, distToSegment } from '../src/core/math2d.js';
import { rng } from '../src/app/util.js';
const __city = buildCity();
const { routes } = buildRoutes(__city);
buildStops(__city, routes);
const routeList = routes;

const buildings = plan(__city, rng(20240607), routeList);
const infill = buildings.filter((b) => b.infill);
const linked = infill.filter((b) => b.access && b.access.length >= 2);
const fail = [];
const pathLength = (path) => path.slice(1).reduce((sum, p, i) => sum + V.dist(path[i], p), 0);

function intersectsBuilding(a, b, o, margin = 0.9) {
  const p = V.sub(a, o.C), d = V.sub(b, a);
  let lo = 0, hi = 1;
  for (const [s, v, h] of [
    [V.dot(p, o.ex), V.dot(d, o.ex), o.W / 2 + margin],
    [V.dot(p, o.uz), V.dot(d, o.uz), o.D / 2 + margin],
  ]) {
    if (Math.abs(v) < 1e-8) { if (Math.abs(s) > h) return false; continue; }
    let t0 = (-h - s) / v, t1 = (h - s) / v;
    if (t0 > t1) [t0, t1] = [t1, t0];
    lo = Math.max(lo, t0); hi = Math.min(hi, t1);
    if (lo > hi) return false;
  }
  return hi > 0.03 && lo < 0.97;
}

const accessiblePaths = [];
for (const b of infill) {
  if (!b.access || b.access.length < 2) continue;
  const path = b.access, length = pathLength(path);
  const entrance = [b.C[0] + b.uz[0] * b.D / 2, b.C[1] + b.uz[1] * b.D / 2];
  if (V.dist(path[0], entrance) > 0.3) fail.push({ reason: 'entrance', at: b.C });
  if (length > 145.1) fail.push({ reason: 'too long', length, at: b.C });
  const end = path[path.length - 1];
  if (b.accessDirect) {
    const sidewalkOffset = distToPolyline(end, b.edge.path);
    if (Math.abs(sidewalkOffset - (b.edge.hw + b.edge.sw + 0.35)) > 1.5) fail.push({ reason: 'sidewalk endpoint', offset: sidewalkOffset, at: b.C });
  } else if (!accessiblePaths.some((s) => distToSegment(end, s.a, s.b) < 1.5)) {
    fail.push({ reason: 'disconnected network endpoint', at: b.C });
  }
  for (let i = 1; i < path.length; i++) {
    for (const other of buildings) {
      if (other !== b && intersectsBuilding(path[i - 1], path[i], other)) {
        fail.push({ reason: 'building collision', at: b.C, other: other.C });
        break;
      }
    }
    accessiblePaths.push({ a: path[i - 1], b: path[i] });
  }
}

const ratio = linked.length / Math.max(1, infill.length);
console.log(`residential access: ${linked.length}/${infill.length} infill buildings linked (${(ratio * 100).toFixed(1)}%); paths clear`);
if (ratio < 0.65 || fail.length) {
  console.error('residential access: failed', fail.slice(0, 8));
  process.exit(1);
}
console.log('residential access: ok');
