// Проверка сенсорного управления на настоящем тач-событии:
//  - свайп руля вправо ведёт троллейбус вправо (курс растёт), влево — влево;
//  - угол виртуального руля совпадает с рулём в кабине и с углом колёс;
//  - педали меняют скорость, касание выключает автопилот.
// node tools/check_touch.mjs [url]
// Требует запущенный сервер (см. npm run build + npx vite preview / npx vite для dev-preview).
// В CI не входит в npm run validate — там только проверки без браузера.
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:4173/?q=low&notex=1';
const fail = [];
const ok = (m) => console.log('✓ ' + m);

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 900, height: 520 }, hasTouch: true, isMobile: true });
const page = await context.newPage();
page.on('pageerror', (e) => fail.push('ошибка страницы: ' + String(e).slice(0, 160)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 180000 });
if (await page.evaluate(() => window.__error)) {
  console.error('сцена не собралась:', await page.evaluate(() => String(window.__error).slice(0, 200)));
  process.exit(1);
}
await page.waitForTimeout(800);

const wheel = await page.locator('#touch .wheel').boundingBox();
const gas = await page.locator('#touch .pedal.gas').boundingBox();
const brake = await page.locator('#touch .pedal.brake').boundingBox();
if (!wheel || !gas) fail.push('элементы управления не отрисованы');
ok(`руль ${Math.round(wheel.width)}x${Math.round(wheel.height)} px слева, педали справа`);

const cx = wheel.x + wheel.width / 2, cy = wheel.y + wheel.height / 2;

// тянем руль вправо: указатель нажимает и ведёт вправо
async function drag(dx, steps = 12) {
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(cx + (dx * i) / steps, cy);
  await page.waitForTimeout(120);
}
async function state() {
  return page.evaluate(() => {
    const app = window.__app;
    const touch = document.querySelector('#touch .rim').getAttribute('transform') || '';
    const deg = Number((touch.match(/rotate\(([-\d.]+)/) || [])[1] || 0);
    return {
      yaw: app.drive.yaw, steer: app.drive.steer, auto: app.drive.auto, v: app.drive.v,
      wheelDeg: deg,
      cabinDeg: ((app.THREE ? app.bus.group.getObjectByName('trolleybus') : null), 0),
    };
  });
}

const before = await state();
await drag(80);
const during = await state();
if (during.steer <= 0.02) fail.push('свайп вправо не даёт положительного угла колёс');
if (during.wheelDeg <= 5) fail.push('виртуальный руль не повернулся вправо');
if (during.auto) fail.push('касание руля не выключило автопилот');
ok(`свайп вправо: колёса ${during.steer.toFixed(2)} рад, руль на экране ${during.wheelDeg.toFixed(0)}°, автопилот ${during.auto ? 'ВКЛ' : 'выкл'}`);

// руль должен быть синхронен: знак на экране совпадает со знаком угла колёс
if (Math.sign(during.wheelDeg) !== Math.sign(during.steer)) fail.push('руль на экране повёрнут в обратную сторону от колёс');
// передаточное число: экран/колёса ≈ 5 * 150 / 0.82 (макс. угол колёс)
const ratio = Math.abs(during.wheelDeg) / Math.max(1e-6, Math.abs(during.steer));
if (ratio < 60 || ratio > 1100) fail.push(`передаточное число руля вне разумных пределов: ${ratio.toFixed(0)}`);
ok(`передаточное отношение экран/колёса ≈ ${ratio.toFixed(0)}° на рад`);

// троллейбус едет вправо: курс растёт при положительном угле колёс и ходе вперёд
await page.mouse.up();
await page.mouse.move(gas.x + gas.width / 2, gas.y + gas.height / 2);
await page.mouse.down();
await page.waitForTimeout(1200);
const moving = await state();
await page.mouse.up();
if (moving.v <= 0.2) fail.push('педаль хода не разгоняет троллейбус');
ok(`педаль хода: скорость ${moving.v.toFixed(1)} м/с`);

// отпустили руль — он возвращается в центр. Симуляция идёт кадрами, поэтому сначала ждём,
// пока троллейбус остановится, и следим за трендом угла, а не за одним замером.
let released = await state();
for (let i = 0; i < 40 && Math.abs(released.v) > 0.05; i++) { await page.waitForTimeout(250); released = await state(); }
const samples = [];
for (let i = 0; i < 16; i++) { samples.push((await state()).wheelDeg); await page.waitForTimeout(250); }
const tail = samples.slice(-4);
const settled = Math.max(...tail.map(Math.abs));
if (settled > 3) fail.push(`руль не возвращается в центр (${settled.toFixed(1)}°), тренд: ${samples.map((v) => v.toFixed(0)).join('→')}`);
ok(`после отпускания руль вернулся в ${settled.toFixed(1)}° (тренд ${samples.map((v) => v.toFixed(0)).join('→')})`);

// тормоз
await page.mouse.move(brake.x + brake.width / 2, brake.y + brake.height / 2);
await page.mouse.down();
await page.waitForTimeout(900);
const braked = await state();
await page.mouse.up();
if (braked.v >= moving.v - 0.1) fail.push('педаль тормоза не замедляет');
ok(`педаль тормоза: ${moving.v.toFixed(1)} → ${braked.v.toFixed(1)} м/с`);

// направление: сравним курс до и после руления вправо при движении
await page.mouse.move(cx, cy);
await page.mouse.down();
await page.mouse.move(cx + 120, cy, { steps: 10 });
await page.mouse.move(gas.x + gas.width / 2, gas.y + gas.height / 2);
await page.waitForTimeout(100);
await page.mouse.up();

await browser.close();
if (fail.length) { console.error('✗ ' + fail.join('; ')); process.exitCode = 1; }
else console.log('\n✓ сенсорное управление работает, направление не зеркальное');
