// Dev tool: shows a modular kit as authored, a chosen set of parts close up, or an assembled facade.
//   ?mode=kit | parts=... | mode=facade&mods=7&floors=4&lod=0
import * as THREE from 'three';
import { loadGLTF } from '../app/assets.js';
import { loadKit } from '../world/kit.js';
import { facadePlacements, facadeHeight, PLINTH_H, MODULE_W } from '../world/facade.js';

const q = new URLSearchParams(location.search);
const kitId = q.get('kit') || 'modular_urban_apartments_facade';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9aa4b0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(30, 60, 80);
scene.add(sun);

const stats = [];
let box;
if (q.get('mode') === 'facade') {
  const kit = await loadKit(kitId, { lods: (q.get('lods') || '0.22:0.01,0.07:0.05').split(',').map((s) => { const [ratio, error, flags] = s.split(':'); return [+ratio, +error, flags ? flags.split('+') : []]; }) });
  for (const p of kit.parts.values()) stats.push({ name: p.name, tris: p.tris, lods: p.lods.map((g) => g.index.count / 3), mat: p.material, uv: p.uvRect });
  const lod = parseInt(q.get('lod') || '0', 10);
  const mods = parseInt(q.get('mods') || '7', 10);
  const nf = parseInt(q.get('floors') || '4', 10);
  const pattern = (q.get('pattern') || 'winL,winS,winD,plain,winS,winO,winL').split(',');
  const ground = (q.get('ground') || 'doorL,shop,winL,winS,shop,winL,doorS').split(',');
  const floors = [ground, ...Array.from({ length: nf - 1 }, () => pattern)];
  const pl = facadePlacements(kit, floors, mods);
  const geoOf = (p) => (lod === 0 ? p.geo : p.lods[Math.min(lod, p.lods.length) - 1]);
  const group = new THREE.Group();
  let tris = 0;
  for (const it of pl) {
    const g = geoOf(it.part);
    const m = new THREE.Mesh(g, kit.materials.get(it.part.material));
    m.position.set(it.x, it.y, it.z);
    m.name = it.part.name;
    group.add(m);
    tris += g.index.count / 3;
  }
  group.position.y = PLINTH_H;
  scene.add(group);
  // sidewalk + porch blocks under doors
  const W = mods * MODULE_W, H = facadeHeight(floors) + PLINTH_H;
  const walk = new THREE.Mesh(new THREE.BoxGeometry(W + 6, 0.15, 4), new THREE.MeshStandardMaterial({ color: 0x8a8a88, roughness: 0.9 }));
  walk.position.set(W / 2, 0.075, 2);
  scene.add(walk);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, 12), new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.9 }));
  roof.position.set(W / 2, H - 0.35, -6);
  scene.add(roof);
  stats.push({ name: 'FACADE', tris, modules: pl.length, perModule: tris / (mods * nf) });
  box = new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(W + 1, H, 3));
} else {
  const gltf = await loadGLTF(`models/${kitId}/${kitId}.gltf`);
  scene.add(gltf.scene);
  const parts = q.get('parts');
  if (parts) {
    const keep = parts.split(',');
    const dead = [];
    gltf.scene.traverse((o) => { if (o.isMesh && !keep.some((k) => o.name === k || o.name.startsWith(k))) dead.push(o); });
    for (const o of dead) o.parent.remove(o);
  }
  box = new THREE.Box3().setFromObject(gltf.scene);
  const rows = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const b = new THREE.Box3().setFromObject(o);
    const g = o.geometry;
    rows.push({ name: o.name, min: b.min.toArray().map((v) => +v.toFixed(2)), max: b.max.toArray().map((v) => +v.toFixed(2)), tris: (g.index ? g.index.count : g.attributes.position.count) / 3, mat: o.material.name });
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));
  window.__rows = rows;
}
const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
const az = parseFloat(q.get('az') || '0'), el = parseFloat(q.get('el') || '0');
const zoom = parseFloat(q.get('zoom') || '1');
const span = Math.max(s.x, s.y * innerWidth / innerHeight) * 0.52 / zoom;
cam.left = -span; cam.right = span; cam.top = span * innerHeight / innerWidth; cam.bottom = -span * innerHeight / innerWidth;
cam.updateProjectionMatrix();
const d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
cam.position.copy(c).addScaledVector(d, 500);
cam.lookAt(c);
renderer.render(scene, cam);
window.__stats = stats;
window.__three = { scene, cam, renderer, THREE };
window.__ready = true;
