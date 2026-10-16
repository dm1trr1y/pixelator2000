import { $ } from './dom';

const KEY = 'pixelator.theme';
type Theme = 'light' | 'dark';

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* недоступно — тема просто не запомнится */ }
  window.dispatchEvent(new CustomEvent('themechange'));
}

export function initTheme() {
  const btn = $('#btn-theme');
  const sync = () => btn.setAttribute('title', currentTheme() === 'dark' ? 'Светлая тема' : 'Тёмная тема');
  btn.addEventListener('click', () => {
    setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    sync();
  });
  sync();
}
