// Дамп района вокруг точки маршрута для tools/render_area.py.
// node tools/dump_area.mjs <routeIndex> <s> <radiusM> > area.json
import { buildCity } from '../src/city/graph.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { plan } from '../src/world/buildings.js';
import { rng } from '../src/app/util.js';
import { pointAt } from '../src/core/math2d.js';

const ri = Number(process.argv[2] ?? 0);
const s = Number(process.argv[3] ?? 128);
const rad = Number(process.argv[4] ?? 220);

const city = buildCity();
const { routes } = buildRoutes(city);
buildStops(city, routes);
const routeList = routes;
const { routes } = buildRoutes(city);
buildStops(city, routes);
const buildings = plan(city, rng(20240607), routeList);
const R = routes[ri];
const q = pointAt(R.pts, s % R.length, R.cum);
const C = q.p;

const r2 = (v) => Math.round(v * 100) / 100;
const inside = (p) => Math.hypot(p[0] - C[0], p[1] - C[1]) < rad + 80;

const edges = city.edges.map((e) => ({
  kind: e.kind, hw: e.hw, sw: e.sw, name: e.street?.name || '',
  path: e.path.filter((p) => Math.hypot(p[0] - C[0], p[1] - C[1]) < rad + 120).map((p) => [r2(p[0]), r2(p[1])]),
})).filter((e) => e.path.length > 1);

const bld = buildings.filter((b) => Math.hypot(b.C[0] - C[0], b.C[1] - C[1]) < rad + 60).map((b) => ({
  C: [r2(b.C[0]), r2(b.C[1])], ex: [r2(b.ex[0]), r2(b.ex[1])], uz: [r2(b.uz[0]), r2(b.uz[1])],
  W: r2(b.W), D: r2(b.D), H: r2(b.H || 10), infill: !!b.infill, floors: b.floors,
}));

const routePts = R.pts.filter((p) => Math.hypot(p[0] - C[0], p[1] - C[1]) < rad + 60).map((p) => [r2(p[0]), r2(p[1])]);
const stops = R.stops ? R.stops.map((st) => ({ p: [r2(st.p[0]), r2(st.p[1])], name: st.name || st.kind })) : [];

console.log(JSON.stringify({
  center: [r2(C[0]), r2(C[1])], radius: rad, route: R.n, s,
  busYawDeg: Math.round(Math.atan2(q.t[1], q.t[0]) * 1800 / Math.PI) / 10,
  edges, buildings: bld, route: routePts, stops,
}));
