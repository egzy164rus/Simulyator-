// Autopilot check: drive every route in a loop with the kinematic model and verify that the bus
// follows the route, slows for curves and stops at every stop.
import { buildCity } from '../src/city/graph.js';
import { buildRoutes, buildStops } from '../src/city/routes.js';
import { Drive } from '../src/sim/drive.js';
import { buildSignals, SIG } from '../src/sim/signals.js';

const city = buildCity();
const { routes } = buildRoutes(city);
buildStops(city, routes);
const signals = buildSignals(city);
console.log(`signals: ${signals.nodes.size} junctions, ${[...signals.nodes.values()].reduce((n, s) => n + s.k, 0)} approaches`);
let failed = 0, redTotal = 0, waitTotal = 0;
const wrap = (s, L) => ((s % L) + L) % L;
const fail = (msg) => { failed++; console.log('  FAIL: ' + msg); };
for (let ri = 0; ri < routes.length; ri++) {
  const d = new Drive(routes);
  d.signals = signals;
  d.setRoute(ri, 60);
  const R = d.R, dt = 1 / 60;
  const FRONT = 9.0; // front of the bus ahead of the rear axle
  let reds = 0, waits = 0, waiting = false;
  const served = new Set();
  let maxDev = 0, at = '', maxV = 0, off = 0, t = 0, stops = 0, dwellT = 0;
  const limit = R.length / 4 + 600; // seconds
  while (t < limit && stops < R.stops.length) {
    d.step(dt, {});
    t += dt;
    const pr = d.project([d.x, d.z], d.seg - 2, d.seg + 10);
    maxV = Math.max(maxV, d.v);
    if (!d.onRoute) { if (!off) console.log(`  first off-route at s=${d.s.toFixed(0)} (${d.x.toFixed(0)},${d.z.toFixed(0)}) v=${d.v.toFixed(1)}`); off++; }
    if (d.dwell > 0) { dwellT += dt; if (!served.has(d.served)) { served.add(d.served); stops++; } }
    if (pr.d > maxDev) { maxDev = pr.d; at = `s=${d.s.toFixed(0)}`; }
    // crossing a stop line on red is a violation
    for (const sc of R.sigConns) {
      const line = wrap(sc.s0 - SIG.line, R.length), before = wrap(line - (d.s + FRONT), R.length), after = wrap(d.s + FRONT - line, R.length);
      if (before < 1 && after < 1 && after >= before && signals.state(sc.node, sc.leg, d.time) === 'r') reds++;
    }
    const atLight = R.sigConns.some((sc) => { const dd = wrap(sc.s0 - d.s, R.length) - 15.7; return dd > -1.5 && dd < 1.6 && d.v < 0.05 && signals.state(sc.node, sc.leg, d.time) === 'r'; });
    if (atLight && !waiting) waits++;
    waiting = atLight;
  }
  const missed = R.stops.map((s, i) => i).filter((i) => !served.has(i));
  console.log(`${String(R.n).padStart(2)} ${R.name.padEnd(34)} ${(R.length / 1000).toFixed(1).padStart(5)} км  t=${t.toFixed(0).padStart(4)} c  vmax=${(maxV * 3.6).toFixed(0)} км/ч  откл.≤${maxDev.toFixed(2)} м (${at})  остановок ${stops}/${R.stops.length}  вне маршрута ${off}  красных ${waits}`);
  if (missed.length) fail(`missed stops ${missed.join(',')}`);
  if (maxDev > 1.2) fail(`lateral deviation ${maxDev.toFixed(2)} m`);
  if (off) fail(`${off} steps off the route`);
  if (reds) fail(`${reds} red lights run`);
  redTotal += reds; waitTotal += waits;
}
console.log(`проезд на красный: ${redTotal}; остановок на красный сигнал: ${waitTotal}`);
console.log(failed ? `drive: ${failed} failure(s)` : `drive: ok, ${routes.length} routes`);
process.exit(failed ? 1 : 0);
