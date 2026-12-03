// Bus/trolleybus stops: sign 5.16 with a name plate and a route plate on a post, and a shelter.
import * as THREE from 'three';
import { V, pointAt, clamp } from '../core/math2d.js';
import { Y_WALK } from './roads.js';

const CHUNK = 800;
const SIGN = 0.8, PLATE_W = 0.8, NAME_H = 0.2, ROUTE_H = 0.3;

// geometry batch: positions, normals and either colours or texture coordinates
class Batch {
  constructor(uv) { this.p = []; this.n = []; this.c = []; this.t = []; this.i = []; this.uv = uv; this.boxTex = [0.5, 0.5]; }
  // corners counter-clockwise seen from the side the normal points to
  quad(a, b, c, d, n, col, tex) {
    const k = this.p.length / 3;
    for (const q of [a, b, c, d]) { this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]); }
    if (this.uv) this.t.push(...tex);
    else this.c.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  // box given in the local frame (u along the road, y up, w to the right of the travel direction)
  box(F, cx, cy, cz, hx, hy, hz, col) {
    const P = (x, y, z) => [F.o[0] + F.u[0] * x + F.w[0] * z, F.y + y, F.o[1] + F.u[1] * x + F.w[1] * z];
    const N = (x, z) => [F.u[0] * x + F.w[0] * z, 0, F.u[1] * x + F.w[1] * z];
    const t = this.uv ? [...this.boxTex, ...this.boxTex, ...this.boxTex, ...this.boxTex] : null;
    this.quad(P(cx - hx, cy + hy, cz + hz), P(cx + hx, cy + hy, cz + hz), P(cx + hx, cy + hy, cz - hz), P(cx - hx, cy + hy, cz - hz), [0, 1, 0], col, t);
    this.quad(P(cx + hx, cy - hy, cz + hz), P(cx - hx, cy - hy, cz + hz), P(cx - hx, cy - hy, cz - hz), P(cx + hx, cy - hy, cz - hz), [0, -1, 0], col, t);
    this.quad(P(cx + hx, cy - hy, cz + hz), P(cx + hx, cy - hy, cz - hz), P(cx + hx, cy + hy, cz - hz), P(cx + hx, cy + hy, cz + hz), N(1, 0), col, t);
    this.quad(P(cx - hx, cy - hy, cz - hz), P(cx - hx, cy - hy, cz + hz), P(cx - hx, cy + hy, cz + hz), P(cx - hx, cy + hy, cz - hz), N(-1, 0), col, t);
    this.quad(P(cx - hx, cy - hy, cz + hz), P(cx + hx, cy - hy, cz + hz), P(cx + hx, cy + hy, cz + hz), P(cx - hx, cy + hy, cz + hz), N(0, 1), col, t);
    this.quad(P(cx + hx, cy - hy, cz - hz), P(cx - hx, cy - hy, cz - hz), P(cx - hx, cy + hy, cz - hz), P(cx + hx, cy + hy, cz - hz), N(0, -1), col, t);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    if (this.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    else g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return g;
  }
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function fitText(g, text, cx, cy, maxW, size, weight = 'bold') {
  let s = size;
  do { g.font = `${weight} ${s}px "DejaVu Sans", Arial, sans-serif`; s -= 1; } while (g.measureText(text).width > maxW && s > 8);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, cx, cy);
}

// One texture for everything: sign 5.16, name plates, route plates and a grey patch for the backs.
function makeAtlas(stops, nameOf) {
  const W = 2048;
  const names = [...new Set(stops.map(nameOf))];
  const H = Math.max(1024, 512 + Math.ceil(names.length / 8) * 64 + Math.ceil(stops.length / 16) * 48 + 32);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const rect = (x, y, w, h) => [x / W, 1 - (y + h) / H, (x + w) / W, 1 - y / H];
  // sign 5.16: blue square, white rounded field, black bus with trolley poles
  g.fillStyle = '#0a4da0'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#f3f3ee'; roundRect(g, 26, 50, 204, 156, 20); g.fill();
  g.fillStyle = '#141414'; roundRect(g, 46, 100, 164, 58, 10); g.fill();
  g.fillRect(58, 92, 140, 12);
  g.fillStyle = '#f3f3ee';
  for (let k = 0; k < 4; k++) g.fillRect(56 + k * 28, 108, 22, 20);
  g.fillRect(170, 108, 28, 38);
  g.fillStyle = '#141414';
  for (const x of [82, 172]) { g.beginPath(); g.arc(x, 160, 14, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#f3f3ee';
  for (const x of [82, 172]) { g.beginPath(); g.arc(x, 160, 5, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = '#141414'; g.lineWidth = 3; g.lineCap = 'round';
  for (const x of [150, 166]) { g.beginPath(); g.moveTo(x, 96); g.lineTo(x - 46, 70); g.stroke(); }
  g.fillStyle = '#8c8f92'; g.fillRect(256, 0, 64, 64); // back of the signs
  const sign = rect(0, 0, 256, 256), grey = rect(280, 20, 8, 8);
  const nameRect = new Map(), routeRect = [];
  let y = 256;
  names.forEach((nm, k) => {
    const x = (k % 8) * 256, yy = y + Math.floor(k / 8) * 64;
    g.fillStyle = '#f4f4f0'; g.fillRect(x, yy, 256, 64);
    g.strokeStyle = '#1a1a1a'; g.lineWidth = 3; g.strokeRect(x + 3, yy + 3, 250, 58);
    g.fillStyle = '#111'; fitText(g, nm, x + 128, yy + 33, 226, 30);
    nameRect.set(nm, rect(x + 1, yy + 1, 254, 62));
  });
  y += Math.ceil(names.length / 8) * 64;
  stops.forEach((st, k) => {
    const x = (k % 16) * 128, yy = y + Math.floor(k / 16) * 48;
    g.fillStyle = '#f4f4f0'; g.fillRect(x, yy, 128, 48);
    g.strokeStyle = '#1a1a1a'; g.lineWidth = 2; g.strokeRect(x + 2, yy + 2, 124, 44);
    g.fillStyle = '#111'; fitText(g, st.routes.join(' '), x + 64, yy + 25, 112, 26);
    routeRect.push(rect(x + 1, yy + 1, 126, 46));
  });
  return { tex, sign, grey, nameRect, routeRect };
}

export function buildStops(stops, wires) {
  const nameOf = (st) => st.name || (st.edge && st.edge.street ? st.edge.street.name : 'Остановка');
  const atlas = makeAtlas(stops, nameOf);
  const chunks = new Map();
  const chunkOf = (p) => {
    const k = Math.floor(p[0] / CHUNK) * 8192 + Math.floor(p[1] / CHUNK);
    if (!chunks.has(k)) chunks.set(k, { solid: new Batch(false), signs: new Batch(true), glass: new Batch(false) });
    return chunks.get(k);
  };
  const FRAME = [0.16, 0.18, 0.2], ROOF = [0.34, 0.39, 0.44], WOOD = [0.42, 0.3, 0.18], POST = [0.36, 0.38, 0.4], GLASS = [0.55, 0.7, 0.78];
  const TACTILE = [0.58, 0.49, 0.34], TACTILE_DOT = [0.76, 0.65, 0.44], PAPER = [0.84, 0.84, 0.79], MAP_INK = [0.1, 0.25, 0.31];
  const poles = wires ? wires.poles.map((p) => p.p) : [];
  for (const ch of chunks.values()) ch.signs.boxTex = [(atlas.grey[0] + atlas.grey[2]) / 2, (atlas.grey[1] + atlas.grey[3]) / 2];
  let shelters = 0;
  stops.forEach((st, si) => {
    const lane = st.lane, e = lane.edge, hw = e.laneW / 2;
    const terminal = st.kind === 'terminal';
    // shelter: 6.5 m long, 1.5 m deep, 0.6 m behind the kerb, at the doors of a stopped bus
    const rel = (G, p) => [V.dot(V.sub(p, G.o), G.u), V.dot(V.sub(p, G.o), G.w)];
    const blocked = (G) => poles.some((p) => { const [a, b] = rel(G, p); return Math.abs(a) < 3.5 && b > -0.5 && b < 1.8; });
    let G = null;
    if (!terminal) {
      for (const off of [5, 9, 1, -3]) {
        const sq = pointAt(lane.pts, clamp(st.s + off, 4, lane.length - 4), lane.cum);
        const sw = V.right(sq.t);
        const g = { o: V.add(sq.p, V.mul(sw, hw + 0.6)), u: sq.t, w: sw, y: Y_WALK };
        if (!blocked(g)) { G = g; break; }
      }
      if (G) {
        const c2 = chunkOf(G.o);
        for (const x of [-2.9, 2.9]) for (const z of [0.08, 1.42]) c2.solid.box(G, x, 1.25, z, 0.04, 1.25, 0.04, FRAME);
        c2.solid.box(G, 0, 2.54, 0.72, 3.25, 0.045, 0.98, ROOF);
        c2.solid.box(G, 0, 2.46, 0.0, 3.25, 0.05, 0.03, FRAME);
        // Flush tactile boarding pad at the kerb, with low-contrast raised studs.
        c2.solid.box(G, 0, 0.014, -0.22, 3.12, 0.014, 0.22, TACTILE);
        for (let x = -2.8; x <= 2.81; x += 0.7) for (const z of [-0.34, -0.12]) c2.solid.box(G, x, 0.035, z, 0.035, 0.008, 0.035, TACTILE_DOT);
        // Slatted timber bench, steel legs and a restrained route-map/timetable panel.
        for (let k = 0; k < 4; k++) c2.solid.box(G, -0.6, 0.47, 0.96 + k * 0.105, 1.9, 0.025, 0.032, WOOD);
        for (const x of [-2.1, 0.9]) {
          c2.solid.box(G, x, 0.22, 1.12, 0.04, 0.22, 0.045, FRAME);
          c2.solid.box(G, x, 0.72, 1.34, 0.04, 0.48, 0.04, FRAME);
        }
        c2.solid.box(G, -0.6, 0.64, 1.31, 1.9, 0.025, 0.03, WOOD);
        c2.solid.box(G, -0.6, 0.88, 1.31, 1.9, 0.025, 0.03, WOOD);
        c2.solid.box(G, -0.6, 1.12, 1.31, 1.9, 0.025, 0.03, WOOD);
        c2.solid.box(G, 2.36, 1.53, 1.36, 0.38, 0.49, 0.04, FRAME);
        c2.solid.box(G, 2.36, 1.53, 1.405, 0.32, 0.43, 0.012, PAPER);
        for (let row = 0; row < 5; row++) c2.solid.box(G, 2.36, 1.82 - row * 0.14, 1.421, row === 0 ? 0.22 : 0.25 - (row % 2) * 0.04, 0.018, 0.008, MAP_INK);
        // Litter bin beside the seating, kept clear of the open boarding side.
        c2.solid.box(G, -2.52, 0.39, 0.52, 0.17, 0.35, 0.15, POST);
        c2.solid.box(G, -2.52, 0.76, 0.52, 0.2, 0.035, 0.18, FRAME);
        c2.solid.box(G, -2.52, 0.55, 0.676, 0.09, 0.035, 0.008, FRAME);
        c2.glass.box(G, 0, 1.25, 1.44, 2.86, 0.75, 0.012, GLASS);
        for (const x of [-2.92, 2.92]) c2.glass.box(G, x, 1.25, 0.75, 0.012, 0.75, 0.62, GLASS);
        shelters++;
      }
    }
    // sign post at the front of the stop, facing approaching traffic
    const sSign = terminal ? st.s : Math.min(Math.max(st.s + 11, G ? st.s + rel(G, lane.pts[0])[0] + 3.25 + 0.7 : 0), lane.length - 1);
    const q = pointAt(lane.pts, sSign, lane.cum);
    const t = q.t, w = V.right(t);
    const F = { o: V.add(q.p, V.mul(w, hw + 0.75)), u: t, w, y: Y_WALK };
    const ch = chunkOf(F.o);
    ch.signs.box(F, 0, 1.65, 0, 0.03, 1.65, 0.03, POST);
    const face = (x, y0, y1, half, r, back) => {
      const P = (z, y) => [F.o[0] + F.u[0] * x + F.w[0] * z, F.y + y, F.o[1] + F.u[1] * x + F.w[1] * z];
      const n = [F.u[0] * Math.sign(x), 0, F.u[1] * Math.sign(x)];
      const uv = (u, v) => [r[0] + (r[2] - r[0]) * u, r[1] + (r[3] - r[1]) * v];
      const s = back ? 1 : -1; // local w of the plate's left edge as seen from its front
      ch.signs.quad(P(s * half, y0), P(-s * half, y0), P(-s * half, y1), P(s * half, y1), n, null, [...uv(0, 0), ...uv(1, 0), ...uv(1, 1), ...uv(0, 1)]);
    };
    face(-0.036, 2.5, 2.5 + SIGN, SIGN / 2, atlas.sign, false);
    face(0.036, 2.5, 2.5 + SIGN, SIGN / 2, atlas.grey, true);
    face(-0.036, 2.25, 2.25 + NAME_H, PLATE_W / 2, atlas.nameRect.get(nameOf(st)), false);
    face(0.036, 2.25, 2.25 + NAME_H, PLATE_W / 2, atlas.grey, true);
    face(-0.036, 1.9, 1.9 + ROUTE_H, PLATE_W / 2, atlas.routeRect[si], false);
    face(0.036, 1.9, 1.9 + ROUTE_H, PLATE_W / 2, atlas.grey, true);
  });
  const group = new THREE.Group();
  group.name = 'stops';
  const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 });
  const signMat = new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.55, metalness: 0.05 });
  const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
  let tris = 0;
  for (const ch of chunks.values()) {
    for (const [batch, mat, cast] of [[ch.solid, solidMat, true], [ch.signs, signMat, true], [ch.glass, glassMat, false]]) {
      if (!batch.i.length) continue;
      const m = new THREE.Mesh(batch.build(), mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      if (mat === glassMat) m.renderOrder = 2;
      group.add(m);
      tris += batch.i.length / 3;
    }
  }
  return { group, stats: { stops: stops.length, shelters, tris } };
}
