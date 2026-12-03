// Trees: a tapered trunk with bark plus alpha-tested leaf cards, instanced per 800 m chunk.
// The source textures are JPGs of twigs and fronds on black, so the alpha channel is derived from
// brightness and the cut-outs are composed into two branch clusters at load time.
import * as THREE from 'three';
import { V, pointAt, cumulative, clamp, distToSegment } from '../core/math2d.js';
import { ZONES, CENTER, RIVER, riverZ } from '../city/citydata.js';
import { loadTextureFile } from '../app/assets.js';
import { rng } from '../app/util.js';
import { Y_WALK } from './roads.js';
import { BANK_RUN } from './ground.js';
import { CENTRAL_PLANTERS, PLAZA_TREE_Y } from './publicspaces.js';

const CHUNK = 800;
const AW = 2048, AH = 1024; // atlas: bark | linden cluster | jacaranda cluster
const LEAF_U = { linden: [0.25, 0.625], jacaranda: [0.625, 1] };
const BARK_U = [0, 1];

// ---- foliage atlas ---------------------------------------------------------
function pixels(img, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

// leaf colour (un-premultiplied: the JPG blends the edges towards black) and coverage from brightness
function cutout(img, mRef, gain, mask) {
  const d = pixels(img, 1024, 1024);
  const rgb = new Float32Array(1024 * 1024 * 3), a = new Float32Array(1024 * 1024);
  for (let y = 0, i = 0; y < 1024; y++) for (let x = 0; x < 1024; x++, i++) {
    if (mask && mask(x, y)) continue;
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const m = Math.max(r, g, b);
    a[i] = clamp((m - 14) / 36, 0, 1);
    const f = (gain * mRef) / Math.max(m, 0.35 * mRef);
    rgb[i * 3] = Math.min(255, r * f); rgb[i * 3 + 1] = Math.min(255, g * f); rgb[i * 3 + 2] = Math.min(255, b * f);
  }
  return { rgb, a };
}

// Draw a crop of a cut-out into the atlas region [x0, x0 + w): its `base` point lands on `anchor`,
// its base->tip direction is turned to `fan` radians from straight up and scaled to `len`.
function compose(out, x0, w, anchor, sprites) {
  for (const s of sprites) {
    const ux = s.tip[0] - s.base[0], uy = s.tip[1] - s.base[1];
    const ang = Math.atan2(ux, -uy), k = s.len / Math.hypot(ux, uy);
    const sa = Math.sin(ang), ca = Math.cos(ang), sf = Math.sin(s.fan), cf = Math.cos(s.fan);
    const flip = s.flip ? -1 : 1;
    for (let y = 0; y < AH; y++) for (let x = 0; x < w; x++) {
      const dx = x - anchor[0], dy = y - anchor[1];
      const up = dx * sf - dy * cf, rt = (dx * cf + dy * sf) * flip;
      const cx = s.base[0] + (ca * rt + sa * up) / k, cy = s.base[1] + (sa * rt - ca * up) / k;
      if (cx < s.crop[0] || cy < s.crop[1] || cx >= s.crop[0] + s.crop[2] || cy >= s.crop[1] + s.crop[3]) continue;
      const si = (cy | 0) * 1024 + (cx | 0), a = s.src.a[si];
      if (a <= 0) continue;
      const oi = y * AW + x0 + x;
      if (a > out.a[oi]) { out.a[oi] = a; out.rgb[oi * 3] = s.src.rgb[si * 3]; out.rgb[oi * 3 + 1] = s.src.rgb[si * 3 + 1]; out.rgb[oi * 3 + 2] = s.src.rgb[si * 3 + 2]; }
    }
  }
  // transparent texels take the mean leaf colour so that mip-mapping does not darken the foliage
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < AH; y++) for (let x = 0; x < w; x++) {
    const i = y * AW + x0 + x;
    if (out.a[i] > 0.6) { r += out.rgb[i * 3]; g += out.rgb[i * 3 + 1]; b += out.rgb[i * 3 + 2]; n++; }
  }
  if (n) {
    r /= n; g /= n; b /= n;
    for (let y = 0; y < AH; y++) for (let x = 0; x < w; x++) {
      const i = y * AW + x0 + x;
      if (out.a[i] === 0) { out.rgb[i * 3] = r; out.rgb[i * 3 + 1] = g; out.rgb[i * 3 + 2] = b; }
    }
  }
}

function makeAtlas(imgBark, imgLinden, imgJacaranda) {
  const out = { rgb: new Float32Array(AW * AH * 3), a: new Float32Array(AW * AH) };
  const bark = pixels(imgBark, 512, 1024);
  for (let y = 0; y < AH; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x) * 4, o = y * AW + x;
    out.rgb[o * 3] = bark[i] * 0.8; out.rgb[o * 3 + 1] = bark[i + 1] * 0.8; out.rgb[o * 3 + 2] = bark[i + 2] * 0.8; out.a[o] = 1;
  }
  // tree_small_02: two leafy twigs; the low-resolution big leaf on the right is masked out
  const big = [[850, 0], [850, 540], [782, 640], [662, 700], [545, 765], [490, 900], [460, 1024], [1024, 1024], [1024, 0]];
  const inBig = (x, y) => {
    let inside = false;
    for (let i = 0, j = big.length - 1; i < big.length; j = i++) {
      const [xi, yi] = big[i], [xj, yj] = big[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const L = cutout(imgLinden, 105, 1.3, inBig);
  const twig1 = { src: L, crop: [0, 0, 470, 1024], base: [285, 1020], tip: [95, 10] };
  const twig2 = { src: L, crop: [500, 55, 350, 595], base: [735, 650], tip: [530, 100] };
  compose(out, 512, 768, [384, 1006], [
    { ...twig1, fan: 0, len: 930 },
    { ...twig2, fan: -0.5, len: 760 }, { ...twig2, fan: 0.5, len: 760, flip: true },
    { ...twig2, fan: -0.16, len: 600 }, { ...twig2, fan: 0.16, len: 600, flip: true },
    { ...twig2, fan: -1.0, len: 440 }, { ...twig2, fan: 1.0, len: 440, flip: true },
  ]);
  // jacaranda: three fronds
  const J = cutout(imgJacaranda, 150, 1.0);
  const frA = { src: J, crop: [160, 20, 864, 470], base: [168, 232], tip: [1005, 235] };
  const frB = { src: J, crop: [0, 325, 445, 390], base: [2, 512], tip: [430, 545] };
  const frC = { src: J, crop: [245, 600, 779, 424], base: [1020, 822], tip: [255, 800] };
  compose(out, 1280, 768, [384, 1006], [
    { ...frA, fan: 0, len: 900 },
    { ...frC, fan: -0.5, len: 720 }, { ...frC, fan: 0.5, len: 720, flip: true },
    { ...frA, fan: -0.2, len: 640 }, { ...frA, fan: 0.2, len: 640, flip: true },
    { ...frB, fan: -1.0, len: 420 }, { ...frB, fan: 1.0, len: 420, flip: true },
  ]);
  const data = new Uint8Array(AW * AH * 4);
  for (let y = 0; y < AH; y++) {
    const row = AH - 1 - y; // v = 0 is the bottom of the picture, where the cluster's twig base is
    for (let x = 0; x < AW; x++) {
      const i = row * AW + x, o = (y * AW + x) * 4;
      data[o] = out.rgb[i * 3]; data[o + 1] = out.rgb[i * 3 + 1]; data[o + 2] = out.rgb[i * 3 + 2];
      data[o + 3] = Math.min(255, out.a[i] * 1.5 * 255);
    }
  }
  const tex = new THREE.DataTexture(data, AW, AH, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// The source is an atlas, so extract a clean bark patch and mirror-tile its edges before
// repeating it around the stem. This keeps the trunk mapping independent from the foliage atlas.
function makeBarkTile(img) {
  const side = 256, tileSide = side * 2;
  const crop = document.createElement('canvas');
  crop.width = crop.height = side;
  crop.getContext('2d').drawImage(img, 120, 590, 256, 256, 0, 0, side, side);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = tileSide;
  const g = canvas.getContext('2d');
  g.drawImage(crop, 0, 0);
  g.save(); g.translate(tileSide, 0); g.scale(-1, 1); g.drawImage(crop, 0, 0); g.restore();
  g.save(); g.translate(0, tileSide); g.scale(1, -1); g.drawImage(crop, 0, 0); g.restore();
  g.save(); g.translate(tileSide, tileSide); g.scale(-1, -1); g.drawImage(crop, 0, 0); g.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

// ---- geometry --------------------------------------------------------------
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export const VARIANTS = {
  linden: { leaf: 'linden', trunkH: 3.4, r0: 0.24, r1: 0.11, rx: 2.7, ry: 2.6, cy: 6.1, card: 3.5, cards: 12, branches: 3 },
  jacaranda: { leaf: 'jacaranda', trunkH: 3.0, r0: 0.27, r1: 0.12, rx: 3.3, ry: 2.4, cy: 5.5, card: 3.7, cards: 13, branches: 4 },
  poplar: { leaf: 'linden', trunkH: 4.2, r0: 0.3, r1: 0.12, rx: 1.9, ry: 4.4, cy: 8.6, card: 3.8, cards: 14, branches: 3 },
  small: { leaf: 'jacaranda', trunkH: 1.7, r0: 0.12, r1: 0.06, rx: 1.7, ry: 1.5, cy: 3.1, card: 2.3, cards: 10, branches: 2 },
};

function treeGeometry(o, seed) {
  const R = rng(seed);
  const P = [], N = [], T = [], I = [];
  const pad = 1.5 / AW;
  const [bu0, bu1] = [BARK_U[0] + pad, BARK_U[1] - pad];
  const [lu0, lu1] = [LEAF_U[o.leaf][0] + pad, LEAF_U[o.leaf][1] - pad];
  const barkV = (y) => y / 2.6; // repeat the bark atlas patch every 2.6 metres
  // trunk: three rings
  const SIDES = 7;
  const lean = [(R() - 0.5) * 0.3, (R() - 0.5) * 0.3];
  const topY = o.trunkH + o.ry * 0.55;
  const rings = [[0, o.r0], [o.trunkH * 0.5, o.r0 * 0.74], [topY, o.r1]];
  for (const [y, r] of rings) {
    const cx = lean[0] * (y / o.trunkH), cz = lean[1] * (y / o.trunkH);
    for (let k = 0; k <= SIDES; k++) {
      const an = (k / SIDES) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an);
      P.push(cx + c * r, y, cz + s * r); N.push(c, 0, s); T.push(bu0 + (bu1 - bu0) * (k / SIDES), barkV(y));
    }
  }
  for (let ri = 0; ri < rings.length - 1; ri++) for (let k = 0; k < SIDES; k++) {
    const a = ri * (SIDES + 1) + k, b = a + 1, c = a + SIDES + 1, d = c + 1;
    I.push(a, c, b, b, c, d);
  }
  // branches into the crown
  for (let b = 0; b < o.branches; b++) {
    const an = (b / o.branches) * Math.PI * 2 + R() * 0.8;
    const reach = o.rx * (0.42 + R() * 0.22);
    const A = [lean[0] * 0.9, o.trunkH * 0.9, lean[1] * 0.9];
    const B = [Math.cos(an) * reach, o.cy + o.ry * (0.0 + R() * 0.35), Math.sin(an) * reach];
    const t = norm([B[0] - A[0], B[1] - A[1], B[2] - A[2]]);
    const u = norm(cross(t, [0, 1, 0])), w = cross(t, u);
    const base = P.length / 3;
    for (const [p, r, v] of [[A, o.r1 * 0.95, barkV(A[1])], [B, o.r1 * 0.4, barkV(B[1])]]) {
      for (let k = 0; k <= 4; k++) {
        const a2 = (k / 4) * Math.PI * 2, c = Math.cos(a2), s = Math.sin(a2);
        const n = [u[0] * c + w[0] * s, u[1] * c + w[1] * s, u[2] * c + w[2] * s];
        P.push(p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r); N.push(...n); T.push(bu0 + (bu1 - bu0) * (k / 4), v);
      }
    }
    for (let k = 0; k < 4; k++) I.push(base + k, base + 5 + k, base + k + 1, base + k + 1, base + 5 + k, base + 6 + k);
  }
  const barkIndexCount = I.length;
  // leaf cards
  const card = (c, up, side, h, w, n) => {
    const k = P.length / 3;
    for (const [su, sv] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
      P.push(c[0] + up[0] * (sv - 0.5) * h + side[0] * su * w * 0.5, c[1] + up[1] * (sv - 0.5) * h + side[1] * su * w * 0.5, c[2] + up[2] * (sv - 0.5) * h + side[2] * su * w * 0.5);
      N.push(n[0], n[1], n[2]); T.push(su < 0 ? lu0 : lu1, sv ? 0.985 : 0.015);
    }
    I.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  for (let i = 0; i < o.cards; i++) {
    const yy = 1 - ((i + 0.5) / o.cards) * 1.3; // from the top of the crown down to slightly below its centre
    const rad = Math.sqrt(Math.max(0, 1 - yy * yy));
    const phi = i * 2.399963 + R() * 0.5;
    const dir = [Math.cos(phi) * rad, yy, Math.sin(phi) * rad];
    const up = norm([dir[0], dir[1] * 0.5 + 0.5, dir[2]]);
    const side = norm(cross(up, [R() - 0.5, 0.3, R() - 0.5]));
    const face = cross(side, up);
    const sg = face[0] * dir[0] + face[1] * dir[1] + face[2] * dir[2] < 0 ? -1 : 1;
    const size = o.card * (0.85 + R() * 0.3);
    card([dir[0] * o.rx * 0.62, o.cy + dir[1] * o.ry * 0.62, dir[2] * o.rx * 0.62], up, side, size, size * 0.75,
      norm([dir[0] * 0.7 + face[0] * 0.3 * sg, dir[1] * 0.7 + 0.5 + face[1] * 0.3 * sg, dir[2] * 0.7 + face[2] * 0.3 * sg]));
  }
  for (let i = 0; i < 3; i++) { // upright cards through the middle fill the crown
    const an = (i / 3) * Math.PI + R() * 0.3;
    const side = [Math.cos(an), 0, Math.sin(an)];
    card([0, o.cy + o.ry * 0.05, 0], [0, 1, 0], side, o.ry * 1.7, o.rx * 1.5, norm([side[2] * 0.25, 1, -side[0] * 0.25]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2));
  g.setIndex(I);
  g.addGroup(0, barkIndexCount, 0);
  g.addGroup(barkIndexCount, I.length - barkIndexCount, 1);
  return g;
}

// ---- placement -------------------------------------------------------------
function pointGrid(points, cell) {
  const m = new Map();
  const key = (x, z) => (Math.floor(x / cell) + 4096) * 8192 + Math.floor(z / cell) + 4096;
  for (const p of points) {
    const k = key(p[0], p[1]);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p);
  }
  return (q, d) => {
    const r = Math.ceil(d / cell);
    for (let ix = -r; ix <= r; ix++) for (let iz = -r; iz <= r; iz++) {
      for (const p of m.get(key(q[0] + ix * cell, q[1] + iz * cell)) || []) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < d) return true;
    }
    return false;
  };
}

const inRect = (p, r, grow = 0) => p[0] > r.x0 - grow && p[0] < r.x1 + grow && p[1] > r.z0 - grow && p[1] < r.z1 + grow;

export function placeTrees({ city, stops, wires, buildings, lamps = [], density = 1 }) {
  const R = rng(20240611);
  const list = [];
  // distance from a point to the nearest carriageway + sidewalk
  const G = 100, segs = new Map();
  const key = (ix, iz) => (ix + 4096) * 8192 + iz + 4096;
  for (const e of city.edges) {
    const reach = e.hw + e.sw;
    for (let i = 0; i < e.path.length - 1; i++) {
      const a = e.path[i], b = e.path[i + 1];
      const x0 = Math.floor((Math.min(a[0], b[0]) - reach - 6) / G), x1 = Math.floor((Math.max(a[0], b[0]) + reach + 6) / G);
      const z0 = Math.floor((Math.min(a[1], b[1]) - reach - 6) / G), z1 = Math.floor((Math.max(a[1], b[1]) + reach + 6) / G);
      for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
        const k = key(ix, iz);
        if (!segs.has(k)) segs.set(k, []);
        segs.get(k).push({ a, b, reach });
      }
    }
  }
  const road = (p) => {
    let best = Infinity;
    for (const s of segs.get(key(Math.floor(p[0] / G), Math.floor(p[1] / G))) || []) best = Math.min(best, distToSegment(p, s.a, s.b) - s.reach);
    return best;
  };
  const bgrid = new Map(), accessGrid = new Map();
  for (const b of buildings) {
    const k = key(Math.floor(b.C[0] / G), Math.floor(b.C[1] / G));
    if (!bgrid.has(k)) bgrid.set(k, []);
    bgrid.get(k).push(b);
    if (b.access) for (let i = 1; i < b.access.length; i++) {
      const a = b.access[i - 1], end = b.access[i];
      const x0 = Math.floor((Math.min(a[0], end[0]) - 5) / G), x1 = Math.floor((Math.max(a[0], end[0]) + 5) / G);
      const z0 = Math.floor((Math.min(a[1], end[1]) - 5) / G), z1 = Math.floor((Math.max(a[1], end[1]) + 5) / G);
      for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
        const pk = key(ix, iz);
        if (!accessGrid.has(pk)) accessGrid.set(pk, []);
        accessGrid.get(pk).push({ a, end });
      }
    }
  }
  const nearAccess = (p) => {
    const cx = Math.floor(p[0] / G), cz = Math.floor(p[1] / G);
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      for (const path of accessGrid.get(key(cx + ix, cz + iz)) || []) if (distToSegment(p, path.a, path.end) < 4) return true;
    }
    return false;
  };
  const inBuilding = (p, margin) => {
    const cx = Math.floor(p[0] / G), cz = Math.floor(p[1] / G);
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      for (const b of bgrid.get(key(cx + ix, cz + iz)) || []) {
        const dx = p[0] - b.C[0], dz = p[1] - b.C[1];
        if (Math.abs(dx * b.ex[0] + dz * b.ex[1]) < b.W / 2 + margin && Math.abs(dx * b.uz[0] + dz * b.uz[1]) < b.D / 2 + margin) return true;
      }
    }
    return false;
  };
  const wet = (p) => Math.abs(p[1] - riverZ(p[0])) < RIVER.halfWidth + BANK_RUN + 5;
  const onParkPath = (p) => ZONES.parks.some((r) => {
    const x0 = r.x0 + 22, x1 = r.x1 - 22, z0 = r.z0 + 22, z1 = r.z1 - 22;
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const inX = p[0] > x0 - 4 && p[0] < x1 + 4, inZ = p[1] > z0 - 4 && p[1] < z1 + 4;
    return (inX && (p[1] > z0 - 4 && p[1] < z0 + 6 || p[1] > z1 - 6 && p[1] < z1 + 4 || Math.abs(p[1] - mz) < 4))
      || (inZ && (p[0] > x0 - 4 && p[0] < x0 + 6 || p[0] > x1 - 6 && p[0] < x1 + 4 || Math.abs(p[0] - mx) < 4))
      || (Math.abs(p[0] - mx) < 10 && Math.abs(p[1] - mz) < 10);
  });

  const scatter = (rect, step, skip, pick, y) => {
    const nx = Math.floor((rect.x1 - rect.x0) / step), nz = Math.floor((rect.z1 - rect.z0) / step);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const v = pick(), s = 0.8 + R() * 0.5, yaw = R() * 6.283;
      if (R() < skip) continue;
      const p = [rect.x0 + (i + 0.15 + R() * 0.7) * step, rect.z0 + (j + 0.15 + R() * 0.7) * step];
      if (road(p) < 3 || inBuilding(p, 2.5) || wet(p) || onParkPath(p) || nearAccess(p)) continue;
      list.push({ p, y, variant: v, scale: s, yaw });
    }
  };
  for (const r of ZONES.parks) scatter(r, 15 / Math.sqrt(density), 0.2, () => (R() < 0.55 ? 'jacaranda' : R() < 0.5 ? 'linden' : R() < 0.6 ? 'poplar' : 'small'), 0.02);
  for (const r of ZONES.forest) scatter(r, 26 / Math.sqrt(density), 0.22, () => (R() < 0.5 ? 'poplar' : R() < 0.7 ? 'jacaranda' : 'linden'), 0.02);
  for (const r of ZONES.private) scatter(r, 20 / Math.sqrt(density), 0.5, () => (R() < 0.5 ? 'small' : R() < 0.6 ? 'linden' : 'jacaranda'), 0.02);
  for (let i = 0; i < CENTRAL_PLANTERS.length; i++) {
    const p = CENTRAL_PLANTERS[i].slice();
    if (road(p) < 4 || inBuilding(p, 2.5) || wet(p)) continue;
    list.push({ p, y: PLAZA_TREE_Y, variant: i % 3 === 0 ? 'jacaranda' : 'linden', scale: 0.9 + (i % 4) * 0.05, yaw: i * 0.73 });
  }

  // Landscaped residential courtyards: light, irregularly spaced canopy in the unbuilt interiors
  // of centre/mid blocks. Keep the civic square, parks, industrial plots and river corridor open.
  const courtyardR = rng(20240613), step = 34 / Math.sqrt(density);
  const x0 = CENTER[0] - ZONES.midRadius, x1 = CENTER[0] + ZONES.midRadius;
  const z0 = CENTER[1] - ZONES.midRadius, z1 = CENTER[1] + ZONES.midRadius;
  for (let x = x0; x < x1; x += step) for (let z = z0; z < z1; z += step) {
    if (courtyardR() < 0.42) continue;
    const p = [x + (0.18 + courtyardR() * 0.64) * step, z + (0.18 + courtyardR() * 0.64) * step];
    if (Math.hypot(p[0] - CENTER[0], p[1] - CENTER[1]) > ZONES.midRadius || Math.hypot(p[0], p[1]) < 145) continue;
    if (ZONES.parks.some((r) => inRect(p, r)) || ZONES.forest.some((r) => inRect(p, r)) || ZONES.private.some((r) => inRect(p, r)) || ZONES.industrial.some((r) => inRect(p, r))) continue;
    if (road(p) < 8 || inBuilding(p, 5) || wet(p) || nearAccess(p)) continue;
    const r = courtyardR(), variant = r < 0.18 ? 'small' : r < 0.73 ? 'linden' : r < 0.94 ? 'jacaranda' : 'poplar';
    list.push({ p, y: 0.02, variant, scale: 0.9 + courtyardR() * 0.32, yaw: courtyardR() * 6.283 });
  }

  // street trees on the wide sidewalks of the centre, between the overhead-line posts
  const nearPole = pointGrid(wires.poles.map((p) => p.p), 20);
  const nearLamp = pointGrid(lamps.map((l) => l.p), 20);
  const stopPts = stops.filter((st) => st.kind !== 'terminal');
  for (const e of city.edges) {
    if (e.kind !== 'road' || e.bridge || e.sw < 2.9) continue;
    const broadSidewalk = e.sw >= 3.5, spacing = broadSidewalk ? 30 : 48;
    const cum = cumulative(e.path);
    let flip = e.id % 2 === 0;
    for (let s0 = 14; s0 < e.length - 14; s0 += spacing) {
      const side = flip ? 1 : -1;
      flip = !flip;
      for (const ds of (broadSidewalk ? [0, 15] : [9, 29])) {
        const s = s0 + ds;
        if (s < 12 || s > e.length - 12) continue;
        const q = pointAt(e.path, s, cum), r = V.right(q.t);
        const p = V.add(q.p, V.mul(r, side * (e.hw + (broadSidewalk ? 1.5 : 1.82))));
        const v = broadSidewalk ? (R() < 0.72 ? 'linden' : R() < 0.5 ? 'poplar' : 'jacaranda') : (R() < 0.52 ? 'small' : R() < 0.75 ? 'linden' : 'jacaranda');
        const sc = broadSidewalk ? 0.85 + R() * 0.3 : 0.78 + R() * 0.2, yaw = R() * 6.283;
        if (Math.hypot(p[0] - CENTER[0], p[1] - CENTER[1]) > ZONES.midRadius) continue;
        if (ZONES.parks.some((z) => inRect(p, z)) || ZONES.forest.some((z) => inRect(p, z)) || wet(p)) continue;
        if (nearPole(p, broadSidewalk ? 7.5 : 6) || nearLamp(p, broadSidewalk ? 5 : 3.5) || inBuilding(p, broadSidewalk ? 1.5 : 1.4)) continue;
        if (stopPts.some((st) => Math.hypot(st.p[0] - p[0], st.p[1] - p[1]) < 16 && V.dot(V.sub(p, st.p), V.right(st.t)) > 0)) continue;
        list.push({ p, y: Y_WALK, variant: v, scale: sc, yaw });
        break;
      }
    }
  }

  // Small courtyard trees make the new pedestrian links legible and give mid-block greens a canopy.
  const planted = new Map(), TREE_CELL = 18, plantedKey = (p) => key(Math.floor(p[0] / TREE_CELL), Math.floor(p[1] / TREE_CELL));
  const rememberTree = (p) => { const k = plantedKey(p); if (!planted.has(k)) planted.set(k, []); planted.get(k).push(p); };
  for (const t of list) rememberTree(t.p);
  const treeNearby = (p, radius) => {
    const reach = Math.ceil(radius / TREE_CELL), cx = Math.floor(p[0] / TREE_CELL), cz = Math.floor(p[1] / TREE_CELL);
    for (let ix = -reach; ix <= reach; ix++) for (let iz = -reach; iz <= reach; iz++) {
      for (const q of planted.get(key(cx + ix, cz + iz)) || []) if (V.dist(p, q) < radius) return true;
    }
    return false;
  };
  const pathR = rng(20240619);
  for (const b of buildings) {
    if (!b.infill || !b.access) continue;
    const cum = cumulative(b.access), total = cum[cum.length - 1], phase = (Math.round(b.C[0] + b.C[1]) & 1);
    for (let s = 20, n = 0; s < total - 9; s += 30, n++) {
      const q = pointAt(b.access, s, cum), side = ((n + phase) & 1) ? 1 : -1;
      const p = V.add(q.p, V.mul(V.right(q.t), side * 6.3));
      if (road(p) < 7 || inBuilding(p, 4.5) || wet(p) || nearAccess(p) || treeNearby(p, 11)) continue;
      if (nearPole(p, 5.5) || nearLamp(p, 4.5)) continue;
      if (stopPts.some((st) => Math.hypot(st.p[0] - p[0], st.p[1] - p[1]) < 13)) continue;
      const r = pathR(), variant = r < 0.62 ? 'small' : r < 0.91 ? 'linden' : 'jacaranda';
      const tree = { p, y: 0.02, variant, scale: 0.74 + pathR() * 0.22, yaw: pathR() * 6.283 };
      list.push(tree); rememberTree(p);
    }
  }
  return list;
}

export async function buildTrees({ city, stops, wires, buildings, lamps, quality }) {
  const [bark, linden, jacaranda] = await Promise.all([
    loadTextureFile('models/jacaranda_tree/textures/jacaranda_tree_trunk_diff_1k.jpg'),
    loadTextureFile('models/tree_small_02/textures/tree_small_02_leaves_diff_1k.jpg'),
    loadTextureFile('models/jacaranda_tree/textures/jacaranda_tree_leaves_diff_1k.jpg'),
  ]);
  const tex = makeAtlas(bark.image, linden.image, jacaranda.image);
  const barkTex = makeBarkTile(bark.image);
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
  const leafMat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  // leaf cards carry "volume" normals (outward from the crown), so back faces must not flip them
  leafMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  const list = placeTrees({ city, stops, wires, buildings, lamps, density: quality.trees ?? 1 });
  const group = new THREE.Group();
  group.name = 'trees';
  const geos = {};
  const chunks = new Map();
  for (const t of list) {
    const k = `${Math.floor(t.p[0] / CHUNK)}:${Math.floor(t.p[1] / CHUNK)}:${t.variant}`;
    if (!chunks.has(k)) chunks.set(k, []);
    chunks.get(k).push(t);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  let tris = 0;
  const count = {};
  for (const [k, arr] of chunks) {
    const name = k.split(':')[2];
    if (!geos[name]) geos[name] = treeGeometry(VARIANTS[name], 7 + Object.keys(geos).length * 101);
    const m = new THREE.InstancedMesh(geos[name], [barkMat, leafMat], arr.length);
    arr.forEach((t, i) => {
      q.setFromAxisAngle(up, t.yaw);
      m.setMatrixAt(i, m4.compose(pos.set(t.p[0], t.y, t.p[1]), q, scl.set(t.scale, t.scale * (0.92 + 0.16 * ((i * 0.618) % 1)), t.scale)));
      const hue = ((i * 0.37) % 1) - 0.5, lum = 0.86 + 0.26 * ((i * 0.73) % 1);
      m.setColorAt(i, col.setRGB(lum * (1 + 0.16 * hue), lum, lum * (1 - 0.14 * hue)));
    });
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    m.matrixAutoUpdate = false;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    tris += (geos[name].index.count / 3) * arr.length;
    count[name] = (count[name] || 0) + arr.length;
  }
  return { group, list, atlas: tex, stats: { trees: list.length, count, tris, meshes: chunks.size } };
}
