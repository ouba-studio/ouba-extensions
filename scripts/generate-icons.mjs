#!/usr/bin/env node
/**
 * Deterministic zero-dependency PNG icon generator for Ouba Labs extensions.
 * Generates 16x16, 32x32, 48x48, and 128x128 obsidian-navy + luminous rose-pearl badge PNGs
 * using Node's built-in `zlib.deflateSync` (no native canvas or sharp required).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICON_DIR = resolve(__dirname, "..", "shared", "icons");
mkdirSync(ICON_DIR, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function renderIconPng(size, accentRgb) {
  const [ar, ag, ab] = accentRgb;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const rOuter = size * 0.46;
  const rRingOut = size * 0.31;
  const rRingIn = size * 0.165;

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Rounded-square obsidian background (#0d0d1a -> #18172e subtle vertical gradient)
      const corner = size * 0.24;
      const qx = Math.max(Math.abs(dx) - (cx - corner), 0);
      const qy = Math.max(Math.abs(dy) - (cy - corner), 0);
      const sdf = Math.hypot(qx, qy) - corner;

      let r = 13;
      let g = 13;
      let b = 26;
      let a = sdf <= 0.6 ? (sdf < -0.5 ? 255 : Math.round(255 * Math.max(0, 0.6 - sdf))) : 0;

      if (a > 0) {
        const grad = y / Math.max(1, size - 1);
        r = Math.round(16 + grad * 11);
        g = Math.round(15 + grad * 9);
        b = Math.round(32 + grad * 16);

        // Soft rose glow halo around center
        const glow = Math.max(0, 1 - dist / (rOuter * 1.15));
        r = Math.min(255, Math.round(r + glow * glow * (ar * 0.25)));
        g = Math.min(255, Math.round(g + glow * glow * (ag * 0.22)));
        b = Math.min(255, Math.round(b + glow * glow * (ab * 0.22)));

        // Luminous "O" pearl ring
        const inRing = dist <= rRingOut && dist >= rRingIn;
        if (inRing) {
          const highlight = Math.max(0, 1 - Math.hypot(dx + size * 0.08, dy + size * 0.1) / (size * 0.45));
          r = Math.min(255, Math.round(ar + highlight * (255 - ar) * 0.55));
          g = Math.min(255, Math.round(ag + highlight * (255 - ag) * 0.55));
          b = Math.min(255, Math.round(ab + highlight * (255 - ab) * 0.55));
        }
      }

      const px = rowOff + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const SIZES = [16, 32, 48, 128];
for (const size of SIZES) {
  // Chat Rescue: brand rose pearl (#e8b4c8)
  writeFileSync(join(ICON_DIR, `chat-rescue-${size}.png`), renderIconPng(size, [232, 180, 200]));
  // Audiobook Reader: warm pearl-rose gold (#f0a8c0)
  writeFileSync(join(ICON_DIR, `audiobook-reader-${size}.png`), renderIconPng(size, [242, 166, 194]));
}
console.log(`Generated ${SIZES.length * 2} extension PNG icons in shared/icons/`);
