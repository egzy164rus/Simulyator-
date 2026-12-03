// Проверка маршрутов: длины, повороты, остановки, привязка via-точек, контактная сеть.
import { buildCity } from '../src/city/graph.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { buildWires } from '../src/city/wires.js';
const t0 = performance.now();
const city = buildCity();
const { routes } = buildRoutes(city);
const stops = buildStops(city, routes);
const wires = buildWires(city, routes);
const ms = performance.now() - t0;
let total = 0;
for (const R of routes) {
  total += R.length;
  const kinds = { lane: 0, conn: 0, change: 0, loop: 0, link: 0 };
  for (const pc of R.pieces) kinds[pc.kind]++;
  console.log(String(R.n).padStart(2), R.name.padEnd(34), (R.length / 1000).toFixed(2).padStart(6) + ' км', 'поворотов', String(R.turns).padStart(3), 'остановок', String(R.stops.length).padStart(3), 'рёбер', String(R.edges.length).padStart(3), 'перестроений', kinds.change);
}
console.log('всего маршрутов', routes.length, 'суммарная длина', (total / 1000).toFixed(1), 'км; остановок', stops.length, 'из них конечных', stops.filter((s) => s.kind === 'terminal').length);
const used = new Set(routes.flatMap((R) => R.edges));
console.log('используется рёбер', used.size, 'из', city.edges.filter((e) => e.kind === 'road').length);
const wireLen = wires.runs.reduce((s, r) => s + r.len, 0);
console.log('контактная сеть: участков', wires.runs.length, 'длина', (wireLen / 1000).toFixed(1), 'км; опор', wires.poles.length, 'тросов', wires.ropes.length, '| сборка', ms.toFixed(0), 'мс');
const noArm = wires.ropes.filter((r) => !r.a || !r.b).length;
const arms = wires.poles.reduce((s, p) => s + p.arms.length, 0);
const reach = wires.poles.flatMap((p) => p.arms.map((a) => Math.hypot(a.tip[0] - p.p[0], a.tip[1] - p.p[1])));
console.log('кронштейнов', arms, 'макс. вылет', Math.max(...reach).toFixed(1), 'м');
