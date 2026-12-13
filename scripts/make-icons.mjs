// Generates the application icon (build/icon.png + multi-size build/icon.ico) with a small SDF rasteriser.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r, qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}
// quadratic-ish swoosh made of segments
const swoosh = [];
for (let i = 0; i <= 24; i++) {
  const t = i / 24;
  swoosh.push([17 + 26 * t, 33 + Math.sin(t * Math.PI * 1.5 + 0.3) * -5]);
}
function shade(x, y) {
  // coordinates in 64-unit space
  const layers = [];
  const bg = sdRoundRect(x, y, 32, 32, 30, 30, 14);
  const t = clamp((x + y) / 128);
  layers.push([bg, [mix(0x4a, 0x7b, t), mix(0xa3, 0x4d, t), mix(0xff, 0xff, t)], 1]);
  const ball = Math.hypot(x - 30, y - 34) - 17;
  layers.push([ball, [15, 18, 32], 0.9]);
  layers.push([Math.abs(ball + 0.2) - 1.3, [255, 255, 255], 0.85]);
  let sw = 1e9;
  for (let i = 0; i < swoosh.length - 1; i++) sw = Math.min(sw, sdSegment(x, y, ...swoosh[i], ...swoosh[i + 1]));
  layers.push([Math.max(sw - 2.3, ball), [255, 179, 71], 1]);
  // brush tip triangle-ish
  const tip = Math.max(sdSegment(x, y, 40, 9, 55, 24) - 4.5, -(Math.hypot(x - 35, y - 30) - 12.5));
  layers.push([tip, [255, 255, 255], 1]);
  return layers;
}
function render(size) {
  const out = Buffer.alloc(size * size * 4);
  const ss = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = ((px + (sx + 0.5) / ss) / size) * 64;
          const y = ((py + (sy + 0.5) / ss) / size) * 64;
          let cr = 0, cg = 0, cb = 0, ca = 0;
          for (const [d, col, op] of shade(x, y)) {
            if (d > 0) continue;
            const al = op;
            cr = mix(cr, col[0], al);
            cg = mix(cg, col[1], al);
            cb = mix(cb, col[2], al);
            ca = mix(ca, 1, al);
          }
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = ss * ss;
      const i = (py * size + px) * 4;
      out[i] = Math.round(r / n);
      out[i + 1] = Math.round(g / n);
      out[i + 2] = Math.round(b / n);
      out[i + 3] = Math.round((a / n) * 255);
    }
  }
  return out;
}

mkdirSync('build', { recursive: true });
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = sizes.map((s) => png(render(s), s, s));
writeFileSync('build/icon.png', png(render(512), 512, 512));
// ICO container with PNG payloads
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const dir = Buffer.alloc(16 * sizes.length);
let offset = 6 + dir.length;
sizes.forEach((s, i) => {
  const o = i * 16;
  dir[o] = s >= 256 ? 0 : s;
  dir[o + 1] = s >= 256 ? 0 : s;
  dir[o + 2] = 0;
  dir[o + 3] = 0;
  dir.writeUInt16LE(1, o + 4);
  dir.writeUInt16LE(32, o + 6);
  dir.writeUInt32LE(pngs[i].length, o + 8);
  dir.writeUInt32LE(offset, o + 12);
  offset += pngs[i].length;
});
writeFileSync('build/icon.ico', Buffer.concat([header, dir, ...pngs]));
console.log('icons written: build/icon.png, build/icon.ico');
