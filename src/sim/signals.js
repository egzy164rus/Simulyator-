// Traffic-signal timing (logic only; also runs in Node).
// Vehicles move in protected split phases. A separate all-red pedestrian phase is appended once
// per cycle, so crossings never overlap with a vehicle green or yellow interval.
export const SIG = {
  green: 11,
  yellow: 3,
  allRed: 1.5,
  pedWalk: 5,
  pedClearance: 6,
  line: 5.7,
};

const wrap = (t, period) => ((t % period) + period) % period;

export function buildSignals(city) {
  const nodes = new Map();
  for (const n of city.nodes) {
    if (n.kind !== 'cross' || !n.geom || n.geom.legs.length < 3) continue;
    const k = n.geom.legs.length;
    const slot = SIG.green + SIG.yellow + SIG.allRed;
    const vehicleSpan = k * slot;
    const pedSpan = SIG.pedWalk + SIG.pedClearance;
    const cycle = vehicleSpan + pedSpan;
    const h = Math.abs(Math.sin(n.p[0] * 12.9898 + n.p[1] * 78.233) * 43758.5453) % 1;
    nodes.set(n, { node: n, k, slot, vehicleSpan, pedSpan, cycle, offset: h * cycle });
  }

  // State for traffic arriving on leg `leg`: 'g' | 'y' | 'r'.
  const state = (node, leg, t) => {
    const s = nodes.get(node);
    if (!s) return 'g';
    const phase = wrap(t + s.offset, s.cycle);
    const local = wrap(phase - leg * s.slot, s.cycle);
    return local < SIG.green ? 'g' : local < SIG.green + SIG.yellow ? 'y' : 'r';
  };

  // Pedestrian signals show walk only during the dedicated all-red interval. The final part is
  // clearance (flashing red hand); every vehicle approach remains red until it ends.
  const pedState = (node, _leg, t) => {
    const s = nodes.get(node);
    if (!s) return 'r';
    const phase = wrap(t + s.offset, s.cycle);
    if (phase < s.vehicleSpan) return 'r';
    return phase < s.vehicleSpan + SIG.pedWalk ? 'w' : 'c';
  };

  const legOf = (node, edge) => node.geom.legs.findIndex((l) => l.edge === edge);
  return { nodes, state, pedState, legOf };
}
