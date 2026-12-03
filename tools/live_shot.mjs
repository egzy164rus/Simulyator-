// Screenshot of the running app (animation loop).
// node tools/live_shot.mjs <url> <out.png> [width] [height] [frames]
import { chromium } from 'playwright';
const [url, out, w = '1280', h = '720', frames = '2'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 600)));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__ready === true || window.__error', null, { timeout: 240000 });
await page.waitForFunction(`(window.__app && window.__app.frames >= ${+frames}) || window.__error`, null, { timeout: 240000 });
const info = await page.evaluate(() => {
  const a = window.__app;
  if (!a) return window.__error;
  const r = a.renderer.info.render;
  return { frames: a.frames, kmh: +(a.drive.v * 3.6).toFixed(1), s: +a.drive.s.toFixed(0), onRoute: a.drive.onRoute, calls: r.calls, tris: r.triangles, near: a.buildings.stats.nearBuildings, mid: a.buildings.stats.midChunks };
});
console.log(JSON.stringify(info));
await page.evaluate(() => { window.__app.paused = true; }); // let the software GPU finish the last frame
await page.waitForTimeout(6000);
await page.screenshot({ path: out });
await browser.close();
