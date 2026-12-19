import { unzlibSync } from 'fflate';

/**
 * Minimal PNG → 8-bit luma decoder, plus a base64 decoder.
 *
 * Panel detection works on a small grayscale thumbnail. The platform image
 * engine (expo-image-manipulator) does the heavy work of decoding and
 * shrinking the page; this module only reads the small PNG it hands back, so
 * the same code runs on iOS, Android and web with no native decoder of ours.
 *
 * Supported: non-interlaced, 8-bit gray / gray+alpha / RGB / RGBA (what the
 * platform encoders write). Anything else throws, and the caller treats the
 * page as "no panels found" rather than failing.
 */

export type Gray = { width: number; height: number; data: Uint8Array };

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Thumbnails are a few hundred pixels; refuse anything that is not. */
const MAX_SIDE = 4096;
const MAX_PIXELS = 12_000_000;

export class PngError extends Error {}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = (() => {
  const t = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  t['-'.charCodeAt(0)] = 62; // URL-safe alphabet
  t['_'.charCodeAt(0)] = 63;
  return t;
})();

/** Base64 (standard or URL-safe, padded or not, whitespace ignored) → bytes. */
export function base64ToBytes(input: string): Uint8Array {
  const clean = input.replace(/^data:[^,]*,/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let n = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    if (c === 61 /* = */ || c === 10 || c === 13 || c === 32 || c === 9) continue;
    const v = c < 256 ? B64_INDEX[c] : -1;
    if (v < 0) throw new PngError('Invalid base64');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** Decode a PNG to 8-bit luma. Transparent pixels count as white paper. */
export function decodePngGray(bytes: Uint8Array): Gray {
  if (bytes.length < 33 || SIGNATURE.some((v, i) => bytes[i] !== v)) throw new PngError('Not a PNG');

  let width = 0;
  let height = 0;
  let colorType = -1;
  const idat: Uint8Array[] = [];
  let sawEnd = false;

  let o = 8;
  while (o + 8 <= bytes.length) {
    const len = u32(bytes, o);
    const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]);
    const start = o + 8;
    if (len > bytes.length - start - 4) throw new PngError('Truncated chunk');
    if (type === 'IHDR') {
      if (len < 13) throw new PngError('Bad header');
      width = u32(bytes, start);
      height = u32(bytes, start + 4);
      const depth = bytes[start + 8];
      colorType = bytes[start + 9];
      const interlace = bytes[start + 12];
      if (depth !== 8) throw new PngError(`Unsupported bit depth ${depth}`);
      if (!(colorType in CHANNELS)) throw new PngError(`Unsupported color type ${colorType}`);
      if (interlace !== 0) throw new PngError('Interlaced PNG not supported');
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new PngError('Image size out of range');
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(start, start + len));
    } else if (type === 'IEND') {
      sawEnd = true;
      break;
    }
    o = start + len + 4; // data + CRC
  }
  if (!width || !sawEnd || idat.length === 0) throw new PngError('Incomplete PNG');

  const channels = CHANNELS[colorType];
  const stride = width * channels;
  const total = idat.reduce((n, c) => n + c.length, 0);
  const joined = new Uint8Array(total);
  let at = 0;
  for (const c of idat) {
    joined.set(c, at);
    at += c.length;
  }
  let raw: Uint8Array;
  try {
    raw = unzlibSync(joined, { out: new Uint8Array((stride + 1) * height) });
  } catch {
    throw new PngError('Corrupt image data');
  }
  if (raw.length < (stride + 1) * height) throw new PngError('Short image data');

  // Undo the per-scanline filters in place, one row at a time.
  const bpp = channels;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const up = dst - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[dst + x - bpp] : 0;
      const b = y > 0 ? rows[up + x] : 0;
      const c = x >= bpp && y > 0 ? rows[up + x - bpp] : 0;
      let v = raw[src + x];
      switch (filter) {
        case 0:
          break;
        case 1:
          v += a;
          break;
        case 2:
          v += b;
          break;
        case 3:
          v += (a + b) >> 1;
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default:
          throw new PngError(`Bad filter ${filter}`);
      }
      rows[dst + x] = v & 0xff;
    }
  }

  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += channels) {
    let l: number;
    let alpha = 255;
    if (channels === 1) l = rows[p];
    else if (channels === 2) {
      l = rows[p];
      alpha = rows[p + 1];
    } else {
      l = (rows[p] * 77 + rows[p + 1] * 150 + rows[p + 2] * 29) >> 8; // ≈ Rec. 601 luma
      if (channels === 4) alpha = rows[p + 3];
    }
    data[i] = alpha === 255 ? l : Math.round((l * alpha + 255 * (255 - alpha)) / 255);
  }
  return { width, height, data };
}
