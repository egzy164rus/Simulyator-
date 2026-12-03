// Конфигурация PWA. Подключается только на production-сборке (см. vite.config.js в корне).
import { VitePWA } from 'vite-plugin-pwa';

// Базовый путь публикации: '/' для своего домена, '/repo/' для GitHub Pages.
const base = process.env.PWA_BASE || '/';
const at = (p) => `${base.replace(/\/$/, '')}/${p}`;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Service worker сериализуется в текст, поэтому в нём нельзя использовать замыкания:
// передаём готовые RegExp, а не функции, читающие внешние переменные.
const assetsRe = new RegExp(
  `${escRe(at(''))}assets/.*\\.(?:jpg|jpeg|png|webp|hdr|glb|gltf|bin|ktx2|json|mp3|ogg)$`,
);
// навигационные запросы: любые GET-документы и корень сайта
const navRe = new RegExp(`^${escRe(at(''))}(?:index\\.html)?$`);

export const pwa = VitePWA({
  registerType: 'autoUpdate',
  injectRegister: false, // регистрацию делаем вручную из src/app/pwa.js
  base,
  scope: base,
  manifest: {
    id: base,
    name: 'Зареченск — троллейбусный симулятор',
    short_name: 'Зареченск',
    description:
      'Симулятор водителя троллейбуса: 14 маршрутов, контактная сеть, светофоры и город Зареченск. Работает офлайн после первой загрузки.',
    lang: 'ru',
    dir: 'ltr',
    start_url: base,
    scope: base,
    display: 'fullscreen',
    display_override: ['fullscreen', 'standalone', 'minimal-ui'],
    orientation: 'landscape',
    background_color: '#0b0f14',
    theme_color: '#10161e',
    categories: ['games', 'simulation'],
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // быстрое действие при долгом нажатии на иконку
    shortcuts: [
      { name: 'За руль', short_name: 'Играть', url: base, icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
    ],
  },
  workbox: {
    // ассеты игры тяжёлые: текстуры 2K, HDRI и glTF (~170 МБ)
    maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
    // иконки (включая maskable и favicon) тоже в precache: офлайн-установка и запуск без сети
    globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
    navigateFallback: at('index.html'),
    cleanupOutdatedCaches: true,
    clientsClaim: true,
    skipWaiting: true,
    runtimeCaching: [
      {
        // текстуры, HDRI и модели (~170 МБ): cache-first, они неизменяемы
        urlPattern: assetsRe,
        handler: 'CacheFirst',
        options: {
          cacheName: 'zarechensk-assets',
          cacheableResponse: { statuses: [0, 200] },
          expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: false },
        },
      },
      {
        urlPattern: navRe,
        handler: 'NetworkFirst',
        options: {
          cacheName: 'zarechensk-pages',
          networkTimeoutSeconds: 4,
          cacheableResponse: { statuses: [0, 200] },
        },
      },
    ],
  },
  devOptions: { enabled: false },
});

// Только для production-сборки: в `npm run dev` Vite передаёт command 'serve'.
export const pwaPlugins = (env) => (env.command === 'build' ? [pwa] : []);
