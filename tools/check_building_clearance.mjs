// Плотная проверка: любой ли дом заходит на асфальт (а не только углами) + карта пятен застройки.
// node tools/check_building_clearance.mjs [out.png]
import { buildCity } from '../src/city/graph.js';
import { plan } from '../src/world/buildings.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { rng } from '../src/app/util.js';
import { V, distToPolyline } from '../src/core/math2d.js';

const outPng = process.argv[2] || '';
const city = buildCity();
const { routes } = buildRoutes(city);
buildStops(city, routes);
const routeList = routes;
const buildings = plan(city, rng(20240607), routeList);
// включая петли депо и разворотные кольца: они тоже проезжая часть
const edges = city.edges.filter((e) => e.kind === 'road' || e.kind === 'loop');

// сетка дорог 120 м, как в планировщике
const CELL = 120, grid = new Map();
const gk = (ix, iz) => ix * 8192 + iz;
for (const e of edges) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of e.path) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  for (let ix = Math.floor((x0 - 70) / CELL); ix <= Math.floor((x1 + 70) / CELL); ix++) {
    for (let iz = Math.floor((z0 - 70) / CELL); iz <= Math.floor((z1 + 70) / CELL); iz++) {
      const k = gk(ix, iz);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(e);
    }
  }
}
const near = (p) => grid.get(gk(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL))) || [];

// расстояние от точки до края асфальта (минус = на проезжей части)
function asphaltGap(p) {
  let m = Infinity;
  for (const e of near(p)) m = Math.min(m, distToPolyline(p, e.path) - e.hw);
  return m;
}
function sidewalkGap(p) {
  let m = Infinity;
  for (const e of near(p)) m = Math.min(m, distToPolyline(p, e.path) - e.hw - e.sw);
  return m;
}

// Дома не должны стоять вплотную к тротуару: визуально это читается как «дом на дороге».
const TIGHT = 2.0;
let minAsphalt = Infinity, minSidewalk = Infinity;
const onAsphalt = [], onSidewalk = [], tight = [];
for (const b of buildings) {
  let worstA = Infinity, worstS = Infinity;
  const nx = Math.max(2, Math.ceil(b.W / 1.5)), nz = Math.max(2, Math.ceil(b.D / 1.5));
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const u = (i / nx - 0.5) * b.W, v = (j / nz - 0.5) * b.D;
      const p = [b.C[0] + b.ex[0] * u + b.uz[0] * v, b.C[1] + b.ex[1] * u + b.uz[1] * v];
      worstA = Math.min(worstA, asphaltGap(p));
      worstS = Math.min(worstS, sidewalkGap(p));
    }
  }
  minAsphalt = Math.min(minAsphalt, worstA);
  minSidewalk = Math.min(minSidewalk, worstS);
  if (worstS >= 0 && worstS < TIGHT) tight.push({ C: b.C.map((v) => +v.toFixed(0)), gap: +worstS.toFixed(2), street: b.edge?.street?.name, infill: !!b.infill });
  if (worstA < 0) onAsphalt.push({ C: b.C.map((v) => +v.toFixed(1)), W: b.W, D: b.D, gap: +worstA.toFixed(2), street: b.edge?.street?.name });
  else if (worstS < 0) onSidewalk.push({ C: b.C.map((v) => +v.toFixed(1)), W: b.W, D: b.D, gap: +worstS.toFixed(2), street: b.edge?.street?.name });
}
console.log('зданий:', buildings.length);
// Главный критерий игрока: насколько близко фасады подходят к линии, по которой едет троллейбус.
// Дома не должны стоять «на дороге» с точки зрения камеры за троллейбусом.
import { ROUTE_CORRIDOR } from '../src/world/buildings.js';
const routeSegs = [];
for (const r of routeList) for (let i = 0; i < r.pts.length - 1; i++) routeSegs.push([r.pts[i], r.pts[i + 1]]);
const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dz - p[1]);
};
let minRoute = Infinity, worst = null;
const inCorridor = [];
for (const b of buildings) {
  for (const sx of [-1, 0, 1]) for (const sz of [-1, 0, 1]) {
    const p = [b.C[0] + b.ex[0] * sx * b.W / 2 + b.uz[0] * sz * b.D / 2, b.C[1] + b.ex[1] * sx * b.W / 2 + b.uz[1] * sz * b.D / 2];
    let d = Infinity;
    for (const [a, c] of routeSegs) { const q = segDist(p, a, c); if (q < d) d = q; }
    if (d < minRoute) { minRoute = d; worst = { x: +p[0].toFixed(0), z: +p[1].toFixed(0), zone: b.zone }; }
    if (d < ROUTE_CORRIDOR - 0.05) { inCorridor.push({ zone: b.zone, d: +d.toFixed(1) }); break; }
  }
}
console.log('минимум от фасада до линии маршрута:', +minRoute.toFixed(2), 'м (норма', ROUTE_CORRIDOR, 'м)', JSON.stringify(worst));
if (inCorridor.length) {
  console.log('домов в коридоре маршрута:', inCorridor.length, JSON.stringify(inCorridor.slice(0, 5)));
  process.exitCode = 1;
}
console.log('минимальный зазор до асфальта:', +minAsphalt.toFixed(2), 'м');
console.log('минимальный зазор до края тротуара:', +minSidewalk.toFixed(2), 'м');
console.log('домов, заходящих на проезжую часть:', onAsphalt.length);
console.log('домов, заходящих на тротуар:', onSidewalk.length);
console.log('домов ближе 2 м к краю тротуара:', tight.length);
if (tight.length) console.log('ближе всех:', JSON.stringify(tight.sort((a, b) => a.gap - b.gap).slice(0, 5)));
if (onAsphalt.length) console.log('примеры:', JSON.stringify(onAsphalt.slice(0, 8)));
if (onSidewalk.length) console.log('примеры тротуар:', JSON.stringify(onSidewalk.slice(0, 8)));

// минимальное расстояние между домами
let minPair = Infinity, pairAt = null;
const BC = 100;
const bgrid = new Map();
const bkey = (p) => gk(Math.floor(p[0] / BC), Math.floor(p[1] / BC));
const cornersOf = (b) => {
  const pts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push(V.add(V.add(b.C, V.mul(b.ex, (sx * b.W) / 2)), V.mul(b.uz, (sz * b.D) / 2)));
  return pts;
};
const overlap = [];
for (const b of buildings) {
  const k = bkey(b.C);
  if (!bgrid.has(k)) bgrid.set(k, []);
  for (const o of bgrid.get(k)) {
    // грубая проверка пересечения OBB через точки
    let inside = false;
    for (const p of cornersOf(b)) {
      const d = V.sub(p, o.C);
      if (Math.abs(V.dot(d, o.ex)) <= o.W / 2 && Math.abs(V.dot(d, o.uz)) <= o.D / 2) { inside = true; break; }
    }
    if (inside) overlap.push([b.C.map((v) => +v.toFixed(1)), o.C.map((v) => +v.toFixed(1))]);
  }
  bgrid.get(k).push(b);
}
console.log('пересечений домов (в пределах одной ячейки):', overlap.length);
const severe = tight.filter((t) => t.gap < 1.0);
if (onAsphalt.length || severe.length || minAsphalt < 2) {
  console.error('✗ застройка стоит слишком близко к проезжей части');
  process.exitCode = 1;
}
if (overlap.length) console.log('примеры:', JSON.stringify(overlap.slice(0, 5)));

if (outPng) {
  const { default: fs } = await import('node:fs');
  const P = 0.9; // px на метр
  const bounds = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const e of edges) for (const p of e.path) {
    bounds.x0 = Math.min(bounds.x0, p[0]); bounds.x1 = Math.max(bounds.x1, p[0]);
    bounds.z0 = Math.min(bounds.z0, p[1]); bounds.z1 = Math.max(bounds.z1, p[1]);
  }
  const W = Math.round((bounds.x1 - bounds.x0) * P), H = Math.round((bounds.z1 - bounds.z0) * P);
  const cmds = [];
  const rect = (c, ex, uz, w, d) => {
    const pts = [];
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pts.push([c[0] + ex[0] * sx * w / 2 + uz[0] * sz * d / 2, c[1] + ex[1] * sx * w / 2 + uz[1] * sz * d / 2]);
    }
    return pts;
  };
  const X = (x) => Math.round((x - bounds.x0) * P), Z = (z) => Math.round((z - bounds.z0) * P);
  for (const e of edges) {
    const hw = e.hw, sw = e.sw;
    cmds.push(`sw|${e.path.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}|${Math.round((hw + sw) * P)}`);
  }
  for (const e of edges) cmds.push(`road|${e.path.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')}|${Math.round(e.hw * P)}`);
  for (const b of buildings) {
    const pts = rect(b.C, b.ex, b.uz, b.W, b.D).map((p) => `${X(p[0])},${Z(p[1])}`).join(' ');
    cmds.push(`bld|${pts}|${b.infill ? 1 : 0}`);
  }
  fs.writeFileSync(outPng + '.cmds', cmds.join('\n'));
  fs.writeFileSync(outPng + '.meta', JSON.stringify({ W, H, x0: bounds.x0, z0: bounds.z0, P }));
  console.log('карта: ' + outPng + '.cmds / .meta');
}
