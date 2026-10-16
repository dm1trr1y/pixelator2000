// Шаг 7: экспорт — формат, масштаб без сглаживания, сохранение файла.

import { $, $$, ctx2d, formatBytes, makeCanvas, paintRange, toast } from './dom';

type Format = 'png' | 'jpeg' | 'webp';

const MIME: Record<Format, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXT: Record<Format, string> = { png: '.png', jpeg: '.jpg', webp: '.webp' };
const MAX_SIDE = 16384;

declare global {
  interface Window {
    desktop?: {
      isDesktop: boolean;
      saveFile(name: string, data: ArrayBuffer, filters: { name: string; extensions: string[] }[]):
        Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
      showInFolder(path: string): Promise<void>;
    };
  }
}

export class ExportDialog {
  private modal = $('#export-modal');
  private preview = $<HTMLCanvasElement>('#export-preview');
  private quality = $<HTMLInputElement>('#export-quality');
  private bg = $<HTMLInputElement>('#export-bg');
  private nameInput = $<HTMLInputElement>('#export-name');
  private format: Format = 'png';
  private scale = 8;
  private image: ImageData | null = null;
  private sizeJob = 0;
  private lastFocus: HTMLElement | null = null;

  constructor(private getImage: () => ImageData | null) {
    try {
      const saved = JSON.parse(localStorage.getItem('pixelator.export') || '{}');
      if (saved.format in MIME) this.format = saved.format;
      if ([1, 2, 4, 8, 16, 32].includes(saved.scale)) this.scale = saved.scale;
      if (saved.quality) this.quality.value = String(saved.quality);
    } catch { /* без сохранённых настроек */ }

    for (const card of $$('#export-format .format-card')) {
      card.onclick = () => { this.format = card.dataset.fmt as Format; this.sync(); };
    }
    for (const chip of $$('#export-scale .chip')) {
      chip.onclick = () => { this.scale = +chip.dataset.scale!; this.sync(); };
    }
    this.quality.oninput = () => this.sync();
    this.bg.oninput = () => this.sync();
    $('#export-close').onclick = () => this.close();
    $('#export-cancel').onclick = () => this.close();
    $('#export-download').onclick = () => this.download();
    this.modal.addEventListener('pointerdown', (e) => { if (e.target === this.modal) this.close(); });
    this.modal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); this.close(); }
      if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); this.download(); }
    });
  }

  get isOpen() { return !this.modal.hidden; }

  open(baseName: string) {
    this.image = this.getImage();
    if (!this.image) return;
    this.lastFocus = document.activeElement as HTMLElement;
    this.nameInput.value = `${baseName}-pixel`;
    this.modal.hidden = false;
    this.sync();
    $<HTMLButtonElement>('#export-download').focus();
  }

  close() {
    this.modal.hidden = true;
    this.lastFocus?.focus();
  }

  /** Холст итогового размера: nearest-neighbor масштабирование и фон для JPEG. */
  private render(scale = this.scale): HTMLCanvasElement {
    const img = this.image!;
    const small = makeCanvas(img.width, img.height);
    ctx2d(small).putImageData(img, 0, 0);
    const out = makeCanvas(img.width * scale, img.height * scale);
    const g = ctx2d(out);
    if (this.format === 'jpeg') {
      g.fillStyle = this.bg.value;
      g.fillRect(0, 0, out.width, out.height);
    }
    g.imageSmoothingEnabled = false;
    g.drawImage(small, 0, 0, out.width, out.height);
    return out;
  }

  private maxScale() {
    const img = this.image!;
    return Math.max(1, Math.floor(MAX_SIDE / Math.max(img.width, img.height)));
  }

  private sync() {
    if (!this.image) return;
    const max = this.maxScale();
    if (this.scale > max) this.scale = [32, 16, 8, 4, 2, 1].find((s) => s <= max) ?? 1;
    $$('#export-format .format-card').forEach((c) => c.classList.toggle('active', c.dataset.fmt === this.format));
    $$<HTMLButtonElement>('#export-scale .chip').forEach((c) => {
      const s = +c.dataset.scale!;
      c.classList.toggle('active', s === this.scale);
      c.disabled = s > max;
    });
    $('#export-quality-field').hidden = this.format === 'png';
    $('#export-bg-field').hidden = this.format !== 'jpeg';
    $('#export-quality-out').textContent = `${this.quality.value}%`;
    paintRange(this.quality);
    $('#export-ext').textContent = EXT[this.format];

    try {
      localStorage.setItem('pixelator.export', JSON.stringify({ format: this.format, scale: this.scale, quality: +this.quality.value }));
    } catch { /* не критично */ }

    // Превью: целочисленный масштаб, который помещается в рамку.
    const img = this.image;
    const fit = Math.max(1, Math.floor(Math.min(360 / img.width, 360 / img.height)));
    const p = this.render(Math.min(fit, 32));
    this.preview.width = p.width;
    this.preview.height = p.height;
    ctx2d(this.preview).drawImage(p, 0, 0);

    const W = img.width * this.scale, H = img.height * this.scale;
    const summary = $('#export-summary');
    summary.innerHTML = `Сетка: <b>${img.width} × ${img.height}</b><br>Итог: <b>${W} × ${H} px</b> · ${this.format.toUpperCase()}<br>Размер файла: <b id="export-bytes">…</b>`;

    // Реальный размер файла считаем в фоне.
    const job = ++this.sizeJob;
    setTimeout(async () => {
      if (job !== this.sizeJob) return;
      const blob = await this.toBlob();
      if (job === this.sizeJob && blob) {
        const el = document.getElementById('export-bytes');
        if (el) el.textContent = formatBytes(blob.size);
      }
    }, 150);
  }

  private toBlob(): Promise<Blob | null> {
    const c = this.render();
    return new Promise((res) => c.toBlob(res, MIME[this.format], +this.quality.value / 100));
  }

  private async download() {
    if (!this.image) return;
    const blob = await this.toBlob();
    if (!blob) {
      toast('Не удалось создать файл', { error: true });
      return;
    }
    const name = (this.nameInput.value.trim() || 'pixel-art').replace(/[\\/:*?"<>|]+/g, '_') + EXT[this.format];

    if (window.desktop?.isDesktop) {
      const res = await window.desktop.saveFile(name, await blob.arrayBuffer(), [
        { name: this.format.toUpperCase(), extensions: [EXT[this.format].slice(1)] },
      ]);
      if (res.ok && res.filePath) {
        this.close();
        toast(`Сохранено: ${res.filePath.split(/[\\/]/).pop()}`, {
          action: { label: 'Показать в папке', run: () => window.desktop!.showInFolder(res.filePath!) },
          ms: 6000,
        });
      }
      return;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    this.close();
    toast(`Файл ${name} скачан`);
  }
}
