// Small helper for assembling large static meshes by hand (positions, normals, uvs, optional colours).
import * as THREE from 'three';

export class Geo {
  constructor({ colors = false } = {}) {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = colors ? [] : null;
    this.idx = [];
    this.n = 0;
    this.color = [1, 1, 1];
  }

  setColor(r, g, b) { this.color = [r, g, b]; return this; }

  v(x, y, z, nx, ny, nz, u, v) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    if (this.col) this.col.push(this.color[0], this.color[1], this.color[2]);
    return this.n++;
  }

  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }

  // horizontal strip between two polylines L (left) and R (right) of equal length; up-facing.
  // uvFn(x, z, k, side) -> [u, v]
  strip(L, R, y, uvFn) {
    const n = L.length;
    const base = this.n;
    for (let k = 0; k < n; k++) {
      const l = L[k], r = R[k];
      const ul = uvFn ? uvFn(l[0], l[1], k, 0) : [l[0], l[1]];
      const ur = uvFn ? uvFn(r[0], r[1], k, 1) : [r[0], r[1]];
      this.v(l[0], y, l[1], 0, 1, 0, ul[0], ul[1]);
      this.v(r[0], y, r[1], 0, 1, 0, ur[0], ur[1]);
    }
    for (let k = 0; k < n - 1; k++) {
      const a = base + 2 * k;
      this.quad(a, a + 1, a + 3, a + 2);
    }
  }

  // horizontal simple polygon at height y, up-facing. uv = world planar / tile.
  polygon(pts, y, tile = 1) {
    if (pts.length < 3) return;
    const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const base = this.n;
    for (const p of pts) this.v(p[0], y, p[1], 0, 1, 0, p[0] / tile, p[1] / tile);
    for (const t of tris) {
      const a = pts[t[0]], b = pts[t[1]], c = pts[t[2]];
      const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
      if (up >= 0) this.tri(base + t[0], base + t[1], base + t[2]);
      else this.tri(base + t[0], base + t[2], base + t[1]);
    }
  }

  // vertical wall along a polyline between y0 and y1. faceRight: the visible side is to the right
  // of the direction of travel along the line.
  wall(pts, y0, y1, faceRight, uvFn) {
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      dx /= len; dz /= len;
      // right of (dx, dz) is (-dz, dx)
      const s = faceRight ? 1 : -1;
      const nx = -dz * s, nz = dx * s;
      const len2 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ua = uvFn ? uvFn(a, 0) : [0, 0], ub = uvFn ? uvFn(b, len2) : [len2, 0];
      const i0 = this.v(a[0], y0, a[1], nx, 0, nz, ua[0], ua[1]);
      const i1 = this.v(b[0], y0, b[1], nx, 0, nz, ub[0], ub[1]);
      const i2 = this.v(b[0], y1, b[1], nx, 0, nz, ub[0], ub[1] + (y1 - y0));
      const i3 = this.v(a[0], y1, a[1], nx, 0, nz, ua[0], ua[1] + (y1 - y0));
      if (faceRight) this.quad(i0, i1, i2, i3);
      else this.quad(i1, i0, i3, i2);
    }
  }

  // axis-aligned-in-local-frame box: centre (cx, cz), half sizes, rotation angle of the local x axis, y0..y1
  box(cx, cz, hx, hz, ang, y0, y1, tile = 1, { top = true, bottom = false, sides = true } = {}) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const P = (lx, lz) => [cx + lx * c - lz * s, cz + lx * s + lz * c];
    const corners = [P(-hx, -hz), P(hx, -hz), P(hx, hz), P(-hx, hz)];
    if (top) {
      const b = this.n;
      for (const p of corners) this.v(p[0], y1, p[1], 0, 1, 0, p[0] / tile, p[1] / tile);
      this.quad(b + 3, b + 2, b + 1, b);
    }
    if (bottom) {
      const b = this.n;
      for (const p of corners) this.v(p[0], y0, p[1], 0, -1, 0, p[0] / tile, p[1] / tile);
      this.quad(b, b + 1, b + 2, b + 3);
    }
    if (sides) {
      // corners go: (-,-) -> (+,-) -> (+,+) -> (-,+): with z = right of x this is clockwise seen from above,
      // so the outside is on the left of each edge
      for (let k = 0; k < 4; k++) this.wall([corners[k], corners[(k + 1) % 4]], y0, y1, false, (p) => [p[0] / tile + p[1] / tile, y0 / tile]);
    }
  }

  get triangles() { return this.idx.length / 3; }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    if (this.col) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.setIndex(this.n > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.idx), 1) : new THREE.BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// merge a list of {geo, matrix} into one BufferGeometry
export function mergeGeos(items) {
  let nv = 0, ni = 0;
  for (const it of items) { nv += it.geo.attributes.position.count; ni += it.geo.index ? it.geo.index.count : it.geo.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const idx = new Uint32Array(ni);
  let vo = 0, io = 0;
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const it of items) {
    const g = it.geo, p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv;
    if (it.matrix) nm.getNormalMatrix(it.matrix);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      if (it.matrix) v.applyMatrix4(it.matrix);
      pos[(vo + i) * 3] = v.x; pos[(vo + i) * 3 + 1] = v.y; pos[(vo + i) * 3 + 2] = v.z;
      if (n) {
        v.fromBufferAttribute(n, i);
        if (it.matrix) v.applyMatrix3(nm).normalize();
        nor[(vo + i) * 3] = v.x; nor[(vo + i) * 3 + 1] = v.y; nor[(vo + i) * 3 + 2] = v.z;
      }
      if (t) { uv[(vo + i) * 2] = t.getX(i); uv[(vo + i) * 2 + 1] = t.getY(i); }
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.getX(i) + vo;
    else for (let i = 0; i < p.count; i++) idx[io + i] = vo + i;
    vo += p.count; io += g.index ? g.index.count : p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
