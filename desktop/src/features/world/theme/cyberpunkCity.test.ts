import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cozyValleyTheme } from './cozyValley';
import { WORLD_THEME_PACKS, cyberpunkCityTheme, worldThemePack } from './cyberpunkCity';

const srcOf = (asset: { kind: string } | undefined): string | undefined =>
  asset && asset.kind === 'sprite' ? (asset as unknown as { src: string }).src : undefined;

function readWorldPng(file: string): { w: number; h: number; rgba: Buffer } {
  const png = fs.readFileSync(path.resolve(process.cwd(), 'public/world', file));
  let offset = 8;
  let w = 0;
  let h = 0;
  const idat: Buffer[] = [];
  while (offset < png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
    } else if (type === 'IDAT') {
      idat.push(data);
    }
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    raw.copy(rgba, y * w * 4, y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1));
  }
  return { w, h, rgba };
}

function pixelHex(img: { w: number; rgba: Buffer }, x: number, y: number): string {
  const i = (y * img.w + x) * 4;
  return '#' + [img.rgba[i]!, img.rgba[i + 1]!, img.rgba[i + 2]!].map((v) => v.toString(16).padStart(2, '0')).join('');
}

describe('world theme packs', () => {
  it('offers genuinely distinct packs, not just palette variants', () => {
    expect(WORLD_THEME_PACKS.map((pack) => pack.id)).toEqual(['cozy-valley', 'cyberpunk-city']);
    const cozyHouse = srcOf(cozyValleyTheme.facades?.['house-cottage']);
    const cyberHouse = srcOf(cyberpunkCityTheme.facades?.['house-cottage']);
    expect(cyberHouse).toBe('/world/cyber-house-neon.png');
    expect(cyberHouse).not.toBe(cozyHouse);
    expect(srcOf(cyberpunkCityTheme.facades?.['landmark-workspace'])).toBe('/world/cyber-landmark-spire.png');
    expect(srcOf(cyberpunkCityTheme.decor?.['grass-0'])).toBe('/world/cyber-asphalt-0.png');
    expect(srcOf(cyberpunkCityTheme.decor?.water)).toBe('/world/cyber-canal.png');
    expect(srcOf(cyberpunkCityTheme.assets['agent.idle'])).toBe('/world/char-cyber-teal.png');
    expect(cyberpunkCityTheme.characterPrefix).toBe('char-cyber-');
    expect(cozyValleyTheme.characterPrefix).toBeUndefined();
  });

  it('falls back to Cozy Valley for unknown or empty ids', () => {
    expect(worldThemePack(null).id).toBe('cozy-valley');
    expect(worldThemePack('nope').id).toBe('cozy-valley');
    expect(worldThemePack('cyberpunk-city').id).toBe('cyberpunk-city');
  });

  it('keeps Cyberpunk City canal and shoreline tiles seamless and oriented toward water', () => {
    const ASPHALT = '#2c3042';
    const CANAL = '#1d358f';

    const canal = readWorldPng('cyber-canal.png');
    expect(canal.w).toBe(32);
    expect(canal.h).toBe(16);
    // Top and bottom seams of both canal frames share the deep canal tone without a full-width stripe.
    for (let x = 0; x < canal.w; x += 1) {
      expect(pixelHex(canal, x, 0)).toBe(CANAL);
      expect(pixelHex(canal, x, 15)).toBe(CANAL);
    }

    // West bank (`cyber-shore-e`) has asphalt on the west edge and canal water on the east edge.
    const shoreE = readWorldPng('cyber-shore-e.png');
    expect(pixelHex(shoreE, 0, 8)).toBe(ASPHALT);
    expect(pixelHex(shoreE, 15, 8)).toBe(CANAL);

    // East bank (`cyber-shore-w`) has canal water on the west edge and asphalt on the east edge.
    const shoreW = readWorldPng('cyber-shore-w.png');
    expect(pixelHex(shoreW, 0, 8)).toBe(CANAL);
    expect(pixelHex(shoreW, 15, 8)).toBe(ASPHALT);

    // South bank (`cyber-shore-n`) has canal water on the north edge and asphalt on the south edge.
    const shoreN = readWorldPng('cyber-shore-n.png');
    expect(pixelHex(shoreN, 8, 0)).toBe(CANAL);
    expect(pixelHex(shoreN, 8, 15)).toBe(ASPHALT);

    // North bank (`cyber-shore-s`) has asphalt on the north edge and canal water on the south edge.
    const shoreS = readWorldPng('cyber-shore-s.png');
    expect(pixelHex(shoreS, 8, 0)).toBe(ASPHALT);
    expect(pixelHex(shoreS, 8, 15)).toBe(CANAL);
  });
});
