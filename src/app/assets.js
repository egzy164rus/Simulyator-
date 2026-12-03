// Asset loading: PBR texture sets, HDRI, glTF models. Everything is served from /assets (Vite `public`).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

const BASE = (import.meta.env?.BASE_URL || '/') + 'assets/';

// real-world size of one texture tile, metres
export const TILE = {
  asphalt_02: 3.0, asphalt_04: 4.04, concrete_pavement_02: 1.8, pavement_03: 2.0,
  leafy_grass: 2.0, forrest_ground_01: 2.0, concrete_wall_008: 2.71, painted_plaster_wall: 2.0,
  plastered_wall_04: 3.2, yellow_plaster: 2.0, grey_plaster_02: 1.0, beige_wall_001: 3.0,
  red_brick_03: 1.0, brick_wall_001: 3.0, factory_brick: 1.5, concrete_panels: 8.0,
  painted_concrete: 2.0, blue_plaster_wall: 2.0, factory_wall: 3.0, roof_tiles_14: 1.5,
  roof_slates_02: 3.0, corrugated_iron: 1.12, box_profile_metal_sheet: 2.0, bitumen: 20.0,
  green_metal_rust: 1.0,
};

const texLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
const hdrLoader = new HDRLoader();
let maxAniso = 8;
export function setMaxAnisotropy(v) { maxAniso = Math.max(1, Math.min(16, v)); }

// progress accounting for the loading screen
const progress = { total: 0, done: 0, onChange: null };
function track(promise) {
  progress.total++;
  if (progress.onChange) progress.onChange(progress);
  return promise.then((v) => { progress.done++; if (progress.onChange) progress.onChange(progress); return v; });
}
export { progress };

function loadTexture(url, srgb) {
  return new Promise((resolve, reject) => {
    texLoader.load(url, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      resolve(t);
    }, undefined, () => reject(new Error('Не удалось загрузить текстуру ' + url)));
  });
}

// maps: 'd' diffuse, 'n' normal (OpenGL), 'a' AO/roughness/metalness
export function loadPBR(id, res = '1k', maps = 'dna') {
  const diff = id === 'brick_wall_001' ? 'diffuse' : 'diff';
  const base = `${BASE}textures/${id}/${id}`;
  const out = { id, tile: TILE[id] || 2 };
  const jobs = [];
  if (maps.includes('d')) jobs.push(loadTexture(`${base}_${diff}_${res}.jpg`, true).then((t) => { out.map = t; }));
  if (maps.includes('n')) jobs.push(loadTexture(`${base}_nor_gl_${res}.jpg`, false).then((t) => { out.normalMap = t; }));
  if (maps.includes('a')) jobs.push(loadTexture(`${base}_arm_${res}.jpg`, false).then((t) => { out.armMap = t; }));
  return track(Promise.all(jobs).then(() => out));
}

export function loadHDR(id) {
  return track(new Promise((resolve, reject) => {
    hdrLoader.load(`${BASE}hdri/${id}.hdr`, (t) => { t.mapping = THREE.EquirectangularReflectionMapping; resolve(t); }, undefined, () => reject(new Error('HDRI ' + id)));
  }));
}

export function loadTextureFile(path, { srgb = true, repeat = false } = {}) {
  return track(loadTexture(BASE + path, srgb).then((t) => { if (!repeat) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; }));
}

export function loadGLTF(path) {
  return track(new Promise((resolve, reject) => {
    gltfLoader.load(BASE + path, (g) => resolve(g), undefined, (e) => reject(new Error('Модель ' + path + ': ' + (e && e.message))));
  }));
}

// standard PBR material from a texture set
export function pbrMaterial(set, opts = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: set.map || null,
    normalMap: set.normalMap || null,
    roughness: 1, metalness: 0,
    ...opts,
  });
  if (set.armMap) {
    m.roughnessMap = set.armMap;
    m.metalnessMap = set.armMap;
    m.aoMap = set.armMap;
    m.metalness = opts.metalness ?? 1;
  }
  return m;
}
