// Проверка PWA в реальном браузере: манифест, service worker, офлайн-режим, критерии установки.
// Использование: node tools/check_pwa.mjs [url]
// Примечание: в headless-браузере полная сцена города может не поместиться в память,
// поэтому проверяются именно PWA-механизмы (манифест, кэш, офлайн), а не геймплей.
import { chromium } from 'playwright';

// ?q=low — облегчённая графика: в headless-браузере полный город не помещается в память
const url = process.argv[2] || 'http://localhost:4173/?q=low';
const origin = new URL(url).origin;
const fail = (msg) => { console.error('✗ ' + msg); process.exitCode = 1; };
const ok = (msg) => console.log('✓ ' + msg);

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 640, height: 400 } });
const page = await context.newPage();
page.on('pageerror', (e) => console.error('• ошибка страницы: ' + String(e).slice(0, 200)));

// 1. документ и манифест
await page.goto(url, { waitUntil: 'domcontentloaded' });
const cdp = await context.newCDPSession(page);
const manifest = await cdp.send('Page.getAppManifest');
if (manifest.errors?.length) fail('манифест: ' + JSON.stringify(manifest.errors));
if (!manifest.url) fail('в документе нет ссылки rel=manifest');
const m = JSON.parse(manifest.data || '{}');
for (const field of ['name', 'short_name', 'start_url', 'display', 'icons']) {
  if (!m[field]) fail(`в манифесте нет поля ${field}`);
}
if (!(m.icons || []).some((i) => String(i.purpose || '').includes('maskable'))) fail('нет maskable-иконки');
ok(`манифест: ${m.name} / display=${m.display} / icons=${m.icons.length} / start_url=${m.start_url}`);

for (const icon of m.icons) {
  const res = await context.request.get(new URL(icon.src, url).toString());
  if (!res.ok()) fail(`иконка ${icon.src} → HTTP ${res.status()}`);
}
ok(`${m.icons.length} иконок доступны`);

// 2. service worker берёт управление
await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 90000 });
const reg = await page.evaluate(async () => {
  const r = await navigator.serviceWorker.getRegistration();
  const cacheNames = 'caches' in window ? await caches.keys() : [];
  // имя precache-кэша строится из scope (при вложенном base это не просто origin + '/')
  const precacheName = cacheNames.find((n) => n.startsWith('workbox-precache') && n.includes(new URL(r?.scope ?? location.origin + '/').pathname));
  const precache = precacheName ? await (await caches.open(precacheName)).keys() : [];
  return { scope: r?.scope ?? null, state: r?.active?.state ?? null, cacheNames, precacheName, precache: precache.map((k) => new URL(k.url).pathname) };
});
ok(`service worker активен (${reg.state}), scope=${reg.scope}`);
ok(`кэши: ${reg.cacheNames.join(', ') || '—'}`);
const hasBundle = reg.precache.some((p) => /\.js$/.test(p));
const hasIndex = reg.precache.some((p) => /index\.html$/.test(p));
if (hasIndex && hasBundle) ok(`в precache «${reg.precacheName}» ${reg.precache.length} записей, включая index.html и JS-бандл`);
else fail('precache неполный: ' + reg.precache.join(', '));

// 3. критерии установки (Chrome)
try {
  const check = await cdp.send('Page.getInstallabilityErrors');
  if (check.installabilityErrors?.length) fail('не проходит установку: ' + JSON.stringify(check.installabilityErrors));
  else ok('Chrome считает приложение устанавливаемым');
} catch (e) {
  console.warn('• Page.getInstallabilityErrors недоступен: ' + e.message);
}

// 4. тяжёлый ассет попадает в runtime-кэш (cache-first для /assets/)
// отдельная лёгкая страница под тем же scope: сама сцена города в headless-браузере падает по памяти
const light = await context.newPage();
await light.goto(new URL('manifest.webmanifest', url).toString(), { waitUntil: 'domcontentloaded' });
const asset = new URL('assets/textures/pavement_03/pavement_03_diff_2k.jpg', new URL('./', url)).pathname;
// запись в CacheFirst-кэш завершается асинхронно после ответа, поэтому опрашиваем с паузой
let cached = { status: 0, bytes: 0, withAsset: [] };
for (let attempt = 0; attempt < 8; attempt++) {
  cached = await light.evaluate(async (src) => {
    const res = await fetch(src);
    const blob = await res.blob();
    const names = await caches.keys();
    const withAsset = [];
    for (const name of names) {
      const cache = await caches.open(name);
      if (await cache.match(new URL(src, location.origin).toString())) withAsset.push(name);
    }
    return { status: res.status, bytes: blob.size, withAsset };
  }, asset);
  if (cached.withAsset.length) break;
  await new Promise((r) => setTimeout(r, 500));
}
if (cached.status === 200 && cached.withAsset.length) ok(`ассет ${asset} (${Math.round(cached.bytes / 1024)} КБ) закэширован → ${cached.withAsset.join(', ')}`);
else fail(`ассет не закэширован (HTTP ${cached.status}, кэши: ${cached.withAsset.join(', ') || '—'})`);

// 5. офлайн: документ и бандл отдаются из кэша
await context.setOffline(true);
const offline = await context.newPage();
try {
  await offline.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const title = await offline.title();
  if (/Зареченск/.test(title)) ok(`офлайн: документ из кэша («${title}»)`);
  else fail('офлайн: неожиданный заголовок «' + title + '»');

  const res = await offline.evaluate(async (src) => (await fetch(src)).status, asset);
  if (res === 200) ok('офлайн: тяжёлая текстура отдана из кэша');
  else fail('офлайн: текстура недоступна, HTTP ' + res);

  const bundle = await offline.evaluate(async () => {
    const src = document.querySelector('script[type=module]')?.getAttribute('src');
    return { src, status: (await fetch(src)).status };
  });
  if (bundle.status === 200) ok(`офлайн: JS-бандл ${bundle.src} доступен`);
  else fail('офлайн: JS-бандл недоступен, HTTP ' + bundle.status);
} catch (e) {
  fail('офлайн-перезагрузка не удалась: ' + e.message);
} finally {
  await context.setOffline(false);
}

await browser.close();
console.log(process.exitCode ? '\nPWA: есть замечания' : '\nPWA: всё в порядке');
