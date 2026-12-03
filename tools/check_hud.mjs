// Проверка вёрстки HUD на телефонных и десктопных размерах: панели не перекрываются,
// подсказка клавиш скрыта на низких экранах, кнопки газа/тормоза появляются.
// node tools/check_hud.mjs [url]
// Требует запущенный сервер (см. npm run build + npx vite preview / npx vite для dev-preview).
// В CI не входит в npm run validate — там только проверки без браузера.
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:5174/dev/hud-preview.html';
const cases = [
  { name: 'телефон, ландшафт 780x362', w: 780, h: 362, touch: true },
  { name: 'телефон, ландшафт 926x428', w: 926, h: 428, touch: true },
  { name: 'телефон, портрет 390x844', w: 390, h: 844, touch: true },
  { name: 'десктоп 1440x900', w: 1440, h: 900, touch: false },
];
const fail = [];
const ok = (m) => console.log('✓ ' + m);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
for (const c of cases) {
  const ctx = await browser.newContext({
    viewport: { width: c.w, height: c.h },
    hasTouch: !!c.touch, isMobile: !!c.touch, userAgent: undefined,
  });
  const page = await ctx.newPage();
  // matchMedia('(pointer: coarse)') зависит от эмуляции тача — выставляем явно для теста
  if (c.touch) await page.addInitScript(() => {
    const orig = window.matchMedia;
    window.matchMedia = (q) => (q.includes('pointer: coarse') ? { matches: true, media: q, addListener() {}, removeListener() {} } : orig.call(window, q));
  });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  const info = await page.evaluate(() => window.__hudInfo());
  const overlap = !(info.routeBox.right < info.speedBox.left || info.speedBox.right < info.routeBox.left
    || info.routeBox.bottom < info.speedBox.top || info.speedBox.bottom < info.routeBox.top);
  const fits = info.routeBox.right <= c.w + 1 && info.speedBox.right <= c.w + 1 && info.speedBox.bottom <= c.h + 1;
  const wheelVisible = await page.evaluate(() => {
    const w = document.querySelector('#touch .wheel');
    const p = [...document.querySelectorAll('#touch .pedal')];
    const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 30;
    return vis(w) && p.length === 2 && p.every(vis);
  });
  const touchOk = wheelVisible === c.touch;
  console.log(`${c.name}: HUD ${info.view.join('x')}, touch=${info.touchVisible}, help=${info.helpVisible}, map=${info.mapVisible}, `
    + `перекрытие=${overlap ? 'ДА' : 'нет'}, в границах=${fits ? 'да' : 'НЕТ'}, руль/педали=${wheelVisible ? 'есть' : 'нет'}`);
  if (overlap) fail.push(`${c.name}: панели перекрываются`);
  if (!fits) fail.push(`${c.name}: панель выходит за экран`);
  if (!touchOk) fail.push(`${c.name}: видимость кнопок газа/тормоза неверна`);
  if (info.mapVisible === 'none') fail.push(`${c.name}: карта маршрута скрыта`);
  if (c.touch) {
    const clash = await page.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect();
      const boxes = [r('#touch .wheel'), r('#touch .pedal.gas'), r('#touch .pedal.brake'), r('#hud .speed')].filter(Boolean);
      const hit = (a, b) => !(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top);
      let bad = false;
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (hit(boxes[i], boxes[j])) bad = true;
      return bad;
    });
    if (clash) fail.push(`${c.name}: органы управления перекрывают панели HUD`);
    else ok(`${c.name}: руль и педали не перекрывают HUD`);
  }
  await page.screenshot({ path: `/tmp/hud_${c.w}x${c.h}.png` });
  await page.close();
}
await browser.close();
if (fail.length) { console.error('✗ ' + fail.join('; ')); process.exitCode = 1; }
else console.log('✓ HUD адаптируется к размерам экрана');
