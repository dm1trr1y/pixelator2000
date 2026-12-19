# Pixelator 2000

A Windows desktop app that turns images into pixel art.
Built with **Electron + Vite + TypeScript**, with all processing performed on HTML5 Canvas and no UI frameworks.

## Getting Started

```bash
npm install
npm run dev      # browser: http://localhost:5173
npm run app      # build and launch in an Electron window
npm run dist     # installer and portable .exe in release/
```

## Features

1. **Source** — 90-degree rotation, flipping, and cropping with aspect ratios (hold Shift to keep the current aspect ratio).
2. **Pixel art** — grid size, downscaling method (linear-light averaging, median, dominant color,
   or nearest-neighbor), palettes (K-means in OKLab or PICO-8, Sweetie 16, NES, Game Boy, CGA,
   and grayscale), dithering (Bayer or Floyd-Steinberg), adjustments, outlines, and a before/after
   comparison slider.
3. **Editor** — pencil, eraser, eyedropper, fill, brush size, palettes, undo/redo, zoom, and pan.
   Edits remain on a separate layer and survive palette changes.
4. **Export** — PNG, JPEG, or WebP at 1x–32x scale without smoothing.

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `1` `2` `3` | modes |
| `Ctrl+O` / `Ctrl+V` / `Ctrl+S` | open / paste / export |
| `R`, `Shift+R`, `H`, `V`, `C` | rotate, flip, crop |
| `B` `E` `I` `G` | pencil, eraser, eyedropper, fill |
| `[` `]` | brush size |
| `Ctrl+Z` / `Ctrl+Y` | undo / redo |
| mouse wheel, `Space`+drag, `0` | zoom, pan, fit |

Right-click with the pencil to erase; `Alt`+click to pick a color.

## Structure

- `electron/` — main process and preload (native save dialog)
- `src/pixelate.ts` — pixelation and quantization algorithms
- `src/source.ts` — cropping and transformations
- `src/compare.ts` — before/after comparison slider
- `src/editor.ts` — pixel editor
- `src/export.ts` — export
