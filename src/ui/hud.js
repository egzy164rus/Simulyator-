// HUD and keyboard/mouse input.
const CSS = `
#hud { position: fixed; inset: 0; pointer-events: none; font-variant-numeric: tabular-nums; }
#hud .panel { position: absolute; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; backdrop-filter: blur(6px); }
#hud .route { left: 16px; top: 16px; width: min(340px, calc(100vw - 32px)); }
#hud .route .n { display: inline-block; min-width: 34px; padding: 1px 8px; margin-right: 8px; border-radius: 6px; background: var(--accent); color: #1a1405; font-weight: 700; text-align: center; }
#hud .route .name { font-weight: 600; }
#hud .route .sub { margin-top: 6px; color: var(--dim); }
#hud .route .stop { margin-top: 2px; }
#hud .route .map { display: block; width: 100%; height: 96px; margin-top: 8px; border: 1px solid var(--line); border-radius: 7px; background: rgba(5, 10, 15, .72); }
#hud .speed { right: 16px; bottom: 16px; text-align: right; min-width: 150px; }
#hud .speed .v { font-size: 46px; font-weight: 700; line-height: 1; }
#hud .speed .u { color: var(--dim); }
#hud .speed .mode { margin-top: 6px; color: var(--accent); font-weight: 600; }
#hud .help { left: 16px; bottom: 16px; color: var(--dim); font-size: 13px; }
#hud kbd { display: inline-block; padding: 0 5px; border: 1px solid var(--line); border-radius: 4px; background: rgba(255,255,255,.08); color: var(--text); font: inherit; }
#hud .bar { height: 4px; margin-top: 8px; border-radius: 2px; background: rgba(255,255,255,.12); overflow: hidden; }
#hud .bar i { display: block; height: 100%; width: 0; background: var(--accent); }
#hud .touch { display: none; position: absolute; right: 16px; bottom: 120px; gap: 10px; pointer-events: auto; }
#hud .touch button { width: 58px; height: 58px; border-radius: 50%; border: 1px solid var(--line);
  background: rgba(16,22,30,.82); color: var(--text); font: 600 15px/1 "Segoe UI", Arial, sans-serif; }
#hud .touch button:active { background: rgba(255,207,64,.28); }

/* Телефон в ландшафте: низкий экран. Панели компактнее, карта ниже, подсказка клавиш скрыта. */
@media (max-height: 520px) {
  #hud .route { left: 8px; top: 8px; width: min(270px, calc(100vw - 16px)); padding: 7px 10px; }
  #hud .route .map { height: 58px; margin-top: 6px; }
  #hud .route .sub, #hud .route .stop { margin-top: 2px; font-size: 12px; }
  #hud .speed { right: 8px; bottom: 8px; min-width: 96px; padding: 7px 10px; }
  #hud .speed .v { font-size: 30px; }
  #hud .help { display: none; }
  #hud .touch { display: flex; right: 8px; bottom: 92px; }
}
@media (max-height: 380px) {
  #hud .route { width: min(240px, calc(100vw - 16px)); }
  #hud .route .map { height: 46px; margin-top: 5px; }
  #hud .speed .v { font-size: 24px; }
}
/* Узкий экран (телефон в портрете): одна колонка, без перекрытий */
@media (max-width: 520px) {
  #hud .route { width: calc(100vw - 16px); left: 8px; top: 8px; }
  #hud .help { display: none; }
  #hud .touch { display: flex; }
}
`;

export function createHud(root, onAction) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  root.id = 'hud';
  root.innerHTML = `
    <div class="panel route"><span class="n"></span><span class="name"></span><div class="sub"></div><div class="stop"></div><canvas class="map" width="560" height="180" aria-label="Карта маршрута"></canvas></div>
    <div class="panel speed"><div><span class="v">0</span> <span class="u">км/ч</span></div><div class="mode"></div><div class="bar"><i></i></div></div>
    <div class="panel help"><kbd>W</kbd>/<kbd>S</kbd> ход / тормоз · <kbd>A</kbd>/<kbd>D</kbd> руль · <kbd>Пробел</kbd> ручник · <kbd>P</kbd> автопилот · <kbd>C</kbd> камера · <kbd>[</kbd>/<kbd>]</kbd> маршрут · <kbd>R</kbd> на маршрут · <kbd>H</kbd> сигнал</div>
    <div class="touch"><button data-hold="brake" aria-label="тормоз">▼</button><button data-hold="throttle" aria-label="ход">▲</button></div>`;
  const q = (s) => root.querySelector(s);
  const el = { n: q('.route .n'), name: q('.route .name'), sub: q('.route .sub'), stop: q('.route .stop'), v: q('.speed .v'), mode: q('.speed .mode'), bar: q('.bar i') };
  const mapCanvas = q('.route .map'), mapCtx = mapCanvas.getContext('2d');
  const mapBase = document.createElement('canvas');
  mapBase.width = mapCanvas.width; mapBase.height = mapCanvas.height;
  const baseCtx = mapBase.getContext('2d');
  let mapCache = null;
  const projectMap = (p, tr) => [tr.ox + p[0] * tr.scale, tr.oy + p[1] * tr.scale];
  const drawMap = (map) => {
    if (!map || !map.pts || !map.pts.length) return;
    if (!mapCache || mapCache.routeN !== map.routeN) {
      const w = mapBase.width, h = mapBase.height, pad = 20;
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const p of map.pts) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
      const margin = 120;
      minX -= margin; maxX += margin; minZ -= margin; maxZ += margin;
      const scale = Math.min((w - pad * 2) / Math.max(1, maxX - minX), (h - pad * 2) / Math.max(1, maxZ - minZ));
      const tr = { scale, ox: (w - (maxX - minX) * scale) / 2 - minX * scale, oy: (h - (maxZ - minZ) * scale) / 2 - minZ * scale };
      baseCtx.clearRect(0, 0, w, h);
      baseCtx.fillStyle = '#0b1118'; baseCtx.fillRect(0, 0, w, h);
      baseCtx.lineCap = 'round'; baseCtx.lineJoin = 'round';
      baseCtx.strokeStyle = 'rgba(166, 184, 199, .23)'; baseCtx.lineWidth = 1.4;
      for (const road of map.roads || []) {
        if (!road || road.length < 2) continue;
        baseCtx.beginPath();
        const p0 = projectMap(road[0], tr); baseCtx.moveTo(p0[0], p0[1]);
        for (let i = 1; i < road.length; i++) { const p = projectMap(road[i], tr); baseCtx.lineTo(p[0], p[1]); }
        baseCtx.stroke();
      }
      baseCtx.strokeStyle = map.color || '#ffcf40'; baseCtx.lineWidth = 5; baseCtx.shadowColor = map.color || '#ffcf40'; baseCtx.shadowBlur = 6;
      baseCtx.beginPath();
      const p0 = projectMap(map.pts[0], tr); baseCtx.moveTo(p0[0], p0[1]);
      for (let i = 1; i < map.pts.length; i++) { const p = projectMap(map.pts[i], tr); baseCtx.lineTo(p[0], p[1]); }
      baseCtx.stroke(); baseCtx.shadowBlur = 0;
      for (const stop of map.stops || []) {
        const p = projectMap(stop, tr);
        baseCtx.beginPath(); baseCtx.arc(p[0], p[1], 3.2, 0, Math.PI * 2);
        baseCtx.fillStyle = '#f2f5f7'; baseCtx.fill();
        baseCtx.lineWidth = 1.4; baseCtx.strokeStyle = '#202a33'; baseCtx.stroke();
      }
      baseCtx.fillStyle = 'rgba(230, 239, 246, .8)'; baseCtx.font = 'bold 20px sans-serif'; baseCtx.textAlign = 'right'; baseCtx.fillText('N', w - 9, 23);
      baseCtx.strokeStyle = 'rgba(230, 239, 246, .8)'; baseCtx.lineWidth = 1.5;
      baseCtx.beginPath(); baseCtx.moveTo(w - 15, 31); baseCtx.lineTo(w - 15, 43); baseCtx.stroke();
      mapCache = { routeN: map.routeN, ...tr };
    }
    mapCtx.clearRect(0, 0, mapCanvas.width, mapCanvas.height);
    mapCtx.drawImage(mapBase, 0, 0);
    if (map.bus) {
      const p = projectMap(map.bus, mapCache);
      mapCtx.save(); mapCtx.translate(p[0], p[1]); mapCtx.rotate(map.bus[2]);
      mapCtx.beginPath(); mapCtx.moveTo(9, 0); mapCtx.lineTo(-5.5, -5); mapCtx.lineTo(-4, 0); mapCtx.lineTo(-5.5, 5); mapCtx.closePath();
      mapCtx.fillStyle = '#ffcf40'; mapCtx.strokeStyle = '#10171f'; mapCtx.lineWidth = 2.6; mapCtx.fill(); mapCtx.stroke();
      mapCtx.restore();
    }
  };
  const keys = new Set();
  const ACTIONS = { KeyP: 'auto', KeyC: 'camera', KeyR: 'reset', BracketLeft: 'prev', BracketRight: 'next', KeyH: 'horn' };
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    keys.add(e.code);
    if (ACTIONS[e.code]) onAction(ACTIONS[e.code]);
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  // mouse / touch drag: orbit the camera
  const drag = { on: false, x: 0, y: 0, dx: 0, dy: 0 };
  const canvas = document.getElementById('view');
  canvas.addEventListener('pointerdown', (e) => { drag.on = true; drag.x = e.clientX; drag.y = e.clientY; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (!drag.on) return; drag.dx += e.clientX - drag.x; drag.dy += e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; });
  canvas.addEventListener('pointerup', () => { drag.on = false; });
  // touch/mouse buttons: hold to drive, like the keyboard
  const held = new Set();
  for (const btn of root.querySelectorAll('.touch button')) {
    const key = btn.dataset.hold;
    const on = (e) => { e.preventDefault(); held.add(key); btn.setPointerCapture?.(e.pointerId); };
    const off = () => held.delete(key);
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
  }
  const down = (...codes) => codes.some((c) => keys.has(c));
  let last = {};
  return {
    input() {
      return {
        throttle: held.has('throttle') || down('KeyW', 'ArrowUp') ? 1 : 0,
        brake: held.has('brake') || down('KeyS', 'ArrowDown') ? 1 : 0,
        steer: (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0),
        handbrake: down('Space'),
      };
    },
    drag() { const d = { dx: drag.dx, dy: drag.dy }; drag.dx = 0; drag.dy = 0; return d; },
    set(s) {
      if (s.routeN !== last.routeN) el.n.textContent = s.routeN;
      if (s.routeName !== last.routeName) el.name.textContent = s.routeName;
      if (s.sub !== last.sub) el.sub.textContent = s.sub;
      if (s.stop !== last.stop) el.stop.textContent = s.stop;
      if (s.kmh !== last.kmh) el.v.textContent = s.kmh;
      if (s.mode !== last.mode) el.mode.textContent = s.mode;
      if (s.progress !== last.progress) el.bar.style.width = `${Math.round(s.progress * 100)}%`;
      drawMap(s.map);
      last = s;
    },
  };
}
