// Erzeugt die PWA-Icons (PNG) ohne externe Abhängigkeiten.
// Aufruf: npm run icons
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // Bittiefe
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Handgeschriebenes „a“ + Unterstrich als Polylinie mit Strichbreite (Einheitskoordinaten 0..1)
function strokePath() {
  const pts = [];
  // Bauch des „a“
  for (let i = 0; i <= 80; i++) {
    const t = i / 80;
    const ang = (-0.15 + t * 1.9) * Math.PI * -1 + Math.PI * 0.12;
    const cx = 0.45, cy = 0.56;
    pts.push([cx + Math.cos(ang) * 0.15, cy - Math.sin(ang) * 0.155, 0.75 + 0.25 * Math.sin(t * Math.PI)]);
  }
  const strokes = [pts];
  // Schaft
  const stem = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    stem.push([0.605 + 0.01 * t + 0.03 * Math.max(0, t - 0.85) * 6, 0.40 + t * 0.32 - 0.02 * Math.max(0, t - 0.85) * 6, 0.6 + 0.4 * Math.sin(t * Math.PI)]);
  }
  strokes.push(stem);
  // Welliger Unterstrich
  const under = [];
  for (let i = 0; i <= 50; i++) {
    const t = i / 50;
    under.push([0.24 + t * 0.52, 0.81 + Math.sin(t * Math.PI * 2) * 0.008 - t * 0.012, 0.5 + 0.5 * Math.sin(t * Math.PI)]);
  }
  strokes.push(under);
  return strokes;
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx - px, qy = ay + t * dy - py;
  return [Math.sqrt(qx * qx + qy * qy), t];
}

function render(size, inset) {
  const buf = Buffer.alloc(size * size * 4);
  const bg = [0xf6, 0xf3, 0xec];
  const line = [0xc9, 0xd3, 0xdf];
  const ink = [0x1f, 0x3b, 0x63];
  const strokes = strokePath();
  const map = (v) => inset + v * (1 - 2 * inset);
  const scaled = strokes.map((s) => s.map(([x, y, p]) => [map(x) * size, map(y) * size, p]));
  const baseR = size * 0.032 * (1 - 2 * inset);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let col = [...bg];
      const px = x + 0.5, py = y + 0.5;
      // Hilfslinien
      for (const ly of [0.40, 0.72]) {
        const d = Math.abs(py - map(ly) * size);
        const a = Math.max(0, Math.min(1, size * 0.006 - d + 0.5));
        if (a > 0) col = col.map((c, i) => c + (line[i] - c) * a);
      }
      // Tinte
      let cover = 0;
      for (const s of scaled) {
        for (let i = 1; i < s.length; i++) {
          const [d, t] = distToSeg(px, py, s[i - 1][0], s[i - 1][1], s[i][0], s[i][1]);
          const r = baseR * (0.55 + 0.45 * (s[i - 1][2] + (s[i][2] - s[i - 1][2]) * t));
          cover = Math.max(cover, Math.max(0, Math.min(1, r - d + 0.5)));
        }
      }
      if (cover > 0) col = col.map((c, i) => c + (ink[i] - c) * cover);
      const o = (y * size + x) * 4;
      buf[o] = Math.round(col[0]);
      buf[o + 1] = Math.round(col[1]);
      buf[o + 2] = Math.round(col[2]);
      buf[o + 3] = 255;
    }
  }
  return png(size, buf);
}

writeFileSync(join(outDir, 'icon-192.png'), render(192, 0.04));
writeFileSync(join(outDir, 'icon-512.png'), render(512, 0.04));
writeFileSync(join(outDir, 'icon-maskable-512.png'), render(512, 0.14));
writeFileSync(join(outDir, 'apple-touch-icon.png'), render(180, 0.06));
console.log('Icons geschrieben nach', outDir);
