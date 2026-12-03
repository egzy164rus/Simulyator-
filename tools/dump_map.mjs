// Дамп геометрии города в JSON для tools/render_map.py
import { buildCity } from '../src/city/graph.js';
import { CLASSES, BOUNDS, RIVER, riverZ, ZONES, POIS } from '../src/city/citydata.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { buildWires } from '../src/city/wires.js';
const t0 = performance.now();
const city = buildCity();
const ms = performance.now() - t0;
const r = (v) => Math.round(v * 1000) / 1000;
const P = (pts) => pts.map((p) => [r(p[0]), r(p[1])]);
const river = [];
for (let x = BOUNDS.x0; x <= BOUNDS.x1; x += 25) river.push([x, riverZ(x) - RIVER.halfWidth]);
for (let x = BOUNDS.x1; x >= BOUNDS.x0; x -= 25) river.push([x, riverZ(x) + RIVER.halfWidth]);
const rect = (o) => [[o.x0, o.z0], [o.x1, o.z0], [o.x1, o.z1], [o.x0, o.z1]];
const zones = [
  ...ZONES.parks.map((z) => ({ id: z.name, kind: 'park', poly: rect(z) })),
  ...(ZONES.private || []).map((z, i) => ({ id: 'private' + i, kind: 'private', poly: rect(z) })),
];
const { routes } = buildRoutes(city);
const stops = buildStops(city, routes);
const wires = buildWires(city, routes);
const out = {
  ms,
  bounds: BOUNDS,
  river: P(river),
  zones: zones.map((z) => ({ ...z, poly: P(z.poly) })),
  nodes: city.nodes.map((n) => ({ id: n.id, kind: n.kind, p: P([n.p])[0], poly: n.geom && n.geom.poly ? P(n.geom.poly) : null, legs: n.geom && n.geom.legs ? n.geom.legs.length : 0 })),
  edges: city.edges.map((e) => {
    const cls = CLASSES[e.cls];
    const offs = [];
    for (let i = 1; i < e.lanesFwd; i++) offs.push(e.lanesFwd > 1 ? 0 : 0);
    return {
      id: e.id, kind: e.kind, cls: e.cls, a: e.a.id, b: e.b.id, path: P(e.path), length: r(e.length),
      hw: e.hw, sw: e.sw, median: e.median, lanesFwd: e.lanesFwd, lanesBack: e.lanesBack, bridge: !!e.bridge,
      trimA: r(e.trimA), trimB: r(e.trimB), laneLines: [],
    };
  }),
  lanes: city.edges.flatMap((e) => [
    ...e.lanes.fwd.map((l) => ({ key: l.key, dir: 'fwd', pts: P(l.pts) })),
    ...e.lanes.back.map((l) => ({ key: l.key, dir: 'back', pts: P(l.pts) })),
  ]),
  corners: city.nodes.flatMap((n) => (n.geom && n.geom.corners ? n.geom.corners.filter((c) => c.piece).map((c) => ({ piece: P(c.piece), rho: r(c.rho) })) : [])),
  routes: routes.map((R) => ({ n: R.n, color: R.color, pts: P(R.pts), length: r(R.length), stops: R.stops.map((st) => st.id) })),
  stops: stops.map((st) => ({ id: st.id, kind: st.kind, p: P([st.p])[0], side: P([st.side])[0], name: st.name })),
  wires: wires.runs.map((w) => ({ kind: w.kind, pts: P(w.pts) })),
  poles: wires.poles.map((p) => ({ p: P([p.p])[0], arms: p.arms.map((a) => P([a.tip])[0]) })),
  ropes: wires.ropes.map((x) => ({ a: P([x.a])[0], b: P([x.b])[0] })),
  connectors: [...city.connectors.values()].map((c) => ({ kind: c.kind, pts: P(c.pts) })),
  pois: POIS.map((p) => ({ name: p.name, p: [p.x, p.z] })),
  counts: { nodes: city.nodes.length, edges: city.edges.length, connectors: city.connectors.length, lanes: city.lanes ? city.lanes.length : 0 },
};
process.stdout.write(JSON.stringify(out));
