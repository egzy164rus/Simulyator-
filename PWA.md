# Публикация «Зареченска» как PWA

**Живой адрес:** https://egzy164rus.github.io/Simulyator-/ (GitHub Pages, публикуется workflow из `main`).
Проверено на живом сайте: манифест, 4 иконки, service worker в scope `/Simulyator-/`,
precache оболочки, кэширование текстур, офлайн-перезагрузка, признание Chrome устанавливаемым.

Игра собирается в устанавливаемое веб-приложение: отдельное окно без адресной строки,
иконка на телефоне и десктопе, работа офлайн после первой загрузки.

## Что добавлено

| Файл | Назначение |
| --- | --- |
| `vite-pwa.config.js` | манифест, Workbox-стратегии, иконки; подключается только на production-сборке |
| `vite.config.js` | `base` из `PWA_BASE`, подключение плагина |
| `src/app/pwa.js` | регистрация service worker, индикатор офлайна, кнопка «Установить игру» |
| `tools/check_pwa.mjs` | проверка манифеста, SW, кэша и офлайн-перезагрузки в headless Chromium |
| `public/icons/*`, `public/favicon.ico` | иконки 192/512, maskable-версии, apple-touch-icon |
| `pwa-src/icon-1024.png` | исходник иконки (в сборку не попадает) |
| `.github/workflows/deploy-pwa.yml` | сборка и публикация на GitHub Pages при push в `main` |

Манифест: `display: fullscreen` (с откатом на standalone), `orientation: landscape`,
`theme_color: #10161e`, `background_color: #0b0f14`, `lang: ru`, ярлык «За руль».

## Кэширование

- **precache** (около 1,4 МБ): `index.html`, JS-бандл, workbox, манифест и все иконки — приложение
  открывается без сети сразу после первого визита.
- **`zarechensk-assets`** — CacheFirst для `/assets/*` (текстуры 2K, HDRI, glTF, ~170 МБ):
  ассеты неизменяемы, поэтому берутся из кэша мгновенно и переживают 180 дней.
  Лимит на файл поднят до 32 МБ, иначе Workbox отбрасывает крупные `.bin` и текстуры.
- **`zarechensk-pages`** — NetworkFirst для навигации: свежий HTML, если сеть есть,
  иначе документ из кэша.
- `cleanupOutdatedCaches`, `skipWaiting`, `clientsClaim` — новая версия подхватывается без ручной чистки кэша.

Первый запуск скачивает игру с сервера; дальше все модели и текстуры уже локальные.
Полный офлайн-прогрев всех 170 МБ намеренно не форсируется, чтобы не забивать хранилище
пользователя, — ассеты кэшируются по мере использования.

## Локальная проверка

```bash
npm run build            # сборка PWA (service worker только в production)
npm run preview          # http://localhost:4173/
npm run check:pwa        # манифест + SW + кэш + офлайн-перезагрузка
```

`check:pwa` проверяет: манифест разобран, 4 иконки отдаются, SW активен, в precache есть
`index.html` и бандл, Chrome считает приложение устанавливаемым, тяжёлая текстура попадает
в `zarechensk-assets`, документ/бандл/текстура доступны при выключенной сети.

## Публикация на GitHub Pages

1. В репозитории: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Push в `main` — workflow соберёт проект с `PWA_BASE=/<repo>/` и опубликует `dist`.
3. Адрес: `https://<owner>.github.io/<repo>/`.

Сборка под вложенный путь проверена локально (`PWA_BASE=/Simulyator-/ npm run build`,
отдача через подкаталог: манифест, scope, SW и офлайн-режим корректны).

Любой другой статический хостинг (Netlify, Cloudflare Pages, `npx serve dist`) работает так же:
важны HTTPS и то, что `base` совпадает с реальным путём публикации.

```bash
PWA_BASE=/ npm run build   # публикация в корень домена
```

## Установка

- **Android/Chrome**: кнопка «Установить игру» в правом нижнем углу или меню → «Установить приложение».
- **Desktop Chrome/Edge**: иконка установки в адресной строке.
- **iOS/Safari**: «Поделиться» → «На экран Домой» (используется `apple-touch-icon`).

## Ограничения

- Нужен HTTPS (или `localhost`) — иначе service worker не регистрируется.
- В iOS PWA данные могут вытесняться при нехватке места; игра перезагрузит ассеты из сети.
- `?q=low|medium|high` управляет качеством графики; на слабых устройствах полезен `?q=low`.
