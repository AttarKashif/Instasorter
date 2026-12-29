import { zlibSync } from 'fflate';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const len = data.length;
  const out = new Uint8Array(12 + len);
  const view = new DataView(out.buffer);
  view.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + len));
  view.setUint32(8 + len, crc, false);
  return out;
}

export function generateExtensionIconPng(size: number): Uint8Array {
  const rowLen = 1 + size * 4;
  const raw = new Uint8Array(rowLen * size);
  const radius = size * 0.24;
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const qx = Math.max(Math.abs(x + 0.5 - half) - (half - radius), 0);
      const qy = Math.max(Math.abs(y + 0.5 - half) - (half - radius), 0);
      const dist = Math.hypot(qx, qy);
      const alpha =
        dist <= radius
          ? 255
          : dist <= radius + 1
          ? Math.round((1 - (dist - radius)) * 255)
          : 0;

      const t = Math.min(1, Math.max(0, (x + (size - 1 - y)) / (2 * (size - 1))));
      let r: number;
      let g: number;
      let b: number;
      if (t < 0.5) {
        const u = t * 2;
        r = Math.round(245 + (225 - 245) * u);
        g = Math.round(133 + (48 - 133) * u);
        b = Math.round(41 + (108 - 41) * u);
      } else {
        const u = (t - 0.5) * 2;
        r = Math.round(225 + (131 - 225) * u);
        g = Math.round(48 + (58 - 48) * u);
        b = Math.round(108 + (180 - 108) * u);
      }

      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const inBookmarkBox = nx >= 0.3 && nx <= 0.7 && ny >= 0.24 && ny <= 0.77;
      const inNotch =
        ny > 0.58 && Math.abs(nx - 0.5) < (ny - 0.58) * (0.2 / 0.19);
      if (inBookmarkBox && !inNotch && alpha > 0) {
        r = 255;
        g = 255;
        b = 255;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = alpha;
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, size, false);
  ihdrView.setUint32(4, size, false);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk('IHDR', ihdr);
  const c2 = pngChunk('IDAT', zlibSync(raw, { level: 6 }));
  const c3 = pngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(signature.length + c1.length + c2.length + c3.length);
  let off = 0;
  out.set(signature, off);
  off += signature.length;
  out.set(c1, off);
  off += c1.length;
  out.set(c2, off);
  off += c2.length;
  out.set(c3, off);
  return out;
}
