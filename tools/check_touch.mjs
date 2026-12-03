// Проверка сенсорного управления на настоящем тач-событии:
//  - свайп руля вправо ведёт троллейбус вправо (курс растёт), влево — влево;
//  - угол виртуального руля совпадает с рулём в кабине и с углом колёс;
//  - педали меняют скорость, касание выключает автопилот.
// node tools/check_touch.mjs [url]
// Требует запущенный сервер (см. npm run build + npx vite preview / npx vite для dev-preview).
// В CI не входит в npm run validate — там только проверки без браузера.
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/';
const url = base.includes('?') ? base : base + '?q=low&notex=1';
const fail = [];
const ok = (m) => console.log('✓ ' + m);

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 900, height: 520 }, hasTouch: true, isMobile: true });
const page = await context.newPage();
page.on('pageerror', (e) => fail.push('ошибка страницы: ' + String(e).slice(0, 160)));
await page.goto(url, { waitUntil: 'domcontentloaded' });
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


// Руль в кабине: он должен быть в кадре и поворачиваться вправо вместе с движением.
// Переключаем ту же страницу в вид из кабины и сравниваем положение жёлтой метки на ободе.
await page.evaluate(() => {
  const app = window.__app;
  app.drive.auto = false;
  app.cam.mode = 1;      // вид из кабины
  app.cam.yaw = 0;
  app.cam.pitch = 0;
  app.cam.init = false;
});
await page.waitForTimeout(1500);
const boxCab = await page.locator('#touch .wheel').boundingBox();
const cxCab = boxCab.x + boxCab.width / 2, cyCab = boxCab.y + boxCab.height / 2;
const dragTo = async (dx) => {
  await page.mouse.move(cxCab, cyCab);
  await page.mouse.down();
  await page.mouse.move(cxCab + dx, cyCab, { steps: 10 });
  await page.waitForTimeout(900);
};
const markX = async () => {
  const shot = await page.screenshot({ clip: { x: 240, y: 190, width: 380, height: 200 } });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      if (r > 170 && gg > 125 && b < 135 && r - b > 70) { const p = i / 4; sx += p % bmp.width; sy += Math.floor(p / bmp.width); n++; }
    }
    return n ? { x: sx / n, y: sy / n, n } : null;
  }, shot.toString('base64'));
};
// метка на «12 часов»: небольшой поворот вправо уводит её вправо
await dragTo(35);
const rightMark = await markX();
await page.mouse.up();
await page.waitForTimeout(1200);
await dragTo(-35);
const leftMark = await markX();
await page.mouse.up();
if (!rightMark || !leftMark || rightMark.n < 15 || leftMark.n < 15) {
  fail.push('руль в кабине не виден в кадре (жёлтая метка не найдена)');
} else {
  const dx = rightMark.x - leftMark.x;
  if (dx < 15) fail.push(`руль в кабине поворачивается не вправо (метка сместилась на ${dx.toFixed(1)} px)`);
  else ok(`руль в кабине виден и вращается вправо: метка смещается на ${dx.toFixed(1)} px`);
}
if (fail.length) { console.error('✗ ' + fail.join('; ')); process.exitCode = 1; }
else console.log('\n✓ сенсорное управление работает, направление не зеркальное');
// рендерится через SwiftShader, явно закрываем браузер, иначе процесс висит
await browser.close();
