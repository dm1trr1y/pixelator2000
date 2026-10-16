// Шаг 5: интерактивное сравнение «до / после» с ползунком-разделителем.

import { $, $$, ctx2d, fitRect } from './dom';

type CmpMode = 'before' | 'split' | 'after';

export class CompareView {
  private area = $('#compare-area');
  private el = $('#compare');
  private before = $<HTMLCanvasElement>('#cmp-before');
  private after = $<HTMLCanvasElement>('#cmp-after');
  private handle = $('#cmp-handle');

  private source: HTMLCanvasElement | null = null;
  private target = 0.5;
  private current = 0.5;
  private raf = 0;

  constructor() {
    this.bindDrag();
    for (const b of $$('#compare-mode .seg-btn')) {
      b.onclick = () => this.setMode(b.dataset.cmp as CmpMode);
    }
  }

  setMode(mode: CmpMode) {
    this.el.dataset.cmp = mode;
    $$('#compare-mode .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.cmp === mode));
  }

  setSource(c: HTMLCanvasElement | null) {
    this.source = c;
    this.layout();
  }

  /** Обновляет «после» — картинку размером с сетку; масштабируется CSS без сглаживания. */
  setResult(img: ImageData) {
    const a = this.after;
    if (a.width !== img.width || a.height !== img.height) { a.width = img.width; a.height = img.height; }
    ctx2d(a).putImageData(img, 0, 0);
  }

  layout() {
    const src = this.source;
    if (!src || !this.area.clientWidth) return;
    const r = fitRect(this.area.clientWidth, this.area.clientHeight, src.width, src.height, 24);
    const s = this.el.style;
    s.left = `${r.x}px`; s.top = `${r.y}px`; s.width = `${r.w}px`; s.height = `${r.h}px`;
    const dpr = window.devicePixelRatio || 1;
    const b = this.before;
    b.width = Math.max(1, Math.round(r.w * dpr));
    b.height = Math.max(1, Math.round(r.h * dpr));
    const g = ctx2d(b);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, b.width, b.height);
  }

  private apply(v: number) {
    this.el.style.setProperty('--split', `${v * 100}%`);
    this.handle.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  }

  /** Плавно догоняем целевую позицию (лёгкая инерция при перетаскивании). */
  private animate = () => {
    const d = this.target - this.current;
    if (Math.abs(d) < 0.0005) {
      this.current = this.target;
      this.apply(this.current);
      this.raf = 0;
      return;
    }
    this.current += d * 0.35;
    this.apply(this.current);
    this.raf = requestAnimationFrame(this.animate);
  };

  private moveTo(v: number) {
    this.target = Math.min(1, Math.max(0, v));
    if (!this.raf) this.raf = requestAnimationFrame(this.animate);
  }

  private bindDrag() {
    let dragging = false;
    const pos = (e: PointerEvent) => {
      const r = this.el.getBoundingClientRect();
      return (e.clientX - r.left) / r.width;
    };
    this.el.addEventListener('pointerdown', (e) => {
      if (this.el.dataset.cmp !== 'split' || e.button !== 0) return;
      dragging = true;
      this.el.classList.add('dragging');
      this.el.setPointerCapture(e.pointerId);
      this.moveTo(pos(e));
    });
    this.el.addEventListener('pointermove', (e) => { if (dragging) this.moveTo(pos(e)); });
    const end = () => { dragging = false; this.el.classList.remove('dragging'); };
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);

    this.handle.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.1 : 0.02;
      if (e.key === 'ArrowLeft') { this.moveTo(this.target - step); e.preventDefault(); }
      if (e.key === 'ArrowRight') { this.moveTo(this.target + step); e.preventDefault(); }
      if (e.key === 'Home') this.moveTo(0);
      if (e.key === 'End') this.moveTo(1);
    });
  }
}
