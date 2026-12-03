// Dev tool: screenshot a page of the running dev server with headless Chromium (software WebGL).
// usage: node tools/shot.mjs <url> <out.png> [width] [height] [waitExpr] [timeoutMs]
import { chromium } from 'playwright';

const [url, out, w = '1280', h = '720', waitExpr = 'window.__ready === true', timeout = '240000'] = process.argv.slice(2);
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() !== 'debug') console.log(`[${m.type()}]`, m.text().slice(0, 600)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 800)));
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(waitExpr, null, { timeout: +timeout });
  await page.screenshot({ path: out });
  console.log('saved', out);
} catch (e) {
  console.log('[shot error]', e.message.slice(0, 800));
  try { await page.screenshot({ path: out }); } catch { /* ignore */ }
}
await browser.close();
