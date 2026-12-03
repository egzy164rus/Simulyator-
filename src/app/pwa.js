// Регистрация service worker + индикаторы «онлайн/офлайн» и «можно установить».
// В dev-режиме не делает ничего.
const isProd = import.meta.env.PROD;

function chip(text, { action, onClick, tone = 'info' } = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  el.dataset.tone = tone;
  // на тач-устройствах снизу справа стоят педали — плашку уводим наверх по центру
  const touchMode = (navigator.maxTouchPoints || 0) > 0 || matchMedia('(pointer: coarse)').matches;
  Object.assign(el.style, {
    position: 'fixed',
    ...(touchMode
      ? { left: '50%', transform: 'translateX(-50%)', top: '8px', bottom: 'auto' }
      : { right: '14px', bottom: '14px' }),
    zIndex: 60,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '9px 14px',
    borderRadius: '999px',
    border: '1px solid rgba(255,255,255,0.16)',
    background: 'rgba(16,22,30,0.9)',
    color: '#e9eef4',
    font: '13px/1.2 "Segoe UI", "Noto Sans", Arial, sans-serif',
    cursor: action ? 'pointer' : 'default',
    boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
    backdropFilter: 'blur(6px)',
    pointerEvents: action ? 'auto' : 'none',
    opacity: '0',
    transition: 'opacity .25s',
  });
  if (action) {
    el.addEventListener('click', () => onClick?.(el));
  }
  document.body.appendChild(el);
  requestAnimationFrame(() => { el.style.opacity = '1'; });
  return el;
}

function hide(el, ms = 0) {
  if (!el) return;
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, ms);
}

// кнопка «Установить приложение» (Chrome/Edge/Android)
function watchInstallPrompt() {
  let prompt = null;
  let button = null;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event;
    if (button) return;
    button = chip('Установить игру', {
      action: true,
      onClick: async (el) => {
        el.remove();
        button = null;
        if (!prompt) return;
        prompt.prompt();
        await prompt.userChoice.catch(() => {});
        prompt = null;
      },
    });
    hide(button, 20000);
  });

  window.addEventListener('appinstalled', () => {
    hide(button, 0);
    button = null;
    prompt = null;
  });
}

// индикатор потери сети — игра уже загружена и продолжает работать
function watchConnectivity() {
  let el = null;
  const show = () => {
    if (el) return;
    el = chip('Офлайн — игра продолжается', { tone: 'warn' });
    el.style.background = 'rgba(60,42,14,0.92)';
    el.style.borderColor = 'rgba(255,207,64,0.45)';
  };
  const clear = () => { hide(el, 1200); el = null; };
  window.addEventListener('offline', show);
  window.addEventListener('online', clear);
  if (!navigator.onLine) show();
}

export function registerPWA() {
  if (!isProd || !('serviceWorker' in navigator)) return;
  watchInstallPrompt();
  watchConnectivity();

  window.addEventListener('load', async () => {
    try {
      const { registerSW } = await import('virtual:pwa-register');
      registerSW({
        immediate: true,
        onOfflineReady() {
          hide(chip('Готово к работе офлайн', { tone: 'ok' }), 4000);
        },
        onRegisterError(error) {
          console.warn('Service worker не зарегистрирован:', error);
        },
      });
    } catch (error) {
      console.warn('PWA-регистрация недоступна:', error);
    }
  });
}
