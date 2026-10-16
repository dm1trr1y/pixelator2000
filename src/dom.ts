export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  [...root.querySelectorAll(sel)] as T[];

export interface Rect { x: number; y: number; w: number; h: number }

/** Вписывает iw×ih в cw×ch с отступом, сохраняя пропорции. */
export function fitRect(cw: number, ch: number, iw: number, ih: number, pad = 24, maxScale = Infinity): Rect & { scale: number } {
  const aw = Math.max(1, cw - pad * 2), ah = Math.max(1, ch - pad * 2);
  const scale = Math.min(aw / iw, ah / ih, maxScale);
  const w = iw * scale, h = ih * scale;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h, scale };
}

/** Закрашивает трек слайдера до текущего значения. */
export function paintRange(el: HTMLInputElement) {
  const min = +el.min || 0, max = +el.max || 100;
  el.style.setProperty('--p', `${((+el.value - min) / (max - min)) * 100}%`);
}

export function toast(message: string, opts: { error?: boolean; action?: { label: string; run: () => void }; ms?: number } = {}) {
  const host = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (opts.error ? ' error' : '');
  const text = document.createElement('span');
  text.textContent = message;
  el.append(text);
  if (opts.action) {
    const b = document.createElement('button');
    b.className = 'link-btn';
    b.textContent = opts.action.label;
    b.onclick = () => { opts.action!.run(); close(); };
    el.append(b);
  }
  host.append(el);
  const close = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 200);
  };
  setTimeout(close, opts.ms ?? 3200);
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings) {
  return c.getContext('2d', opts) as CanvasRenderingContext2D;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1024 / 1024).toFixed(2)} МБ`;
}
