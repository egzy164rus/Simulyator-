// Modular facade kits (Poly Haven "modular_urban_apartments_facade", "modular_factory_facade").
// A kit is a set of flat parts laid out on a grid in the glTF file. This module indexes the parts,
// moves each into a local frame (x = 0 at the left edge of the module cell, y as authored, z = 0 on
// the facade plane), and produces simplified levels of detail with meshoptimizer.
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { loadGLTF } from '../app/assets.js';

const CELL_X = [1, 5, 8, 12, 16, 20, 24];
const FAMILY = /^(wall|window|door|cornice|crown|dado|base)_/;

function familyOf(name) {
  const m = FAMILY.exec(name);
  return m ? m[1] : 'object';
}

// x origin of the module cell a part belongs to
function cellOriginX(name, box) {
  const fam = familyOf(name);
  if (/pier/.test(name)) return Math.round((box.min.x + box.max.x) / 2); // piers are centred on their axis
  if (box.min.x >= 0.9) {
    let best = CELL_X[0];
    for (const c of CELL_X) if (Math.abs(c - box.min.x) < Math.abs(best - box.min.x)) best = c;
    return best;
  }
  if (/angled_large/.test(name)) return -11;
  if (/angled_small/.test(name)) return -17;
  if (/corner_large/.test(name)) return -7;
  if (/corner_small/.test(name)) return -14;
  return -3;
}

function compact(geo) {
  const idx = geo.index.array;
  const map = new Int32Array(geo.attributes.position.count).fill(-1);
  let n = 0;
  for (let i = 0; i < idx.length; i++) if (map[idx[i]] < 0) map[idx[i]] = n++;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = geo.attributes[name];
    if (!a) continue;
    const arr = new Float32Array(n * a.itemSize);
    for (let i = 0; i < map.length; i++) if (map[i] >= 0) for (let k = 0; k < a.itemSize; k++) arr[map[i] * a.itemSize + k] = a.array[i * a.itemSize + k];
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  const ind = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) ind[i] = map[idx[i]];
  out.setIndex(new THREE.BufferAttribute(ind, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// ratio: fraction of triangles to keep; error: allowed deviation relative to the part size
export function simplifyGeometry(geo, ratio, error, flags = []) {
  const pos = geo.attributes.position, uv = geo.attributes.uv, nor = geo.attributes.normal;
  let index;
  if (geo.index) index = new Uint32Array(geo.index.array);
  else { index = new Uint32Array(pos.count); for (let i = 0; i < pos.count; i++) index[i] = i; }
  const n = pos.count;
  const attrs = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) {
    if (uv) { attrs[i * 5] = uv.array[i * 2]; attrs[i * 5 + 1] = uv.array[i * 2 + 1]; }
    if (nor) { attrs[i * 5 + 2] = nor.array[i * 3]; attrs[i * 5 + 3] = nor.array[i * 3 + 1]; attrs[i * 5 + 4] = nor.array[i * 3 + 2]; }
  }
  const target = Math.max(3, Math.floor((index.length * ratio) / 3) * 3);
  const [res] = MeshoptSimplifier.simplifyWithAttributes(index, pos.array, 3, attrs, 5, [1, 1, 0.4, 0.4, 0.4], null, target, error, flags);
  const g = geo.clone();
  g.setIndex(new THREE.BufferAttribute(res, 1));
  return compact(g);
}

export class Part {
  constructor(name, material) {
    this.name = name;
    this.family = familyOf(name);
    this.material = material;
    this.geo = null; // full detail
    this.lods = []; // simplified copies
    this.box = new THREE.Box3();
    this.cellX = 0; // x origin of the module cell
    this.z = 0; // facade plane of the row the part is displayed in
    this.uvRect = null; // uv bounds of the front face (for flat impostor quads)
  }
  get tris() { return this.geo.index.count / 3; }
}

export class Kit {
  constructor(id) {
    this.id = id;
    this.parts = new Map();
    this.materials = new Map();
  }

  get(name) {
    const p = this.parts.get(name);
    if (!p) throw new Error(`Набор ${this.id}: нет детали ${name}`);
    return p;
  }

  has(name) { return this.parts.has(name); }

  // parts that sit in the same cell as a wall module (its window, door, glass ...)
  childrenOf(wallName) {
    const w = this.get(wallName);
    const out = [];
    const c = new THREE.Vector3();
    for (const p of this.parts.values()) {
      if (p === w || p.family !== 'object') continue;
      p.src.getCenter(c);
      if (c.x < w.src.min.x - 0.05 || c.x > w.src.max.x + 0.05) continue;
      if (Math.abs(p.z - w.z) > 0.6) continue;
      if (c.y < w.src.min.y - 0.1 || c.y > w.src.max.y + 0.1) continue;
      out.push(p);
    }
    return out;
  }
}

export async function loadKit(id, { lods = [[0.22, 0.01], [0.07, 0.05]] } = {}) {
  await MeshoptSimplifier.ready;
  const gltf = await loadGLTF(`models/${id}/${id}.gltf`);
  gltf.scene.updateMatrixWorld(true);
  const kit = new Kit(id);
  const meshes = [];
  gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const m of meshes) {
    const mat = m.material;
    if (!kit.materials.has(mat.name)) {
      // glTF: the ARM texture is bound as metallicRoughness; its red channel holds ambient occlusion
      if (mat.roughnessMap && !mat.aoMap) mat.aoMap = mat.roughnessMap;
      if (mat.transparent) { mat.transparent = false; mat.depthWrite = true; } // windows: opaque reflective glass
      mat.envMapIntensity = 1;
      kit.materials.set(mat.name, mat);
    }
    const geo = m.geometry.clone();
    geo.applyMatrix4(m.matrixWorld);
    geo.computeBoundingBox();
    const part = new Part(m.name, mat.name);
    // move into the module frame: x = 0 at the left edge of the cell, z = 0 on the row's facade plane
    part.cellX = cellOriginX(m.name, geo.boundingBox);
    part.z = geo.boundingBox.min.z > -0.6 ? 0 : Math.round(geo.boundingBox.min.z);
    part.src = geo.boundingBox.clone(); // where the part sits in the kit file (used to group cells)
    geo.translate(-part.cellX, 0, -part.z);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    part.geo = geo;
    part.box.copy(geo.boundingBox);
    // front-face uv bounds
    {
      const p = geo.attributes.position, uv = geo.attributes.uv, nor = geo.attributes.normal, idx = geo.index;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let i = 0; i < idx.count; i++) {
        const k = idx.getX(i);
        if (nor.getZ(k) > 0.9) { u0 = Math.min(u0, uv.getX(k)); u1 = Math.max(u1, uv.getX(k)); v0 = Math.min(v0, uv.getY(k)); v1 = Math.max(v1, uv.getY(k)); }
      }
      if (u1 > u0) part.uvRect = { u0, u1, v0, v1 };
    }
    kit.parts.set(part.name, part);
  }
  if (lods.length) {
    for (const part of kit.parts.values()) {
      part.lods = lods.map(([ratio, error, flags]) => simplifyGeometry(part.geo, ratio, error, flags || []));
    }
  }
  return kit;
}
