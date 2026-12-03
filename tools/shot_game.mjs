// Снимки игры в headless-браузере (лёгкий режим: ?notex=1 — без текстур, иначе не хватает памяти).
// node tools/shot_game.mjs <outPrefix> <t секунд> [cam:x,y,z,tx,ty,tz] [viewport WxH]
import { chromium } from 'playwright';

const prefix = process.argv[2] || '/tmp/game';
const t = process.argv[3] || '9';
const cam = process.argv[4] || '';
const vp = (process.argv[5] || '900x520').split('x').map(Number);
const url = `http://localhost:4173/?q=low&notex=1&shot=1&t=${t}${cam ? `&cam=${cam}` : ''}`;

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: vp[0], height: vp[1] } });
page.on('pageerror', (e) => console.error('pageerror:', String(e).slice(0, 160)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 150000 });
const err = await page.evaluate(() => window.__error);
if (err) { console.error('сцена не собралась:', String(err).slice(0, 200)); process.exit(1); }
await page.waitForTimeout(400);
await page.screenshot({ path: `${prefix}.png` });
console.log('снято', `${prefix}.png`, 's≈', await page.evaluate(() => Math.round(window.__app.drive.s)));
await browser.close();
