// Civic squares and park paths: hard surfaces stay clear of the signalized carriageways.
import * as THREE from 'three';
import { ZONES } from '../city/citydata.js';
import { Geo } from './geo.js';
import { Y_WALK } from './roads.js';

export const CENTRAL_PLANTERS = [
  [-44, -50], [-66, -32], [44, -50], [66, -32],
  [-44, 50], [-66, 32], [44, 50], [66, 32],
];
export const PLAZA_TREE_Y = Y_WALK + 0.362;

function rectangle(g, x0, z0, x1, z1, y, tile) {
  g.polygon([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y, tile);
}

function squareQuadrant(sx, sz, clip, radius) {
  const angle = Math.asin(clip / radius), n = 12;
  const far = Math.sqrt(radius * radius - clip * clip);
  const pts = [[clip, clip], [far, clip]];
  for (let k = 1; k <= n; k++) {
    const a = angle + ((Math.PI / 2 - 2 * angle) * k) / n;
    pts.push([radius * Math.cos(a), radius * Math.sin(a)]);
  }
  return pts.map(([x, z]) => [sx * x, sz * z]);
}

function addBench(wood, steel, x, z, angle) {
  const offset = (u, v) => [x + u * Math.cos(angle) - v * Math.sin(angle), z + u * Math.sin(angle) + v * Math.cos(angle)];
  wood.box(x, z, 1.05, 0.22, angle, 0.58, 0.72, 1, { bottom: false });
  const back = offset(0, 0.18);
  wood.box(back[0], back[1], 1.05, 0.045, angle, 0.7, 1.03, 1, { bottom: false });
  for (const u of [-0.78, 0.78]) {
    const leg = offset(u, 0);
    steel.box(leg[0], leg[1], 0.055, 0.07, angle, 0.18, 0.59, 1, { bottom: false });
    const brace = offset(u, 0.14);
    steel.box(brace[0], brace[1], 0.055, 0.04, angle, 0.36, 0.56, 1, { bottom: false });
    const arm = offset(u, 0.02);
    steel.box(arm[0], arm[1], 0.05, 0.18, angle, 0.78, 0.85, 1, { bottom: false });
    steel.box(leg[0], leg[1], 0.035, 0.035, angle, 0.66, 0.79, 1, { bottom: false });
  }
}

function addLitterBin(body, panel, x, z, y, tile) {
  body.box(x, z, 0.2, 0.18, 0, y + 0.02, y + 0.72, tile, { bottom: false });
  body.box(x, z, 0.22, 0.2, 0, y + 0.72, y + 0.8, tile, { bottom: false });
  panel.box(x, z + 0.18, 0.115, 0.018, 0, y + 0.24, y + 0.57, tile, { bottom: false });
  panel.box(x, z, 0.075, 0.045, 0, y + 0.65, y + 0.7, tile, { bottom: false });
}

function addPathLight(body, lens, x, z, y, tile) {
  body.box(x, z, 0.065, 0.065, 0, y, y + 0.62, tile, { bottom: false });
  body.box(x, z, 0.09, 0.09, 0, y + 0.61, y + 0.69, tile, { bottom: false });
  lens.box(x, z, 0.067, 0.067, 0, y + 0.43, y + 0.54, tile, { bottom: false });
}

export function buildPublicSpaces(M) {
  const group = new THREE.Group();
  group.name = 'public-spaces';
  const tile = M.pavement.tile;
  const paving = new Geo(), pathEdges = new Geo(), bed = new Geo(), planter = new Geo();
  const wood = new Geo(), steel = new Geo();
  const binBody = new Geo(), binPanels = new Geo(), pathLightBody = new Geo(), pathLightLens = new Geo();
  const y = Y_WALK + 0.012;
  const clip = 24, radius = 84;

  // Four clipped quarter-plazas frame the main crossroads while leaving the two road corridors open.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    paving.polygon(squareQuadrant(sx, sz, clip, radius), y, tile);
  }

  // Two neighbourhood parks receive a legible perimeter walk, cross-paths and a small civic pad.
  for (const r of ZONES.parks) {
    const inset = 22, x0 = r.x0 + inset, x1 = r.x1 - inset, z0 = r.z0 + inset, z1 = r.z1 - inset;
    const w = 2.4, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    rectangle(paving, x0, z0, x1, z0 + w, y, tile);
    rectangle(paving, x0, z1 - w, x1, z1, y, tile);
    rectangle(paving, x0, z0, x0 + w, z1, y, tile);
    rectangle(paving, x1 - w, z0, x1, z1, y, tile);
    rectangle(paving, mx - w / 2, z0 + w, mx + w / 2, z1 - w, y, tile);
    rectangle(paving, x0 + w, mz - w / 2, x1 - w, mz + w / 2, y, tile);
    rectangle(pathEdges, mx - 8, mz - 8, mx + 8, mz + 8, y + 0.006, tile);
    bed.polygon([[mx - 6, mz - 6], [mx + 6, mz - 6], [mx + 6, mz + 6], [mx - 6, mz + 6]], y + 0.012, M.grass.tile);
    addBench(wood, steel, mx - 20, mz, 0);
    addBench(wood, steel, mx + 20, mz, Math.PI);
    for (const dz of [-18, 18]) addLitterBin(binBody, binPanels, mx, mz + dz, y, tile);
    for (const [x, z] of [[mx, z0 + w / 2], [mx, z1 - w / 2], [x0 + w / 2, mz], [x1 - w / 2, mz]]) {
      addPathLight(pathLightBody, pathLightLens, x, z, y, tile);
    }
  }

  // Raised planted beds give plaza trees a clear, protected root zone.
  for (const [x, z] of CENTRAL_PLANTERS) {
    planter.box(x, z, 3.2, 3.2, 0, y, y + 0.34, tile, { top: false, bottom: false });
    bed.polygon([[x - 2.88, z - 2.88], [x + 2.88, z - 2.88], [x + 2.88, z + 2.88], [x - 2.88, z + 2.88]], y + 0.35, M.grass.tile);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    addBench(wood, steel, sx * 36, sz * 68, Math.atan2(sz, sx) + Math.PI / 2);
  }

  const surfaceMat = M.pavement.clone();
  surfaceMat.color.setHex(0xf0ede4);
  surfaceMat.roughness = 0.92;
  const accentMat = M.pavement.clone();
  accentMat.color.setHex(0x929b94);
  accentMat.roughness = 0.92;
  const planterMat = M.kerb;
  const bedMat = M.grass;
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x76583d, roughness: 0.86, metalness: 0.02 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x3d464a, roughness: 0.48, metalness: 0.68 });
  const binMat = new THREE.MeshStandardMaterial({ color: 0x424c4b, roughness: 0.74, metalness: 0.35 });
  const binPanelMat = new THREE.MeshStandardMaterial({ color: 0x47765d, roughness: 0.72, metalness: 0.18 });
  const pathLightMat = new THREE.MeshStandardMaterial({ color: 0xd9c589, emissive: 0x6b4d1c, emissiveIntensity: 0.38, roughness: 0.55, metalness: 0.18 });
  const add = (geo, mat, name) => {
    if (!geo.idx.length) return;
    const mesh = new THREE.Mesh(geo.build(), mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = ['plaza-benches', 'plaza-planters', 'park-bins', 'park-path-lights'].includes(name);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  add(paving, surfaceMat, 'plaza-and-park-paving');
  add(pathEdges, accentMat, 'plaza-and-park-pads');
  add(planter, planterMat, 'plaza-planters');
  add(bed, bedMat, 'plaza-and-park-green-beds');
  add(wood, woodMat, 'plaza-benches');
  add(steel, steelMat, 'plaza-bench-frames');
  add(binBody, binMat, 'park-bins');
  add(binPanels, binPanelMat, 'park-bin-panels');
  add(pathLightBody, steelMat, 'park-path-lights');
  add(pathLightLens, pathLightMat, 'park-path-light-lenses');
  return { group, stats: { plazaPatches: 4, parks: ZONES.parks.length, plantedBeds: CENTRAL_PLANTERS.length, benches: 4 + ZONES.parks.length * 2, litterBins: ZONES.parks.length * 2, pathLights: ZONES.parks.length * 4 } };
}
