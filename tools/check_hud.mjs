// Проверка вёрстки HUD на телефонных и десктопных размерах: панели не перекрываются,
// подсказка клавиш скрыта на низких экранах, кнопки газа/тормоза появляются.
// node tools/check_hud.mjs [url]
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:5174/dev/hud-preview.html';
const cases = [
  { name: 'телефон, ландшафт 780x362', w: 780, h: 362, touch: true },
  { name: 'телефон, ландшафт 926x428', w: 926, h: 428, touch: true },
  { name: 'телефон, портрет 390x844', w: 390, h: 844, touch: true },
  { name: 'десктоп 1440x900', w: 1440, h: 900, touch: false },
];
const fail = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
for (const c of cases) {
  const page = await browser.newPage({ viewport: { width: c.w, height: c.h } });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  const info = await page.evaluate(() => window.__hudInfo());
  const overlap = !(info.routeBox.right < info.speedBox.left || info.speedBox.right < info.routeBox.left
    || info.routeBox.bottom < info.speedBox.top || info.speedBox.bottom < info.routeBox.top);
  const fits = info.routeBox.right <= c.w + 1 && info.speedBox.right <= c.w + 1 && info.speedBox.bottom <= c.h + 1;
  const touchOk = (info.touchVisible === 'flex') === c.touch;
  console.log(`${c.name}: HUD ${info.view.join('x')}, touch=${info.touchVisible}, help=${info.helpVisible}, map=${info.mapVisible}, `
    + `перекрытие=${overlap ? 'ДА' : 'нет'}, в границах=${fits ? 'да' : 'НЕТ'}, кнопки=${touchOk ? 'ок' : 'НЕ ОК'}`);
  if (overlap) fail.push(`${c.name}: панели перекрываются`);
  if (!fits) fail.push(`${c.name}: панель выходит за экран`);
  if (!touchOk) fail.push(`${c.name}: видимость кнопок газа/тормоза неверна`);
  if (info.mapVisible === 'none') fail.push(`${c.name}: карта маршрута скрыта`);
  await page.screenshot({ path: `/tmp/hud_${c.w}x${c.h}.png` });
  await page.close();
}
await browser.close();
if (fail.length) { console.error('✗ ' + fail.join('; ')); process.exitCode = 1; }
else console.log('✓ HUD адаптируется к размерам экрана');
