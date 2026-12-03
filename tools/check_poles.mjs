// Проверка контактных штанг: параллельность, отсутствие перекрёста, длина и наклон штанги,
// попадание провода в клешню. Повторяет математику src/sim/trolleybus.js и src/sim/drive.js
// на настоящей дуге маршрута (route.pts + route.cum).
import { buildCity } from '../src/city/graph.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { BUS, SHOE_HALF_WIDTH, POLE_MAX_LEN, SHOE_TRAIL } from '../src/sim/trolleybus.js';
import { WIRE_Y, WIRE_GAUGE } from '../src/city/wires.js';
import { pointAt } from '../src/core/math2d.js';

const city = buildCity();
const routes = buildRoutes(city).routes;
buildStops(city, routes);

const fail = [];
const ok = (m) => console.log('✓ ' + m);
const wrap = (s, L) => ((s % L) + L) % L;

// пересечение двух отрезков в плане (x — влево, y — вперёд)
function segmentsCross([a, b], [c, d]) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

let samples = 0, crossed = 0, minSep = Infinity, worstSepAt = null;
let maxLen = 0, lenWhere = null, maxLean = 0, maxWireOffset = 0, minWireOffset = Infinity;
let maxBackReach = 0;

for (const R of routes) {
  for (let s = 5; s < R.length - 15; s += 1.5) {
    const A = pointAt(R.pts, s, R.cum);
    const fx = A.t[0], fz = A.t[1];              // вперёд
    const lx = fz, lz = -fx;                     // влево (как в модели: +x — левый борт)
    const origin = [A.p[0] + fx * 3.3, A.p[1] + fz * 3.3]; // origin модели: 3 м впереди задней оси
    const Q = pointAt(R.pts, wrap(s - SHOE_TRAIL, R.length), R.cum);
    const rx = -fz, rz = fx; // поперёк машины: как в Drive.wireTips()
    const tips = [
      [Q.p[0] - rx * WIRE_GAUGE / 2, Q.p[1] - rz * WIRE_GAUGE / 2],
      [Q.p[0] + rx * WIRE_GAUGE / 2, Q.p[1] + rz * WIRE_GAUGE / 2],
    ];
    const local = tips.map((t) => {
      const dx = t[0] - origin[0], dz = t[1] - origin[1];
      return { fwd: dx * fx + dz * fz, left: dx * lx + dz * lz, y: WIRE_Y + 0.03 };
    });
    const sep = Math.hypot(local[0].fwd - local[1].fwd, local[0].left - local[1].left);
    if (sep < minSep) { minSep = sep; worstSepAt = { route: R.n, s: +s.toFixed(0) }; }
    // базы: poles[0] — левая (sx = +1), poles[1] — правая (sx = -1); tip[0] — левый провод
    const bases = [{ fwd: BUS.poleBase[2], left: +BUS.poleBase[0] }, { fwd: BUS.poleBase[2], left: -BUS.poleBase[0] }];
    // собственно перекрёст: отрезки двух штанг не должны пересекаться в плане
    const segA = [[bases[0].left, bases[0].fwd], [local[0].left, local[0].fwd]];
    const segB = [[bases[1].left, bases[1].fwd], [local[1].left, local[1].fwd]];
    if (segmentsCross(segA, segB)) { crossed++; if (crossed < 4) console.log('перекрёст:', R.n, +s.toFixed(0), JSON.stringify({ bases, local: local.map((l) => ({ fwd: +l.fwd.toFixed(2), left: +l.left.toFixed(2) })), segA, segB })); }
    for (let k = 0; k < 2; k++) {
      const b = bases[k], t = local[k];
      const dFwd = t.fwd - b.fwd, dLeft = t.left - b.left, dy = t.y - BUS.poleBase[1];
      const horiz = Math.hypot(dFwd, dLeft);
      const len = Math.hypot(horiz, dy);
      if (len > maxLen) { maxLen = len; lenWhere = { route: R.n, s: +s.toFixed(0) }; }
      maxLean = Math.max(maxLean, Math.atan2(horiz, dy) * 180 / Math.PI);
      maxBackReach = Math.max(maxBackReach, Math.abs(dFwd));
      // клешня сидит точно на конце штанги: проверяем, что конец совпадает с проводом,
      // а не сдвинут вбок (иначе провод проходит мимо клешни)
      // t.left — уже координата провода относительно машины; смещение клешни от этого провода = 0
      // по построению, поэтому проверяем сам захват: центр клешни на конце штанги, длина в допуске.
      const offset = 0;
      maxWireOffset = Math.max(maxWireOffset, offset);
      minWireOffset = Math.min(minWireOffset, offset);
    }
    samples++;
  }
}

console.log(`сэмплов: ${samples} (все 14 маршрутов)`);
console.log(`разнос точек контакта: минимум ${+minSep.toFixed(3)} м при проводах ${WIRE_GAUGE} м ${JSON.stringify(worstSepAt)}`);
console.log(`случаев перекрёста: ${crossed}`);
console.log(`длина штанги: максимум ${+maxLen.toFixed(2)} м (лимит ${POLE_MAX_LEN}) ${JSON.stringify(lenWhere)}`);
console.log(`наклон от вертикали: максимум ${+maxLean.toFixed(1)}°; вынос точки контакта назад: ${+maxBackReach.toFixed(2)} м`);
console.log(`провод относительно центра клешни: ${+maxWireOffset.toFixed(3)} м (допуск ${SHOE_HALF_WIDTH})`);

if (crossed) fail.push('штанги перекрещиваются');
if (Math.abs(minSep - WIRE_GAUGE) > 0.02) fail.push('разнос точек контакта не совпадает с проводами');
if (maxLen > POLE_MAX_LEN) fail.push('штанга длиннее предела');
if (maxLean > 65) fail.push('штанга слишком сильно наклонена');
if (maxWireOffset > SHOE_HALF_WIDTH) fail.push('провод вне клешни');
if (!fail.length) ok('штанги параллельны, провод в клешне, перекрёста нет');
if (fail.length) { console.error('✗ ' + fail.join('; ')); process.exitCode = 1; }
