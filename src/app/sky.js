// Sky, image-based lighting, sun and fog.
import * as THREE from 'three';
import { loadHDR, loadTextureFile } from './assets.js';

// direction towards the sun in the HDRI (measured from the brightest spot of the sky panorama)
export const SUN_DIR = new THREE.Vector3(0.556, 0.736, 0.387).normalize();
const SKY_CLIP = 6;
export const HAZE = 0xb2bdcc;

export async function setupSky(renderer, scene, quality) {
  const [hdr, sky] = await Promise.all([
    loadHDR('kloofendal_48d_partly_cloudy_puresky_1k'),
    loadTextureFile('hdri/sky_4k.jpg', { srgb: true }),
  ]);
  // Sky dome: the panorama above, fading into the haze colour at the horizon (which is also the fog colour).
  sky.minFilter = THREE.LinearFilter;
  sky.generateMipmaps = false;
  sky.needsUpdate = true;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
    uniforms: { map: { value: sky }, haze: { value: new THREE.Color(HAZE) } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D map;
      uniform vec3 haze;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
        vec3 c = texture2D(map, uv).rgb;
        c = mix(c, haze, smoothstep(0.14, 0.0, d.y));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  }));
  dome.frustumCulled = false;
  dome.renderOrder = 1000;
  dome.name = 'sky';
  scene.add(dome);
  // The sun disc in the HDRI would be counted twice (image-based light + the directional light below),
  // so it is clipped out of the environment: the sky only fills the shadows.
  const src = hdr.image.data, out = new Uint16Array(src.length);
  const from = THREE.DataUtils.fromHalfFloat, to = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < src.length; i += 4) {
    let r = from(src[i]), g = from(src[i + 1]), b = from(src[i + 2]);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum > SKY_CLIP) { const k = SKY_CLIP / lum; r *= k; g *= k; b *= k; }
    out[i] = to(r); out[i + 1] = to(g); out[i + 2] = to(b); out[i + 3] = src[i + 3];
  }
  const clipped = new THREE.DataTexture(out, hdr.image.width, hdr.image.height, THREE.RGBAFormat, THREE.HalfFloatType);
  clipped.mapping = THREE.EquirectangularReflectionMapping;
  clipped.colorSpace = THREE.LinearSRGBColorSpace;
  clipped.minFilter = clipped.magFilter = THREE.LinearFilter;
  clipped.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(clipped).texture;
  scene.environmentIntensity = 1.7;
  clipped.dispose();
  hdr.dispose();
  pmrem.dispose();

  const sun = new THREE.DirectionalLight(0xfff1de, 2.5);
  sun.position.copy(SUN_DIR).multiplyScalar(400);
  scene.add(sun);
  scene.add(sun.target);
  if (quality.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    const r = quality.shadowRange;
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 10, far: 900 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.12;
  }
  scene.fog = new THREE.FogExp2(HAZE, 0.00034);
  return { sun, sky, dome };
}

// keep the shadow frustum centred on the point of interest, snapped to shadow texels to avoid shimmer
const _v = new THREE.Vector3();
export function updateSun(sun, focus, quality) {
  const r = quality.shadowRange;
  const texel = (2 * r) / quality.shadowSize;
  // light-space basis
  const dir = SUN_DIR;
  const right = _v.set(dir.z, 0, -dir.x).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();
  const fx = Math.round(focus.dot(right) / texel) * texel;
  const fy = Math.round(focus.dot(up) / texel) * texel;
  const fz = focus.dot(dir);
  const c = new THREE.Vector3().addScaledVector(right, fx).addScaledVector(up, fy).addScaledVector(dir, fz);
  sun.target.position.copy(c);
  sun.position.copy(c).addScaledVector(dir, 450);
  sun.target.updateMatrixWorld();
  sun.updateMatrixWorld();
}
