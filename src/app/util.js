// Small shared helpers.
import * as THREE from 'three';

// tileable value-noise texture (one channel used) for large-scale colour variation
export function makeNoiseTexture(size = 128, seed = 3) {
  const rnd = (() => { let s = seed * 9301 + 49297; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
  const octaves = [4, 8, 16, 32].map((n) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    return { n, g };
  });
  const sample = (o, u, v) => {
    const x = u * o.n, y = v * o.n;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = o.g[(y0 % o.n) * o.n + (x0 % o.n)], b = o.g[(y0 % o.n) * o.n + ((x0 + 1) % o.n)];
    const c = o.g[((y0 + 1) % o.n) * o.n + (x0 % o.n)], d = o.g[((y0 + 1) % o.n) * o.n + ((x0 + 1) % o.n)];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, amp = 0.5, tot = 0;
    for (const o of octaves) { v += sample(o, x / size, y / size) * amp; tot += amp; amp *= 0.5; }
    const b = Math.round((v / tot) * 255);
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = b; data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Large flat surfaces: break up the visible repetition of the albedo by blending two differently
// scaled/rotated copies of it with a low-frequency noise, and add slow brightness variation.
// tile: metres per texture repeat of the material's UVs; period: metres per noise patch.
export function addMacroVariation(material, noise, tile, strength, period = 70) {
  const s1 = (tile / period).toFixed(6), s2 = (tile / 520).toFixed(6);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.macroMap = { value: noise };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D macroMap;')
      .replace('#include <map_fragment>', `
        vec2 uvA = vMapUv;
        vec2 uvB = vec2(uvA.x * 0.6 - uvA.y * 0.8, uvA.x * 0.8 + uvA.y * 0.6) * 0.37;
        float m1 = texture2D(macroMap, uvA * ${s1}).r;
        float m2 = texture2D(macroMap, uvA * ${s2} + 0.31).r;
        vec3 texA = texture2D(map, uvA).rgb;
        vec3 texB = texture2D(map, uvB).rgb;
        diffuseColor.rgb *= mix(texA, texB, smoothstep(0.36, 0.64, m1)) * mix(${(1 - strength).toFixed(4)}, ${(1 + strength).toFixed(4)}, m2);`);
  };
  material.customProgramCacheKey = () => `macro-${s1}-${s2}-${strength}`;
  return material;
}

// per-building tint: rgb = target wall colour (linear, already divided by the plaster's mean luminance),
// a = 0 keeps the kit's own plaster colour, 1 replaces it by luminance * rgb.
export function addTint(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tint;\nvarying vec4 vTint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tint;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vTint;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        { float tl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb = mix(diffuseColor.rgb, tl * vTint.rgb, vTint.a); }`);
  };
  material.customProgramCacheKey = () => 'tint';
  material.needsUpdate = true;
  return material;
}

// mean linear colour of a texture image (2D canvas)
export function meanColor(tex) {
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(tex.image, 0, 0, 4, 4);
  const d = g.getImageData(0, 0, 4, 4).data;
  const out = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) out[k] += Math.pow(d[i + k] / 255, 2.2) / 16;
  return out;
}

export const QUALITY = {
  low: { name: 'low', pixelRatio: 1, shadows: false, shadowSize: 1024, shadowRange: 60, trees: 0.45, buildingLods: [[20, 2]], midRadius: 300, lamps: 0.5, traffic: 32, aniso: 2 },
  medium: { name: 'medium', pixelRatio: 1.5, shadows: true, shadowSize: 2048, shadowRange: 90, trees: 1, buildingLods: [[6, 0], [35, 1]], midRadius: 450, lamps: 1, traffic: 96, aniso: 8 },
  high: { name: 'high', pixelRatio: 2, shadows: true, shadowSize: 4096, shadowRange: 130, trees: 1, buildingLods: [[18, 0], [70, 1]], midRadius: 600, lamps: 1, traffic: 160, aniso: 16 }
};

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
