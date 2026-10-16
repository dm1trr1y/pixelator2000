import './styles.css';
import { $, $$, ctx2d, makeCanvas, paintRange, toast } from './dom';
import { initTheme } from './theme';
import { SourceEditor } from './source';
import { CompareView } from './compare';
import { PixelEditor, type Tool } from './editor';
import { ExportDialog } from './export';
import { DEFAULT_PARAMS, gridSize, pixelate, type PixelParams } from './pixelate';
import { hexToRgb, rgbToHex, type RGB } from './color';
import { BASE_PALETTE } from './palettes';

type Mode = 'source' | 'pixel' | 'edit';

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];
const ANALYSIS_MAX = 1600; // длинная сторона копии исходника, по которой считается сетка

const app = $('#app');
const source = new SourceEditor();
const compare = new CompareView();
const editor = new PixelEditor();
const exporter = new ExportDialog(() => editor.getImage());

let mode: Mode = 'source';
let fileName = 'image';
let analysis: ImageData | null = null;
let params: PixelParams = loadParams();

initTheme();

// ═════════════ Импорт ═════════════

const fileInput = $<HTMLInputElement>('#file-input');
const openDialog = () => fileInput.click();
$('#btn-open').onclick = openDialog;
$('#btn-open-2').onclick = (e) => { e.stopPropagation(); openDialog(); };
$('#dropzone').onclick = openDialog;
fileInput.onchange = () => {
  const f = fileInput.files?.[0];
  if (f) loadFile(f);
  fileInput.value = '';
};

function isAccepted(f: File) {
  return ACCEPTED.includes(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name);
}

async function loadFile(file: File) {
  if (!isAccepted(file)) {
    toast('Поддерживаются только PNG, JPEG и WEBP', { error: true });
    return;
  }
  try {
    const bmp = await createImageBitmap(file);
    fileName = file.name.replace(/\.[^.]+$/, '') || 'image';
    $('#file-name').textContent = file.name;
    source.load(bmp);
    bmp.close();
    app.dataset.hasImage = 'true';
    $$<HTMLButtonElement>('.mode-tab').forEach((b) => (b.disabled = false));
    $<HTMLButtonElement>('#btn-export').disabled = false;
    setMode('pixel');
  } catch {
    toast('Не удалось открыть изображение', { error: true });
  }
}

// Drag-and-drop в любое место окна.
let dragDepth = 0;
const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  app.classList.add('dragging');
});
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) app.classList.remove('dragging');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  app.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
});

// Вставка из буфера обмена.
window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file' && ACCEPTED.includes(i.type));
  const f = item?.getAsFile();
  if (f) {
    e.preventDefault();
    loadFile(new File([f], 'clipboard.png', { type: f.type }));
  }
});

// ═════════════ Изменение исходника → пересчёт ═════════════

source.beforeChange = () => {
  if (!editor.hasAnyEdits) return true;
  return window.confirm('Изменение исходника сбросит ручные правки пиксель-арта. Продолжить?');
};

source.onChange = () => {
  editor.resetAll();
  const c = source.canvas!;
  // Копия для анализа: огромные фото уменьшаем заранее — качество сетки не страдает,
  // а пересчёт при движении слайдеров остаётся мгновенным.
  const k = Math.min(1, ANALYSIS_MAX / Math.max(c.width, c.height));
  const a = makeCanvas(c.width * k, c.height * k);
  const g = ctx2d(a, { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(c, 0, 0, a.width, a.height);
  analysis = g.getImageData(0, 0, a.width, a.height);

  $('#file-size').textContent = `${c.width} × ${c.height} px`;
  drawThumb(c);
  compare.setSource(c);

  const grid = $<HTMLInputElement>('#p-grid');
  grid.max = String(Math.max(8, Math.min(320, Math.max(a.width, a.height))));
  if (+grid.value > +grid.max) grid.value = grid.max;
  params.grid = +grid.value;
  paintRange(grid);
  schedule();
};

function drawThumb(c: HTMLCanvasElement) {
  const t = $<HTMLCanvasElement>('#file-thumb');
  const dpr = window.devicePixelRatio || 1;
  t.width = t.height = Math.round(48 * dpr);
  const g = ctx2d(t);
  const s = Math.max(t.width / c.width, t.height / c.height);
  g.imageSmoothingQuality = 'high';
  g.clearRect(0, 0, t.width, t.height);
  g.drawImage(c, (t.width - c.width * s) / 2, (t.height - c.height * s) / 2, c.width * s, c.height * s);
}

// Пересчёт откладывается на следующую задачу: серия событий слайдера
// схлопывается в один прогон.
let pending = false;
function schedule() {
  if (pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    run();
  }, 0);
}

function run() {
  if (!analysis) return;
  const t0 = performance.now();
  const res = pixelate(analysis, params);
  const stashedAt = editor.setBase(res.image, params.grid);
  compare.setResult(editor.getImage()!);
  renderPalettePreview(res.palette);
  renderSwatches($('#swatches-image'), res.palette);
  $('#pixel-info').textContent = `${res.image.width} × ${res.image.height} · ${res.palette.length} цв. · ${Math.round(performance.now() - t0)} мс`;
  $('#p-grid-out').textContent = `${res.image.width} × ${res.image.height}`;
  if (stashedAt !== null) {
    toast('Размер сетки изменился — ручные правки отложены до возврата к прежнему размеру', {
      action: { label: 'Вернуть', run: () => { setParam('grid', stashedAt); syncControls(); } },
      ms: 6000,
    });
  }
}

// ═════════════ Параметры пикселизации ═════════════

function loadParams(): PixelParams {
  try {
    const saved = JSON.parse(localStorage.getItem('pixelator.params') || '{}');
    return { ...DEFAULT_PARAMS, ...saved };
  } catch {
    return { ...DEFAULT_PARAMS };
  }
}

function saveParams() {
  try { localStorage.setItem('pixelator.params', JSON.stringify(params)); } catch { /* не критично */ }
}

function setParam<K extends keyof PixelParams>(key: K, value: PixelParams[K]) {
  params[key] = value;
  saveParams();
  updateVisibility();
  schedule();
}

type RangeSpec = { id: string; key: keyof PixelParams; fmt: (v: number) => string; scale?: number };
const RANGES: RangeSpec[] = [
  { id: 'p-grid', key: 'grid', fmt: (v) => {
    if (!analysis) return `${v}`;
    const { gw, gh } = gridSize(analysis.width, analysis.height, v);
    return `${gw} × ${gh}`;
  } },
  { id: 'p-colors', key: 'colors', fmt: (v) => `${v}` },
  { id: 'p-dither-amount', key: 'ditherAmount', fmt: (v) => `${v}%`, scale: 100 },
  { id: 'p-brightness', key: 'brightness', fmt: signed },
  { id: 'p-contrast', key: 'contrast', fmt: signed },
  { id: 'p-saturation', key: 'saturation', fmt: signed },
  { id: 'p-alpha', key: 'alphaThreshold', fmt: (v) => `${v}%`, scale: 100 },
];
function signed(v: number) { return v > 0 ? `+${v}` : `${v}`; }

for (const r of RANGES) {
  const el = $<HTMLInputElement>('#' + r.id);
  el.addEventListener('input', () => {
    const v = +el.value;
    $('#' + r.id + '-out').textContent = r.fmt(v);
    paintRange(el);
    setParam(r.key, (r.scale ? v / r.scale : v) as never);
  });
  // Двойной клик по слайдеру — значение по умолчанию.
  el.addEventListener('dblclick', () => {
    const def = DEFAULT_PARAMS[r.key] as number;
    el.value = String(r.scale ? def * r.scale : def);
    el.dispatchEvent(new Event('input'));
  });
}

const SELECTS: [string, keyof PixelParams][] = [['p-method', 'method'], ['p-palette', 'palette'], ['p-dither', 'dither']];
for (const [id, key] of SELECTS) {
  const el = $<HTMLSelectElement>('#' + id);
  el.addEventListener('change', () => setParam(key, el.value as never));
}
$<HTMLInputElement>('#p-outline').addEventListener('change', (e) => setParam('outline', (e.target as HTMLInputElement).checked));

$('#btn-reset-adjust').onclick = () => {
  params.brightness = params.contrast = params.saturation = 0;
  params.alphaThreshold = DEFAULT_PARAMS.alphaThreshold;
  params.outline = false;
  saveParams();
  syncControls();
  schedule();
};

function syncControls() {
  for (const r of RANGES) {
    const el = $<HTMLInputElement>('#' + r.id);
    const v = params[r.key] as number;
    el.value = String(r.scale ? Math.round(v * r.scale) : v);
    $('#' + r.id + '-out').textContent = r.fmt(+el.value);
    paintRange(el);
  }
  for (const [id, key] of SELECTS) $<HTMLSelectElement>('#' + id).value = String(params[key]);
  $<HTMLInputElement>('#p-outline').checked = params.outline;
  updateVisibility();
}

function updateVisibility() {
  const limited = params.palette !== 'none';
  $('#field-colors').hidden = !(params.palette === 'auto' || params.palette === 'grayscale');
  $('#field-dither').hidden = !limited;
  $('#field-dither-amount').hidden = !limited || params.dither === 'none';
}

function renderPalettePreview(pal: RGB[]) {
  const host = $('#palette-preview');
  host.replaceChildren(...pal.slice(0, 64).map((c) => {
    const i = document.createElement('i');
    i.style.background = rgbToHex(c);
    i.title = rgbToHex(c);
    return i;
  }));
}

// ═════════════ Режимы ═════════════

function setMode(m: Mode) {
  if (app.dataset.hasImage !== 'true') return;
  if (mode === 'source' && m !== 'source' && source.cropping) source.cancelCrop();
  mode = m;
  app.dataset.mode = m;
  $$('.mode-tab').forEach((b) => {
    const on = b.dataset.mode === m;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  layoutCurrent();
}

function layoutCurrent() {
  if (mode === 'source') source.layout();
  if (mode === 'pixel') compare.layout();
  if (mode === 'edit') editor.layout();
}

for (const b of $$<HTMLButtonElement>('.mode-tab')) {
  b.disabled = true;
  b.onclick = () => setMode(b.dataset.mode as Mode);
}

new ResizeObserver(() => layoutCurrent()).observe($('#workspace'));
window.matchMedia('(resolution: 1dppx)').addEventListener?.('change', layoutCurrent);

// ═════════════ Редактор: инструменты и цвета ═════════════

const colorInput = $<HTMLInputElement>('#color-input');
const hexInput = $<HTMLInputElement>('#hex-input');
const bgInput = $<HTMLInputElement>('#bg-input');
let recent: RGB[] = loadRecent();

function setTool(t: Tool) {
  editor.tool = t;
  $('#editor').dataset.tool = t;
  $$('#tools .btn-tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  editor.render();
}
$$('#tools .btn-tool').forEach((b) => (b.onclick = () => setTool(b.dataset.tool as Tool)));

function setColor(c: RGB, fromPicker = false) {
  editor.color = c;
  const hex = rgbToHex(c);
  colorInput.value = hex.toLowerCase();
  if (document.activeElement !== hexInput) hexInput.value = hex;
  $('#color-swatch').style.background = hex;
  $$('.swatch').forEach((s) => s.classList.toggle('active', s.dataset.hex === hex));
  if (!fromPicker && (editor.tool === 'eraser' || editor.tool === 'picker')) setTool('pencil');
}

colorInput.addEventListener('input', () => setColor(hexToRgb(colorInput.value)!));
hexInput.addEventListener('input', () => {
  const c = hexToRgb(hexInput.value);
  if (c && /^#?[0-9a-f]{6}$/i.test(hexInput.value.trim())) setColor(c);
});
hexInput.addEventListener('blur', () => (hexInput.value = rgbToHex(editor.color)));
hexInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') hexInput.blur(); });
bgInput.addEventListener('input', () => (editor.background = hexToRgb(bgInput.value)!));

editor.onPick = (c) => setColor(c, true);
editor.onStrokeStart = (c) => pushRecent(c);
editor.onEdit = () => compare.setResult(editor.getImage()!);
editor.onHistory = () => {
  $<HTMLButtonElement>('#btn-undo').disabled = !editor.canUndo;
  $<HTMLButtonElement>('#btn-redo').disabled = !editor.canRedo;
};

function renderSwatches(host: HTMLElement, colors: RGB[]) {
  const cur = rgbToHex(editor.color);
  host.replaceChildren(...colors.map((c) => {
    const b = document.createElement('button');
    const hex = rgbToHex(c);
    b.className = 'swatch' + (hex === cur ? ' active' : '');
    b.style.background = hex;
    b.title = hex;
    b.dataset.hex = hex;
    b.onclick = () => setColor(c);
    return b;
  }));
}

function loadRecent(): RGB[] {
  try {
    const list = JSON.parse(localStorage.getItem('pixelator.recent') || '[]') as string[];
    return list.map((h) => hexToRgb(h)).filter(Boolean) as RGB[];
  } catch {
    return [];
  }
}

function pushRecent(c: RGB) {
  const hex = rgbToHex(c);
  recent = [c, ...recent.filter((r) => rgbToHex(r) !== hex)].slice(0, 16);
  try { localStorage.setItem('pixelator.recent', JSON.stringify(recent.map(rgbToHex))); } catch { /* не критично */ }
  renderSwatches($('#swatches-recent'), recent);
}

const brush = $<HTMLInputElement>('#brush-size');
brush.addEventListener('input', () => {
  editor.brush = +brush.value;
  $('#brush-size-out').textContent = `${brush.value} px`;
  paintRange(brush);
});
$$('#eraser-mode .seg-btn').forEach((b) => (b.onclick = () => {
  editor.eraserMode = b.dataset.eraser as 'transparent' | 'background';
  $$('#eraser-mode .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
  setTool('eraser');
}));
$<HTMLInputElement>('#e-grid').addEventListener('change', (e) => {
  editor.showGrid = (e.target as HTMLInputElement).checked;
  editor.render();
});
$('#btn-undo').onclick = () => editor.undo();
$('#btn-redo').onclick = () => editor.redo();
$('#btn-clear-edits').onclick = () => editor.clearEdits();
$('#btn-zoom-in').onclick = () => editor.zoomBy(1.25);
$('#btn-zoom-out').onclick = () => editor.zoomBy(0.8);
$('#btn-zoom-fit').onclick = () => editor.fit();

// ═════════════ Экспорт ═════════════

$('#btn-export').onclick = () => exporter.open(fileName);

// ═════════════ Горячие клавиши ═════════════

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  const typing = (t.tagName === 'INPUT' && ['text', 'number'].includes((t as HTMLInputElement).type)) || t.tagName === 'SELECT';
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (exporter.isOpen) return;

  if (ctrl && (key === 'o' || e.code === 'KeyO')) { e.preventDefault(); openDialog(); return; }
  if (app.dataset.hasImage !== 'true' || typing) return;

  if (ctrl && (key === 's' || e.code === 'KeyS')) { e.preventDefault(); exporter.open(fileName); return; }
  if (ctrl && (e.code === 'KeyZ')) {
    e.preventDefault();
    if (mode === 'edit') e.shiftKey ? editor.redo() : editor.undo();
    return;
  }
  if (ctrl && e.code === 'KeyY') { e.preventDefault(); if (mode === 'edit') editor.redo(); return; }
  if (ctrl || e.altKey) return;

  if (e.key === '1') setMode('source');
  else if (e.key === '2') setMode('pixel');
  else if (e.key === '3') setMode('edit');

  if (mode === 'source') {
    if (source.cropping) {
      if (e.key === 'Enter') source.applyCrop();
      if (e.key === 'Escape') source.cancelCrop();
      return;
    }
    if (e.code === 'KeyR') source.rotate(e.shiftKey ? -1 : 1);
    if (e.code === 'KeyH') source.flip(true);
    if (e.code === 'KeyV') source.flip(false);
    if (e.code === 'KeyC') source.startCrop();
  }

  if (mode === 'edit') {
    if (e.code === 'KeyB') setTool('pencil');
    if (e.code === 'KeyE') setTool('eraser');
    if (e.code === 'KeyI') setTool('picker');
    if (e.code === 'KeyG') setTool('fill');
    if (e.key === '0') editor.fit();
    if (e.key === '+' || e.key === '=') editor.zoomBy(1.25);
    if (e.key === '-') editor.zoomBy(0.8);
    if (e.key === '[' ) { brush.value = String(Math.max(1, +brush.value - 1)); brush.dispatchEvent(new Event('input')); }
    if (e.key === ']') { brush.value = String(Math.min(8, +brush.value + 1)); brush.dispatchEvent(new Event('input')); }
  }
});

// ═════════════ Старт ═════════════

syncControls();
setTool('pencil');
setColor([255, 90, 95], true);
renderSwatches($('#swatches-base'), BASE_PALETTE);
renderSwatches($('#swatches-recent'), recent);
editor.onHistory();
$$<HTMLInputElement>('input[type=range]').forEach(paintRange);
