// Overhead contact network: poles with bracket arms, contact wires and span ropes.
import * as THREE from 'three';
import { V, offsetPolyline } from '../core/math2d.js';
import { WIRE_Y, WIRE_GAUGE, POLE_H, ARM_Y } from '../city/wires.js';

const CHUNK = 800;

// Screen-space "fat" line segments: one instanced quad per segment, always a couple of pixels wide,
// so thin wires stay visible at any distance.
function fatLines(segments, pixelRatio) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const n = segments.length;
  const a = new Float32Array(n * 3), b = new Float32Array(n * 3), w = new Float32Array(n), c = new Float32Array(n * 3);
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  segments.forEach((s, i) => {
    a.set(s.a, i * 3); b.set(s.b, i * 3); w[i] = s.w; c.set(s.c, i * 3);
    box.expandByPoint(p.fromArray(s.a));
    box.expandByPoint(p.fromArray(s.b));
  });
  g.setAttribute('iStart', new THREE.InstancedBufferAttribute(a, 3));
  g.setAttribute('iEnd', new THREE.InstancedBufferAttribute(b, 3));
  g.setAttribute('iWidth', new THREE.InstancedBufferAttribute(w, 1));
  g.setAttribute('iColor', new THREE.InstancedBufferAttribute(c, 3));
  g.instanceCount = n;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  g.boundingBox = box;
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { resolution: { value: new THREE.Vector2(1, 1) }, pixelRatio: { value: pixelRatio } }]),
    vertexShader: /* glsl */`
      attribute vec3 iStart;
      attribute vec3 iEnd;
      attribute float iWidth;
      attribute vec3 iColor;
      uniform vec2 resolution;
      uniform float pixelRatio;
      varying vec3 vColor;
      #include <fog_pars_vertex>
      // move a to the near plane (z = -w) along the segment a -> b
      void trim(inout vec4 a, inout vec4 b) {
        float t = (-a.w - a.z) / ((b.w - a.w) + (b.z - a.z));
        a = mix(a, b, t);
      }
      void main() {
        vec4 mvStart = modelViewMatrix * vec4(iStart, 1.0);
        vec4 mvEnd = modelViewMatrix * vec4(iEnd, 1.0);
        vec4 mvPosition = mix(mvStart, mvEnd, position.x);
        vec4 cs = projectionMatrix * mvStart;
        vec4 ce = projectionMatrix * mvEnd;
        // keep the part of the segment that is in front of the near plane
        if (cs.w + cs.z < 0.0 && ce.w + ce.z >= 0.0) trim(cs, ce);
        else if (ce.w + ce.z < 0.0 && cs.w + cs.z >= 0.0) trim(ce, cs);
        vec2 dir = (ce.xy / ce.w - cs.xy / cs.w) * resolution;
        float len = length(dir);
        dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
        vec4 clip = position.x < 0.5 ? cs : ce;
        // thinner with distance: full width up close, never below a minimum
        float px = max(1.25, iWidth * pixelRatio * min(1.0, 26.0 / max(clip.w, 1.0)));
        clip.xy += vec2(-dir.y, dir.x) * position.y * (2.0 * px / resolution) * clip.w;
        gl_Position = clip;
        vColor = iColor;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = true;
  return mesh;
}

export function buildOverhead(wires, quality) {
  const group = new THREE.Group();
  group.name = 'overhead';
  const chunks = new Map();
  const chunkOf = (p) => {
    const k = Math.floor(p[0] / CHUNK) * 8192 + Math.floor(p[1] / CHUNK);
    if (!chunks.has(k)) chunks.set(k, { lines: [], poles: [], booms: [], ties: [], tips: [] });
    return chunks.get(k);
  };
  const COPPER = [0.16, 0.12, 0.09], ROPE = [0.24, 0.24, 0.25];
  let nSeg = 0;
  // contact wires: two per run, 0.6 m apart
  for (const r of wires.runs) {
    if (r.pts.length < 2) continue;
    const ch = chunkOf(r.pts[0]);
    for (const off of [-WIRE_GAUGE / 2, WIRE_GAUGE / 2]) {
      const P = offsetPolyline(r.pts, off);
      for (let i = 0; i < P.length - 1; i++) {
        ch.lines.push({ a: [P[i][0], WIRE_Y, P[i][1]], b: [P[i + 1][0], WIRE_Y, P[i + 1][1]], w: 2.0, c: COPPER });
        nSeg++;
      }
    }
  }
  // span ropes with droppers
  for (const r of wires.ropes) {
    const ch = chunkOf(r.a);
    const L = V.dist(r.a, r.b);
    const sag = Math.min(0.25, 0.012 * L);
    const at = (f) => [r.a[0] + (r.b[0] - r.a[0]) * f, ARM_Y - sag * 4 * f * (1 - f), r.a[1] + (r.b[1] - r.a[1]) * f];
    const n = Math.max(2, Math.round(L / 4));
    for (let i = 0; i < n; i++) ch.lines.push({ a: at(i / n), b: at((i + 1) / n), w: 1.1, c: ROPE });
    for (const d of r.droppers) {
      const f = L > 0 ? V.dist(r.a, d.a) / L : 0;
      const top = at(f);
      ch.lines.push({ a: top, b: [d.b[0], WIRE_Y, d.b[1]], w: 0.9, c: ROPE });
    }
    nSeg += n + r.droppers.length;
  }
  const lineMeshes = [];
  for (const ch of chunks.values()) {
    if (!ch.lines.length) continue;
    const m = fatLines(ch.lines, quality.pixelRatio);
    group.add(m);
    lineMeshes.push(m);
  }

  // poles and bracket arms
  const poleGeo = new THREE.CylinderGeometry(0.085, 0.125, POLE_H, 10, 1, false);
  poleGeo.translate(0, POLE_H / 2, 0);
  const boomGeo = new THREE.CylinderGeometry(0.045, 0.045, 1, 6, 1, false);
  boomGeo.rotateZ(Math.PI / 2);
  boomGeo.translate(0.5, 0, 0);
  const tieGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 5, 1, false);
  tieGeo.rotateZ(Math.PI / 2);
  tieGeo.translate(0.5, 0, 0);
  const tipGeo = new THREE.BoxGeometry(0.95, 0.05, 0.05);
  tipGeo.translate(0, 0, 0);
  const linkGeo = new THREE.BoxGeometry(0.04, ARM_Y - WIRE_Y - 0.12, 0.04);
  linkGeo.translate(0, (ARM_Y - WIRE_Y - 0.12) / 2 + 0.02, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x7d8480, roughness: 0.82, metalness: 0.1 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x4d5257, roughness: 0.6, metalness: 0.6 });
  const X = new THREE.Vector3(1, 0, 0), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), dir = new THREE.Vector3();
  for (const pole of wires.poles) {
    const ch = chunkOf(pole.p);
    ch.poles.push(pole.p);
    for (const arm of pole.arms) {
      const dx = arm.tip[0] - pole.p[0], dz = arm.tip[1] - pole.p[1];
      const L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      ch.booms.push({ p: pole.p, dx, dz, L });
      ch.ties.push({ p: pole.p, dx, dz, L });
      ch.tips.push({ p: arm.tip, dx, dz });
    }
  }
  let nPoles = 0;
  for (const ch of chunks.values()) {
    if (!ch.poles.length) continue;
    const pm = new THREE.InstancedMesh(poleGeo, poleMat, ch.poles.length);
    ch.poles.forEach((p, i) => pm.setMatrixAt(i, m4.makeTranslation(p[0], 0, p[1])));
    pm.castShadow = true;
    pm.receiveShadow = true;
    const bm = new THREE.InstancedMesh(boomGeo, steelMat, ch.booms.length);
    ch.booms.forEach((b, i) => {
      q.setFromUnitVectors(X, dir.set(b.dx / b.L, 0, b.dz / b.L));
      bm.setMatrixAt(i, m4.compose(pos.set(b.p[0], ARM_Y, b.p[1]), q, scl.set(b.L + 0.1, 1, 1)));
    });
    const tm = new THREE.InstancedMesh(tieGeo, steelMat, ch.ties.length);
    ch.ties.forEach((b, i) => {
      const y0 = POLE_H - 0.35, y1 = ARM_Y + 0.03;
      dir.set(b.dx, y1 - y0, b.dz);
      const len = dir.length();
      q.setFromUnitVectors(X, dir.normalize());
      tm.setMatrixAt(i, m4.compose(pos.set(b.p[0], y0, b.p[1]), q, scl.set(len, 1, 1)));
    });
    const km = new THREE.InstancedMesh(tipGeo, steelMat, ch.tips.length);
    const lm = new THREE.InstancedMesh(linkGeo, steelMat, ch.tips.length);
    ch.tips.forEach((b, i) => {
      const L = Math.hypot(b.dx, b.dz);
      q.setFromUnitVectors(X, dir.set(b.dx / L, 0, b.dz / L));
      km.setMatrixAt(i, m4.compose(pos.set(b.p[0], WIRE_Y + 0.14, b.p[1]), q, scl.set(1, 1, 1)));
      lm.setMatrixAt(i, m4.compose(pos.set(b.p[0], WIRE_Y + 0.14, b.p[1]), q, scl.set(1, 1, 1)));
    });
    for (const m of [pm, bm, tm, km, lm]) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      m.matrixAutoUpdate = false;
      group.add(m);
    }
    nPoles += ch.poles.length;
  }

  return {
    group,
    stats: { segments: nSeg, poles: nPoles, chunks: chunks.size },
    setSize(w, h, pixelRatio) {
      for (const m of lineMeshes) {
        m.material.uniforms.resolution.value.set(w, h);
        m.material.uniforms.pixelRatio.value = pixelRatio;
      }
    },
  };
}
