// Алгоритм преобразования в пиксель-арт.
//
// 1. Уменьшение до размера сетки. Каждый пиксель результата — это «ячейка»
//    исходника; её цвет считается одним из методов (усреднение в линейном
//    свете, медиана, доминирующий цвет или ближайший пиксель).
// 2. Цветокоррекция (яркость/контраст/насыщенность) и бинаризация альфы.
// 3. Ограничение палитры: k-means в OKLab или готовая ретро-палитра,
//    с опциональным дизерингом (Bayer или Флойд — Стейнберг).
// 4. Увеличение обратно делается при отрисовке с imageSmoothingEnabled = false.

import { SRGB_TO_LINEAR, linearToSrgb, rgbToLab, labToRgb, luma, type RGB } from './color';
import { PRESET_PALETTES, grayscalePalette } from './palettes';

export type DownscaleMethod = 'average' | 'median' | 'dominant' | 'nearest';
export type PaletteMode = 'none' | 'auto' | 'pico8' | 'sweetie16' | 'nes' | 'gameboy' | 'cga' | 'grayscale';
export type DitherMode = 'none' | 'bayer' | 'floyd';

export interface PixelParams {
  grid: number; // число пикселей по длинной стороне
  method: DownscaleMethod;
  palette: PaletteMode;
  colors: number;
  dither: DitherMode;
  ditherAmount: number; // 0..1
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  alphaThreshold: number; // 0..1
  outline: boolean;
}

export const DEFAULT_PARAMS: PixelParams = {
  grid: 64,
  method: 'average',
  palette: 'auto',
  colors: 16,
  dither: 'none',
  ditherAmount: 0.5,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  alphaThreshold: 0.5,
  outline: false,
};

export interface PixelResult {
  image: ImageData;
  palette: RGB[];
}

/** Размер сетки для изображения w×h при заданной длинной стороне. */
export function gridSize(w: number, h: number, grid: number): { gw: number; gh: number } {
  const long = Math.max(w, h);
  const g = Math.max(1, Math.min(grid, long));
  if (w >= h) return { gw: g, gh: Math.max(1, Math.round((g * h) / w)) };
  return { gw: Math.max(1, Math.round((g * w) / h)), gh: g };
}

export function pixelate(src: ImageData, p: PixelParams): PixelResult {
  const { gw, gh } = gridSize(src.width, src.height, p.grid);
  const buf = downscale(src, gw, gh, p.method);
  adjust(buf, p);

  const thr = Math.max(1, p.alphaThreshold * 255);
  for (let i = 3; i < buf.length; i += 4) buf[i] = buf[i] >= thr ? 255 : 0;

  let palette: RGB[] | null = null;
  if (p.palette === 'auto') palette = kmeansPalette(buf, p.colors);
  else if (p.palette === 'grayscale') palette = grayscalePalette(p.colors);
  else if (p.palette !== 'none') palette = PRESET_PALETTES[p.palette];

  const out = new Uint8ClampedArray(buf.length);
  if (palette && palette.length) {
    mapToPalette(buf, out, gw, gh, palette, p.dither, p.ditherAmount);
  } else {
    for (let i = 0; i < buf.length; i++) out[i] = buf[i];
  }

  if (p.outline) addOutline(out, gw, gh, palette);

  const usedPalette = palette ? [...palette] : topColors(out, 48);
  usedPalette.sort((a, b) => luma(a) - luma(b));
  return { image: new ImageData(out, gw, gh), palette: usedPalette };
}

// ───────────────────────── Уменьшение ─────────────────────────

function cellBounds(size: number, cells: number): Int32Array {
  const b = new Int32Array(cells + 1);
  for (let i = 0; i <= cells; i++) b[i] = Math.floor((i * size) / cells);
  for (let i = 1; i <= cells; i++) if (b[i] <= b[i - 1]) b[i] = b[i - 1] + 1;
  b[cells] = Math.max(b[cells], size);
  return b;
}

function downscale(src: ImageData, gw: number, gh: number, method: DownscaleMethod): Float32Array {
  const { width: w, height: h, data } = src;
  const out = new Float32Array(gw * gh * 4);
  const bx = cellBounds(w, gw);
  const by = cellBounds(h, gh);

  // Временные структуры для медианы и доминирующего цвета.
  const histR = new Uint32Array(256), histG = new Uint32Array(256), histB = new Uint32Array(256);
  const binCount = new Uint32Array(4096);
  const binR = new Float64Array(4096), binG = new Float64Array(4096), binB = new Float64Array(4096);
  const touched: number[] = [];

  for (let cy = 0; cy < gh; cy++) {
    const y0 = by[cy], y1 = Math.min(h, by[cy + 1]);
    for (let cx = 0; cx < gw; cx++) {
      const x0 = bx[cx], x1 = Math.min(w, bx[cx + 1]);
      const o = (cy * gw + cx) * 4;

      if (method === 'nearest') {
        const sx = Math.min(w - 1, (x0 + x1) >> 1), sy = Math.min(h - 1, (y0 + y1) >> 1);
        const i = (sy * w + sx) * 4;
        out[o] = data[i]; out[o + 1] = data[i + 1]; out[o + 2] = data[i + 2]; out[o + 3] = data[i + 3];
        continue;
      }

      if (method === 'average') {
        // Усреднение в линейном свете с учётом альфы — края не «грязнят» и не темнеют.
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let y = y0; y < y1; y++) {
          let i = (y * w + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) {
            const al = data[i + 3] / 255;
            r += SRGB_TO_LINEAR[data[i]] * al;
            g += SRGB_TO_LINEAR[data[i + 1]] * al;
            b += SRGB_TO_LINEAR[data[i + 2]] * al;
            a += al;
            n++;
          }
        }
        if (a > 0) {
          out[o] = linearToSrgb(r / a); out[o + 1] = linearToSrgb(g / a); out[o + 2] = linearToSrgb(b / a);
        }
        out[o + 3] = n ? (a / n) * 255 : 0;
        continue;
      }

      // Медиана и доминирующий цвет считаются только по непрозрачным пикселям.
      let opaque = 0, alphaSum = 0, n = 0;
      if (method === 'median') {
        histR.fill(0); histG.fill(0); histB.fill(0);
        for (let y = y0; y < y1; y++) {
          let i = (y * w + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) {
            alphaSum += data[i + 3]; n++;
            if (data[i + 3] < 128) continue;
            histR[data[i]]++; histG[data[i + 1]]++; histB[data[i + 2]]++;
            opaque++;
          }
        }
        if (opaque) {
          out[o] = histMedian(histR, opaque); out[o + 1] = histMedian(histG, opaque); out[o + 2] = histMedian(histB, opaque);
        }
      } else {
        for (let y = y0; y < y1; y++) {
          let i = (y * w + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) {
            alphaSum += data[i + 3]; n++;
            if (data[i + 3] < 128) continue;
            const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
            if (binCount[key] === 0) touched.push(key);
            binCount[key]++;
            binR[key] += data[i]; binG[key] += data[i + 1]; binB[key] += data[i + 2];
            opaque++;
          }
        }
        if (opaque) {
          let best = touched[0];
          for (const k of touched) if (binCount[k] > binCount[best]) best = k;
          const c = binCount[best];
          out[o] = binR[best] / c; out[o + 1] = binG[best] / c; out[o + 2] = binB[best] / c;
        }
        for (const k of touched) { binCount[k] = 0; binR[k] = 0; binG[k] = 0; binB[k] = 0; }
        touched.length = 0;
      }
      out[o + 3] = n ? alphaSum / n : 0;
    }
  }
  return out;
}

function histMedian(hist: Uint32Array, total: number): number {
  const half = total / 2;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= half) return v;
  }
  return 255;
}

// ───────────────────────── Коррекция ─────────────────────────

function adjust(buf: Float32Array, p: PixelParams) {
  if (!p.brightness && !p.contrast && !p.saturation) return;
  const bright = p.brightness * 1.28;
  const cf = p.contrast >= 0 ? 1 + (p.contrast / 100) * 1.5 : 1 + p.contrast / 100;
  const sf = 1 + p.saturation / 100;
  for (let i = 0; i < buf.length; i += 4) {
    let r = buf[i] + bright, g = buf[i + 1] + bright, b = buf[i + 2] + bright;
    r = (r - 128) * cf + 128; g = (g - 128) * cf + 128; b = (b - 128) * cf + 128;
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = gray + (r - gray) * sf; g = gray + (g - gray) * sf; b = gray + (b - gray) * sf;
    buf[i] = clamp255(r); buf[i + 1] = clamp255(g); buf[i + 2] = clamp255(b);
  }
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

// ───────────────────────── Палитра (k-means в OKLab) ─────────────────────────

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function kmeansPalette(buf: Float32Array, k: number): RGB[] {
  // Группируем похожие цвета (5 бит на канал) — это сильно ускоряет k-means.
  const bins = new Map<number, number>();
  const sums: number[] = []; // [L, a, b, вес] для каждого бина
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] < 128) continue;
    const r = buf[i], g = buf[i + 1], b = buf[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = bins.get(key);
    if (idx === undefined) { idx = sums.length; bins.set(key, idx); sums.push(0, 0, 0, 0); }
    const lab = rgbToLab(r, g, b);
    sums[idx] += lab[0]; sums[idx + 1] += lab[1]; sums[idx + 2] += lab[2]; sums[idx + 3]++;
  }
  const n = sums.length / 4;
  if (n === 0) return [];
  const L = new Float64Array(n), A = new Float64Array(n), B = new Float64Array(n), W = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = sums[i * 4 + 3];
    L[i] = sums[i * 4] / w; A[i] = sums[i * 4 + 1] / w; B[i] = sums[i * 4 + 2] / w; W[i] = w;
  }
  if (n <= k) {
    const out: RGB[] = [];
    for (let i = 0; i < n; i++) out.push(labToRgb(L[i], A[i], B[i]));
    return out;
  }

  // k-means++: каждый следующий центр выбирается с вероятностью ∝ квадрату расстояния.
  const rnd = mulberry32(1337);
  const cL: number[] = [], cA: number[] = [], cB: number[] = [];
  const D = new Float64Array(n).fill(Infinity);
  const pick = (weights: Float64Array | ((i: number) => number)) => {
    let total = 0;
    const wf = typeof weights === 'function' ? weights : (i: number) => weights[i];
    for (let i = 0; i < n; i++) total += wf(i);
    let r = rnd() * total;
    for (let i = 0; i < n; i++) { r -= wf(i); if (r <= 0) return i; }
    return n - 1;
  };
  let first = pick(W);
  cL.push(L[first]); cA.push(A[first]); cB.push(B[first]);
  while (cL.length < k) {
    const c = cL.length - 1;
    for (let i = 0; i < n; i++) {
      const d = (L[i] - cL[c]) ** 2 + (A[i] - cA[c]) ** 2 + (B[i] - cB[c]) ** 2;
      if (d < D[i]) D[i] = d;
    }
    const idx = pick((i) => W[i] * D[i]);
    cL.push(L[idx]); cA.push(A[idx]); cB.push(B[idx]);
  }

  // Итерации Ллойда.
  const assign = new Int32Array(n);
  for (let it = 0; it < 24; it++) {
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) {
        const d = (L[i] - cL[c]) ** 2 + (A[i] - cA[c]) ** 2 + (B[i] - cB[c]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      assign[i] = best;
      D[i] = bd;
    }
    const sL = new Float64Array(k), sA = new Float64Array(k), sB = new Float64Array(k), sW = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      const c = assign[i], w = W[i];
      sL[c] += L[i] * w; sA[c] += A[i] * w; sB[c] += B[i] * w; sW[c] += w;
    }
    let moved = 0;
    for (let c = 0; c < k; c++) {
      if (sW[c] === 0) {
        // Пустой кластер — переносим в самую «плохо описанную» точку.
        let far = 0;
        for (let i = 1; i < n; i++) if (D[i] * W[i] > D[far] * W[far]) far = i;
        cL[c] = L[far]; cA[c] = A[far]; cB[c] = B[far]; D[far] = 0;
        moved = 1;
        continue;
      }
      const nl = sL[c] / sW[c], na = sA[c] / sW[c], nb = sB[c] / sW[c];
      moved = Math.max(moved, Math.abs(nl - cL[c]) + Math.abs(na - cA[c]) + Math.abs(nb - cB[c]));
      cL[c] = nl; cA[c] = na; cB[c] = nb;
    }
    if (moved < 1e-4) break;
  }

  const seen = new Set<number>();
  const out: RGB[] = [];
  for (let c = 0; c < k; c++) {
    const rgb = labToRgb(cL[c], cA[c], cB[c]);
    const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
    if (!seen.has(key)) { seen.add(key); out.push(rgb); }
  }
  return out;
}

// ───────────────────────── Наложение палитры и дизеринг ─────────────────────────

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function mapToPalette(
  buf: Float32Array, out: Uint8ClampedArray, w: number, h: number,
  palette: RGB[], dither: DitherMode, amount: number,
) {
  const pl = palette.map((c) => rgbToLab(c[0], c[1], c[2]));
  const cache = new Map<number, number>();
  const nearest = (r: number, g: number, b: number): number => {
    r = Math.round(clamp255(r)); g = Math.round(clamp255(g)); b = Math.round(clamp255(b));
    const key = (r << 16) | (g << 8) | b;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const [l, a, bb] = rgbToLab(r, g, b);
    let best = 0, bd = Infinity;
    for (let i = 0; i < pl.length; i++) {
      const d = (l - pl[i][0]) ** 2 + (a - pl[i][1]) ** 2 + (bb - pl[i][2]) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    cache.set(key, best);
    return best;
  };

  const write = (o: number, idx: number) => {
    const c = palette[idx];
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
  };

  if (dither === 'floyd' && amount > 0) {
    const work = Float32Array.from(buf);
    for (let y = 0; y < h; y++) {
      const ltr = (y & 1) === 0; // «змейка» убирает направленные артефакты
      for (let step = 0; step < w; step++) {
        const x = ltr ? step : w - 1 - step;
        const o = (y * w + x) * 4;
        if (work[o + 3] < 128) continue;
        const r = work[o], g = work[o + 1], b = work[o + 2];
        const idx = nearest(r, g, b);
        write(o, idx);
        const c = palette[idx];
        const er = (r - c[0]) * amount, eg = (g - c[1]) * amount, eb = (b - c[2]) * amount;
        const dx = ltr ? 1 : -1;
        spread(work, w, h, x + dx, y, er, eg, eb, 7 / 16);
        spread(work, w, h, x - dx, y + 1, er, eg, eb, 3 / 16);
        spread(work, w, h, x, y + 1, er, eg, eb, 5 / 16);
        spread(work, w, h, x + dx, y + 1, er, eg, eb, 1 / 16);
      }
    }
    return;
  }

  const spreadAmt = dither === 'bayer' ? (amount * 255) / Math.max(1.6, Math.cbrt(palette.length)) : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (buf[o + 3] < 128) continue;
      let off = 0;
      if (spreadAmt) off = ((BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5) * spreadAmt;
      write(o, nearest(buf[o] + off, buf[o + 1] + off, buf[o + 2] + off));
    }
  }
}

function spread(work: Float32Array, w: number, h: number, x: number, y: number, er: number, eg: number, eb: number, f: number) {
  if (x < 0 || x >= w || y >= h) return;
  const o = (y * w + x) * 4;
  if (work[o + 3] < 128) return;
  work[o] += er * f; work[o + 1] += eg * f; work[o + 2] += eb * f;
}

// ───────────────────────── Контур и статистика ─────────────────────────

function addOutline(out: Uint8ClampedArray, w: number, h: number, palette: RGB[] | null) {
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = out[i * 4 + 3];
  const darkest = palette && palette.length ? palette.reduce((a, b) => (luma(a) <= luma(b) ? a : b)) : null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (alpha[i]) continue;
      let n = -1;
      if (x > 0 && alpha[i - 1]) n = i - 1;
      else if (x < w - 1 && alpha[i + 1]) n = i + 1;
      else if (y > 0 && alpha[i - w]) n = i - w;
      else if (y < h - 1 && alpha[i + w]) n = i + w;
      if (n < 0) continue;
      const o = i * 4;
      if (darkest) {
        out[o] = darkest[0]; out[o + 1] = darkest[1]; out[o + 2] = darkest[2];
      } else {
        out[o] = out[n * 4] * 0.3; out[o + 1] = out[n * 4 + 1] * 0.3; out[o + 2] = out[n * 4 + 2] * 0.3;
      }
      out[o + 3] = 255;
    }
  }
}

/** Самые частые цвета изображения. */
export function topColors(data: Uint8ClampedArray, limit: number): RGB[] {
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => [(k >> 16) & 255, (k >> 8) & 255, k & 255] as RGB);
}
