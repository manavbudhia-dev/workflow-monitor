// Generates icons/icon{16,32,48,128}.png: rounded violet square with a white folder-and-thread mark. No dependencies.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

function draw(size) {
  const S = 4; // supersampling
  const px = Buffer.alloc(size * size * 4);
  const inRound = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r);
    const cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let bg = 0, white = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const u = (x + (sx + 0.5) / S) / size;
          const v = (y + (sy + 0.5) / S) / size;
          if (!inRound(u, v, 0.02, 0.02, 0.98, 0.98, 0.22)) continue;
          bg++;
          // folder: tab + body
          const tab = inRound(u, v, 0.2, 0.26, 0.48, 0.42, 0.05);
          const bodyF = inRound(u, v, 0.2, 0.34, 0.8, 0.76, 0.07);
          // thread lines cut out of folder body
          const line = (v > 0.47 && v < 0.53 && u > 0.3 && u < 0.7) || (v > 0.59 && v < 0.65 && u > 0.3 && u < 0.58);
          if ((tab || bodyF) && !line) white++;
        }
      const i = (y * size + x) * 4;
      const n = S * S;
      const t = y / size;
      const r = Math.round(124 + (99 - 124) * t), g = Math.round(92 + (70 - 92) * t), b = Math.round(255 + (230 - 255) * t);
      const w = white / Math.max(bg, 1);
      px[i] = Math.round(r + (255 - r) * w);
      px[i + 1] = Math.round(g + (255 - g) * w);
      px[i + 2] = Math.round(b + (255 - b) * w);
      px[i + 3] = Math.round((bg / n) * 255);
    }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const out = new URL('../icons/', import.meta.url);
for (const s of [16, 32, 48, 128]) writeFileSync(new URL(`icon${s}.png`, out), draw(s));
console.log('icons written');
