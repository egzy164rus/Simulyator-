import { buildCity } from '../src/city/graph.js';
const t0 = performance.now();
const city = buildCity();
const ms = (performance.now() - t0).toFixed(0);
const kinds = {};
for (const n of city.nodes) kinds[n.kind] = (kinds[n.kind] || 0) + 1;
console.log('build ms', ms);
console.log('nodes', city.nodes.length, kinds);
console.log('edges', city.edges.length, 'loops', city.edges.filter(e => e.kind === 'loop').length, 'bridges', city.edges.filter(e => e.bridge).map(e => `${e.street.name} ${e.a.p.map(Math.round)}->${e.b.p.map(Math.round)}`));
console.log('connectors', city.connectors.size);
let road = 0; for (const e of city.edges) road += e.length;
console.log('road length km', (road / 1000).toFixed(1));
const deg = {}; for (const n of city.nodes) if (n.kind === 'cross') deg[n.degree] = (deg[n.degree] || 0) + 1;
console.log('cross degrees', deg);
// largest trims
const big = []; for (const n of city.nodes) if (n.geom) for (const l of n.geom.legs) big.push([l.trim.toFixed(1), n.p.map(Math.round).join(','), l.edge.street.name]);
big.sort((a, b) => b[0] - a[0]); console.log('largest trims', big.slice(0, 8).map(b => b.join(' | ')).join('\n  '));
const small = []; for (const e of city.edges) if (e.kind === 'road') small.push([e.length.toFixed(1), e.a.p.map(Math.round).join(','), e.b.p.map(Math.round).join(','), e.street.name]);
small.sort((a, b) => a[0] - b[0]); console.log('shortest edges', small.slice(0, 8).map(b => b.join(' | ')).join('\n  '));
