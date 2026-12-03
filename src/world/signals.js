// Vehicle and pedestrian signal heads for the signalized junctions.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, cumulative, pointAt } from '../core/math2d.js';
import { CROSS_T0, CROSS_T1, Y_WALK } from './roads.js';

const LENS_Y = [3.54, 3.2, 2.86]; // red, yellow, green (centre heights above the sidewalk)
const ON = [[1.0, 0.1, 0.06], [1.0, 0.7, 0.08], [0.12, 1.0, 0.42]];
const OFF = [[0.05, 0.008, 0.008], [0.045, 0.032, 0.006], [0.006, 0.04, 0.02]];
const PED_ON = { stop: [1, 0.055, 0.025], walk: [0.08, 1, 0.28] };
const PED_OFF = { stop: [0.045, 0.006, 0.004], walk: [0.004, 0.035, 0.009] };

function pedestrianIcon(walking) {
  const positions = [], indices = [];
  const polygon = (points) => {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (area < 0) points = points.slice().reverse();
    const base = positions.length / 3;
    for (const [x, y] of points) positions.push(x, y, 0);
    for (let i = 1; i < points.length - 1; i++) indices.push(base, base + i, base + i + 1);
  };
  const bar = (a, b, width) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * width / 2, ny = (dx / len) * width / 2;
    polygon([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]);
  };
  const circle = (cx, cy, r) => {
    const points = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      points.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    polygon(points);
  };

  if (walking) {
    circle(-0.018, 0.066, 0.031);
    bar([-0.012, 0.03], [0.026, -0.026], 0.034);
    bar([0.001, 0.012], [-0.071, -0.022], 0.023);
    bar([0.012, 0.01], [0.073, 0.05], 0.023);
    bar([0.018, -0.014], [-0.041, -0.092], 0.028);
    bar([0.018, -0.014], [0.078, -0.073], 0.028);
  } else {
    circle(0, 0.066, 0.031);
    bar([0, 0.027], [0, -0.052], 0.034);
    bar([0, 0.012], [-0.066, -0.007], 0.024);
    bar([0, 0.012], [0.066, -0.007], 0.024);
    bar([0, -0.045], [-0.047, -0.108], 0.028);
    bar([0, -0.045], [0.047, -0.108], 0.028);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function buildSignalHeads(city, signals) {
  const heads = [], pedHeads = [];
  for (const s of signals.nodes.values()) {
    const g = s.node.geom;
    g.legs.forEach((leg, i) => {
      // Vehicle heads: near side of the approach, plus a far-side head for straight-ahead traffic.
      heads.push({ p: V.add(V.add(s.node.p, V.mul(leg.d, leg.trim + 0.4)), V.mul(leg.r, -(leg.hw + 0.45))), face: leg.d, node: s.node, leg: i });
      const opp = g.legs.find((l) => l !== leg && V.dot(l.d, leg.d) < -0.87);
      if (opp) heads.push({ p: V.add(V.add(s.node.p, V.mul(opp.d, opp.trim + 0.4)), V.mul(opp.r, opp.hw + 0.45)), face: leg.d, node: s.node, leg: i });

      // Each marked crossing has two pedestrian displays, one facing each approach to the zebra.
      if (leg.edge.length < 10) return;
      const pathCum = cumulative(leg.edge.path);
      const fromA = leg.edge.a === s.node;
      const centreS = fromA ? (CROSS_T0 + CROSS_T1) / 2 : leg.edge.length - (CROSS_T0 + CROSS_T1) / 2;
      const crossing = pointAt(leg.edge.path, centreS, pathCum).p;
      for (const side of [-1, 1]) {
        pedHeads.push({
          p: V.add(crossing, V.mul(leg.r, side * (leg.hw + 0.48))),
          face: V.mul(leg.r, -side), node: s.node, leg: i,
        });
      }
    });
  }

  const group = new THREE.Group();
  group.name = 'signals';
  const postGeo = new THREE.CylinderGeometry(0.05, 0.065, 2.75, 10);
  postGeo.translate(0, 1.375, 0);
  const parts = [];
  const housing = new THREE.BoxGeometry(0.34, 1.06, 0.2);
  housing.translate(0, 3.2, 0);
  parts.push(housing);
  const back = new THREE.BoxGeometry(0.1, 0.16, 0.1);
  back.translate(0, 2.74, -0.02);
  parts.push(back);
  for (const y of LENS_Y) {
    const visor = new THREE.CylinderGeometry(0.128, 0.128, 0.26, 12, 1, true, Math.PI / 2 - 0.2, Math.PI + 0.4);
    visor.rotateX(Math.PI / 2);
    visor.translate(0, y, 0.23);
    parts.push(visor);
  }
  const headGeo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  const lensGeo = new THREE.CircleGeometry(0.1, 20);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x7b8286, roughness: 0.6, metalness: 0.5 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x121416, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide });
  const lensMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  const posts = new THREE.InstancedMesh(postGeo, postMat, heads.length);
  const housings = new THREE.InstancedMesh(headGeo, headMat, heads.length);
  const lenses = new THREE.InstancedMesh(lensGeo, lensMat, heads.length * 3);

  const pedPostGeo = new THREE.CylinderGeometry(0.043, 0.055, 2.24, 8);
  pedPostGeo.translate(0, 1.12, 0);
  const pedParts = [new THREE.BoxGeometry(0.36, 0.78, 0.2), new THREE.BoxGeometry(0.18, 0.07, 0.12)];
  pedParts[0].translate(0, 2.62, 0);
  pedParts[1].translate(0, 2.22, 0);
  const pedHousingGeo = mergeGeometries(pedParts.map((g) => g.toNonIndexed()), false);
  const pedPanelGeo = new THREE.PlaneGeometry(0.27, 0.29);
  const pedPanelMat = new THREE.MeshBasicMaterial({ color: 0x090b0a, toneMapped: false });
  const pedIconMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const pedPosts = new THREE.InstancedMesh(pedPostGeo, postMat, pedHeads.length);
  const pedHousings = new THREE.InstancedMesh(pedHousingGeo, headMat, pedHeads.length);
  const pedPanels = new THREE.InstancedMesh(pedPanelGeo, pedPanelMat, pedHeads.length * 2);
  const stopIcons = new THREE.InstancedMesh(pedestrianIcon(false), pedIconMat, pedHeads.length);
  const walkIcons = new THREE.InstancedMesh(pedestrianIcon(true), pedIconMat, pedHeads.length);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  heads.forEach((h, i) => {
    q.setFromAxisAngle(up, Math.atan2(h.face[0], h.face[1]));
    posts.setMatrixAt(i, m4.compose(pos.set(h.p[0], Y_WALK, h.p[1]), q, one));
    housings.setMatrixAt(i, m4.compose(pos.set(h.p[0], Y_WALK, h.p[1]), q, one));
    for (let k = 0; k < 3; k++) {
      lenses.setMatrixAt(i * 3 + k, m4.compose(pos.set(h.p[0] + h.face[0] * 0.102, Y_WALK + LENS_Y[k], h.p[1] + h.face[1] * 0.102), q, one));
      lenses.setColorAt(i * 3 + k, col.setRGB(...OFF[k]));
    }
    h.state = '';
  });
  pedHeads.forEach((h, i) => {
    q.setFromAxisAngle(up, Math.atan2(h.face[0], h.face[1]));
    pedPosts.setMatrixAt(i, m4.compose(pos.set(h.p[0], Y_WALK, h.p[1]), q, one));
    pedHousings.setMatrixAt(i, m4.compose(pos.set(h.p[0], Y_WALK, h.p[1]), q, one));
    for (let k = 0; k < 2; k++) {
      const y = k === 0 ? 2.79 : 2.4;
      pedPanels.setMatrixAt(i * 2 + k, m4.compose(pos.set(h.p[0] + h.face[0] * 0.106, Y_WALK + y, h.p[1] + h.face[1] * 0.106), q, one));
    }
    stopIcons.setMatrixAt(i, m4.compose(pos.set(h.p[0] + h.face[0] * 0.114, Y_WALK + 2.79, h.p[1] + h.face[1] * 0.114), q, one));
    walkIcons.setMatrixAt(i, m4.compose(pos.set(h.p[0] + h.face[0] * 0.114, Y_WALK + 2.4, h.p[1] + h.face[1] * 0.114), q, one));
    h.state = '';
  });

  for (const m of [posts, housings, lenses, pedPosts, pedHousings, pedPanels, stopIcons, walkIcons]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  posts.castShadow = true;
  housings.castShadow = true;
  pedPosts.castShadow = true;
  pedHousings.castShadow = true;

  return {
    group,
    stats: {
      heads: heads.length,
      vehicleHeads: heads.length,
      crossings: pedHeads.length / 2,
      pedestrianHeads: pedHeads.length,
    },
    update(time) {
      let vehicleDirty = false, pedStopDirty = false, pedWalkDirty = false;
      for (let i = 0; i < heads.length; i++) {
        const h = heads[i];
        const st = signals.state(h.node, h.leg, time);
        if (st === h.state) continue;
        h.state = st;
        vehicleDirty = true;
        const lit = st === 'g' ? 2 : st === 'y' ? 1 : 0;
        for (let k = 0; k < 3; k++) lenses.setColorAt(i * 3 + k, col.setRGB(...(k === lit ? ON[k] : OFF[k])));
      }
      if (vehicleDirty) lenses.instanceColor.needsUpdate = true;

      const flashOn = Math.floor(time * 2) % 2 === 0;
      for (let i = 0; i < pedHeads.length; i++) {
        const h = pedHeads[i];
        const st = signals.pedState(h.node, h.leg, time);
        const stateKey = st === 'c' ? `c${flashOn ? 1 : 0}` : st;
        if (stateKey === h.state) continue;
        h.state = stateKey;
        const stopOn = st === 'r' || (st === 'c' && flashOn);
        const walkOn = st === 'w';
        stopIcons.setColorAt(i, col.setRGB(...(stopOn ? PED_ON.stop : PED_OFF.stop)));
        walkIcons.setColorAt(i, col.setRGB(...(walkOn ? PED_ON.walk : PED_OFF.walk)));
        pedStopDirty = true;
        pedWalkDirty = true;
      }
      if (pedStopDirty) stopIcons.instanceColor.needsUpdate = true;
      if (pedWalkDirty) walkIcons.instanceColor.needsUpdate = true;
    },
  };
}
