// Verify split-phase vehicle signals and their protected pedestrian interval.
import { buildCity } from '../src/city/graph.js';
import { buildSignals, SIG } from '../src/sim/signals.js';
import { buildSignalHeads } from '../src/world/signals.js';

const city = buildCity();
const signals = buildSignals(city);
const failures = [];
let observedCrossings = 0;
const tolerance = 0.06;

for (const s of signals.nodes.values()) {
  const steps = Math.ceil(s.cycle / 0.05);
  const dt = s.cycle / steps;
  const green = new Array(s.k).fill(0), yellow = new Array(s.k).fill(0);
  let walk = 0, clearance = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * dt;
    const states = Array.from({ length: s.k }, (_, leg) => signals.state(s.node, leg, t));
    const moving = states.filter((state) => state !== 'r');
    if (moving.length > 1) failures.push(`node ${s.node.id}: conflicting vehicle phases at t=${t.toFixed(2)}`);
    states.forEach((state, leg) => {
      if (state === 'g') green[leg] += dt;
      if (state === 'y') yellow[leg] += dt;
    });
    const ped = signals.pedState(s.node, 0, t);
    if (ped === 'w') walk += dt;
    if (ped === 'c') clearance += dt;
    if (ped !== 'r' && moving.length) failures.push(`node ${s.node.id}: pedestrian ${ped} conflicts with traffic`);
  }
  for (let leg = 0; leg < s.k; leg++) {
    if (Math.abs(green[leg] - SIG.green) > tolerance) failures.push(`node ${s.node.id} leg ${leg}: green duration ${green[leg].toFixed(2)}s`);
    if (Math.abs(yellow[leg] - SIG.yellow) > tolerance) failures.push(`node ${s.node.id} leg ${leg}: yellow duration ${yellow[leg].toFixed(2)}s`);
  }
  if (Math.abs(walk - SIG.pedWalk) > tolerance) failures.push(`node ${s.node.id}: walk duration ${walk.toFixed(2)}s`);
  if (Math.abs(clearance - SIG.pedClearance) > tolerance) failures.push(`node ${s.node.id}: clearance duration ${clearance.toFixed(2)}s`);
  observedCrossings += s.node.geom.legs.filter((leg) => leg.edge.length >= 10).length;
}

const visuals = buildSignalHeads(city, signals);
if (!signals.nodes.size) failures.push('no signalized junctions were built');
if (visuals.stats.crossings !== observedCrossings) failures.push(`visual crossing count ${visuals.stats.crossings} != ${observedCrossings}`);
if (visuals.stats.pedestrianHeads !== observedCrossings * 2) failures.push(`pedestrian head count ${visuals.stats.pedestrianHeads} != ${observedCrossings * 2}`);
if (visuals.stats.vehicleHeads <= 0) failures.push('no vehicle signal heads were built');

console.log(`signals: ${signals.nodes.size} junctions, ${visuals.stats.vehicleHeads} vehicle heads`);
console.log(`pedestrian signals: ${visuals.stats.crossings} crossings, ${visuals.stats.pedestrianHeads} heads`);
console.log(`timing: ${SIG.green}s green / ${SIG.yellow}s yellow / ${SIG.allRed}s intergreen; pedestrian walk ${SIG.pedWalk}s + ${SIG.pedClearance}s clearance`);
if (failures.length) {
  console.error(`signals: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 12)) console.error('  ' + failure);
  process.exit(1);
}
console.log('signals: ok (no vehicle/pedestrian conflicts)');
