// Buildings: kit-based facades near the camera, atlas impostors for everything else.
//
// A building is a rectangle in its own frame: x = 0..W along the frontage (to the right when the
// front is seen from outside), z = -D..0 (front wall on z = 0, facing +z), y = 0 at the ground.
// Each wall is made of 3 m modules; the four corners are the kit's 3x3 m corner modules.
// Every module type is also baked into a texture atlas, so a distant building is a set of flat quads.
import * as THREE from 'three';
import { loadKit } from './kit.js';
import { V, cumulative, pointAt, distToPolyline, offsetPolyline } from '../core/math2d.js';
import { Geo } from './geo.js';
import { Y_WALK } from './roads.js';
import { RIVER, riverZ, ZONES, CENTER, BOUNDS } from '../city/citydata.js';
import { Y_GROUND, BANK_RUN } from './ground.js';
import { rng, addTint, meanColor } from '../app/util.js';

export const PLINTH = 0.8; // bottom of the ground-floor wall above the ground (base 0.3 + dado 0.5)
const PITCH = 3.2, CROWN_H = 0.75, ROOF_UP = 0.4;
const PPM = 96, ATLAS = 2048, PAD = 16; // atlas pixels per metre, atlas size, padding between cells
const CHUNK_FAR = 800, CHUNK_MID = 400;
const KIT = 'modular_urban_apartments_facade';

const PLAIN = 'wall_standard_standard_01';
const UPPER = {
  winL: ['wall_window_centered_large_01', 'wall_window_centered_large_02', 'wall_window_centered_large_03'],
  winS: ['wall_window_centered_small_01', 'wall_window_centered_small_02', 'wall_window_centered_small_03'],
  winD: ['wall_window_centered_double_01', 'wall_window_centered_double_02', 'wall_window_centered_double_03'],
  winO: ['wall_window_offset_small_01', 'wall_window_offset_small_03', 'wall_window_offset_small_05'],
};
const GROUND = {
  plain: { wall: PLAIN, dado: 'dado_standard_standard_01' },
  winL: { wall: UPPER.winL[0], dado: 'dado_standard_standard_01' },
  winS: { wall: UPPER.winS[0], dado: 'dado_standard_standard_01' },
  winD: { wall: UPPER.winD[0], dado: 'dado_standard_standard_01' },
  winO: { wall: UPPER.winO[0], dado: 'dado_standard_standard_01' },
  doorL: { wall: 'wall_door_centered_large_01', dado: 'dado_door_centered_large_01' },
  doorS: { wall: 'wall_door_centered_small_01', dado: 'dado_door_centered_small_01' },
  doorO: { wall: 'wall_door_offset_small_01', dado: 'dado_door_offset_small_01' },
  shop: { wall: 'wall_door_window_small_01', dado: 'dado_door_window_small_01' },
};
const TRIM = { cornice: 'cornice_standard_standard_01', crown: 'crown_standard_standard_01', dado: 'dado_standard_standard_01', base: 'base_standard_01' };
const CORNER = { wall: 'wall_standard_corner_large_01', cornice: 'cornice_standard_corner_large_01', crown: 'crown_standard_corner_large_01', dado: 'dado_standard_corner_large_01', base: 'base_corner_large_01' };
// x range of the door opening inside its module (for the stoop)
const DOOR_X = { doorL: [0.2, 2.8], doorS: [0.5, 2.5], doorO: [0.0, 1.75], shop: [0.19, 1.6] };

// ---- module cells ---------------------------------------------------------
function makeCells(kit) {
  const kids = new Map();
  const children = (wall) => { if (!kids.has(wall)) kids.set(wall, kit.childrenOf(wall)); return kids.get(wall); };
  const cells = new Map();
  const straight = (key, wall, dado) => {
    const w = kit.get(wall), cor = kit.get(TRIM.cornice);
    const parts = [{ part: w, y: -w.box.min.y }];
    for (const c of children(wall)) parts.push({ part: c, y: -w.box.min.y });
    parts.push({ part: cor, y: 3.0 - cor.box.min.y });
    if (dado) {
      const d = kit.get(dado), b = kit.get(TRIM.base);
      parts.push({ part: d, y: -0.5 - d.box.min.y }, { part: b, y: -1.25 - b.box.min.y });
    }
    cells.set(key, { key, y0: dado ? -PLINTH : 0, y1: PITCH, parts, rect: null });
  };
  for (const [k, g] of Object.entries(GROUND)) straight('g:' + k, g.wall, g.dado);
  for (const [k, names] of Object.entries(UPPER)) names.forEach((n, r) => straight(`u${r + 1}:${k}`, n, null));
  straight('u:plain', PLAIN, null);
  const cw = kit.get(CORNER.wall), cc = kit.get(CORNER.cornice);
  const corner = (key, ground) => {
    const parts = [{ part: cw, y: -cw.box.min.y }, { part: cc, y: 3.0 - cc.box.min.y }];
    if (ground) {
      const d = kit.get(CORNER.dado), b = kit.get(CORNER.base);
      parts.push({ part: d, y: -0.5 - d.box.min.y }, { part: b, y: -1.25 - b.box.min.y });
    }
    cells.set(key, { key, y0: ground ? -PLINTH : 0, y1: PITCH, parts, rect: null });
  };
  corner('g:corner', true);
  corner('u:corner', false);
  for (const [key, name] of [['crown', TRIM.crown], ['crown:corner', CORNER.crown]]) {
    const c = kit.get(name);
    cells.set(key, { key, y0: 0, y1: CROWN_H, parts: [{ part: c, y: -c.box.min.y }], rect: null });
  }
  return cells;
}

// Render every cell (front view, flat lighting) into the atlas.
function bakeAtlas(renderer, kit, cells, bg) {
  const rt = new THREE.WebGLRenderTarget(ATLAS, ATLAS, {
    colorSpace: THREE.SRGBColorSpace, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
  });
  rt.texture.anisotropy = 4;
  rt.texture.name = 'facade-atlas';
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 0.62 * Math.PI));
  const sun = new THREE.DirectionalLight(0xffffff, 0.68 * Math.PI);
  sun.position.set(0.35, 0.8, 0.6);
  scene.add(sun);
  const mats = new Map();
  const bakeMat = (name) => {
    if (!mats.has(name)) {
      const m = kit.materials.get(name);
      mats.set(name, new THREE.MeshLambertMaterial({ map: m.map, color: m.color }));
      if (!m.map) mats.get(name).color.multiplyScalar(1.7); // glass: a flat dark blue-grey in the atlas
    }
    return mats.get(name);
  };
  const cam = new THREE.OrthographicCamera(0, 3, 1, 0, 0.1, 20);
  cam.position.set(0, 0, 10);
  const group = new THREE.Group();
  scene.add(group);
  const list = [...cells.values()].map((c) => ({ c, w: Math.round(3 * PPM), h: Math.round((c.y1 - c.y0) * PPM) })).sort((a, b) => b.h - a.h);
  const prev = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
  renderer.setClearColor(new THREE.Color().setRGB(bg[0], bg[1], bg[2]), 1);
  rt.scissorTest = false;
  rt.viewport.set(0, 0, ATLAS, ATLAS);
  renderer.setRenderTarget(rt);
  renderer.clear();
  let x = PAD, y = PAD, rowH = 0;
  for (const it of list) {
    if (x + it.w + PAD > ATLAS) { x = PAD; y += rowH + PAD; rowH = 0; }
    if (y + it.h > ATLAS) throw new Error('facade atlas is full');
    it.c.rect = [x / ATLAS, y / ATLAS, (x + it.w) / ATLAS, (y + it.h) / ATLAS];
    group.clear();
    for (const p of it.c.parts) {
      const m = new THREE.Mesh(p.part.geo, bakeMat(p.part.material));
      m.position.y = p.y;
      group.add(m);
    }
    cam.top = it.c.y1; cam.bottom = it.c.y0;
    cam.updateProjectionMatrix();
    rt.viewport.set(x, y, it.w, it.h);
    rt.scissor.set(x, y, it.w, it.h);
    rt.scissorTest = true;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    x += it.w + PAD;
    rowH = Math.max(rowH, it.h);
  }
  renderer.setRenderTarget(prev);
  renderer.setClearColor(prevColor, prevAlpha);
  for (const m of mats.values()) m.dispose();
  return rt;
}

// A single repeating module (one window bay) for the far boxes.
function bakeTile(renderer, kit, cell, bg) {
  const rt = new THREE.WebGLRenderTarget(256, 256, {
    colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
  });
  rt.texture.anisotropy = 4;
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 0.62 * Math.PI));
  const sun = new THREE.DirectionalLight(0xffffff, 0.68 * Math.PI);
  sun.position.set(0.35, 0.8, 0.6);
  scene.add(sun);
  for (const p of cell.parts) {
    const m = kit.materials.get(p.part.material);
    const mesh = new THREE.Mesh(p.part.geo, new THREE.MeshLambertMaterial({ map: m.map, color: m.color }));
    mesh.position.y = p.y;
    scene.add(mesh);
  }
  const cam = new THREE.OrthographicCamera(0, 3, cell.y1, cell.y0, 0.1, 20);
  cam.position.set(0, 0, 10);
  const prev = renderer.getRenderTarget();
  renderer.setClearColor(new THREE.Color().setRGB(bg[0], bg[1], bg[2]), 1);
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(prev);
  return rt;
}

// ---- lot planning ---------------------------------------------------------
const ZSPEC = {
  center: { w: [5, 11], d: [6, 9], floors: [4, 8], tall: 0.12, gap: [0, 1.5], skip: 0, setback: [7.5, 10] },
  mid: { w: [5, 10], d: [5, 8], floors: [3, 6], tall: 0.05, gap: [0, 3], skip: 0.06, setback: [8, 11] },
  out: { w: [4, 8], d: [4, 7], floors: [2, 4], tall: 0, gap: [6, 16], skip: 0.38, setback: [8.5, 12] },
  private: { w: [3, 4], d: [3, 3], floors: [1, 2], tall: 0, gap: [10, 20], skip: 0.35, setback: [4, 7] },
  industrial: { w: [6, 9], d: [5, 6], floors: [2, 3], tall: 0, gap: [8, 20], skip: 0.2, setback: [9, 14] },
};
const PALETTE = {
  center: [['#b5553a', 0], ['#c98a4b', 1], ['#d9c7a3', 1], ['#9fb0a0', 1], ['#c9b8b0', 1], ['#a8b4c0', 1], ['#8c4a3a', 0], ['#e0d2b8', 1], ['#b98f6a', 1], ['#c4a35a', 1]],
  mid: [['#b5553a', 0], ['#c9a36a', 1], ['#d6cdb8', 1], ['#a9b3a4', 1], ['#b7a79a', 1], ['#9aa3ad', 1], ['#8f5a48', 0], ['#c7b299', 1]],
  out: [['#c9b99a', 1], ['#b9a58a', 1], ['#a8a59a', 1], ['#b08a6a', 1], ['#9a8f80', 1], ['#c2c0b4', 1], ['#8d6a58', 1], ['#b5553a', 0]],
  private: [['#d8ccb0', 1], ['#c4b08c', 1], ['#b8c0b0', 1], ['#c8a890', 1], ['#a89c8c', 1]],
  industrial: [['#9a9c9e', 1], ['#8a8e92', 1], ['#a59e94', 1], ['#7f8a8c', 1], ['#b0aca4', 1]],
};
const inRect = (p, r) => p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.z0 && p[1] <= r.z1;
const PLAZAS = [[0, 0, 105], [-1000, -1800, 120]]; // open squares: no buildings

function makeShopAtlas() {
  const labels = [
    ['КАФЕ', '#344c46', '#d5ad6d'], ['АПТЕКА', '#dfe9e2', '#3b7661'], ['ПЕКАРНЯ', '#653c32', '#d4a654'],
    ['ПРОДУКТЫ', '#344d60', '#b8c8a1'], ['КНИГИ', '#594c3c', '#d8c5a0'], ['МАСТЕРСКАЯ', '#414747', '#c5a768'],
  ];
  const tw = 512, th = 96, cols = 3, rows = 2;
  const canvas = document.createElement('canvas');
  canvas.width = tw * cols; canvas.height = th * rows;
  const ctx = canvas.getContext('2d');
  const rects = [];
  labels.forEach(([label, bg, accent], i) => {
    const x = (i % cols) * tw, y = Math.floor(i / cols) * th;
    ctx.fillStyle = '#17212a'; ctx.fillRect(x, y, tw, th);
    ctx.fillStyle = bg; ctx.fillRect(x + 5, y + 5, tw - 10, th - 10);
    ctx.fillStyle = accent; ctx.fillRect(x + 5, y + 5, 14, th - 10);
    ctx.fillStyle = '#f4f0e6';
    if (label === 'АПТЕКА') {
      ctx.fillRect(x + 32, y + 31, 34, 10); ctx.fillRect(x + 44, y + 19, 10, 34);
    } else {
      ctx.beginPath(); ctx.arc(x + 49, y + 43, 15, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = label === 'АПТЕКА' ? '#203b34' : '#f4f0e6';
    let fontSize = 43;
    ctx.font = `bold ${fontSize}px "DejaVu Sans", Arial, sans-serif`;
    while (ctx.measureText(label).width > 405 && fontSize > 20) { fontSize--; ctx.font = `bold ${fontSize}px "DejaVu Sans", Arial, sans-serif`; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x + 298, y + 43);
    ctx.fillStyle = accent; ctx.fillRect(x + 28, y + 80, tw - 56, 3);
    const u0 = (x + 2) / canvas.width, u1 = (x + tw - 2) / canvas.width;
    const v0 = 1 - (y + th - 2) / canvas.height, v1 = 1 - (y + 2) / canvas.height;
    rects.push([u0, v0, u1, v1]);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return { texture, rects };
}

function zoneAt(p) {
  for (const r of ZONES.parks) if (inRect(p, r)) return 'park';
  for (const r of ZONES.forest) if (inRect(p, r)) return 'forest';
  for (const r of ZONES.private) if (inRect(p, r)) return 'private';
  for (const r of ZONES.industrial) if (inRect(p, r)) return 'industrial';
  const r = Math.hypot(p[0] - CENTER[0], p[1] - CENTER[1]);
  return r < ZONES.centerRadius ? 'center' : r < ZONES.midRadius ? 'mid' : 'out';
}

// Houses are kept back from the kerb: a bare 2 m gap reads as "the house stands on the road",
// and tall blocks need more room so the canyon does not close over the sidewalk.
export const SETBACK_MIN = 7.5;        // absolute minimum from the outer edge of the sidewalk (m)
export const SETBACK_PER_FLOOR = 0.9;  // extra setback per floor above the second one (m)
export const SETBACK_MAX = 24;

// Минимальный отступ от линии маршрута (м). Дома стоят за газоном, а не над дорогой.
export const ROUTE_CORRIDOR = 22;

export function plan(city, R, routesForCorridor = []) {
  const out = [];
  const edges = city.edges.filter((e) => e.kind === 'road' && !e.bridge && e.length > 36);
  const all = city.edges.filter((e) => e.kind === 'road' || e.kind === 'loop');
  // edges by grid cell
  const CELL = 120, grid = new Map();
  const gk = (ix, iz) => ix * 8192 + iz;
  for (const e of all) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of e.path) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    for (let ix = Math.floor((x0 - 70) / CELL); ix <= Math.floor((x1 + 70) / CELL); ix++) for (let iz = Math.floor((z0 - 70) / CELL); iz <= Math.floor((z1 + 70) / CELL); iz++) {
      const k = gk(ix, iz);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(e);
    }
  }
  const clearance = (p) => {
    let m = Infinity;
    for (const e of grid.get(gk(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL))) || []) m = Math.min(m, distToPolyline(p, e.path) - e.hw - e.sw);
    return m;
  };
  const placed = [], walkPaths = [];
  const separated = (A, B) => {
    for (const [a, b] of [[A, B], [B, A]]) for (const ax of [a.u, a.v]) {
      const ra = Math.abs(V.dot(ax, a.u)) + Math.abs(V.dot(ax, a.v));
      const rb = Math.abs(V.dot(ax, b.u)) + Math.abs(V.dot(ax, b.v));
      if (Math.abs(V.dot(ax, V.sub(b.c, a.c))) > ra + rb) return true;
    }
    return false;
  };
  const obb = (b, grow) => ({ c: b.C, u: V.mul(b.ex, b.W / 2 + grow), v: V.mul(b.uz, b.D / 2 + grow) });
  const bgrid = new Map();
  const BC = 100;
  const bkey = (p) => gk(Math.floor(p[0] / BC), Math.floor(p[1] / BC));
  const segmentHitsBuilding = (a, b, o, margin = 1.1) => {
    const delta = V.sub(b, a), p = V.sub(a, o.C);
    let lo = 0, hi = 1, separatedNow = false;
    for (const [s, d, h] of [[V.dot(p, o.ex), V.dot(delta, o.ex), o.W / 2 + margin], [V.dot(p, o.uz), V.dot(delta, o.uz), o.D / 2 + margin]]) {
      if (Math.abs(d) < 1e-8) { if (Math.abs(s) > h) { separatedNow = true; break; } continue; }
      let t0 = (-h - s) / d, t1 = (h - s) / d;
      if (t0 > t1) [t0, t1] = [t1, t0];
      lo = Math.max(lo, t0); hi = Math.min(hi, t1);
      if (lo > hi) { separatedNow = true; break; }
    }
    return !separatedNow && hi > 0.03 && lo < 0.97;
  };

  // Нормальный отступ от КОРИДОРА МАРШРУТОВ: важно не только расстояние до тротуара, а то,
  // насколько близко фасад подходит к линии, по которой едет троллейбус. Раньше дома отодвигали
  // только от тротуара, и из кабины они всё равно нависали над дорогой.
  const routePts = [];
  for (const route of routesForCorridor) {
    for (let i = 0; i < route.pts.length - 1; i++) routePts.push([route.pts[i], route.pts[i + 1]]);
  }
  const routeGrid = new Map();
  const RC = 120;
  for (const [a, b] of routePts) {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
    for (let ix = Math.floor((x0 - ROUTE_CORRIDOR - 10) / RC); ix <= Math.floor((x1 + ROUTE_CORRIDOR + 10) / RC); ix++) {
      for (let iz = Math.floor((z0 - ROUTE_CORRIDOR - 10) / RC); iz <= Math.floor((z1 + ROUTE_CORRIDOR + 10) / RC); iz++) {
        const k = gk(ix, iz);
        if (!routeGrid.has(k)) routeGrid.set(k, []);
        routeGrid.get(k).push([a, b]);
      }
    }
  }
  const distToRoute = (p) => {
    let m = Infinity;
    for (const [a, b] of routeGrid.get(gk(Math.floor(p[0] / RC), Math.floor(p[1] / RC))) || []) {
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      m = Math.min(m, Math.hypot(a[0] + t * dx - p[0], a[1] + t * dz - p[1]));
    }
    return m;
  };

  // насколько дом ещё влезает в коридор маршрута (по углам и серединам сторон)
  const corridorPush = (b) => {
    let need = 0;
    for (const sx of [-1, 0, 1]) for (const sz of [-1, 0, 1]) {
      const p = V.add(V.add(b.C, V.mul(b.ex, (sx * b.W) / 2)), V.mul(b.uz, (sz * b.D) / 2));
      const d = distToRoute(p);
      if (d < ROUTE_CORRIDOR) need = Math.max(need, ROUTE_CORRIDOR - d);
    }
    return need;
  };

  // clearance from the outer sidewalk edge of EVERY nearby street, not just the front one:
  // corner lots used to end up a metre from the side street and read as standing on its sidewalk.
  const accept = (b, minRoadClearance = 4.0) => {
    const pts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push(V.add(V.add(b.C, V.mul(b.ex, (sx * b.W) / 2)), V.mul(b.uz, (sz * b.D) / 2)));
    pts.push(b.C, V.add(b.C, V.mul(b.ex, b.W / 2)), V.add(b.C, V.mul(b.ex, -b.W / 2)), V.add(b.C, V.mul(b.uz, b.D / 2)), V.add(b.C, V.mul(b.uz, -b.D / 2)));
    for (const p of pts) {
      if (p[0] < BOUNDS.x0 + 20 || p[0] > BOUNDS.x1 - 20 || p[1] < BOUNDS.z0 + 20 || p[1] > BOUNDS.z1 - 20) return false;
      if (clearance(p) < minRoadClearance) return false;
      if (distToRoute(p) < ROUTE_CORRIDOR) return false;
      if (Math.abs(p[1] - riverZ(p[0])) < RIVER.halfWidth + BANK_RUN + 3) return false;
      const z = zoneAt(p);
      if (z === 'park' || z === 'forest') return false;
      for (const [px, pz, pr] of PLAZAS) if (Math.hypot(p[0] - px, p[1] - pz) < pr) return false;
    }
    const A = obb(b, 0.6);
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      for (const o of bgrid.get(gk(Math.floor(b.C[0] / BC) + ix, Math.floor(b.C[1] / BC) + iz)) || []) if (!separated(A, obb(o, 0.6))) return false;
    }
    for (const path of walkPaths) if (segmentHitsBuilding(path.a, path.b, b, 1.25)) return false;
    return true;
  };
  const nearestRoad = (p) => {
    let best = Infinity, hit = null;
    for (const e of edges) for (let i = 0; i < e.path.length - 1; i++) {
      const a = e.path[i], b = e.path[i + 1], dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      const q = [a[0] + t * dx, a[1] + t * dz], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < best) { best = d; hit = { edge: e, point: q, tangent: V.dir(a, b), distance: d, a, b, t }; }
    }
    return hit;
  };
  const pathBlocked = (a, b) => {
    const delta = V.sub(b, a), seen = new Set();
    const x0 = Math.floor((Math.min(a[0], b[0]) - 24) / BC), x1 = Math.floor((Math.max(a[0], b[0]) + 24) / BC);
    const z0 = Math.floor((Math.min(a[1], b[1]) - 24) / BC), z1 = Math.floor((Math.max(a[1], b[1]) + 24) / BC);
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) for (const o of bgrid.get(gk(ix, iz)) || []) {
      if (seen.has(o)) continue;
      seen.add(o);
      const p = V.sub(a, o.C), u0 = V.dot(p, o.ex), v0 = V.dot(p, o.uz);
      const du = V.dot(delta, o.ex), dv = V.dot(delta, o.uz);
      let lo = 0, hi = 1, separatedNow = false;
      for (const [s, d, h] of [[u0, du, o.W / 2 + 1.2], [v0, dv, o.D / 2 + 1.2]]) {
        if (Math.abs(d) < 1e-8) { if (Math.abs(s) > h) { separatedNow = true; break; } continue; }
        let t0 = (-h - s) / d, t1 = (h - s) / d;
        if (t0 > t1) [t0, t1] = [t1, t0];
        lo = Math.max(lo, t0); hi = Math.min(hi, t1);
        if (lo > hi) { separatedNow = true; break; }
      }
      if (!separatedNow && hi > 0.03 && lo < 0.97) return true;
    }
    return false;
  };
  const routeAroundBuildings = (start, end, side, roadPoint, minSide, maxLength = 145) => {
    const x0 = Math.floor((Math.min(start[0], end[0]) - 36) / BC), x1 = Math.floor((Math.max(start[0], end[0]) + 36) / BC);
    const z0 = Math.floor((Math.min(start[1], end[1]) - 36) / BC), z1 = Math.floor((Math.max(start[1], end[1]) + 36) / BC);
    const seen = new Set(), obstacles = [];
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) for (const o of bgrid.get(gk(ix, iz)) || []) {
      if (seen.has(o)) continue;
      seen.add(o);
      const radius = Math.hypot(o.W / 2, o.D / 2) + 42;
      const distance = distToPolyline(o.C, [start, end]);
      if (distance < radius) obstacles.push({ o, distance });
    }
    obstacles.sort((a, b) => a.distance - b.distance);
    obstacles.length = Math.min(obstacles.length, 40);
    const nodes = [start, end];
    for (const { o } of obstacles) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const p = V.add(V.add(o.C, V.mul(o.ex, sx * (o.W / 2 + 3.2))), V.mul(o.uz, sz * (o.D / 2 + 3.2)));
      if (V.dot(V.sub(p, roadPoint), side) < minSide) continue;
      if (nodes.every((q) => V.dist(p, q) > 0.75)) nodes.push(p);
    }
    const costs = new Float64Array(nodes.length); costs.fill(Infinity); costs[0] = 0;
    const previous = new Int32Array(nodes.length); previous.fill(-1);
    const used = new Uint8Array(nodes.length);
    for (let step = 0; step < nodes.length; step++) {
      let u = -1, best = Infinity;
      for (let i = 0; i < nodes.length; i++) if (!used[i] && costs[i] < best) { u = i; best = costs[i]; }
      if (u < 0 || best > maxLength) break;
      if (u === 1) {
        const path = [nodes[1]];
        for (let at = 1; at !== 0;) { at = previous[at]; if (at < 0) return null; path.push(nodes[at]); }
        return path.reverse();
      }
      used[u] = 1;
      for (let v = 0; v < nodes.length; v++) {
        if (used[v] || v === u) continue;
        const length = V.dist(nodes[u], nodes[v]), candidate = best + length;
        if (candidate >= costs[v] || candidate > maxLength || pathBlocked(nodes[u], nodes[v])) continue;
        costs[v] = candidate; previous[v] = u;
      }
    }

    // Visibility corners handle clean doglegs; a fine A* grid is the fallback for interlocking lots.
    const gridRoute = () => {
      const step = 4, pad = 34;
      const gx0 = Math.floor((Math.min(start[0], end[0]) - pad) / step) * step;
      const gx1 = Math.ceil((Math.max(start[0], end[0]) + pad) / step) * step;
      const gz0 = Math.floor((Math.min(start[1], end[1]) - pad) / step) * step;
      const gz1 = Math.ceil((Math.max(start[1], end[1]) + pad) / step) * step;
      const nx = Math.round((gx1 - gx0) / step) + 1, nz = Math.round((gz1 - gz0) / step) + 1, total = nx * nz;
      if (total > 5200) return null;
      const point = (id) => [gx0 + (id % nx) * step, gz0 + Math.floor(id / nx) * step];
      const inside = (x, z) => x >= 0 && x < nx && z >= 0 && z < nz;
      const idAt = (x, z) => z * nx + x;
      const free = new Uint8Array(total);
      for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const p = [gx0 + x * step, gz0 + z * step];
        if (V.dot(V.sub(p, roadPoint), side) < minSide) continue;
        let clear = true;
        for (const o of seen) {
          const d = V.sub(p, o.C), u = V.dot(d, o.ex), v = V.dot(d, o.uz);
          if (Math.abs(u) < o.W / 2 + 1.25 && Math.abs(v) < o.D / 2 + 1.25) { clear = false; break; }
        }
        free[idAt(x, z)] = clear ? 1 : 0;
      }
      const anchor = (p) => {
        const cx = Math.round((p[0] - gx0) / step), cz = Math.round((p[1] - gz0) / step);
        let best = null, bestD = Infinity;
        for (let r = 0; r <= 5; r++) for (let z = cz - r; z <= cz + r; z++) for (let x = cx - r; x <= cx + r; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) !== r || !inside(x, z)) continue;
          const id = idAt(x, z);
          if (!free[id]) continue;
          const q = point(id), d = V.dist(p, q);
          if (d >= bestD || pathBlocked(p, q)) continue;
          best = { id, p: q }; bestD = d;
        }
        return best;
      };
      const from = anchor(start), to = anchor(end);
      if (!from || !to) return null;
      const gScore = new Float64Array(total); gScore.fill(Infinity); gScore[from.id] = V.dist(start, from.p);
      const parent = new Int32Array(total); parent.fill(-1);
      const closed = new Uint8Array(total), heap = [];
      const push = (id, f) => {
        let i = heap.length; heap.push([id, f]);
        while (i > 0) { const p = (i - 1) >> 1; if (heap[p][1] <= f) break; heap[i] = heap[p]; i = p; }
        heap[i] = [id, f];
      };
      const pop = () => {
        const first = heap[0], tail = heap.pop();
        if (heap.length) {
          let i = 0;
          while (true) {
            let c = i * 2 + 1;
            if (c >= heap.length) break;
            if (c + 1 < heap.length && heap[c + 1][1] < heap[c][1]) c++;
            if (heap[c][1] >= tail[1]) break;
            heap[i] = heap[c]; i = c;
          }
          heap[i] = tail;
        }
        return first;
      };
      const heuristic = (id) => V.dist(point(id), to.p);
      push(from.id, gScore[from.id] + heuristic(from.id));
      let found = false, visits = 0;
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      while (heap.length && visits < 5200) {
        const [u, f] = pop();
        if (closed[u] || f > gScore[u] + heuristic(u) + 1e-5) continue;
        if (u === to.id) { found = true; break; }
        closed[u] = 1; visits++;
        const x = u % nx, z = Math.floor(u / nx), p = point(u);
        for (const [dx, dz] of dirs) {
          const xx = x + dx, zz = z + dz;
          if (!inside(xx, zz)) continue;
          const v = idAt(xx, zz);
          if (closed[v] || !free[v]) continue;
          if (dx && dz && (!free[idAt(x + dx, z)] || !free[idAt(x, z + dz)])) continue;
          const q = point(v);
          if (pathBlocked(p, q)) continue;
          const candidate = gScore[u] + V.dist(p, q);
          if (candidate + V.dist(q, end) > maxLength || candidate >= gScore[v]) continue;
          gScore[v] = candidate; parent[v] = u;
          push(v, candidate + heuristic(v));
        }
      }
      if (!found || gScore[to.id] + V.dist(to.p, end) > maxLength) return null;
      const ids = [to.id];
      for (let at = to.id; at !== from.id;) { at = parent[at]; if (at < 0) return null; ids.push(at); }
      ids.reverse();
      const raw = [start, ...ids.map(point), end], path = [raw[0]];
      let at = 0;
      while (at < raw.length - 1) {
        let next = raw.length - 1;
        while (next > at + 1 && pathBlocked(raw[at], raw[next])) next--;
        path.push(raw[next]); at = next;
      }
      return path;
    };
    return gridRoute();
  };

  let b_floors = 0;
  for (const e of edges) {
    const cum = cumulative(e.path);
    for (const side of [1, -1]) {
      let s = 4;
      while (s < e.length - 4) {
        const q0 = pointAt(e.path, s, cum);
        const zone = zoneAt(V.add(q0.p, V.mul(V.right(q0.t), side * (e.hw + e.sw + 8))));
        const spec = ZSPEC[zone];
        if (!spec) { s += 3; continue; }
        const wm = spec.w[0] + Math.floor(R() * (spec.w[1] - spec.w[0] + 1)), dm = spec.d[0] + Math.floor(R() * (spec.d[1] - spec.d[0] + 1));
        const W = wm * 3, D = dm * 3;
        if (s + W > e.length - 4) break;
        const q = pointAt(e.path, s + W / 2, cum);
        const lotDir = V.mul(V.right(q.t), side); // from the carriageway into the block
        const uz = V.mul(lotDir, -1); // local +z is the street-facing normal of the front facade
        const ex = [uz[1], -uz[0]];
        // setback from the kerb: at least SETBACK_MIN, wider for the zone, wider again for tall blocks
        b_floors = spec.floors[0] + Math.floor(R() * (spec.floors[1] - spec.floors[0] + 1));
        if (R() < spec.tall) b_floors += 3 + Math.floor(R() * 3);
        const base = Math.max(SETBACK_MIN, spec.setback[0] + R() * (spec.setback[1] - spec.setback[0]));
        const setback = Math.min(SETBACK_MAX, base + Math.max(0, b_floors - 2) * SETBACK_PER_FLOOR);
        const b = { C: V.add(q.p, V.mul(lotDir, e.hw + e.sw + setback + D / 2)), uz, ex, W, D, zone, edge: e, floors: b_floors };
        // Если дом попадает в коридор маршрута — не выбрасываем его, а отодвигаем вглубь квартала,
        // пока фасад не окажется на положенном расстоянии от линии троллейбуса.
        for (let push = 0; push < 6; push++) {
          const need = corridorPush(b);
          if (need <= 0.05) break;
          b.C = V.add(b.C, V.mul(lotDir, need + 0.4));
        }
        if (R() < spec.skip || !accept(b)) { s += 3; continue; }
        const gap = spec.gap[0] + R() * (spec.gap[1] - spec.gap[0]);
        s += W + (gap < 0.6 ? 0 : gap);
        const pal = PALETTE[zone];
        const [hex, desat] = pal[Math.floor(R() * pal.length)];
        b.desat = desat;
        const c = new THREE.Color(hex), l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        b.tint = [0.7 * (c.r + (l - c.r) * 0.45), 0.7 * (c.g + (l - c.g) * 0.45), 0.7 * (c.b + (l - c.b) * 0.45)];
        out.push(b);
        placed.push(b);
        const k = bkey(b.C);
        if (!bgrid.has(k)) bgrid.set(k, []);
        bgrid.get(k).push(b);
      }
    }
  }

  // Mid-block apartment infill breaks up oversized green parcels; clear entrances get a pedestrian link.
  // These local homes stay off the trolleybus graph and never change the 14 service routes.
  const infillR = rng(20240617), siteStep = 68;
  const gx0 = CENTER[0] - ZONES.midRadius + siteStep / 2, gx1 = CENTER[0] + ZONES.midRadius;
  const gz0 = CENTER[1] - ZONES.midRadius + siteStep / 2, gz1 = CENTER[1] + ZONES.midRadius;
  for (let x = gx0; x < gx1; x += siteStep) for (let z = gz0; z < gz1; z += siteStep) {
    if (infillR() < 0.18) continue;
    const p = [x + (infillR() - 0.5) * 44, z + (infillR() - 0.5) * 44];
    const zone = zoneAt(p);
    if (zone !== 'center' && zone !== 'mid' || Math.hypot(p[0], p[1]) < 155) continue;
    const near = nearestRoad(p);
    if (!near || near.distance < 38 || near.distance > 160) continue;
    const W = (5 + Math.floor(infillR() * 4)) * 3, D = (5 + Math.floor(infillR() * 4)) * 3;
    const uz = V.norm(V.sub(near.point, p)), ex = [uz[1], -uz[0]];
    const b = { C: p, uz, ex, W, D, zone, edge: near.edge, infill: true };
    if (!accept(b, 7)) continue;
    const accessStart = V.add(b.C, V.mul(uz, D / 2 + 0.18));
    const roadSeg = V.sub(near.b, near.a), roadSegLen = V.len(roadSeg);
    let access = null, accessLength = Infinity, accessMeta = null, networkAccess = false;
    const candidates = [], shifts = [0, 8, -8, 16, -16, 24, -24, 32, -32, 44, -44, 60, -60, 80, -80, 105, -105];
    for (const shift of shifts) {
      const t = Math.max(0, Math.min(1, near.t + shift / (roadSegLen || 1)));
      const roadPoint = V.add(near.a, V.mul(roadSeg, t));
      const normal = V.right(V.norm(roadSeg));
      const side = V.dot(V.sub(p, roadPoint), normal) < 0 ? V.mul(normal, -1) : normal;
      const minSide = near.edge.hw + near.edge.sw + 0.25;
      const accessEnd = V.add(roadPoint, V.mul(side, minSide + 0.1));
      const length = V.dist(accessStart, accessEnd);
      if (length < 4 || length > 145 || candidates.some((c) => V.dist(c.end, accessEnd) < 1)) continue;
      if (!pathBlocked(accessStart, accessEnd)) {
        if (length < accessLength) { access = [accessStart, accessEnd]; accessLength = length; accessMeta = { side, roadPoint, minSide }; }
      } else candidates.push({ end: accessEnd, side, roadPoint, minSide, length });
    }
    if (!access) {
      candidates.sort((a, b) => a.length - b.length);
      for (const c of candidates) {
        const path = routeAroundBuildings(accessStart, c.end, c.side, c.roadPoint, c.minSide, 145);
        if (!path) continue;
        let length = 0;
        for (let i = 1; i < path.length; i++) length += V.dist(path[i - 1], path[i]);
        if (length < accessLength) { access = path; accessLength = length; accessMeta = { side: c.side, roadPoint: c.roadPoint, minSide: c.minSide }; break; }
      }
    }
    if (!access && walkPaths.length) {
      const networkCandidates = [];
      for (const path of walkPaths) {
        const sidePos = V.dot(V.sub(accessStart, path.roadPoint), path.side);
        if (sidePos < path.minSide) continue;
        const d = V.sub(path.b, path.a), d2 = V.dot(d, d) || 1;
        const t = Math.max(0, Math.min(1, V.dot(V.sub(accessStart, path.a), d) / d2));
        const target = V.add(path.a, V.mul(d, t)), distance = V.dist(accessStart, target);
        if (distance < 4 || distance > 95 || V.dist(target, path.a) < 3.5 || V.dist(target, path.b) < 3.5) continue;
        if (networkCandidates.some((c) => V.dist(c.target, target) < 3)) continue;
        networkCandidates.push({ target, distance, meta: path });
      }
      networkCandidates.sort((a, b) => a.distance - b.distance);
      for (const c of networkCandidates.slice(0, 12)) {
        const { side, roadPoint, minSide } = c.meta;
        const path = pathBlocked(accessStart, c.target)
          ? routeAroundBuildings(accessStart, c.target, side, roadPoint, minSide, 145)
          : [accessStart, c.target];
        if (!path) continue;
        let length = 0;
        for (let i = 1; i < path.length; i++) length += V.dist(path[i - 1], path[i]);
        if (length > 145) continue;
        access = path; accessLength = length; accessMeta = { side, roadPoint, minSide }; networkAccess = true;
        break;
      }
    }
    if (access) {
      b.access = access;
      b.accessDirect = !networkAccess;
      for (let i = 1; i < access.length; i++) walkPaths.push({ a: access[i - 1], b: access[i], ...accessMeta });
    }
    const spec = ZSPEC[zone];
    b.floors = spec.floors[0] + Math.floor(infillR() * (spec.floors[1] - spec.floors[0] + 1));
    if (infillR() < (zone === 'center' ? 0.13 : 0.04)) b.floors += 3 + Math.floor(infillR() * 3);
    const pal = PALETTE[zone], [hex, desat] = pal[Math.floor(infillR() * pal.length)];
    b.desat = desat;
    const c = new THREE.Color(hex), l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    b.tint = [0.7 * (c.r + (l - c.r) * 0.45), 0.7 * (c.g + (l - c.g) * 0.45), 0.7 * (c.b + (l - c.b) * 0.45)];
    out.push(b);
    placed.push(b);
    const k = bkey(b.C);
    if (!bgrid.has(k)) bgrid.set(k, []);
    bgrid.get(k).push(b);
  }
  return out;
}

// ---- facade composition ---------------------------------------------------
function compose(b, R) {
  const F = b.floors, nx = b.W / 3, nz = b.D / 3;
  const rowOf = (f) => (f === 0 ? 0 : f === F - 1 ? 3 : 1 + ((f - 1) % 2));
  const upper = (type, f) => (type === 'plain' ? 'u:plain' : `u${Math.max(1, rowOf(f))}:${type}`);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  // upper floors of the front: one of a few regular rhythms
  const styles = [
    ['winL'], ['winS'], ['winD'], ['winL', 'winS'], ['winS', 'winD'], ['winL', 'winD'], ['winL', 'plain', 'winS'], ['winO', 'winS', 'winO', 'winS'], ['winD', 'winS', 'winS'],
  ];
  const st = pick(styles);
  const front = [], side = [], back = [];
  for (let f = 0; f < F; f++) {
    front.push(Array.from({ length: nx }, (_, i) => upper(st[i % st.length], f)));
    const sp = pick([['winS'], ['winS', 'plain'], ['winS', 'winS', 'plain'], ['plain'], ['winL', 'plain', 'winS']]);
    side.push(Array.from({ length: nz - 2 }, (_, i) => upper(sp[i % sp.length], f)));
    const bp = pick([['plain'], ['plain', 'winS'], ['plain', 'plain', 'winS'], ['winS', 'plain', 'plain', 'winS']]);
    back.push(Array.from({ length: nx - 2 }, (_, i) => upper(bp[i % bp.length], f)));
  }
  // ground floor of the front: doors and shop fronts
  const g = new Array(nx).fill(pick(['winL', 'winD', 'winS']));
  const doors = nx >= 7 ? 2 : 1;
  const slots = [];
  for (let k = 0; k < doors; k++) slots.push(Math.floor(((k + 0.5) * nx) / doors + (R() - 0.5) * 1.2));
  const big = b.W >= 18 && R() < 0.6;
  slots.forEach((i, k) => {
    const idx = Math.max(0, Math.min(nx - 1, i));
    const type = big && k === 0 ? 'doorL' : pick(['doorS', 'doorS', 'doorO']);
    g[idx] = type;
  });
  if (b.zone === 'center' || b.zone === 'mid') {
    for (let i = 0; i < nx; i++) if (!slots.includes(i) && R() < 0.22) g[i] = 'shop';
  }
  front[0] = g.map((t) => 'g:' + t);
  b.front = front; b.side = side; b.back = back;
  b.side2 = side.map((row) => row.slice().reverse());
  // side and back ground floors: a plain wall, sometimes a door
  side[0] = side[0].map((c) => (R() < 0.12 ? 'g:doorS' : c));
  back[0] = back[0].map((c) => (R() < 0.1 ? 'g:doorO' : c));
  b.doors = [];
  b.front[0].forEach((c, i) => { if (DOOR_X[c.slice(2)]) b.doors.push({ wall: 0, i, type: c.slice(2) }); });
  b.side[0].forEach((c, i) => { if (DOOR_X[c.slice(2)]) b.doors.push({ wall: 1, i, type: c.slice(2) }); });
  b.back[0].forEach((c, i) => { if (DOOR_X[c.slice(2)]) b.doors.push({ wall: 2, i, type: c.slice(2) }); });
  b.roofBoxes = [];
  const n = 1 + Math.floor(R() * 2);
  for (let k = 0; k < n; k++) {
    const w = 3 + Math.floor(R() * 2), d = 3 + Math.floor(R() * 2), h = 2.2 + R() * 0.8;
    const x0 = 1.5 + R() * Math.max(0.1, b.W - w - 3), z0 = -b.D + 1.5 + R() * Math.max(0.1, b.D - d - 3);
    b.roofBoxes.push([x0, x0 + w, 0, h, z0, z0 + d]);
  }
  b.H = PLINTH + F * PITCH + CROWN_H;
  b.roofY = PLINTH + F * PITCH + ROOF_UP;
}

// frames of the four walls and corners: rotation about y by th (c = cos, s = sin) and translation (x, z)
function frames(b) {
  const nx = b.W / 3, nz = b.D / 3;
  return {
    walls: [
      { c: 1, s: 0, x: 0, z: 0, n: nx, cells: b.front },
      { c: 0, s: 1, x: b.W, z: -3, n: nz - 2, cells: b.side },
      { c: -1, s: 0, x: b.W - 3, z: -b.D, n: nx - 2, cells: b.back },
      { c: 0, s: -1, x: 0, z: -b.D + 3, n: nz - 2, cells: b.side2 },
    ],
    corners: [
      { c: 1, s: 0, x: 0, z: -3 },
      { c: 0, s: 1, x: b.W - 3, z: 0 },
      { c: -1, s: 0, x: b.W, z: -b.D + 3 },
      { c: 0, s: -1, x: 3, z: -b.D },
    ],
  };
}

// ---- far geometry (impostor quads) -----------------------------------------
class Quads {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.tint = []; this.idx = []; this.n = 0; }
  // p: 4 corners [x, y, z] counter-clockwise seen from the front; rect: [u0, v0, u1, v1]
  quad(p, n, rect, tint, uvs) {
    const u = uvs ? [uvs[0], uvs[2], uvs[4], uvs[6]] : [rect[0], rect[2], rect[2], rect[0]];
    const v = uvs ? [uvs[1], uvs[3], uvs[5], uvs[7]] : [rect[1], rect[1], rect[3], rect[3]];
    for (let k = 0; k < 4; k++) {
      this.pos.push(p[k][0], p[k][1], p[k][2]);
      this.nor.push(n[0], 0, n[1]);
      this.uv.push(u[k], v[k]);
      this.tint.push(tint[0], tint[1], tint[2], tint[3]);
    }
    const a = this.n;
    this.idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
    this.n += 4;
  }
  build() {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('tint', new THREE.Float32BufferAttribute(this.tint, 4));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// Mid detail: one textured quad per module, set 0.4 m inside the facade so that the real geometry of a
// nearer building always covers it.
const MID_INSET = 0.4;
function emitFar(b, fr, cells, walls, roofs, roofTile) {
  const { walls: W, corners: K } = fr;
  const ox = b.o[0], oz = b.o[1];
  const P = (k, lx, lz, y) => [ox + lx * k.c + lz * k.s + k.x, y, oz - lx * k.s + lz * k.c + k.z];
  const N = (k, nx, nz) => [nx * k.c + nz * k.s, -nx * k.s + nz * k.c];
  const F = b.floors;
  const tint = b.tintAttr;
  const cellQuad = (k, cell, f, p0, p1, nx, nz, yOff = 0) => {
    const y0 = PLINTH + f * PITCH + cell.y0 + yOff, y1 = PLINTH + f * PITCH + cell.y1 + yOff;
    const q0 = [p0[0] - nx * MID_INSET, p0[1] - nz * MID_INSET], q1 = [p1[0] - nx * MID_INSET, p1[1] - nz * MID_INSET];
    walls.quad([P(k, q0[0], q0[1], y0), P(k, q1[0], q1[1], y0), P(k, q1[0], q1[1], y1), P(k, q0[0], q0[1], y1)], N(k, nx, nz), cell.rect, tint);
  };
  for (const w of W) {
    for (let f = 0; f < F; f++) for (let i = 0; i < w.n; i++) cellQuad(w, cells.get(w.cells[f][i]), f, [3 * i, 0], [3 * i + 3, 0], 0, 1);
    const cr = cells.get('crown');
    for (let i = 0; i < w.n; i++) cellQuad(w, cr, 0, [3 * i, 0], [3 * i + 3, 0], 0, 1, F * PITCH);
  }
  for (const k of K) {
    for (let f = 0; f < F; f++) {
      const cell = cells.get(f === 0 ? 'g:corner' : 'u:corner');
      cellQuad(k, cell, f, [0, 3], [3, 3], 0, 1);
      cellQuad(k, cell, f, [0, 0], [0, 3], -1, 0);
    }
    const cr = cells.get('crown:corner');
    cellQuad(k, cr, 0, [0, 3], [3, 3], 0, 1, F * PITCH);
    cellQuad(k, cr, 0, [0, 0], [0, 3], -1, 0, F * PITCH);
  }
  emitRoof(b, K, roofs, roofTile, -0.15);
}

function emitRoof(b, K, roofs, roofTile, dy) {
  const y = b.roofY + dy;
  const q = [0, 1, 2, 3].map((i) => {
    const k = K[i];
    return [b.o[0] + 3 * k.s + k.x, y, b.o[1] + 3 * k.c + k.z];
  });
  const uvs = [];
  for (const p of q) uvs.push(p[0] / roofTile, p[2] / roofTile);
  roofs.quad(q, [0, 0], null, [1, 1, 1, 0], uvs);
}

// Far detail: a box per building with a tiled window texture, plus the roof and a shadow proxy.
function emitBox(b, fr, boxes, roofs, shadows, roofTile) {
  const { corners: K } = fr;
  const c = [0, 1, 2, 3].map((i) => {
    const k = K[i];
    return [b.o[0] + 3 * k.s + k.x, b.o[1] + 3 * k.c + k.z];
  });
  const h = PLINTH + b.floors * PITCH;
  for (let k = 0; k < 4; k++) {
    const a = c[k], d = c[(k + 1) % 4];
    const len = Math.hypot(d[0] - a[0], d[1] - a[1]);
    boxes.quad([[a[0], 0, a[1]], [d[0], 0, d[1]], [d[0], h, d[1]], [a[0], h, a[1]]], [-(d[1] - a[1]) / len, (d[0] - a[0]) / len], null, b.tintAttr,
      [0, 0, len / 3, 0, len / 3, h / PITCH, 0, h / PITCH]);
  }
  emitRoof(b, K, roofs, roofTile, -0.15);
  const i = 0.35, hs = b.H - 0.1;
  const q = c.map((p, k) => {
    const o = c[(k + 2) % 4]; // opposite corner
    return [p[0] + Math.sign(o[0] - p[0]) * i, p[1] + Math.sign(o[1] - p[1]) * i];
  });
  for (let k = 0; k < 4; k++) {
    const a = q[k], d = q[(k + 1) % 4];
    shadows.quad([[a[0], 0, a[1]], [d[0], 0, d[1]], [d[0], hs, d[1]], [a[0], hs, a[1]]], [0, 0], null, [1, 1, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1]);
  }
}

// ---- near geometry (kit parts) ---------------------------------------------
const BALCONY_SLAB = new THREE.MeshStandardMaterial({ color: 0x9b9d98, roughness: 0.82, metalness: 0.02 });
const BALCONY_RAIL = new THREE.MeshStandardMaterial({ color: 0x39434a, roughness: 0.48, metalness: 0.68 });
const AC_BODY = new THREE.MeshStandardMaterial({ color: 0xc5c7c3, roughness: 0.72, metalness: 0.12 });
const AC_GRILLE = new THREE.MeshStandardMaterial({ color: 0x555b5d, roughness: 0.64, metalness: 0.28 });

const BOX_FACES = [
  // [normal, 4 corners as (x, y, z) index triples into the unit cube]
  { n: [0, 1, 0], v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
  { n: [1, 0, 0], v: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], v: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
];

function nearPlacements(b, kit, cells) {
  const list = [];
  const F = b.floors, top = PLINTH + F * PITCH;
  const fr = frames(b);
  const crown = kit.get(TRIM.crown), crownC = kit.get(CORNER.crown);
  const crownY = -crown.box.min.y, crownCY = -crownC.box.min.y;
  for (const w of fr.walls) {
    for (let f = 0; f < F; f++) for (let i = 0; i < w.n; i++) {
      const cell = cells.get(w.cells[f][i]);
      const x = w.x + 3 * i * w.c, z = w.z - 3 * i * w.s;
      for (const p of cell.parts) list.push({ part: p.part, c: w.c, s: w.s, x, z, y: PLINTH + f * PITCH + p.y });
    }
    for (let i = 0; i < w.n; i++) list.push({ part: crown, c: w.c, s: w.s, x: w.x + 3 * i * w.c, z: w.z - 3 * i * w.s, y: top + crownY });
  }
  for (const k of fr.corners) {
    for (let f = 0; f < F; f++) {
      const cell = cells.get(f === 0 ? 'g:corner' : 'u:corner');
      for (const p of cell.parts) list.push({ part: p.part, c: k.c, s: k.s, x: k.x, z: k.z, y: PLINTH + f * PITCH + p.y });
    }
    list.push({ part: crownC, c: k.c, s: k.s, x: k.x, z: k.z, y: top + crownCY });
  }
  // Street-facing balconies, a few window-mounted AC units and their simple service grilles.
  const seed = (Math.imul(Math.round(b.C[0]), 73856093) ^ Math.imul(Math.round(b.C[1]), 19349663)) >>> 0;
  const detailR = rng(seed), addWallBox = (w, box, mat) => list.push({ box, c: w.c, s: w.s, x: w.x, z: w.z, y: 0, mat });
  for (let wi = 0; wi < fr.walls.length; wi++) {
    const w = fr.walls[wi];
    for (let f = 1; f < F; f++) for (let i = 0; i < w.n; i++) {
      if (!w.cells[f][i].includes('win')) continue;
      const centerRate = b.zone === 'center' ? 0.18 : b.zone === 'mid' ? 0.12 : 0.035;
      const sideRate = b.zone === 'center' ? 0.07 : b.zone === 'mid' ? 0.045 : 0.015;
      const rate = wi === 0 ? centerRate : sideRate;
      if (detailR() < rate) {
        const x0 = 3 * i + 0.22, x1 = 3 * i + 2.78, y0 = PLINTH + f * PITCH + 0.04;
        addWallBox(w, [x0, x1, y0, y0 + 0.1, 0.06, 0.78], BALCONY_SLAB);
        addWallBox(w, [x0, x1, y0 + 0.96, y0 + 1.02, 0.7, 0.76], BALCONY_RAIL);
        for (let k = 0; k <= 7; k++) {
          const x = x0 + 0.08 + ((x1 - x0 - 0.16) * k) / 7;
          addWallBox(w, [x - 0.018, x + 0.018, y0 + 0.12, y0 + 0.98, 0.69, 0.73], BALCONY_RAIL);
        }
        for (const x of [x0 + 0.03, x1 - 0.03]) {
          addWallBox(w, [x - 0.025, x + 0.025, y0 + 0.96, y0 + 1.02, 0.08, 0.74], BALCONY_RAIL);
          for (const z of [0.22, 0.46]) addWallBox(w, [x - 0.018, x + 0.018, y0 + 0.12, y0 + 0.98, z - 0.018, z + 0.018], BALCONY_RAIL);
        }
      } else if (wi !== 0 && detailR() < (b.zone === 'center' ? 0.07 : 0.04)) {
        const x = 3 * i + 1.5, y = PLINTH + f * PITCH + 1.55;
        addWallBox(w, [x - 0.42, x + 0.42, y - 0.16, y + 0.16, 0.03, 0.42], AC_BODY);
        for (let k = 0; k < 5; k++) {
          const gx = x - 0.28 + k * 0.14;
          addWallBox(w, [gx - 0.018, gx + 0.018, y - 0.1, y + 0.1, 0.42, 0.445], AC_GRILLE);
        }
      }
    }
  }
  // stoops in front of doors: four steps up to the threshold
  const steps = kit.materials.get(KIT + '_trim_02');
  for (const d of b.doors) {
    const w = fr.walls[d.wall], [x0, x1] = DOOR_X[d.type];
    for (let k = 0; k < 4; k++) {
      const z0 = 0.3 * (3 - k), z1 = z0 + 0.3;
      list.push({ box: [3 * d.i + x0, 3 * d.i + x1, 0, 0.2 * (k + 1), z0, z1], c: w.c, s: w.s, x: w.x, z: w.z, y: 0, mat: steps });
    }
  }
  const plaster = kit.materials.get(KIT + '_plaster');
  for (const r of b.roofBoxes) list.push({ box: r, c: 1, s: 0, x: 0, z: 0, y: b.roofY, mat: plaster });
  // solid core just behind the facade: simplified modules leave hairline gaps, and the sun must not shine through
  list.push({ box: [0.27, b.W - 0.27, 0, b.roofY - 0.06, -b.D + 0.27, -0.27], c: 1, s: 0, x: 0, z: 0, y: 0, mat: plaster });
  return list;
}

const geoOf = (part, level) => (level === 0 ? part.geo : part.lods[Math.min(level, part.lods.length) - 1]);

function buildNear(b, level, kit, cells, group) {
  const list = nearPlacements(b, kit, cells);
  const byMat = new Map();
  for (const p of list) {
    const m = p.part ? p.part.material : p.mat;
    if (!byMat.has(m)) byMat.set(m, { nv: 0, ni: 0 });
    const e = byMat.get(m);
    if (p.part) { const g = geoOf(p.part, level); e.nv += g.attributes.position.count; e.ni += g.index.count; } else { e.nv += 24; e.ni += 36; }
  }
  const meshes = [];
  const tint = b.tintAttr;
  for (const [matName, e] of byMat) {
    const pos = new Float32Array(e.nv * 3), nor = new Float32Array(e.nv * 3), uv = new Float32Array(e.nv * 2), tin = new Float32Array(e.nv * 4);
    const idx = e.nv > 65535 ? new Uint32Array(e.ni) : new Uint16Array(e.ni);
    let vo = 0, io = 0;
    for (const p of list) {
      if ((p.part ? p.part.material : p.mat) !== matName) continue;
      const { c, s, x, z, y } = p;
      if (p.part) {
        const g = geoOf(p.part, level);
        const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array, I = g.index.array;
        const n = g.attributes.position.count;
        for (let k = 0; k < n; k++) {
          const lx = P[k * 3], ly = P[k * 3 + 1], lz = P[k * 3 + 2];
          const o = (vo + k) * 3;
          pos[o] = lx * c + lz * s + x; pos[o + 1] = ly + y; pos[o + 2] = -lx * s + lz * c + z;
          const nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2];
          nor[o] = nx * c + nz * s; nor[o + 1] = ny; nor[o + 2] = -nx * s + nz * c;
          uv[(vo + k) * 2] = U[k * 2]; uv[(vo + k) * 2 + 1] = U[k * 2 + 1];
          const t = (vo + k) * 4;
          tin[t] = tint[0]; tin[t + 1] = tint[1]; tin[t + 2] = tint[2]; tin[t + 3] = tint[3];
        }
        for (let k = 0; k < I.length; k++) idx[io + k] = I[k] + vo;
        vo += n; io += I.length;
      } else {
        const [x0, x1, y0, y1, z0, z1] = p.box;
        for (const f of BOX_FACES) {
          const nx = f.n[0] * c + f.n[2] * s, nz = -f.n[0] * s + f.n[2] * c;
          const base = vo;
          for (const v of f.v) {
            const lx = v[0] ? x1 : x0, ly = v[1] ? y1 : y0, lz = v[2] ? z1 : z0;
            const o = vo * 3;
            pos[o] = lx * c + lz * s + x; pos[o + 1] = ly + y; pos[o + 2] = -lx * s + lz * c + z;
            nor[o] = nx; nor[o + 1] = f.n[1]; nor[o + 2] = nz;
            // plaster-like tiling: 3 m per repeat
            uv[vo * 2] = (Math.abs(f.n[0]) ? lz : lx) / 3; uv[vo * 2 + 1] = (Math.abs(f.n[1]) ? lz : ly) / 3;
            const t = vo * 4;
            tin[t] = tint[0]; tin[t + 1] = tint[1]; tin[t + 2] = tint[2]; tin[t + 3] = tint[3];
            vo++;
          }
          idx[io++] = base; idx[io++] = base + 1; idx[io++] = base + 2; idx[io++] = base; idx[io++] = base + 2; idx[io++] = base + 3;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('tint', new THREE.BufferAttribute(tin, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, typeof matName === 'string' ? kit.materials.get(matName) : matName);
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  // roof
  {
    const y = b.roofY, t = M_TILE;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, y, 0, b.W, y, 0, b.W, y, -b.D, 0, y, -b.D], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, b.W / t, 0, b.W / t, -b.D / t, 0, -b.D / t], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, M_ROOF);
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  for (const m of meshes) {
    m.matrixAutoUpdate = false;
    m.matrix.copy(b.matrix);
    m.matrixWorldNeedsUpdate = true;
    group.add(m);
  }
  return meshes;
}
let M_ROOF = null, M_TILE = 20;

// ---- system ---------------------------------------------------------------
export async function createBuildings({ renderer, scene, city, quality, M, routes = [] }) {
  M_ROOF = M.roof;
  M_TILE = M.roof.tile;
  const kit = await loadKit(KIT, { lods: [[0.22, 0.01], [0.07, 0.05]] });
  const cells = makeCells(kit);
  const plasterMat = kit.materials.get(KIT + '_plaster');
  const avg = meanColor(plasterMat.map);
  const lum = 0.2126 * avg[0] + 0.7152 * avg[1] + 0.0722 * avg[2];
  const glass = kit.materials.get(KIT + '_glass');
  if (glass) { glass.color.setRGB(0.07, 0.09, 0.11); glass.metalness = 0.55; glass.roughness = 0.12; glass.map = null; }
  // single-sided: the solid core behind the facade must be what shows through the hairline gaps between modules
  for (const m of kit.materials.values()) m.side = THREE.FrontSide;
  if (glass) glass.side = THREE.DoubleSide; // the glass panes are wound inward in the source asset
  const atlas = bakeAtlas(renderer, kit, cells, avg);
  for (const m of kit.materials.values()) addTint(m);
  const farMat = addTint(new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
  farMat.name = 'facade-impostor';
  const shadowMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

  const R = rng(20240607);
  const buildings = plan(city, R, routes);
  const tile = bakeTile(renderer, kit, cells.get('u1:winL'), avg);
  const boxMat = addTint(new THREE.MeshStandardMaterial({ map: tile.texture, roughness: 0.92, metalness: 0 }));
  boxMat.name = 'facade-box';
  const shopAtlas = makeShopAtlas();
  const shopSigns = new Quads(), shopAwnings = [];
  const accessPaths = new Geo();
  let accessCount = 0;
  const farGroup = new THREE.Group();
  farGroup.name = 'buildings-far';
  const midGroup = new THREE.Group();
  midGroup.name = 'buildings-mid';
  const nearGroup = new THREE.Group();
  nearGroup.name = 'buildings-near';
  scene.add(farGroup, midGroup, nearGroup);

  // world placement: far boxes per far chunk, module impostors built lazily per mid chunk
  const farChunks = new Map(), midChunks = new Map();
  const ex3 = new THREE.Vector3(), uz3 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const b of buildings) {
    compose(b, R);
    ex3.set(b.ex[0], 0, b.ex[1]);
    uz3.set(b.uz[0], 0, b.uz[1]);
    b.o = [b.C[0] - (b.W / 2) * b.ex[0] + (b.D / 2) * b.uz[0], b.C[1] - (b.W / 2) * b.ex[1] + (b.D / 2) * b.uz[1]];
    b.matrix = new THREE.Matrix4().makeBasis(ex3, up, uz3).setPosition(b.o[0], Y_GROUND, b.o[1]);
    b.tintAttr = b.desat > 0 ? [b.tint[0] / lum, b.tint[1] / lum, b.tint[2] / lum, 1] : [1, 1, 1, 0];
    if (b.access) {
      const L = offsetPolyline(b.access, -0.9), R = offsetPolyline(b.access, 0.9);
      accessPaths.strip(L, R, Y_WALK + 0.012, (x, z) => [x / M.pavement.tile, z / M.pavement.tile]);
      accessCount++;
    }
    const hw = Math.abs(b.ex[0]) * b.W / 2 + Math.abs(b.uz[0]) * b.D / 2, hd = Math.abs(b.ex[1]) * b.W / 2 + Math.abs(b.uz[1]) * b.D / 2;
    b.minx = b.C[0] - hw; b.maxx = b.C[0] + hw; b.minz = b.C[1] - hd; b.maxz = b.C[1] + hd;
    b.fr = frames(b);
    // Give actual street-facing mixed-use bays a readable shop fascia and a restrained canopy.
    if (b.zone === 'center' || b.zone === 'mid') {
      for (let i = 0; i < b.front[0].length; i++) {
        if (b.front[0][i] !== 'g:shop') continue;
        const seed = (Math.imul(Math.round(b.C[0]), 73856093) ^ Math.imul(Math.round(b.C[1]), 19349663) ^ Math.imul(i + 1, 83492791)) >>> 0;
        const si = seed % shopAtlas.rects.length, rect = shopAtlas.rects[si];
        const [u0, v0, u1, v1] = rect;
        const P = (x, y, z) => [b.o[0] + x * b.ex[0] + z * b.uz[0], y, b.o[1] + x * b.ex[1] + z * b.uz[1]];
        const z = 0.075, x0 = 3 * i + 0.28, x1 = 3 * i + 2.72, y0 = Y_GROUND + 2.82, y1 = Y_GROUND + 3.18;
        shopSigns.quad([P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)], [b.uz[0], b.uz[1]], null, [1, 1, 1, 0], [u0, v0, u1, v0, u1, v1, u0, v1]);
        shopAwnings.push({ b, i, seed });
      }
    }
    b.lod = -1;
    b.near = null;
    const fk = Math.floor(b.C[0] / CHUNK_FAR) * 8192 + Math.floor(b.C[1] / CHUNK_FAR);
    if (!farChunks.has(fk)) farChunks.set(fk, { boxes: new Quads(), roofs: new Quads(), shadows: new Quads(), mid: [], meshes: [] });
    const fc = farChunks.get(fk);
    const mk = Math.floor(b.C[0] / CHUNK_MID) * 8192 + Math.floor(b.C[1] / CHUNK_MID);
    if (!midChunks.has(mk)) midChunks.set(mk, { key: mk, list: [], x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, mid: null, far: fc, d: 0 });
    const mc = midChunks.get(mk);
    fc.mid.push(mc);
    mc.list.push(b);
    mc.x0 = Math.min(mc.x0, b.minx); mc.x1 = Math.max(mc.x1, b.maxx); mc.z0 = Math.min(mc.z0, b.minz); mc.z1 = Math.max(mc.z1, b.maxz);
    emitBox(b, b.fr, fc.boxes, fc.roofs, fc.shadows, M.roof.tile);
  }
  if (accessCount) {
    const walkways = new THREE.Mesh(accessPaths.build(), M.pavement);
    walkways.name = 'residential-courtyard-walkways';
    walkways.receiveShadow = true;
    walkways.matrixAutoUpdate = false;
    scene.add(walkways);
  }
  const signGeo = shopSigns.build();
  if (signGeo) {
    const signMat = new THREE.MeshStandardMaterial({ map: shopAtlas.texture, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide });
    const signs = new THREE.Mesh(signGeo, signMat);
    signs.name = 'street-facing-shop-signs'; signs.receiveShadow = true; scene.add(signs);
  }
  if (shopAwnings.length) {
    const awningMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.01 });
    const awnings = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.13, 0.78), awningMat, shopAwnings.length);
    const palette = [0x925241, 0x516b5d, 0xa4814e, 0x526575];
    const matrix = new THREE.Matrix4(), quat = new THREE.Quaternion(), pos = new THREE.Vector3(), scale = new THREE.Vector3(1, 1, 1);
    const ex = new THREE.Vector3(), upAxis = new THREE.Vector3(0, 1, 0), front = new THREE.Vector3();
    shopAwnings.forEach(({ b, i, seed }, k) => {
      ex.set(b.ex[0], 0, b.ex[1]); front.set(b.uz[0], 0, b.uz[1]);
      const basis = new THREE.Matrix4().makeBasis(ex, upAxis, front);
      quat.setFromRotationMatrix(basis);
      const x = 3 * i + 1.5, z = 0.38;
      pos.set(b.o[0] + x * b.ex[0] + z * b.uz[0], Y_GROUND + 2.69, b.o[1] + x * b.ex[1] + z * b.uz[1]);
      awnings.setMatrixAt(k, matrix.compose(pos, quat, scale));
      awnings.setColorAt(k, new THREE.Color(palette[seed % palette.length]));
    });
    awnings.instanceMatrix.needsUpdate = true; awnings.instanceColor.needsUpdate = true;
    awnings.name = 'mixed-use-shop-awnings'; awnings.castShadow = !!quality.shadows; awnings.receiveShadow = true;
    awnings.computeBoundingSphere(); scene.add(awnings);
  }
  let farTris = 0;
  for (const fc of farChunks.values()) {
    const w = fc.boxes.build(), r = fc.roofs.build(), s = fc.shadows.build();
    if (w) { const m = new THREE.Mesh(w, boxMat); m.receiveShadow = true; m.matrixAutoUpdate = false; farGroup.add(m); farTris += w.index.count / 3; fc.meshes.push(m); }
    if (r) { const m = new THREE.Mesh(r, M.roof); m.receiveShadow = true; m.matrixAutoUpdate = false; farGroup.add(m); farTris += r.index.count / 3; fc.meshes.push(m); }
    if (s && quality.shadows) { const m = new THREE.Mesh(s, shadowMat); m.castShadow = true; m.matrixAutoUpdate = false; m.frustumCulled = false; farGroup.add(m); }
  }

  const levels = quality.buildingLods, R_MID = quality.midRadius;
  const nq = [], mq = [];
  const want = (d) => { for (const [r, l] of levels) if (d < r) return l; return -1; };
  const disposeNear = (b) => {
    if (!b.near) return;
    for (const m of b.near) { nearGroup.remove(m); m.geometry.dispose(); }
    b.near = null;
  };
  const syncFar = (fc) => { const v = fc.mid.every((m) => !m.mid); for (const m of fc.meshes) m.visible = v; };
  const buildMid = (mc) => {
    const walls = new Quads(), roofs = new Quads();
    for (const b of mc.list) emitFar(b, b.fr, cells, walls, roofs, M.roof.tile);
    const meshes = [];
    const w = walls.build(), r = roofs.build();
    if (w) { const m = new THREE.Mesh(w, farMat); m.receiveShadow = true; m.matrixAutoUpdate = false; midGroup.add(m); meshes.push(m); }
    if (r) { const m = new THREE.Mesh(r, M.roof); m.receiveShadow = true; m.matrixAutoUpdate = false; midGroup.add(m); meshes.push(m); }
    mc.mid = meshes;
    syncFar(mc.far);
  };
  const disposeMid = (mc) => {
    for (const m of mc.mid) { midGroup.remove(m); m.geometry.dispose(); }
    mc.mid = null;
    syncFar(mc.far);
  };
  const stats = { buildings: buildings.length, accessWalkways: accessCount, farTris, nearTris: 0, nearBuildings: 0, built: 0, midChunks: 0, midTris: 0 };

  function update(cam, budgetMs = 5) {
    const t0 = performance.now();
    nq.length = 0;
    mq.length = 0;
    for (const mc of midChunks.values()) {
      const dx = Math.max(mc.x0 - cam.x, 0, cam.x - mc.x1), dz = Math.max(mc.z0 - cam.z, 0, cam.z - mc.z1);
      const d = Math.hypot(dx, dz);
      mc.d = d;
      const on = d < (mc.mid ? R_MID * 1.08 : R_MID);
      if (on && !mc.mid) mq.push(mc);
      else if (!on && mc.mid) disposeMid(mc);
    }
    for (const b of buildings) {
      const dx = Math.max(b.minx - cam.x, 0, cam.x - b.maxx), dz = Math.max(b.minz - cam.z, 0, cam.z - b.maxz);
      const d = Math.hypot(dx, dz);
      b.dist = d;
      const w = want(b.lod >= 0 ? d / 1.06 : d);
      if (w !== b.lod) {
        if (w >= 0) nq.push(b);
        else if (b.lod >= 0) { disposeNear(b); b.lod = -1; }
      }
    }
    nq.sort((p, q) => p.dist - q.dist);
    mq.sort((p, q) => p.d - q.d);
    while (nq.length && performance.now() - t0 < budgetMs) {
      const b = nq.shift();
      const w = want(b.dist);
      if (w < 0) continue;
      if (b.near) disposeNear(b);
      const meshes = buildNear(b, w, kit, cells, nearGroup);
      let tris = 0;
      for (const m of meshes) tris += m.geometry.index.count / 3;
      stats.nearTris += tris;
      stats.nearBuildings++;
      stats.built++;
      b.near = meshes;
      b.lod = w;
    }
    while (mq.length && performance.now() - t0 < budgetMs) {
      const mc = mq.shift();
      if (mc.mid || mc.d >= R_MID) continue;
      buildMid(mc);
      stats.midChunks++;
      for (const m of mc.mid) stats.midTris += m.geometry.index.count / 3;
    }
  }

  return { buildings, kit, cells, atlas, update, stats, farGroup, midGroup, nearGroup };
}
