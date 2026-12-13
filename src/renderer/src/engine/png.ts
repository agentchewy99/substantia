// Minimal lossless PNG encoder/decoder (8-bit RGBA / RGB / Gray) using fflate for zlib.
// Unlike canvas.toBlob this preserves straight (non-premultiplied) alpha exactly.
import { zlibSync, unzlibSync, zlib } from 'fflate';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array, start: number, end: number) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

export type PngChannels = 1 | 3 | 4;

/**
 * Encodes pixels. `rgba` is RGBA8 with rows top-to-bottom unless `bottomUp` is true (GL readPixels order).
 * `channels` selects the stored format (gray takes the R channel).
 */
export function encodePNG(rgba: Uint8Array, width: number, height: number, channels: PngChannels = 4, bottomUp = false, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Uint8Array {
  const raw = filterRows(rgba, width, height, channels, bottomUp);
  return assemblePNG(width, height, channels, zlibSync(raw, { level }));
}

/** Same as encodePNG but compresses in a background worker. */
export function encodePNGAsync(rgba: Uint8Array, width: number, height: number, channels: PngChannels = 4, bottomUp = false, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Promise<Uint8Array> {
  const raw = filterRows(rgba, width, height, channels, bottomUp);
  return new Promise((resolve, reject) => {
    zlib(raw, { level }, (err, data) => {
      if (err) reject(err);
      else resolve(assemblePNG(width, height, channels, data));
    });
  });
}

function assemblePNG(width: number, height: number, channels: PngChannels, idat: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : channels === 3 ? 2 : 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function filterRows(rgba: Uint8Array, width: number, height: number, channels: PngChannels, bottomUp: boolean): Uint8Array {
  const stride = width * channels;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const srcRow = bottomUp ? height - 1 - y : y;
    const o = y * (stride + 1);
    raw[o] = 1; // filter: Sub
    let si = srcRow * width * 4;
    let di = o + 1;
    if (channels === 4) {
      raw.set(rgba.subarray(si, si + width * 4), di);
    } else if (channels === 3) {
      for (let x = 0; x < width; x++, si += 4) {
        raw[di++] = rgba[si];
        raw[di++] = rgba[si + 1];
        raw[di++] = rgba[si + 2];
      }
    } else {
      for (let x = 0; x < width; x++, si += 4) raw[di++] = rgba[si];
    }
    // Apply Sub filter in place (right to left so we use original values).
    for (let i = stride; i > channels; i--) {
      raw[o + i] = (raw[o + i] - raw[o + i - channels]) & 0xff;
    }
  }
  return raw;
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Decodes an 8-bit non-interlaced PNG (gray, gray+alpha, RGB, RGBA) into RGBA8. Rows bottom-up if requested. */
export function decodePNG(data: Uint8Array, bottomUp = false): { width: number; height: number; rgba: Uint8Array } {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (dv.getUint32(0) !== 0x89504e47) throw new Error('Not a PNG file');
  let o = 8;
  let width = 0, height = 0, depth = 0, ctype = 0, interlace = 0;
  const idats: Uint8Array[] = [];
  while (o < data.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(data[o + 4], data[o + 5], data[o + 6], data[o + 7]);
    const body = data.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(o + 8);
      height = dv.getUint32(o + 12);
      depth = body[8];
      ctype = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') idats.push(body);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || ![0, 2, 4, 6].includes(ctype)) throw new Error('Unsupported PNG format');
  const ch = ctype === 6 ? 4 : ctype === 2 ? 3 : ctype === 4 ? 2 : 1;
  const comp = new Uint8Array(idats.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const d of idats) {
    comp.set(d, p);
    p += d.length;
  }
  const raw = unzlibSync(comp);
  const stride = width * ch;
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ro = y * (stride + 1);
    const f = raw[ro];
    for (let i = 0; i < stride; i++) {
      const x = raw[ro + 1 + i];
      const a = i >= ch ? cur[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      let v: number;
      switch (f) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: v = x + paeth(a, b, c); break;
        default: throw new Error('Bad PNG filter');
      }
      cur[i] = v & 0xff;
    }
    const dy = bottomUp ? height - 1 - y : y;
    let di = dy * width * 4;
    for (let xI = 0, si = 0; xI < width; xI++, si += ch, di += 4) {
      if (ch === 4) { out[di] = cur[si]; out[di + 1] = cur[si + 1]; out[di + 2] = cur[si + 2]; out[di + 3] = cur[si + 3]; }
      else if (ch === 3) { out[di] = cur[si]; out[di + 1] = cur[si + 1]; out[di + 2] = cur[si + 2]; out[di + 3] = 255; }
      else if (ch === 2) { out[di] = out[di + 1] = out[di + 2] = cur[si]; out[di + 3] = cur[si + 1]; }
      else { out[di] = out[di + 1] = out[di + 2] = cur[si]; out[di + 3] = 255; }
    }
    prev.set(cur);
  }
  return { width, height, rgba: out };
}

/** Encodes RGBA8 (rows bottom-up) as JPEG via an offscreen canvas (opaque maps only). */
export async function encodeJPEG(rgba: Uint8Array, width: number, height: number, quality: number, bottomUp = true): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const sy = bottomUp ? height - 1 - y : y;
    const src = rgba.subarray(sy * width * 4, (sy + 1) * width * 4);
    img.data.set(src, y * width * 4);
  }
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  ctx.putImageData(img, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Uint8Array(await blob.arrayBuffer());
}
