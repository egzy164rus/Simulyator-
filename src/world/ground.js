// Terrain: flat ground split by the river, the river channel with sloped banks, water, bridge structures.
import * as THREE from 'three';
import { Geo } from './geo.js';
import { BOUNDS, RIVER, riverZ } from '../city/citydata.js';
import { V, offsetPolyline } from '../core/math2d.js';

export const Y_GROUND = -0.05;
export const WATER_Y = -1.15;
export const BED_Y = -2.7;
export const BANK_RUN = 12; // horizontal length of the bank slope
export const FAR = 9000; // how far the flat world extends beyond the city
export const DECK_BOTTOM = -1.25;

const BANK_OUT = RIVER.halfWidth + BANK_RUN;

// x samples: dense inside the city, sparse outside
function xSamples() {
  const xs = [];
  for (let x = -FAR; x < -BOUNDS.x1 - 200; x += 500) xs.push(x);
  for (let x = -BOUNDS.x1 - 200; x <= BOUNDS.x1 + 200; x += 25) xs.push(x);
  for (let x = BOUNDS.x1 + 700; x <= FAR; x += 500) xs.push(x);
  return xs;
}

export function buildGround(M) {
  const group = new THREE.Group();
  group.name = 'ground';
  const xs = xSamples();
  const tile = M.grass.tile;

  // ground north and south of the river corridor
  const g = new Geo();
  const north = xs.map((x) => [x, -FAR]), bankN = xs.map((x) => [x, riverZ(x) - BANK_OUT]);
  const bankS = xs.map((x) => [x, riverZ(x) + BANK_OUT]), south = xs.map((x) => [x, FAR]);
  const uv = (x, z) => [x / tile, z / tile];
  g.strip(north, bankN, Y_GROUND, uv);
  g.strip(bankS, south, Y_GROUND, uv);
  const ground = new THREE.Mesh(g.build(), M.grass);
  ground.renderOrder = -10;
  ground.receiveShadow = true;
  ground.name = 'grass';
  group.add(ground);

  // bank slopes
  const b = new Geo();
  const tb = M.bank.tile;
  const rise = Y_GROUND - BED_Y;
  const ny = BANK_RUN / Math.hypot(BANK_RUN, rise), nz = rise / Math.hypot(BANK_RUN, rise);
  const bank = new Geo();
  const stripSlope = (top, bottom, sgn) => {
    const base = bank.n;
    for (let k = 0; k < xs.length; k++) {
      bank.v(top[k][0], Y_GROUND, top[k][1], 0, ny, sgn * nz, top[k][0] / tb, top[k][1] / tb);
      bank.v(bottom[k][0], BED_Y, bottom[k][1], 0, ny, sgn * nz, bottom[k][0] / tb, bottom[k][1] / tb);
    }
    for (let k = 0; k < xs.length - 1; k++) { const a = base + 2 * k; bank.quad(a, a + 1, a + 3, a + 2); }
  };
  stripSlope(bankN, xs.map((x) => [x, riverZ(x) - RIVER.halfWidth]), 1);
  stripSlope(xs.map((x) => [x, riverZ(x) + RIVER.halfWidth]), bankS, -1);
  void b;
  const banks = new THREE.Mesh(bank.build(), M.bank);
  banks.receiveShadow = true;
  banks.name = 'banks';
  group.add(banks);

  // water
  const w = new Geo();
  const wl = xs.map((x) => [x, riverZ(x) - RIVER.halfWidth - 2]), wr = xs.map((x) => [x, riverZ(x) + RIVER.halfWidth + 2]);
  w.strip(wl, wr, WATER_Y, (x, z) => [x, z]);
  const water = new THREE.Mesh(w.build(), M.water);
  water.name = 'water';
  group.add(water);

  return { group, water, ground };
}

// Bridge decks: side faces, parapets and piers for the edges that cross the river.
export function buildBridges(city, M) {
  const group = new THREE.Group();
  group.name = 'bridges';
  const concrete = new Geo(), rail = new Geo();
  const tc = M.concrete.tile;
  let count = 0;
  for (const e of city.edges) {
    if (!e.bridge || e.kind !== 'road') continue;
    count++;
    const P = e.path;
    const outer = e.hw + e.sw;
    const L = offsetPolyline(P, -(outer + 0.25)), R = offsetPolyline(P, outer + 0.25);
    // deck side faces and underside edges
    concrete.wall(L, DECK_BOTTOM, 0.16, false, (p, len) => [len / tc, 0]);
    concrete.wall(R, DECK_BOTTOM, 0.16, true, (p, len) => [len / tc, 0]);
    // parapet: a low concrete kerb and two steel rails
    for (const side of [-1, 1]) {
      const line = side < 0 ? L : R;
      const inner = offsetPolyline(P, side * (outer - 0.02));
      concrete.wall(line, 0.16, 0.45, side > 0, (p, len) => [len / tc, 0]);
      concrete.wall(line, 0.16, 0.45, side < 0, (p, len) => [len / tc, 0]);
      concrete.strip(side < 0 ? line : inner, side < 0 ? inner : line, 0.45, (x, z) => [x / tc, z / tc]);
    }
    const railLines = [offsetPolyline(P, -(outer + 0.12)), offsetPolyline(P, outer + 0.12)];
    for (const line of railLines) {
      for (const y of [0.75, 1.1]) {
        // thin box rails: two faces each (seen from both sides)
        rail.wall(line, y - 0.03, y + 0.03, true, (p, len) => [len, 0]);
        rail.wall(line, y - 0.03, y + 0.03, false, (p, len) => [len, 0]);
      }
      const n = Math.max(2, Math.round(e.length / 2.5));
      for (let k = 0; k <= n; k++) {
        const q = P[0], t = V.dir(P[0], P[1]);
        const s = (e.length * k) / n;
        const p = [q[0] + t[0] * s, q[1] + t[1] * s];
        const r = V.right(t);
        const c = V.add(p, V.mul(r, line === railLines[0] ? -(outer + 0.12) : outer + 0.12));
        rail.box(c[0], c[1], 0.03, 0.03, Math.atan2(t[1], t[0]), 0.45, 1.1, 1, { top: true });
      }
    }
    // piers
    const a = P[0], bb = P[1];
    const zc = riverZ((a[0] + bb[0]) / 2);
    const d = V.dir(a, bb);
    const ang = Math.atan2(d[1], d[0]);
    const mid = [(a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2];
    for (const off of [-26, 0, 26]) {
      const c = V.add(mid, V.mul(d, off));
      if (Math.abs(c[1] - zc) > RIVER.halfWidth - 4) continue;
      concrete.box(c[0], c[1], 1.1, outer - 1.5, ang, BED_Y - 0.5, DECK_BOTTOM, tc, { top: false, bottom: false });
    }
  }
  if (count) {
    const cm = new THREE.Mesh(concrete.build(), M.concrete);
    cm.castShadow = true; cm.receiveShadow = true;
    group.add(cm);
    const rm = new THREE.Mesh(rail.build(), M.steel);
    rm.castShadow = true;
    group.add(rm);
  }
  return group;
}

// ---- water ----------------------------------------------------------------
// tileable normal map built from a sum of sines
export function makeWaterNormals(size = 256) {
  const waves = [];
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 28; i++) {
    const fx = Math.round((rnd() * 2 - 1) * 9), fy = Math.round((rnd() * 2 - 1) * 9);
    if (!fx && !fy) continue;
    const f = Math.hypot(fx, fy);
    waves.push({ fx, fy, a: 1 / (f * f), ph: rnd() * Math.PI * 2 });
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let dx = 0, dy = 0;
    const u = (x / size) * Math.PI * 2, v = (y / size) * Math.PI * 2;
    for (const w of waves) {
      const c = Math.cos(w.fx * u + w.fy * v + w.ph) * w.a;
      dx += c * w.fx; dy += c * w.fy;
    }
    const s = 1.1;
    let nx = -dx * s, ny = -dy * s, nzv = 1;
    const l = Math.hypot(nx, ny, nzv);
    nx /= l; ny /= l; nzv /= l;
    const o = (y * size + x) * 4;
    data[o] = Math.round((nx * 0.5 + 0.5) * 255); data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255); data[o + 2] = Math.round((nzv * 0.5 + 0.5) * 255); data[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function makeWaterMaterial(normalMap, sunDir, colors) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      time: { value: 0 },
      normalMap: { value: null },
      sunDir: { value: sunDir.clone() },
      deep: { value: new THREE.Color(colors.deep) },
      shallow: { value: new THREE.Color(colors.shallow) },
      skyHorizon: { value: new THREE.Color(colors.horizon) },
      skyZenith: { value: new THREE.Color(colors.zenith) },
    }]),
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float time;
      uniform sampler2D normalMap;
      uniform vec3 sunDir, deep, shallow, skyHorizon, skyZenith;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        vec2 p = vWorld.xz;
        vec3 n1 = texture2D(normalMap, p * 0.045 + vec2(time * 0.018, time * 0.011)).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(normalMap, p * 0.11 - vec2(time * 0.021, -time * 0.016)).xyz * 2.0 - 1.0;
        vec3 n3 = texture2D(normalMap, p * 0.31 + vec2(-time * 0.03, time * 0.027)).xyz * 2.0 - 1.0;
        vec2 g = n1.xy * 0.5 + n2.xy * 0.35 + n3.xy * 0.2;
        vec3 n = normalize(vec3(g.x * 0.55, 1.0, g.y * 0.55));
        vec3 v = normalize(cameraPosition - vWorld);
        float ndv = max(dot(n, v), 0.0);
        float fres = 0.03 + 0.97 * pow(1.0 - ndv, 5.0);
        vec3 r = reflect(-v, n);
        vec3 sky = mix(skyHorizon, skyZenith, pow(clamp(r.y, 0.0, 1.0), 0.45));
        float sun = pow(max(dot(r, sunDir), 0.0), 900.0) * 14.0 + pow(max(dot(r, sunDir), 0.0), 60.0) * 0.25;
        vec3 body = mix(deep, shallow, clamp(0.35 + g.x * 0.5 + g.y * 0.3, 0.0, 1.0));
        vec3 col = mix(body, sky, fres) + vec3(1.0, 0.95, 0.85) * sun;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
  });
}
