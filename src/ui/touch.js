// Сенсорное управление: виртуальный руль (слева) и педали (справа).
//
// Руль привязан к фактическому углу поворота колёс: рисуется повёрнутым ровно на столько,
// на сколько повёрнут руль в кабине, и всегда возвращается в центр, когда палец отпущен.
// Вправо тянем — колёса вправо (steer > 0, как клавиша D), влево — влево.
// Ход виртуального руля: полный ввод (руль до упора) — 260° на экране, как у настоящего руля
// троллейбуса (около 1.45 оборота от центра до упора).
const WHEEL_DEG = 260;
const STEER_RATIO = 5; // во сколько раз руль в кабине повёрнут сильнее колёс

const CSS = `
#touch { position: fixed; inset: 0; pointer-events: none; z-index: 40; display: none; }
#touch.on { display: block; }
#touch .wheel { position: absolute; left: 18px; bottom: 18px; width: 132px; height: 132px;
  pointer-events: auto; touch-action: none; }
#touch .wheel svg { width: 100%; height: 100%; filter: drop-shadow(0 6px 14px rgba(0,0,0,.45)); }
#touch .pedals { position: absolute; right: 18px; bottom: 18px; display: flex; gap: 12px;
  align-items: flex-end; pointer-events: auto; }
#touch .pedal { width: 74px; height: 74px; border-radius: 18px; border: 1px solid rgba(255,255,255,.18);
  background: rgba(16,22,30,.86); color: #e9eef4; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 2px; touch-action: none;
  font: 600 11px/1 "Segoe UI", Arial, sans-serif; letter-spacing: .04em; }
#touch .pedal b { font-size: 22px; font-weight: 700; line-height: 1; }
#touch .pedal.on { background: rgba(255,207,64,.3); border-color: rgba(255,207,64,.7); }
#touch .pedal.brake.on { background: rgba(226,80,70,.34); border-color: rgba(226,80,70,.75); }
#touch .hint { position: absolute; left: 50%; transform: translateX(-50%); bottom: 12px; color: #cfdae4;
  font: 12px/1.2 "Segoe UI", Arial, sans-serif; background: rgba(16,22,30,.7); padding: 6px 12px;
  border-radius: 999px; opacity: 0; transition: opacity .3s; }
#touch .hint.show { opacity: 1; }
@media (max-height: 420px) {
  #touch .wheel { width: 104px; height: 104px; left: 12px; bottom: 10px; }
  #touch .pedals { right: 12px; bottom: 10px; gap: 8px; }
  #touch .pedal { width: 62px; height: 62px; }
  #touch .pedal b { font-size: 18px; }
}
`;

function wheelMarkup() {
  return `
  <div class="wheel" role="slider" aria-label="руль" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0">
    <svg viewBox="0 0 132 132">
      <circle cx="66" cy="66" r="60" fill="rgba(16,22,30,.82)" stroke="rgba(255,255,255,.16)" stroke-width="2"/>
      <g class="rim">
        <circle cx="66" cy="66" r="52" fill="none" stroke="#1d242b" stroke-width="13"/>
        <circle cx="66" cy="66" r="52" fill="none" stroke="#8e9aa5" stroke-width="2.5"/>
        <path d="M66 20 L66 112" stroke="#5d6a75" stroke-width="7" stroke-linecap="round"/>
        <path d="M20 66 L112 66" stroke="#5d6a75" stroke-width="7" stroke-linecap="round"/>
        <circle cx="66" cy="66" r="15" fill="#2a323a" stroke="#9aa6b1" stroke-width="2"/>
        <path d="M66 22 l-6 9 h12 z" fill="#ffcf40"/>
      </g>
    </svg>
  </div>`;
}

export function createTouchControls(root, { onUserInput } = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const host = document.createElement('div');
  host.id = 'touch';
  // показываем только на тач-устройствах: на десктопе руль и педали не нужны
  if ((navigator.maxTouchPoints || 0) > 0 || window.matchMedia?.('(pointer: coarse)').matches) host.classList.add('on');
  host.innerHTML = `
    ${wheelMarkup()}
    <div class="pedals">
      <button class="pedal brake" data-pedal="brake" aria-label="тормоз"><b>▼</b>ТОРМОЗ</button>
      <button class="pedal gas" data-pedal="throttle" aria-label="ход"><b>▲</b>ХОД</button>
    </div>
    <div class="hint">Тяните руль влево или вправо</div>`;
  root.appendChild(host);

  const wheelEl = host.querySelector('.wheel');
  const rim = host.querySelector('.rim');
  const hint = host.querySelector('.hint');

  // состояние: цель по рулю (ввод пользователя) и угол, который реально стоит на машине
  let targetSteer = 0; // −1..1
  let shownSteer = 0;  // −1..1, плавно догоняет цель
  let dragging = false;
  let lastX = 0;
  const pedals = { throttle: false, brake: false };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  wheelEl.addEventListener('pointerdown', (e) => {
    onUserInput?.();
    dragging = true;
    lastX = e.clientX;
    wheelEl.setPointerCapture(e.pointerId);
    hint.classList.add('show');
    setTimeout(() => hint.classList.remove('show'), 1400);
    e.preventDefault();
  });
  wheelEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    // полный ход руля — примерно 90 px движения пальца, с нелинейностью у центра
    const gain = 1 / 90;
    targetSteer = clamp(targetSteer + dx * gain, -1, 1);
    e.preventDefault();
  });
  const release = (e) => {
    if (!dragging) return;
    dragging = false;
    targetSteer = 0; // отпустили руль — он сразу возвращается к центру
    wheelEl.releasePointerCapture?.(e.pointerId);
  };
  wheelEl.addEventListener('pointerup', release);
  wheelEl.addEventListener('pointercancel', release);

  // двойной тап по рулю — быстро вернуть в центр
  wheelEl.addEventListener('dblclick', () => { targetSteer = 0; });

  for (const btn of host.querySelectorAll('.pedal')) {
    const name = btn.dataset.pedal;
    const on = (e) => { onUserInput?.(); pedals[name] = true; btn.classList.add('on'); btn.setPointerCapture?.(e.pointerId); e.preventDefault(); };
    const off = () => { pedals[name] = false; btn.classList.remove('on'); };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
  }

  return {
    // ввод для симуляции: руль −1..1 (плюс — вправо, как клавиша D)
    steer: () => targetSteer,
    throttle: () => (pedals.throttle ? 1 : 0),
    brake: () => (pedals.brake ? 1 : 0),
    // фактическое положение руля на машине: рисуем ровно его, чтобы экран совпадал с кабиной
    sync(steer, dt = 1 / 60) {
      // руль возвращается в центр, когда палец отпущен (как настоящий)
      if (!dragging && dt > 0) {
        // ~0.55 с на полный возврат в центр; у нуля сразу обнуляем, без дрожания
        const rate = 2.2 * dt;
        targetSteer = Math.abs(targetSteer) <= rate * 1.05 ? 0 : targetSteer - Math.sign(targetSteer) * rate;
      }
      const k = Math.min(1, dt * 14);
      shownSteer += (steer - shownSteer) * k;
      if (Math.abs(steer - shownSteer) < 0.002) shownSteer = steer;
      rim.setAttribute('transform', `rotate(${(shownSteer * WHEEL_DEG).toFixed(2)} 66 66)`);
      wheelEl.setAttribute('aria-valuenow', shownSteer.toFixed(2));
    },
    destroy() { host.remove(); },
  };
}

export { WHEEL_DEG, STEER_RATIO };
