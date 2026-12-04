// Verify apartment/commercial fronts face the street, not the interior of their lots.
import { buildCity } from '../src/city/graph.js';
import { plan } from '../src/world/buildings.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { rng } from '../src/app/util.js';
const __city = buildCity();
const { routes } = buildRoutes(__city);
buildStops(__city, routes);
const routeList = routes;

const buildings = plan(__city, rng(20240607), routeList);
const fail = [];
for (const b of buildings) {
  const front = [b.C[0] + b.uz[0] * b.D / 2, b.C[1] + b.uz[1] * b.D / 2];
  let best = Infinity, roadPoint = null;
  const path = b.edge.path;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], c = path[i + 1], dx = c[0] - a[0], dz = c[1] - a[1];
    const t = Math.max(0, Math.min(1, ((front[0] - a[0]) * dx + (front[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    const q = [a[0] + t * dx, a[1] + t * dz], d = Math.hypot(q[0] - front[0], q[1] - front[1]);
    if (d < best) { best = d; roadPoint = q; }
  }
  const dot = (roadPoint[0] - front[0]) * b.uz[0] + (roadPoint[1] - front[1]) * b.uz[1];
  if (dot <= 0 || dot / best < 0.75) fail.push({ zone: b.zone, edge: b.edge.id, dot, best });
}
console.log(`building fronts: ${buildings.length - fail.length}/${buildings.length} face the adjacent street`);
if (fail.length) {
  console.error('building frontage: failed', fail.slice(0, 5));
  process.exit(1);
}
console.log('building frontage: ok');
