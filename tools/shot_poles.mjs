// Скриншоты лёгкого превью штанг (dev/poles-preview.html) в четырёх ракурсах + числовая проверка.
// node tools/shot_poles.mjs [url] [outPrefix]
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:5174/dev/poles-preview.html';
const prefix = process.argv[3] || '/tmp/poles';
const views = ['rear', 'top', 'side', 'online'];

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 120000 })
  .catch(() => {});
if (await page.evaluate(() => window.__error)) {
  console.error('ошибка:', await page.evaluate(() => window.__error));
  await browser.close();
  process.exit(1);
}
const info = await page.evaluate(() => window.__info());
console.log('штанги:', JSON.stringify(info));

for (const name of views) {
  await page.evaluate((v) => window.__view(v), name);
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${prefix}_${name}.png` });
  console.log('снято', `${prefix}_${name}.png`);
}
if (errors.length) console.error('ошибки страницы:', errors.join(' | '));
await browser.close();
