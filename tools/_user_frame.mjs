// Воспроизводит кадр пользователя: маршрут 1, s≈137, полноценные текстуры, вертикальный телефон.
import { chromium } from 'playwright';
const out = process.argv[2] || '/tmp/user_frame.png';
// без текстур: полноценная сцена роняет headless-браузер, геометрия при этом та же
const url = 'http://localhost:4173/?q=low&notex=1&shot=1&t=12';
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 720, height: 1440 }, deviceScaleFactor: 0.5, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.error('pageerror:', String(e).slice(0, 200)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 240000 });
const err = await page.evaluate(() => window.__error);
if (err) { console.error('сцена не собралась:', String(err).slice(0, 300)); process.exit(1); }
await page.waitForTimeout(600);
await page.screenshot({ path: out });
console.log('снято', out, 's≈', await page.evaluate(() => Math.round(window.__app.drive.s)), 'route', await page.evaluate(() => window.__app.drive.route));
await browser.close();
