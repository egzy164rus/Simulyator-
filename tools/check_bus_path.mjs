// Проверка траектории троллейбуса: отклонение от осевой полосы, выезд из полосы, заезд на тротуар.
import { buildCity } from '../src/city/graph.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { Drive } from '../src/sim/drive.js';
import { BUS } from '../src/sim/trolleybus.js';
import { V, cumulative, pointAt } from '../src/core/math2d.js';

const city = buildCity();
const routes = buildRoutes(city).routes;
buildStops(city, routes); // как в main.js: остановки заполняют R.stops и R.stopS
const fail = [];
const ok = (m) => console.log('✓ ' + m);

let worstDev = 0, worstWhere = null, maxFrame = 0, frameWhere = null, steerJitter = 0, samples = 0, prevSteer = null;

for (const R of routes) {
  const drive = new Drive(routes);
  drive.setRoute(routes.indexOf(R), 0);
  const cum = R.cum, L = R.length;
  for (let step = 0; step < 9000; step++) {
    drive.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    const pose = drive.pose();
    // отклонение считаем в узком окне: полный поиск на петле цепляется за соседнюю ветку
    const pr = drive.project([pose.x, pose.z], drive.seg - 3, drive.seg + 12, R);
    if (pr.d > worstDev) { worstDev = pr.d; worstWhere = { route: R.n, s: +pr.s.toFixed(0), dev: +pr.d.toFixed(2) }; }
    // рывки руля: сумма |Δsteer| за шаг, нормированная на пройденный путь
    if (prevSteer !== null && drive.v > 3) { steerJitter += Math.abs(drive.steer - prevSteer); samples++; }
    prevSteer = drive.steer;
    // угол между корпусом и касательной маршрута; в поворотах 12-метровая машина неизбежно
    // скользит по хорде, поэтому порог щадящий — ищем именно рывки
    const q = pointAt(R.pts, Math.min(R.length - 0.01, Math.max(0, pr.s)), cum);
    let ang = Math.atan2(q.t[1], q.t[0]) - pose.yaw;
    while (ang > Math.PI) ang -= 2 * Math.PI;
    while (ang < -Math.PI) ang += 2 * Math.PI;
    const deg = Math.abs(ang) * 180 / Math.PI;
    if (drive.v > 1 && pr.d < 1.5 && deg > maxFrame) { maxFrame = deg; frameWhere = { route: R.n, s: +pr.s.toFixed(0), v: +drive.v.toFixed(1), dev: +pr.d.toFixed(2) }; }
    if (drive.v > 2 && pr.d > 1.6) break; // явно ушёл с полосы
  }
}

console.log(`максимальное боковое отклонение от осевой маршрута: ${+worstDev.toFixed(2)} м ${JSON.stringify(worstWhere)}`);
console.log(`максимальный перекос корпуса относительно маршрута: ${+maxFrame.toFixed(1)}° ${JSON.stringify(frameWhere)}`);
console.log(`рывки руля (сумма |Δsteer| за шаг, на сэмпл): ${(steerJitter / Math.max(1, samples)).toFixed(5)}`);
// полуширина троллейбуса 1.28 м, полоса маршрута 3.5 м → боковой запас до края полосы
if (worstDev > 1.2) fail.push('троллейбус уходит с полосы');
if (maxFrame > 35) fail.push('корпус заметно перекошен относительно полосы');
if (!fail.length) ok('троллейбус держит полосу на всех маршрутах');

if (fail.length) { console.error('✗ ' + fail.join('; ')); process.exitCode = 1; }
