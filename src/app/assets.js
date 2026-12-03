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

// ?notex=1 — не декодировать текстуры (диагностика в headless-браузере и очень слабые устройства):
// картинка теряет детали, но сцена собирается в разы дешевле по памяти.
const NOTEX = typeof location !== 'undefined' && new URLSearchParams(location.search).get('notex') === '1';
function blankTexture(srgb) {
  const c = document.createElement('canvas');
  c.width = c.height = 2;
  const g = c.getContext('2d');
  g.fillStyle = srgb ? '#b9b6ae' : '#8080ff';
  g.fillRect(0, 0, 2, 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.userData.blank = true;
  return t;
}

// Полутоновой купол вместо HDRI: код неба читает пиксели HDR (обрезка солнца), поэтому заглушка
// должна быть DataTexture в half-float, а не canvas.
export function blankHDR(size = 256) {
  const data = new Uint16Array(size * size * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < size; y++) {
    const v = 0.55 + 0.45 * (y / size); // светлее к «небу», темнее к «земле»
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = half(0.55 * v + 0.25);
      data[i + 1] = half(0.62 * v + 0.27);
      data[i + 2] = half(0.72 * v + 0.3);
      data[i + 3] = half(1);
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  t.userData.blank = true;
  return t;
}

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
  if (NOTEX) return Promise.resolve(blankTexture(srgb));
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
  if (NOTEX) return track(Promise.resolve(blankHDR()));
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
