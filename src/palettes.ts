import { hexToRgb, type RGB } from './color';

const parse = (list: string) => list.trim().split(/\s+/).map((h) => hexToRgb(h)!) as RGB[];

export const PRESET_PALETTES: Record<string, RGB[]> = {
  pico8: parse(`
    000000 1D2B53 7E2553 008751 AB5236 5F574F C2C3C7 FFF1E8
    FF004D FFA300 FFEC27 00E436 29ADFF 83769C FF77A8 FFCCAA`),
  sweetie16: parse(`
    1A1C2C 5D275D B13E53 EF7D57 FFCD75 A7F070 38B764 257179
    29366F 3B5DC9 41A6F6 73EFF7 F4F4F4 94B0C2 566C86 333C57`),
  nes: parse(`
    7C7C7C 0000FC 0000BC 4428BC 940084 A80020 A81000 881400 503000 007800 006800 005800 004058 000000
    BCBCBC 0078F8 0058F8 6844FC D800CC E40058 F83800 E45C10 AC7C00 00B800 00A800 00A844 008888
    F8F8F8 3CBCFC 6888FC 9878F8 F878F8 F85898 F87858 FCA044 F8B800 B8F818 58D854 58F898 00E8D8 787878
    FCFCFC A4E4FC B8B8F8 D8B8F8 F8B8F8 F8A4C0 F0D0B0 FCE0A8 F8D878 D8F878 B8F8B8 B8F8D8 00FCFC F8D8F8`),
  gameboy: parse(`0F380F 306230 8BAC0F 9BBC0F`),
  cga: parse(`000000 55FFFF FF55FF FFFFFF`),
};

export function grayscalePalette(n: number): RGB[] {
  const out: RGB[] = [];
  for (let i = 0; i < n; i++) {
    const v = Math.round((i / Math.max(1, n - 1)) * 255);
    out.push([v, v, v]);
  }
  return out;
}

/** Базовая палитра редактора. */
export const BASE_PALETTE: RGB[] = [...PRESET_PALETTES.pico8, [255, 255, 255]];
