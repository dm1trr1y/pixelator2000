// Шаг 3: предобработка исходника — поворот, отражение, обрезка.

import { $, $$, ctx2d, fitRect, makeCanvas, type Rect } from './dom';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move';

export class SourceEditor {
  /** Оригинал в том виде, в котором его загрузили (для сброса). */
  private original: HTMLCanvasElement | null = null;
  /** Текущий исходник после трансформаций. */
  canvas: HTMLCanvasElement | null = null;

  private stage = $('#source-stage');
  private view = $<HTMLCanvasElement>('#source-canvas');
  private box = $('#crop-box');
  private app = $('#app');
  private display: Rect & { scale: number } = { x: 0, y: 0, w: 0, h: 0, scale: 1 };

  cropping = false;
  private crop: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private ratio: number | null = null;

  /** Вызывается после любого изменения исходника. */
  onChange: () => void = () => {};
  /** Может отменить изменение (например, если есть ручные правки). */
  beforeChange: () => boolean = () => true;

  constructor() {
    this.bindCrop();
    $('#btn-rot-cw').onclick = () => this.rotate(1);
    $('#btn-rot-ccw').onclick = () => this.rotate(-1);
    $('#btn-flip-h').onclick = () => this.flip(true);
    $('#btn-flip-v').onclick = () => this.flip(false);
    $('#btn-crop').onclick = () => this.startCrop();
    $('#btn-crop-apply').onclick = () => this.applyCrop();
    $('#btn-crop-cancel').onclick = () => this.cancelCrop();
    $('#btn-reset-source').onclick = () => this.reset();
    for (const chip of $$('#crop-ratios .chip')) {
      chip.onclick = () => {
        $$('#crop-ratios .chip').forEach((c) => c.classList.toggle('active', c === chip));
        const r = chip.dataset.ratio!;
        this.ratio = r === 'free' ? null : +r;
        if (this.ratio) this.fitCropToRatio();
      };
    }
  }

  load(img: CanvasImageSource & { width: number; height: number }) {
    const c = makeCanvas(img.width, img.height);
    ctx2d(c).drawImage(img, 0, 0);
    this.original = c;
    this.canvas = cloneCanvas(c);
    this.cancelCrop();
    this.changed();
  }

  get hasImage() { return !!this.canvas; }

  // ───── Трансформации ─────

  rotate(dir: 1 | -1) {
    if (!this.canvas || !this.beforeChange()) return;
    if (this.cropping) this.cancelCrop();
    const src = this.canvas;
    const c = makeCanvas(src.height, src.width);
    const g = ctx2d(c);
    g.translate(c.width / 2, c.height / 2);
    g.rotate((dir * Math.PI) / 2);
    g.drawImage(src, -src.width / 2, -src.height / 2);
    this.canvas = c;
    this.changed();
  }

  flip(horizontal: boolean) {
    if (!this.canvas || !this.beforeChange()) return;
    if (this.cropping) this.cancelCrop();
    const src = this.canvas;
    const c = makeCanvas(src.width, src.height);
    const g = ctx2d(c);
    if (horizontal) { g.translate(c.width, 0); g.scale(-1, 1); }
    else { g.translate(0, c.height); g.scale(1, -1); }
    g.drawImage(src, 0, 0);
    this.canvas = c;
    this.changed();
  }

  reset() {
    if (!this.original || !this.beforeChange()) return;
    this.cancelCrop();
    this.canvas = cloneCanvas(this.original);
    this.changed();
  }

  private changed() {
    this.layout();
    this.onChange();
  }

  // ───── Отрисовка ─────

  layout() {
    if (!this.canvas || !this.stage.clientWidth) return;
    const cw = this.stage.clientWidth, ch = this.stage.clientHeight;
    this.display = fitRect(cw, ch, this.canvas.width, this.canvas.height, 32);
    const d = this.display;
    const dpr = window.devicePixelRatio || 1;
    const v = this.view;
    v.style.left = `${d.x}px`; v.style.top = `${d.y}px`;
    v.style.width = `${d.w}px`; v.style.height = `${d.h}px`;
    v.width = Math.max(1, Math.round(d.w * dpr));
    v.height = Math.max(1, Math.round(d.h * dpr));
    const g = ctx2d(v);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.clearRect(0, 0, v.width, v.height);
    g.drawImage(this.canvas, 0, 0, v.width, v.height);
    v.classList.toggle('checker', true);
    this.positionCropBox();
  }

  // ───── Обрезка ─────

  startCrop() {
    if (!this.canvas) return;
    this.cropping = true;
    this.app.classList.add('cropping');
    this.crop = { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    if (this.ratio) this.fitCropToRatio();
    this.positionCropBox();
  }

  cancelCrop() {
    this.cropping = false;
    this.app.classList.remove('cropping');
  }

  applyCrop() {
    if (!this.canvas || !this.cropping || !this.beforeChange()) return;
    const r = this.roundedCrop();
    const c = makeCanvas(r.w, r.h);
    ctx2d(c).drawImage(this.canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    this.canvas = c;
    this.cancelCrop();
    this.changed();
  }

  private roundedCrop(): Rect {
    const W = this.canvas!.width, H = this.canvas!.height;
    const x = Math.max(0, Math.round(this.crop.x)), y = Math.max(0, Math.round(this.crop.y));
    return {
      x, y,
      w: Math.max(1, Math.min(W - x, Math.round(this.crop.w))),
      h: Math.max(1, Math.min(H - y, Math.round(this.crop.h))),
    };
  }

  private fitCropToRatio() {
    if (!this.canvas || !this.ratio) return;
    const W = this.canvas.width, H = this.canvas.height;
    // Самый большой прямоугольник нужных пропорций с центром в текущей рамке.
    let w = W, h = W / this.ratio;
    if (h > H) { h = H; w = H * this.ratio; }
    const cx = this.crop.x + this.crop.w / 2, cy = this.crop.y + this.crop.h / 2;
    this.crop = {
      x: Math.min(W - w, Math.max(0, cx - w / 2)),
      y: Math.min(H - h, Math.max(0, cy - h / 2)),
      w, h,
    };
    this.positionCropBox();
  }

  private positionCropBox() {
    if (!this.cropping || !this.canvas) return;
    const s = this.display.scale, d = this.display;
    const b = this.box.style;
    b.left = `${d.x + this.crop.x * s}px`;
    b.top = `${d.y + this.crop.y * s}px`;
    b.width = `${this.crop.w * s}px`;
    b.height = `${this.crop.h * s}px`;
    const r = this.roundedCrop();
    $('#crop-size').textContent = `${r.w} × ${r.h} px`;
  }

  private bindCrop() {
    let handle: Handle | null = null;
    let start = { px: 0, py: 0, rect: this.crop };

    this.box.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const t = e.target as HTMLElement;
      handle = (t.dataset.h as Handle) || 'move';
      start = { px: e.clientX, py: e.clientY, rect: { ...this.crop } };
      this.box.setPointerCapture(e.pointerId);
    });
    this.box.addEventListener('pointermove', (e) => {
      if (!handle || !this.canvas) return;
      const s = this.display.scale;
      const dx = (e.clientX - start.px) / s, dy = (e.clientY - start.py) / s;
      const next = this.computeCrop(handle, start.rect, dx, dy, e.shiftKey);
      if (next) { this.crop = next; this.positionCropBox(); }
    });
    const end = () => { handle = null; };
    this.box.addEventListener('pointerup', end);
    this.box.addEventListener('pointercancel', end);

    // Двойной клик по рамке — применить.
    this.box.addEventListener('dblclick', () => this.applyCrop());
  }

  private computeCrop(h: Handle, r: Rect, dx: number, dy: number, shift: boolean): Rect | null {
    const W = this.canvas!.width, H = this.canvas!.height;
    const MIN = Math.min(4, W, H);
    if (h === 'move') {
      return {
        ...r,
        x: Math.min(W - r.w, Math.max(0, r.x + dx)),
        y: Math.min(H - r.h, Math.max(0, r.y + dy)),
      };
    }
    let l = r.x, t = r.y, rt = r.x + r.w, b = r.y + r.h;
    if (h.includes('w')) l = Math.min(rt - MIN, Math.max(0, l + dx));
    if (h.includes('e')) rt = Math.max(l + MIN, Math.min(W, rt + dx));
    if (h.includes('n')) t = Math.min(b - MIN, Math.max(0, t + dy));
    if (h.includes('s')) b = Math.max(t + MIN, Math.min(H, b + dy));

    // Shift в свободном режиме фиксирует исходные пропорции рамки.
    const ratio = this.ratio ?? (shift ? r.w / r.h : null);
    if (!ratio) return { x: l, y: t, w: rt - l, h: b - t };

    let w = rt - l, hh = b - t;
    const corner = h.length === 2;
    if (corner) {
      if (w / hh > ratio) w = hh * ratio; else hh = w / ratio;
    } else if (h === 'e' || h === 'w') hh = w / ratio;
    else w = hh * ratio;

    if (h.includes('w')) l = rt - w;
    else if (h.includes('e')) rt = l + w;
    else { const cx = r.x + r.w / 2; l = cx - w / 2; rt = cx + w / 2; }
    if (h.includes('n')) t = b - hh;
    else if (h.includes('s')) b = t + hh;
    else { const cy = r.y + r.h / 2; t = cy - hh / 2; b = cy + hh / 2; }

    const eps = 0.01;
    if (l < -eps || t < -eps || rt > W + eps || b > H + eps || w < MIN || hh < MIN) return null;
    return { x: Math.max(0, l), y: Math.max(0, t), w, h: hh };
  }
}

function cloneCanvas(src: HTMLCanvasElement) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}
