// Шаг 6: редактор пиксель-арта — карандаш, ластик, пипетка, заливка.
//
// Результат конвертации хранится как «база», а ручные правки — отдельным
// слоем (overlay + mask). Поэтому при смене палитры/коррекции правки
// сохраняются, а сбрасываются только если меняется размер сетки.

import { $, ctx2d, makeCanvas } from './dom';
import type { RGB } from './color';

export type Tool = 'pencil' | 'eraser' | 'picker' | 'fill';
type Snapshot = { overlay: Uint8ClampedArray<ArrayBufferLike>; mask: Uint8Array<ArrayBufferLike> };

const MAX_HISTORY = 80;

export class PixelEditor {
  w = 0;
  h = 0;
  private base: ImageData | null = null;
  private overlay: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray(0);
  private mask: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  private comp: ImageData | null = null;
  private compCanvas = makeCanvas(1, 1);

  tool: Tool = 'pencil';
  color: RGB = [255, 90, 95];
  background: RGB = [255, 255, 255];
  eraserMode: 'transparent' | 'background' = 'transparent';
  brush = 1;
  showGrid = true;

  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private hover: { x: number; y: number } | null = null;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private gridParam = 0;
  private stash = new Map<string, { overlay: Uint8ClampedArray; mask: Uint8Array; undo: Snapshot[]; redo: Snapshot[]; grid: number }>();

  private host = $('#editor');
  private canvas = $<HTMLCanvasElement>('#editor-canvas');
  private pattern: CanvasPattern | null = null;
  private spaceDown = false;
  private needsFit = true;

  onEdit: () => void = () => {};
  onPick: (c: RGB) => void = () => {};
  onStrokeStart: (c: RGB) => void = () => {};
  onHistory: () => void = () => {};

  constructor() {
    this.bindPointer();
    window.addEventListener('themechange', () => { this.pattern = null; this.render(); });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && this.visible && !isTyping(e)) {
        this.spaceDown = true;
        this.host.classList.add('space');
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') { this.spaceDown = false; this.host.classList.remove('space'); }
    });
  }

  get visible() { return this.host.offsetParent !== null; }
  get hasEdits() { return this.mask.some((v) => v === 1); }
  get hasAnyEdits() { return this.hasEdits || this.stash.size > 0; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  /**
   * Новый результат конвертации. Если изменился размер сетки, правки текущего
   * размера откладываются (и вернутся, когда сетка снова станет такой же).
   * Возвращает значение параметра сетки, при котором остались отложенные правки, или null.
   */
  setBase(img: ImageData, gridParam: number): number | null {
    const sizeChanged = img.width !== this.w || img.height !== this.h;
    let stashedAt: number | null = null;
    if (sizeChanged) {
      if (this.hasEdits) {
        this.stash.set(`${this.w}x${this.h}`, {
          overlay: this.overlay, mask: this.mask, undo: this.undoStack, redo: this.redoStack, grid: this.gridParam,
        });
        stashedAt = this.gridParam;
      }
      this.w = img.width;
      this.h = img.height;
      const key = `${this.w}x${this.h}`;
      const saved = this.stash.get(key);
      this.stash.delete(key);
      this.overlay = saved?.overlay ?? new Uint8ClampedArray(img.data.length);
      this.mask = saved?.mask ?? new Uint8Array(img.width * img.height);
      this.undoStack = saved?.undo ?? [];
      this.redoStack = saved?.redo ?? [];
      this.compCanvas = makeCanvas(this.w, this.h);
      this.needsFit = true;
      this.onHistory();
    }
    this.gridParam = gridParam;
    this.base = img;
    this.recompose();
    if (this.visible) {
      if (this.needsFit) this.fit();
      else this.render();
    }
    $('#st-size').textContent = `${this.w} × ${this.h}`;
    return stashedAt;
  }

  /** Полный сброс (новое изображение). */
  resetAll() {
    this.stash.clear();
    this.w = this.h = 0;
    this.overlay = new Uint8ClampedArray(0);
    this.mask = new Uint8Array(0);
    this.undoStack = [];
    this.redoStack = [];
    this.onHistory();
  }

  /** Итоговое изображение (база + правки). */
  getImage(): ImageData | null {
    return this.comp;
  }

  getPalette(limit = 48): RGB[] {
    const out: RGB[] = [];
    if (!this.comp) return out;
    const seen = new Set<number>();
    const d = this.comp.data;
    for (let i = 0; i < d.length && out.length < limit; i += 4) {
      if (d[i + 3] === 0) continue;
      const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      if (!seen.has(k)) { seen.add(k); out.push([d[i], d[i + 1], d[i + 2]]); }
    }
    return out;
  }

  private recompose() {
    if (!this.base) return;
    const b = this.base.data;
    const out = new Uint8ClampedArray(b.length);
    for (let p = 0, i = 0; p < this.mask.length; p++, i += 4) {
      const src = this.mask[p] ? this.overlay : b;
      out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = src[i + 3];
    }
    this.comp = new ImageData(out, this.w, this.h);
    ctx2d(this.compCanvas).putImageData(this.comp, 0, 0);
  }

  private flush() {
    if (!this.comp) return;
    ctx2d(this.compCanvas).putImageData(this.comp, 0, 0);
    this.render();
    this.onEdit();
  }

  // ───── История ─────

  private snapshot(): Snapshot {
    return { overlay: this.overlay.slice(), mask: this.mask.slice() };
  }

  private pushUndo() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.onHistory();
  }

  private restore(s: Snapshot) {
    this.overlay = s.overlay;
    this.mask = s.mask;
    this.recompose();
    this.render();
    this.onEdit();
    this.onHistory();
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
  }

  clearEdits() {
    if (!this.hasEdits) return;
    this.pushUndo();
    this.overlay = new Uint8ClampedArray(this.overlay.length);
    this.mask = new Uint8Array(this.mask.length);
    this.recompose();
    this.render();
    this.onEdit();
  }

  // ───── Рисование ─────

  private setPixel(x: number, y: number, r: number, g: number, b: number, a: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || !this.comp) return;
    const p = y * this.w + x, i = p * 4;
    this.overlay[i] = r; this.overlay[i + 1] = g; this.overlay[i + 2] = b; this.overlay[i + 3] = a;
    this.mask[p] = 1;
    const d = this.comp.data;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a;
  }

  private paintColor(tool: Tool): [number, number, number, number] {
    if (tool === 'eraser') {
      return this.eraserMode === 'background' ? [...this.background, 255] : [0, 0, 0, 0];
    }
    return [...this.color, 255];
  }

  private stamp(cx: number, cy: number, tool: Tool) {
    const [r, g, b, a] = this.paintColor(tool);
    const n = this.brush;
    const off = Math.floor((n - 1) / 2);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) this.setPixel(cx - off + x, cy - off + y, r, g, b, a);
  }

  private line(x0: number, y0: number, x1: number, y1: number, tool: Tool) {
    // Брезенхэм — без «дыр» при быстром движении мыши.
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.stamp(x0, y0, tool);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  private fill(x: number, y: number) {
    if (!this.comp || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const d = this.comp.data, w = this.w, h = this.h;
    const i0 = (y * w + x) * 4;
    const tr = d[i0], tg = d[i0 + 1], tb = d[i0 + 2], ta = d[i0 + 3];
    const [r, g, b, a] = this.paintColor('pencil');
    if (ta === a && (ta === 0 || (tr === r && tg === g && tb === b))) return;
    const same = (p: number) => {
      const i = p * 4;
      if (ta === 0) return d[i + 3] === 0;
      return d[i + 3] === ta && d[i] === tr && d[i + 1] === tg && d[i + 2] === tb;
    };
    const seen = new Uint8Array(w * h);
    const stack = [y * w + x];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p] || !same(p)) continue;
      seen[p] = 1;
      const px = p % w, py = (p - px) / w;
      this.setPixel(px, py, r, g, b, a);
      if (px > 0) stack.push(p - 1);
      if (px < w - 1) stack.push(p + 1);
      if (py > 0) stack.push(p - w);
      if (py < h - 1) stack.push(p + w);
    }
  }

  private pick(x: number, y: number) {
    if (!this.comp || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4, d = this.comp.data;
    if (d[i + 3] === 0) return;
    this.color = [d[i], d[i + 1], d[i + 2]];
    this.onPick(this.color);
  }

  // ───── Вид ─────

  fit() {
    if (!this.w) return;
    const cw = this.host.clientWidth, ch = this.host.clientHeight;
    if (!cw || !ch) return;
    let z = Math.min((cw - 64) / this.w, (ch - 64) / this.h);
    if (z > 1) z = Math.floor(z);
    this.zoom = Math.max(0.25, z);
    this.panX = Math.round((cw - this.w * this.zoom) / 2);
    this.panY = Math.round((ch - this.h * this.zoom) / 2);
    this.needsFit = false;
    this.render();
  }

  zoomBy(factor: number, cx = this.host.clientWidth / 2, cy = this.host.clientHeight / 2) {
    const z = Math.min(160, Math.max(0.25, this.zoom * factor));
    // Точка под курсором остаётся на месте.
    this.panX = cx - ((cx - this.panX) * z) / this.zoom;
    this.panY = cy - ((cy - this.panY) * z) / this.zoom;
    this.zoom = z;
    this.render();
  }

  layout() {
    if (this.needsFit) this.fit();
    else this.render();
  }

  private getPattern(g: CanvasRenderingContext2D, dpr: number) {
    if (this.pattern) return this.pattern;
    const css = getComputedStyle(document.documentElement);
    const a = css.getPropertyValue('--checker-a').trim(), b = css.getPropertyValue('--checker-b').trim();
    const s = Math.round(8 * dpr);
    const c = makeCanvas(s * 2, s * 2);
    const pg = ctx2d(c);
    pg.fillStyle = a; pg.fillRect(0, 0, s * 2, s * 2);
    pg.fillStyle = b; pg.fillRect(0, 0, s, s); pg.fillRect(s, s, s, s);
    this.pattern = g.createPattern(c, 'repeat');
    return this.pattern;
  }

  render() {
    if (!this.visible) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = this.host.clientWidth, ch = this.host.clientHeight;
    const c = this.canvas;
    if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
      c.width = Math.round(cw * dpr);
      c.height = Math.round(ch * dpr);
    }
    const g = ctx2d(c);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    $('#st-zoom').textContent = `${Math.round(this.zoom * 100)}%`;
    if (!this.comp) return;

    const x = Math.round(this.panX * dpr), y = Math.round(this.panY * dpr);
    const w = Math.round(this.w * this.zoom * dpr), h = Math.round(this.h * this.zoom * dpr);

    g.save();
    g.shadowColor = 'rgba(0,0,0,0.35)';
    g.shadowBlur = 24 * dpr;
    g.shadowOffsetY = 6 * dpr;
    g.fillStyle = this.getPattern(g, dpr) ?? '#888';
    g.fillRect(x, y, w, h);
    g.restore();

    g.imageSmoothingEnabled = false;
    g.drawImage(this.compCanvas, x, y, w, h);

    const cell = this.zoom * dpr;
    if (this.showGrid && cell >= 6) {
      g.beginPath();
      for (let i = 1; i < this.w; i++) {
        const gx = Math.round(x + (i * w) / this.w) + 0.5;
        g.moveTo(gx, y); g.lineTo(gx, y + h);
      }
      for (let j = 1; j < this.h; j++) {
        const gy = Math.round(y + (j * h) / this.h) + 0.5;
        g.moveTo(x, gy); g.lineTo(x + w, gy);
      }
      g.strokeStyle = 'rgba(128,128,128,0.28)';
      g.lineWidth = 1;
      g.stroke();
    }

    // Подсветка кисти под курсором.
    if (this.hover && !this.spaceDown) {
      const n = this.tool === 'pencil' || this.tool === 'eraser' ? this.brush : 1;
      const off = Math.floor((n - 1) / 2);
      const hx = x + ((this.hover.x - off) * w) / this.w, hy = y + ((this.hover.y - off) * h) / this.h;
      const hs = (n * w) / this.w, hv = (n * h) / this.h;
      if (this.tool === 'pencil') {
        g.fillStyle = `rgba(${this.color.join(',')},0.55)`;
        g.fillRect(hx, hy, hs, hv);
      }
      g.lineWidth = Math.max(1, dpr);
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.strokeRect(hx + 0.5, hy + 0.5, hs - 1, hv - 1);
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.strokeRect(hx - 0.5, hy - 0.5, hs + 1, hv + 1);
    }
  }

  // ───── Ввод ─────

  private toPixel(e: PointerEvent | WheelEvent) {
    const r = this.host.getBoundingClientRect();
    const lx = e.clientX - r.left, ly = e.clientY - r.top;
    return {
      lx, ly,
      x: Math.floor((lx - this.panX) / this.zoom),
      y: Math.floor((ly - this.panY) / this.zoom),
    };
  }

  private bindPointer() {
    let mode: 'none' | 'pan' | 'paint' | 'pick' = 'none';
    let paintTool: Tool = 'pencil';
    let last = { x: 0, y: 0 };
    let panStart = { x: 0, y: 0, px: 0, py: 0 };

    const updatePos = (x: number, y: number) => {
      const inside = x >= 0 && y >= 0 && x < this.w && y < this.h;
      this.hover = inside ? { x, y } : null;
      $('#st-pos').textContent = inside ? `x ${x}  y ${y}` : '—';
    };

    this.host.addEventListener('contextmenu', (e) => e.preventDefault());

    this.host.addEventListener('pointerdown', (e) => {
      if (!this.comp) return;
      const p = this.toPixel(e);
      this.host.setPointerCapture(e.pointerId);
      if (e.button === 1 || this.spaceDown) {
        mode = 'pan';
        panStart = { x: e.clientX, y: e.clientY, px: this.panX, py: this.panY };
        this.host.classList.add('panning');
        e.preventDefault();
        return;
      }
      if (e.button !== 0 && e.button !== 2) return;

      const tool: Tool = e.altKey ? 'picker' : e.button === 2 && this.tool === 'pencil' ? 'eraser' : this.tool;
      if (tool === 'picker') {
        mode = 'pick';
        this.pick(p.x, p.y);
        return;
      }
      this.pushUndo();
      if (tool === 'fill') {
        this.fill(p.x, p.y);
        this.onStrokeStart(this.color);
        this.flush();
        return;
      }
      if (tool === 'pencil') this.onStrokeStart(this.color);
      mode = 'paint';
      paintTool = tool;
      last = { x: p.x, y: p.y };
      this.stamp(p.x, p.y, tool);
      this.flush();
    });

    this.host.addEventListener('pointermove', (e) => {
      const p = this.toPixel(e);
      updatePos(p.x, p.y);
      if (mode === 'pan') {
        this.panX = panStart.px + (e.clientX - panStart.x);
        this.panY = panStart.py + (e.clientY - panStart.y);
        this.render();
      } else if (mode === 'paint') {
        if (p.x !== last.x || p.y !== last.y) {
          this.line(last.x, last.y, p.x, p.y, paintTool);
          last = { x: p.x, y: p.y };
          this.flush();
        }
      } else if (mode === 'pick') {
        this.pick(p.x, p.y);
      } else {
        this.render();
      }
    });

    const end = () => {
      mode = 'none';
      this.host.classList.remove('panning');
    };
    this.host.addEventListener('pointerup', end);
    this.host.addEventListener('pointercancel', end);
    this.host.addEventListener('pointerleave', () => {
      this.hover = null;
      $('#st-pos').textContent = '—';
      this.render();
    });

    this.host.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.toPixel(e);
      const factor = Math.pow(1.0018, -e.deltaY * (e.deltaMode === 1 ? 30 : 1));
      this.zoomBy(factor, p.lx, p.ly);
    }, { passive: false });
  }
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  return t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'text';
}
