// Validate the background traffic's stop-line controller against the signal phase clock.
import { buildCity } from '../src/city/graph.js';
import { buildSignals } from '../src/sim/signals.js';
import { buildTraffic } from '../src/world/traffic.js';

const city = buildCity();
const signals = buildSignals(city);
const traffic = buildTraffic(city, signals, { traffic: 96, shadows: false });
const dt = 0.1, duration = 600;
let redCrossings = 0, backtracks = 0;
const redStops = new Set();
let time = 0;
let previous = traffic.snapshot(time);

for (let step = 1; step <= duration / dt; step++) {
  time = step * dt;
  traffic.update(dt, time);
  const current = traffic.snapshot(time);
  for (let i = 0; i < current.length; i++) {
    const before = previous[i], after = current[i];
    if (!before || before.corridor !== after.corridor || before.hidden > 0 || after.hidden > 0) continue;
    if (after.s < before.s - 0.05) backtracks++;
    const ev = before.event;
    if (ev && before.s <= ev.s + 0.05 && after.s > ev.s + 0.05 && signals.state(ev.node, ev.leg, time) !== 'g') redCrossings++;
    const next = after.event;
    if (next && Math.abs(next.distance) <= 0.03 && after.speed < 0.05 && after.hidden === 0 && next.state !== 'g') {
      redStops.add(`${after.index}:${after.corridor}:${Math.round(next.s * 10)}`);
    }
  }
  previous = current;
}

console.log(`ambient traffic: ${traffic.stats.vehicles} vehicles, ${traffic.stats.corridors} corridors, ${traffic.stats.laneKm} lane-km`);
console.log(`red crossings: ${redCrossings}; observed stops at non-green signals: ${redStops.size}; stop-line backtracks: ${backtracks}`);
if (!traffic.stats.vehicles || redCrossings || backtracks || redStops.size < 3) {
  console.error('traffic: failed (expected zero red crossings/backtracks and at least three observed signal stops)');
  process.exit(1);
}
console.log('traffic: ok');
