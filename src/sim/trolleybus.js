// Trolleybus model: CC0 low-floor bus shell, local livery, dynamic route boards and contact poles.
// Local frame: +z forward, +x left, +y up; origin at road level under the vehicle centre.
import * as THREE from 'three';
import { loadGLTF } from '../app/assets.js';
import { WIRE_Y, WIRE_GAUGE } from '../city/wires.js';

// Trolley poles: keep the contact point physically reachable (real trolley poles are ~5.5 m long
// and lean back about 40°), and put the two wires under the two shoe centres.
export const SHOE_HALF_WIDTH = 0.11; // half width of the collector shoe
export const POLE_MAX_LEN = 6.2;   // sanity limit for the pole length
export const SHOE_TRAIL = 3.6;     // contact point trails the rear axle by this much (m)
// передаточное число руля: руль в кабине поворачивается на столько градусов на градус колёс.
// Виртуальный руль на экране использует то же число, поэтому экран и кабина совпадают.
export const STEER_RATIO = 5;


export const BUS = {
  length: 12.0, width: 2.55, wheelbase: 6.75,
  frontAxle: 3.45, rearAxle: -3.3, track: 1.2465, wheelR: 0.46,
  roofY: 3.11, poleBase: [0.30, 3.22, -4.35],
};

function signTexture(route) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#07111a'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#ffd34f'; g.fillRect(0, 0, 6, 96);
  g.fillStyle = '#ffcc3d';
  g.font = 'bold 72px "DejaVu Sans", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(String(route.n), 18, 49);
  g.fillStyle = '#f5f7fa';
  g.font = 'bold 39px "DejaVu Sans", Arial, sans-serif';
  let name = route.name || '';
  while (name.length > 18 && g.measureText(name).width > 365) name = name.slice(0, -1);
  g.fillText(name, 105, 49, 385);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function brandTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#1c5aa0';
  g.beginPath(); g.arc(47, 48, 34, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff'; g.font = 'bold 48px "DejaVu Sans", Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Т', 47, 48);
  g.textAlign = 'left'; g.fillStyle = '#17364f';
  g.font = 'bold 34px "DejaVu Sans", Arial, sans-serif'; g.fillText('ЗАРЕЧЕНСК', 94, 39);
  g.fillStyle = '#5c6b78'; g.font = 'bold 17px "DejaVu Sans", Arial, sans-serif'; g.fillText('ГОРОДСКОЙ ЭЛЕКТРОТРАНСПОРТ', 97, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export async function createTrolleybus() {
  const gltf = await loadGLTF('models/city-bus-original.glb');
  const group = new THREE.Group();
  group.name = 'trolleybus';
  const model = gltf.scene;
  model.name = 'trolleybus-shell';
  group.add(model);

  // Tune the CC0 model's materials to the city's blue / white / red trolleybus livery.
  const materials = new Set();
  const wheelParts = [];
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m) materials.add(m);
    if (/^bus_wheel_/i.test(o.name)) wheelParts.push(o);
  });
  for (const m of materials) {
    const name = (m.name || '').toLowerCase();
    if (name === 'white') { m.color.setHex(0xe9edf0); m.roughness = 0.42; m.metalness = 0.08; }
    else if (name === 'blue') { m.color.setHex(0x1c5aa0); m.roughness = 0.4; m.metalness = 0.14; }
    else if (name === 'black') { m.color.setHex(0x18212a); m.roughness = 0.5; m.metalness = 0.1; }
    else if (name === 'glass') { m.color.setHex(0x17232d); m.roughness = 0.13; m.metalness = 0.3; }
    else if (name === 'tail') { m.color.setHex(0x8e1113); m.emissive.setHex(0x7d090b); m.emissiveIntensity = 0.45; }
    else if (name === 'lamp') { m.color.setHex(0xfff1cb); m.emissive.setHex(0xffe7b0); m.emissiveIntensity = 0.75; }
    else if (name === 'steel') { m.color.setHex(0x5e6871); m.roughness = 0.45; m.metalness = 0.65; }
    else if (name === 'chrome') { m.color.setHex(0xc3ccd3); m.roughness = 0.26; m.metalness = 0.8; }
    else if (name === 'rubber') { m.color.setHex(0x111316); m.roughness = 0.9; }
  }
  // The source shell is a closed rounded box. Cut its two-triangle front face so the windscreen
  // is a real opening from the driver's seat, then restore the painted fascia above and below it.
  const shell = model.getObjectByName('Cube');
  const shellWhite = [...materials].find((m) => (m.name || '').toLowerCase() === 'white');
  if (shell?.geometry.index && shellWhite) {
    const src = shell.geometry, pos = src.attributes.position, normal = src.attributes.normal, index = src.index;
    const keep = [];
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const front = ids.every((id) => Math.abs(pos.getZ(id) - 5.9) < 0.001 && normal.getZ(id) > 0.98);
      if (!front) keep.push(...ids);
    }
    const opened = src.clone(); opened.setIndex(keep); opened.computeBoundingSphere();
    shell.geometry = opened;
    for (const [y, h] of [[1.01, 0.94], [2.75, 0.3]]) {
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(2.38, h, 0.025), shellWhite);
      fascia.position.set(0, y, 5.91); fascia.castShadow = true; fascia.receiveShadow = true; group.add(fascia);
    }
  }
  // A lightly tinted, see-through windscreen makes the driver's camera usable.
  model.traverse((o) => {
    if (!o.isMesh || !o.name.toLowerCase().includes('windscreen')) return;
    const source = Array.isArray(o.material) ? o.material : [o.material];
    const transparent = source.map((m) => {
      const c = m.clone(); c.transparent = true; c.opacity = 0.38; c.depthWrite = false; c.side = THREE.DoubleSide;
      c.color.setHex(0x536976); c.roughness = 0.16; c.metalness = 0.18; return c;
    });
    o.material = Array.isArray(o.material) ? transparent : transparent[0];
  });

  // Blue lower skirt and fine red belt line, split around the wheel arches.
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x1c5aa0, roughness: 0.42, metalness: 0.12 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xc93f32, roughness: 0.38, metalness: 0.08 });
  const addBox = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; group.add(m); return m;
  };
  for (const sx of [-1, 1]) {
    for (const [z, len] of [[-4.62, 1.74], [0.0, 5.5], [4.95, 1.72]]) addBox(0.025, 0.3, len, sx * 1.264, 0.69, z, blueMat);
    addBox(0.035, 0.06, 11.8, sx * 1.276, 1.02, 0, redMat);
  }
  addBox(2.35, 0.3, 0.025, 0, 0.69, 6.02, blueMat);
  addBox(2.35, 0.3, 0.025, 0, 0.69, -6.02, blueMat);
  addBox(2.1, 0.06, 0.035, 0, 1.02, 6.035, redMat);
  addBox(2.1, 0.06, 0.035, 0, 1.02, -6.035, redMat);

  // Readable front route board and understated operator mark on both sides.
  let signMap = signTexture({ n: 1, name: 'ЗАПАДНАЯ — ЮЖНАЯ' });
  const signMat = new THREE.MeshBasicMaterial({ map: signMap, toneMapped: false, side: THREE.DoubleSide });
  const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 0.296), signMat);
  frontSign.position.set(0, 2.71, 5.99); group.add(frontSign);
  const sideSign = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.234), signMat);
  sideSign.position.set(-1.285, 2.68, 4.48); sideSign.rotation.y = -Math.PI / 2; group.add(sideSign);
  const brandMap = brandTexture();
  const brandMat = new THREE.MeshBasicMaterial({ map: brandMap, transparent: true, toneMapped: false, side: THREE.DoubleSide, depthWrite: false });
  const brandLeft = new THREE.Mesh(new THREE.PlaneGeometry(1.92, 0.36), brandMat);
  brandLeft.position.set(-1.283, 1.37, -1.65); brandLeft.rotation.y = -Math.PI / 2; group.add(brandLeft);
  const brandRight = new THREE.Mesh(new THREE.PlaneGeometry(1.92, 0.36), brandMat);
  brandRight.position.set(1.283, 1.37, -1.65); brandRight.rotation.y = Math.PI / 2; group.add(brandRight);

  // Driver controls, visible through the windscreen from the cab camera.
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x20252a, roughness: 0.75, metalness: 0.08 });
  const dash = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.32, 0.55), dashMat);
  dash.position.set(0, 1.42, 5.05); group.add(dash);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x171a1e, roughness: 0.68 });
  const steeringHub = new THREE.Group();
  steeringHub.position.set(0.62, 1.78, 4.82);
  // Наклон руля: верх отклонён к водителю, иначе из кабины он виден почти с ребра
  steeringHub.rotation.x = 1.02;
  group.add(steeringHub);
  const steering = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.022, 8, 24), wheelMat);
  steeringHub.add(steering);
  // перекладины: спицы делают поворот руля заметным из кабины
  for (const a of [0, Math.PI / 2]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.02), wheelMat);
    spoke.rotation.z = a;
    steeringHub.add(spoke);
  }
  // Жёлтая метка на «12 часов»: видно, насколько повёрнут руль (и снаружи, и из кабины)
  const steeringMark = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.055, 0.022), new THREE.MeshStandardMaterial({ color: 0xffcf40, roughness: 0.5 }));
  steeringMark.position.set(0, 0.196, 0);
  steeringHub.add(steeringMark);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.42, 10), wheelMat);
  // Колонка идёт от панели вверх-назад к рулю
  column.position.set(0.62, 1.615, 4.985); column.rotation.x = -Math.PI / 4; column.scale.y = 1.12; group.add(column);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.78, 0.58), dashMat);
  seat.position.set(0.62, 1.1, 3.65); group.add(seat);

  // Roof base, two live trolley poles, and a small collector shoe on each pole.
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x323940, roughness: 0.55, metalness: 0.55 });
  // two roof turntables, a straight pole from each, and a collector shoe at the contact point
  for (const sx of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.09, 0.5), baseMat);
    plate.position.set(sx * BUS.poleBase[0], BUS.poleBase[1] - 0.06, BUS.poleBase[2]);
    plate.castShadow = true; group.add(plate);
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.16, 10), baseMat);
    pin.position.set(sx * BUS.poleBase[0], BUS.poleBase[1] + 0.04, BUS.poleBase[2]);
    pin.castShadow = true; group.add(pin);
  }
  const poleGeo = new THREE.CylinderGeometry(0.028, 0.042, 1, 10);
  poleGeo.translate(0, 0.5, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b3136, roughness: 0.42, metalness: 0.7 });
  const shoeGeo = new THREE.BoxGeometry(0.2, 0.05, 0.28);
  const springGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.34, 8);
  // poles[0] is the left-hand pole (local +x), poles[1] the right-hand one. Drive.wireTips() returns
  // tip[0] on the left wire and tip[1] on the right one, so the orders have to match — otherwise the
  // two poles cross each other above the roof.
  const poles = [1, -1].map((sx) => {
    const m = new THREE.Mesh(poleGeo, poleMat); m.castShadow = true; group.add(m);
    const shoe = new THREE.Mesh(shoeGeo, baseMat); shoe.castShadow = true; group.add(shoe);
    // a visible pull-off spring at the base, like the real thing
    const spring = new THREE.Mesh(springGeo, poleMat); spring.castShadow = true; group.add(spring);
    m.userData.base = new THREE.Vector3(sx * BUS.poleBase[0], BUS.poleBase[1], BUS.poleBase[2]);
    m.userData.sx = sx; m.userData.shoe = shoe; m.userData.spring = spring;
    return m;
  });

  const wheelCentres = [
    new THREE.Vector3(-BUS.track, BUS.wheelR, BUS.frontAxle), new THREE.Vector3(BUS.track, BUS.wheelR, BUS.frontAxle),
    new THREE.Vector3(-BUS.track, BUS.wheelR, BUS.rearAxle), new THREE.Vector3(BUS.track, BUS.wheelR, BUS.rearAxle),
  ];
  model.updateMatrixWorld(true);
  const wheelPivots = wheelCentres.map((centre) => {
    const pivot = new THREE.Group(); pivot.position.copy(centre); model.add(pivot); return pivot;
  });
  const bounds = new THREE.Box3(), partCentre = new THREE.Vector3();
  for (const mesh of wheelParts) {
    bounds.setFromObject(mesh);
    model.worldToLocal(bounds.getCenter(partCentre));
    const nearest = wheelCentres.reduce((best, c, i) => {
      const d = partCentre.distanceTo(c);
      return d < best.d ? { d, i } : best;
    }, { d: Infinity, i: -1 });
    if (nearest.d < 0.55) wheelPivots[nearest.i].attach(mesh);
  }

  const up = new THREE.Vector3(0, 1, 0), axisX = new THREE.Vector3(1, 0, 0);
  const tipLocal = new THREE.Vector3(), dir = new THREE.Vector3(), down = new THREE.Vector3();
  const spinQ = new THREE.Quaternion(), steerQ = new THREE.Quaternion();
  let spin = 0;

  return {
    group,
    steeringHub, // для проверок: руль в кабине
    setSign(route) {
      signMap.dispose(); signMap = signTexture(route); signMat.map = signMap; signMat.needsUpdate = true;
    },
    // wheelSpin: metres travelled; steer: front wheel angle in radians.
    // steer — фактический угол колёс (рад), как в Drive.steer; руль в кабине повёрнут сильнее
    update(wheelSpin, steer) {
      // Камера смотрит на руль сзади (со стороны водителя), поэтому «по часовой стрелке» на
      // экране — это положительный поворот вокруг локальной оси z. Вправо руль → по часовой.
      steeringHub.rotation.z = steer * STEER_RATIO;
      spin -= wheelSpin / BUS.wheelR;
      spinQ.setFromAxisAngle(axisX, spin);
      steerQ.setFromAxisAngle(up, -steer);
      for (let i = 0; i < wheelPivots.length; i++) {
        const pivot = wheelPivots[i];
        if (i < 2) pivot.quaternion.copy(steerQ).multiply(spinQ);
        else pivot.quaternion.copy(spinQ);
      }
    },
    // tips: world [x,y,z] positions of wire contact points, or null when the poles are lowered.
    setPoles(tips) {
      group.updateMatrixWorld(true);
      for (let k = 0; k < 2; k++) {
        const m = poles[k], shoe = m.userData.shoe, spring = m.userData.spring, t = tips && tips[k];
        if (t) { tipLocal.set(t[0], t[1], t[2]); group.worldToLocal(tipLocal); }
        else {
          // off the wire: the pole drops back onto its rest cradle, leaning about 45° backwards
          tipLocal.copy(m.userData.base).add(new THREE.Vector3(m.userData.sx * 0.82, -3.0, -3.3));
        }
        dir.copy(tipLocal).sub(m.userData.base);
        const len = Math.min(POLE_MAX_LEN, Math.max(1.0, dir.length()));
        dir.normalize();
        // the cylinder's axis is +Y: rotate it onto the pole direction; the pole points up and back
        m.position.copy(m.userData.base);
        m.quaternion.setFromUnitVectors(up, dir);
        m.scale.set(1, len, 1);
        shoe.position.copy(m.userData.base).addScaledVector(dir, len);
        // a real collector shoe is a small block that hangs under the wire, level with it
        shoe.quaternion.identity();
        // the spring sits on the first metre of the pole
        down.copy(m.userData.base).addScaledVector(dir, 0.55);
        spring.position.copy(down);
        spring.quaternion.copy(m.quaternion);
      }
    },
  };
}

export const POLE_H = WIRE_Y, GAUGE = WIRE_GAUGE;
