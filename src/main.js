// Зареченск — троллейбусный симулятор. Entry point: builds the city, the world and runs the loop.
import * as THREE from 'three';
import { buildCity } from './city/graph.js';
import { buildRoutes, buildStops } from './city/routes.js';
import { buildWires } from './city/wires.js';
import { loadPBR, pbrMaterial, setMaxAnisotropy, progress } from './app/assets.js';
import { setupSky, updateSun, SUN_DIR } from './app/sky.js';
import { QUALITY, makeNoiseTexture, addMacroVariation } from './app/util.js';
import { buildGround, buildBridges, makeWaterNormals, makeWaterMaterial } from './world/ground.js';
import { buildRoads } from './world/roads.js';
import { createBuildings } from './world/buildings.js';
import { buildOverhead } from './world/overhead.js';
import { createTrolleybus } from './sim/trolleybus.js';
import { Drive } from './sim/drive.js';
import { createHud } from './ui/hud.js';
import { buildSignals } from './sim/signals.js';
import { buildSignalHeads } from './world/signals.js';
import { buildStops as buildStopProps } from './world/stops.js';
import { placeLamps, buildLamps } from './world/lamps.js';
import { buildTrees } from './world/trees.js';
import { buildTraffic } from './world/traffic.js';
import { buildPublicSpaces } from './world/publicspaces.js';
import { registerPWA } from './app/pwa.js';
import { createTouchControls } from './ui/touch.js';

const params = new URLSearchParams(location.search);
const quality = QUALITY[params.get('q')] || QUALITY.medium;
const $ = (id) => document.getElementById(id);
const statusEl = $('status'), barEl = $('bar').firstElementChild;
const setStatus = (t) => { statusEl.textContent = t; };
progress.onChange = (p) => { barEl.style.width = `${Math.round((100 * p.done) / Math.max(1, p.total))}%`; };
const stopName = (st) => st.name || (st.edge && st.edge.street ? st.edge.street.name : 'Остановка');

async function main() {
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatio);
  renderer.setPixelRatio(pixelRatio);
  // canvas is fixed inset:0, so its client box is the real visible area (window.innerHeight is the
  // layout viewport on mobile browsers and can differ while the URL bar is shown).
  const viewW = () => canvas.clientWidth || window.innerWidth;
  const viewH = () => canvas.clientHeight || window.innerHeight;
  renderer.setSize(viewW(), viewH(), false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  setMaxAnisotropy(Math.min(quality.aniso, renderer.capabilities.getMaxAnisotropy()));

  const scene = new THREE.Scene();
  // three.js computes the vertical FOV from the aspect: a fixed vertical angle makes a phone in
  // landscape wildly wide. Keep a constant horizontal coverage instead (86° horizontal, vertical
  // clamped to 62°).
  const H_FOV = THREE.MathUtils.degToRad(86);
  const camera = new THREE.PerspectiveCamera(55, viewW() / Math.max(1, viewH()), 0.3, 14000);
  const fitFov = () => {
    const a = camera.aspect || 1;
    const v = 2 * Math.atan(Math.tan(H_FOV / 2) / Math.max(0.35, a));
    camera.fov = Math.min(62, Math.max(30, THREE.MathUtils.radToDeg(v)));
    camera.updateProjectionMatrix();
  };
  fitFov();

  // ---- city data (pure 2D, also runs in Node) ----
  setStatus('Строим схему города…');
  const t0 = performance.now();
  const city = buildCity();
  const { routes } = buildRoutes(city);
  const stops = buildStops(city, routes);
  const wires = buildWires(city, routes);
  const tData = performance.now() - t0;

  // ---- sky and light ----
  const sky = await setupSky(renderer, scene, quality);

  // ---- materials ----
  setStatus('Загружаем текстуры…');
  const noise = makeNoiseTexture(128, 5);
  const [asphaltT, pavementT, grassT, bankT, concreteT, roofT] = await Promise.all([
    loadPBR('asphalt_02', '2k'), loadPBR('concrete_pavement_02', '2k'), loadPBR('leafy_grass', '1k'),
    loadPBR('concrete_wall_008', '1k', 'dn'), loadPBR('painted_plaster_wall', '1k', 'dn'), loadPBR('bitumen', '1k'),
  ]);
  const M = {
    asphalt: addMacroVariation(pbrMaterial(asphaltT, { metalness: 0 }), noise, asphaltT.tile, 0.08),
    pavement: pbrMaterial(pavementT, { metalness: 0 }),
    kerb: pbrMaterial(concreteT, { metalness: 0, color: new THREE.Color().setRGB(0.78, 0.78, 0.78) }),
    grass: addMacroVariation(pbrMaterial(grassT, { metalness: 0, color: new THREE.Color().setRGB(0.74, 0.98, 0.6) }), noise, grassT.tile, 0.16),
    bank: pbrMaterial(bankT, { metalness: 0 }),
    concrete: pbrMaterial(concreteT, { metalness: 0 }),
    roof: pbrMaterial(roofT, { metalness: 0 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x5d646b, roughness: 0.55, metalness: 0.7 }),
    markWhite: new THREE.MeshStandardMaterial({ color: 0xd9d7cc, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    markYellow: new THREE.MeshStandardMaterial({ color: 0xe2b21c, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    tactile: new THREE.MeshStandardMaterial({ color: 0xb49b62, roughness: 0.92 }),
    tactileDots: new THREE.MeshStandardMaterial({ color: 0xe0c77f, roughness: 0.9 }),
    water: makeWaterMaterial(null, SUN_DIR, { deep: 0x1d3a44, shallow: 0x3f6b6e, horizon: 0xb4c2d6, zenith: 0x5f86c4 }),
  };
  // the tiling size (metres per texture repeat) travels with the material
  for (const [m, t] of [[M.asphalt, asphaltT], [M.pavement, pavementT], [M.kerb, concreteT], [M.grass, grassT], [M.bank, bankT], [M.concrete, concreteT], [M.roof, roofT]]) m.tile = t.tile;
  M.water.uniforms.normalMap.value = makeWaterNormals();
  M.water.name = 'water';

  // ---- world ----
  setStatus('Строим дороги и рельеф…');
  const t1 = performance.now();
  scene.add(buildGround(M).group);
  scene.add(buildBridges(city, M));
  const roads = buildRoads(city, stops, M);
  scene.add(roads.group);
  const publicSpaces = buildPublicSpaces(M);
  scene.add(publicSpaces.group);
  const overhead = buildOverhead(wires, quality);
  scene.add(overhead.group);
  const signals = buildSignals(city);
  const signalHeads = buildSignalHeads(city, signals);
  scene.add(signalHeads.group);
  const traffic = buildTraffic(city, signals, quality);
  scene.add(traffic.group);
  const stopProps = buildStopProps(stops, wires);
  scene.add(stopProps.group);
  const lampList = placeLamps(city, stops, wires, quality.lamps ?? 1);
  const lampProps = buildLamps(lampList);
  scene.add(lampProps.group);
  const tWorld = performance.now() - t1;

  setStatus('Строим здания…');
  const t2 = performance.now();
  const buildings = await createBuildings({ renderer, scene, city, quality, M, routes });
  const tBuildings = performance.now() - t2;

  setStatus('Сажаем деревья…');
  const t3 = performance.now();
  const trees = await buildTrees({ city, stops, wires, buildings: buildings.buildings, lamps: lampList, quality });
  scene.add(trees.group);
  const tTrees = performance.now() - t3;

  // ---- vehicle ----
  setStatus('Готовим троллейбус…');
  const bus = await createTrolleybus();
  scene.add(bus.group);
  const drive = new Drive(routes);
  drive.signals = signals;
  drive.setRoute(parseInt(params.get('route') || '1', 10) - 1, parseFloat(params.get('s') || '60'));
  bus.setSign(drive.R);
  if (params.get('auto') === '0') drive.auto = false;

  // horn: two detuned sawtooth tones through a low-pass, played on H
  let audio = null;
  function horn() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const t = audio.currentTime, g = audio.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.04);
      g.gain.setValueAtTime(0.2, t + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
      g.connect(audio.destination);
      for (const f of [349, 440]) {
        const o = audio.createOscillator(), lp = audio.createBiquadFilter();
        o.type = 'sawtooth'; o.frequency.value = f;
        lp.type = 'lowpass'; lp.frequency.value = 1700;
        o.connect(lp); lp.connect(g);
        o.start(t); o.stop(t + 0.9);
      }
    } catch (e) { /* sound is optional */ }
  }
  const cabView = params.get('view') === 'cab';
  const cam = { mode: { chase: 0, cab: 1, drone: 2 }[params.get('view') || 'chase'] ?? 0, yaw: cabView ? 0 : 0.5, pitch: cabView ? 0.03 : 0, pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false };
  // Сенсорное управление (виртуальный руль + педали); на десктопе оно не мешает, но скрыто.
  const touchUI = createTouchControls(document.body, {
    // любое касание руля или педалей выключает автопилот: иначе ввод ничего не меняет
    onUserInput: () => { if (drive.auto) { drive.auto = false; hud.flashMode?.(); } },
  });
  const isTouchDevice = (navigator.maxTouchPoints || 0) > 0 || matchMedia('(pointer: coarse)').matches;
  if (isTouchDevice) $('ui').classList.add('touch-mode');
  const hud = createHud($('ui'), (action) => {
    if (action === 'auto') drive.auto = !drive.auto;
    else if (action === 'horn') horn();
    else if (action === 'camera') { cam.mode = (cam.mode + 1) % 3; cam.yaw = cam.mode === 1 ? 0 : 0.5; cam.pitch = 0; cam.init = false; }
    else if (action === 'reset') drive.setRoute(drive.ri, drive.s);
    else if (action === 'prev' || action === 'next') { drive.setRoute(drive.ri + (action === 'next' ? 1 : -1), 60); bus.setSign(drive.R); cam.init = false; }
  });
  const focus = new THREE.Vector3();
  const tmp = new THREE.Vector3(), tpos = new THREE.Vector3(), tlook = new THREE.Vector3();
  const time = { t: 0 };

  function place() {
    const p = drive.pose();
    bus.group.position.set(p.x, 0, p.z);
    bus.group.rotation.y = Math.PI / 2 - p.yaw;
  }
  function updateCamera(dt, snap) {
    const p = drive.pose();
    const fx = Math.cos(p.yaw), fz = Math.sin(p.yaw), lx = Math.sin(p.yaw), lz = -Math.cos(p.yaw);
    if (cam.mode === 1) {
      // Driver's eye point, inside the front cabin (the local +z axis points forward).
      // Взгляд чуть вниз: в кадр должен попадать руль, иначе непонятно, куда он поворачивается.
      // взгляд из кресла водителя (сиденье смещено на +0.62 по локальной оси x), руль по центру кадра
      tpos.set(p.x + fx * 4.15 + lx * 0.62, 2.12, p.z + fz * 4.15 + lz * 0.62);
      const a = p.yaw + cam.yaw, e = -(0.28 - cam.pitch * 0.6);
      tlook.set(tpos.x + Math.cos(a) * Math.cos(e) * 10, tpos.y + Math.sin(e) * 10, tpos.z + Math.sin(a) * Math.cos(e) * 10);
      focus.set(p.x + fx * 22, 0, p.z + fz * 22);
      cam.pos.copy(tpos); cam.look.copy(tlook);
    } else {
      const drone = cam.mode === 2;
      const dist = (drone ? 40 : 15) + (drone ? 0 : 0.25 * Math.abs(drive.v));
      const a = p.yaw + Math.PI + cam.yaw;
      const h = (drone ? 22 : 4.6) + cam.pitch * (drone ? 30 : 9);
      tpos.set(p.x + Math.cos(a) * dist, Math.max(1.2, h), p.z + Math.sin(a) * dist);
      tlook.set(p.x + fx * 5, 2.3, p.z + fz * 5);
      focus.set(p.x + fx * (drone ? 0 : 12), 0, p.z + fz * (drone ? 0 : 12));
      const k = snap || !cam.init ? 1 : 1 - Math.exp(-dt * 5);
      cam.pos.lerp(tpos, k);
      cam.look.lerp(tlook, k);
    }
    cam.init = true;
    camera.position.copy(cam.pos);
    camera.lookAt(cam.look);
  }
  const mapRoads = city.edges.filter((e) => e.kind === 'road').map((e) => e.path);
  let mapRouteId = -1, routeMap = null;
  function updateHud() {
    const info = drive.nextStopInfo();
    if (mapRouteId !== drive.ri) {
      mapRouteId = drive.ri;
      routeMap = { routeN: drive.R.n, color: drive.R.color, pts: drive.R.pts, stops: drive.R.stops.map((st) => st.p), roads: mapRoads };
    }
    hud.set({
      routeN: drive.R.n, routeName: drive.R.name,
      sub: `Пройдено ${Math.round(drive.s)} из ${Math.round(drive.R.length)} м`,
      stop: info.stop ? `${drive.dwell > 0 ? 'Стоянка' : 'Следующая'}: ${stopName(info.stop)}${drive.dwell > 0 ? '' : ` — ${Math.round(info.dist)} м`}` : '',
      kmh: Math.round(Math.abs(drive.v) * 3.6),
      mode: drive.auto ? 'АВТОПИЛОТ' : 'РУЧНОЕ УПРАВЛЕНИЕ',
      progress: drive.dwell > 0 ? 1 - drive.dwell / 9 : Math.max(0, 1 - info.dist / 600),
      map: routeMap ? { ...routeMap, bus: [drive.x, drive.z, drive.yaw] } : null,
    });
  }
  updateHud();

  function sim(dt) {
    time.t += dt;
    hud.setTouch({ steer: touchUI.steer(), throttle: touchUI.throttle(), brake: touchUI.brake() });
    let left = dt;
    while (left > 1e-5) {
      const h = Math.min(1 / 60, left);
      drive.step(h, hud.input());
      left -= h;
    }
    place();
    bus.update(Math.abs(drive.v) * dt, drive.steer);
    // виртуальный руль рисуется ровно по фактическому углу колёс — как руль в кабине
    touchUI.sync(drive.steer, dt);
    bus.setPoles(drive.wireTips());
    traffic.update(dt, time.t);
    const d = hud.drag();
    cam.yaw -= d.dx * 0.005;
    cam.pitch = Math.max(-0.25, Math.min(1, cam.pitch + d.dy * 0.004));
    if (cam.mode === 1) cam.yaw = Math.max(-1.4, Math.min(1.4, cam.yaw));
    updateCamera(dt, false);
    updateHud();
  }
  const size = new THREE.Vector2();
  function render() {
    updateSun(sky.sun, focus, quality);
    signalHeads.update(time.t);
    M.water.uniforms.time.value = time.t;
    renderer.getDrawingBufferSize(size);
    overhead.setSize(size.x, size.y, pixelRatio);
    renderer.render(scene, camera);
  }
  function resize() {
    renderer.setSize(viewW(), viewH(), false);
    camera.aspect = viewW() / Math.max(1, viewH());
    fitFov();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);
  resize();

  const app = {
    THREE,
    renderer, scene, camera, quality, city, routes, stops, wires, M, sky, focus, buildings, drive, bus, cam, overhead, signals, signalHeads, stopProps, lamps: lampProps, trees, traffic,
    stats: { tData, tWorld, tBuildings, tTrees, roads: roads.stats, publicSpaces: publicSpaces.stats, signals: signalHeads.stats, overhead: overhead.stats, stops: stopProps.stats, lamps: lampProps.stats, trees: trees.stats, traffic: traffic.stats },
    // диагностика: что за поверхность в точке (x, z) на высоте y
    probe(x, y, z) {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, z), new THREE.Vector3(0, -1, 0), 0, 40);
      return ray.intersectObjects(scene.children, true).slice(0, 6).map((h) => ({
        name: h.object.name || h.object.type, parent: h.object.parent?.name || '',
        y: +h.point.y.toFixed(2), dist: +h.distance.toFixed(2),
      }));
    },
    view(x, y, z, tx, ty, tz) {
      camera.position.set(x, y, z);
      camera.lookAt(tx, ty, tz);
      focus.set(tx, ty, tz);
      render();
      return renderer.info.render;
    },
  };
  window.__app = app;

  // ---- start ----
  const camParam = params.get('cam');
  if (params.get('shot')) {
    const t = parseFloat(params.get('t') || '0');
    for (let k = 0; k < Math.round(t * 30); k++) sim(1 / 30);
    if (!t) { place(); bus.update(0, 0); bus.setPoles(drive.wireTips()); updateCamera(0, true); }
    if (camParam) app.view(...camParam.split(',').map(Number));
    else render();
    buildings.update(camera.position, 3000);
    render();
    $('loading').style.display = 'none';
    window.__ready = true;
    return;
  }
  for (let k = 0, n = Math.round(parseFloat(params.get('t') || '0') * 30); k < n; k++) sim(1 / 30); // fast-forward (testing)
  place();
  updateCamera(0, true);
  buildings.update(camera.position, 3000);
  $('loading').classList.add('hidden');
  let last = performance.now(), first = true;
  function frame(now) {
    requestAnimationFrame(frame);
    if (app.paused) { last = now; return; }
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    sim(dt);
    buildings.update(camera.position, 5);
    render();
    if (first) { $('loading').style.display = 'none'; first = false; }
    app.frames = (app.frames || 0) + 1;
  }
  window.__ready = true;
  requestAnimationFrame(frame);
}

main().catch((err) => {
  console.error(err);
  $('fatal').textContent = 'Ошибка: ' + (err && err.message ? err.message : err);
  window.__error = String(err && err.stack ? err.stack : err);
});

// PWA: service worker, офлайн-режим, установка на устройство
registerPWA();
