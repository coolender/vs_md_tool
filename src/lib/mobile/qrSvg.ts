/**
 * 零依赖 ISO/IEC 18004 二维码内联 SVG 生成器（按需动态 import() 懒加载）。
 * 支持 UTF-8 Byte 模式、Version 1–10、ECC Level L/M，足够承载任意 LAN Drop 一次性局域网 URL。
 */

export type QrEccLevel = "L" | "M";

interface VersionSpec {
  version: number;
  size: number;
  totalDataBytes: number;
  eccBytesPerBlock: number;
  numBlocksGroup1: number;
  dataBytesGroup1: number;
  numBlocksGroup2: number;
  dataBytesGroup2: number;
  alignCenters: number[];
}

// ISO/IEC 18004 Table 9 (Version 1–10, ECC L & M)
const SPECS_L: VersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 19, eccBytesPerBlock: 7, numBlocksGroup1: 1, dataBytesGroup1: 19, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [] },
  { version: 2, size: 25, totalDataBytes: 34, eccBytesPerBlock: 10, numBlocksGroup1: 1, dataBytesGroup1: 34, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 55, eccBytesPerBlock: 15, numBlocksGroup1: 1, dataBytesGroup1: 55, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 80, eccBytesPerBlock: 20, numBlocksGroup1: 1, dataBytesGroup1: 80, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 108, eccBytesPerBlock: 26, numBlocksGroup1: 1, dataBytesGroup1: 108, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 136, eccBytesPerBlock: 18, numBlocksGroup1: 2, dataBytesGroup1: 68, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 34] },
  { version: 7, size: 45, totalDataBytes: 156, eccBytesPerBlock: 20, numBlocksGroup1: 2, dataBytesGroup1: 78, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 22, 38] },
  { version: 8, size: 49, totalDataBytes: 194, eccBytesPerBlock: 24, numBlocksGroup1: 2, dataBytesGroup1: 97, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 24, 42] },
  { version: 9, size: 53, totalDataBytes: 232, eccBytesPerBlock: 30, numBlocksGroup1: 2, dataBytesGroup1: 116, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 26, 46] },
  { version: 10, size: 57, totalDataBytes: 274, eccBytesPerBlock: 18, numBlocksGroup1: 2, dataBytesGroup1: 68, numBlocksGroup2: 2, dataBytesGroup2: 69, alignCenters: [6, 28, 50] },
];

const SPECS_M: VersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 16, eccBytesPerBlock: 10, numBlocksGroup1: 1, dataBytesGroup1: 16, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [] },
  { version: 2, size: 25, totalDataBytes: 28, eccBytesPerBlock: 16, numBlocksGroup1: 1, dataBytesGroup1: 28, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 44, eccBytesPerBlock: 26, numBlocksGroup1: 1, dataBytesGroup1: 44, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 64, eccBytesPerBlock: 18, numBlocksGroup1: 2, dataBytesGroup1: 32, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 86, eccBytesPerBlock: 24, numBlocksGroup1: 2, dataBytesGroup1: 43, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 108, eccBytesPerBlock: 16, numBlocksGroup1: 4, dataBytesGroup1: 27, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 34] },
  { version: 7, size: 45, totalDataBytes: 124, eccBytesPerBlock: 18, numBlocksGroup1: 4, dataBytesGroup1: 31, numBlocksGroup2: 0, dataBytesGroup2: 0, alignCenters: [6, 22, 38] },
  { version: 8, size: 49, totalDataBytes: 154, eccBytesPerBlock: 22, numBlocksGroup1: 2, dataBytesGroup1: 38, numBlocksGroup2: 2, dataBytesGroup2: 39, alignCenters: [6, 24, 42] },
  { version: 9, size: 53, totalDataBytes: 182, eccBytesPerBlock: 22, numBlocksGroup1: 3, dataBytesGroup1: 36, numBlocksGroup2: 2, dataBytesGroup2: 37, alignCenters: [6, 26, 46] },
  { version: 10, size: 57, totalDataBytes: 216, eccBytesPerBlock: 26, numBlocksGroup1: 4, dataBytesGroup1: 43, numBlocksGroup2: 1, dataBytesGroup2: 44, alignCenters: [6, 28, 50] },
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGeneratorPoly(eccLen);
  const rem = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i++) {
    const coef = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[eccLen - 1] = 0;
    if (coef !== 0) {
      for (let j = 0; j < eccLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], coef);
      }
    }
  }
  return rem;
}

function bchFormatBits(ecc: QrEccLevel, mask: number): number {
  const ecBits = ecc === "L" ? 1 : 0; // L=01, M=00
  const data = (ecBits << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function chooseSpec(byteLen: number, ecc: QrEccLevel): VersionSpec {
  const list = ecc === "L" ? SPECS_L : SPECS_M;
  for (const spec of list) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= spec.totalDataBytes * 8) return spec;
  }
  throw new Error(`二维码内容过长（${byteLen} 字节，当前最大支持 Version 10）`);
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalBits = spec.totalDataBytes * 8;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const term = Math.min(4, totalBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.totalDataBytes);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
    data[i / 8] = byte;
  }
  let idx = bits.length / 8;
  let padToggle = 0;
  while (idx < spec.totalDataBytes) {
    data[idx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }

  // Split into RS blocks & interleave
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.numBlocksGroup1; i++) {
    const blk = data.slice(offset, offset + spec.dataBytesGroup1);
    offset += spec.dataBytesGroup1;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeEcc(blk, spec.eccBytesPerBlock));
  }
  for (let i = 0; i < spec.numBlocksGroup2; i++) {
    const blk = data.slice(offset, offset + spec.dataBytesGroup2);
    offset += spec.dataBytesGroup2;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeEcc(blk, spec.eccBytesPerBlock));
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const out: number[] = [];
  for (let col = 0; col < maxDataLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]);
    }
  }
  for (let col = 0; col < spec.eccBytesPerBlock; col++) {
    for (const blk of eccBlocks) {
      out.push(blk[col]);
    }
  }
  return new Uint8Array(out);
}

function drawFinder(
  modules: Uint8Array,
  reserved: Uint8Array,
  size: number,
  top: number,
  left: number,
) {
  for (let dy = -1; dy <= 7; dy++) {
    for (let dx = -1; dx <= 7; dx++) {
      const r = top + dy;
      const c = left + dx;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
      const dark =
        inOuter &&
        (dy === 0 ||
          dy === 6 ||
          dx === 0 ||
          dx === 6 ||
          (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4));
      modules[r * size + c] = dark ? 1 : 0;
      reserved[r * size + c] = 1;
    }
  }
}

function drawAlignment(
  modules: Uint8Array,
  reserved: Uint8Array,
  size: number,
  cr: number,
  cc: number,
) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
      const r = cr + dy;
      const c = cc + dx;
      modules[r * size + c] = dark ? 1 : 0;
      reserved[r * size + c] = 1;
    }
  }
}

function applyFormatAndVersion(
  modules: Uint8Array,
  size: number,
  version: number,
  ecc: QrEccLevel,
  mask: number,
) {
  const fmt = bchFormatBits(ecc, mask);
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >>> i) & 1;
    // Copy 1 (around top-left)
    if (i < 6) modules[i * size + 8] = bit;
    else if (i < 8) modules[(i + 1) * size + 8] = bit;
    else modules[8 * size + (14 - i)] = bit;
    // Copy 2 (bottom-left & top-right)
    if (i < 8) modules[8 * size + (size - 1 - i)] = bit;
    else modules[(size - 15 + i) * size + 8] = bit;
  }
  modules[(size - 8) * size + 8] = 1; // dark module

  if (version >= 7) {
    const vb = bchVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      modules[b * size + a] = bit;
      modules[a * size + b] = bit;
    }
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;
  const at = (r: number, c: number) => modules[r * size + c];

  // N1: runs >= 5
  for (let r = 0; r < size; r++) {
    let runColor = at(r, 0);
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (at(r, c) === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = at(r, c);
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = at(0, c);
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (at(r, c) === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = at(r, c);
        runLen = 1;
      }
    }
  }

  // N2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = at(r, c);
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) {
        score += 3;
      }
    }
  }

  // N4: dark balance
  let dark = 0;
  for (let i = 0; i < modules.length; i++) dark += modules[i];
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text: string, ecc: QrEccLevel = "M"): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = chooseSpec(bytes.length, ecc);
  const size = spec.size;
  const codewords = buildCodewords(bytes, spec);

  const base = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);

  // Finder patterns
  drawFinder(base, reserved, size, 0, 0);
  drawFinder(base, reserved, size, 0, size - 7);
  drawFinder(base, reserved, size, size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0 ? 1 : 0;
    base[6 * size + i] = dark;
    reserved[6 * size + i] = 1;
    base[i * size + 6] = dark;
    reserved[i * size + 6] = 1;
  }

  // Alignment patterns
  const centers = spec.alignCenters;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue;
      }
      drawAlignment(base, reserved, size, centers[i], centers[j]);
    }
  }

  // Reserve format & version areas
  for (let i = 0; i < 9; i++) {
    reserved[8 * size + i] = 1;
    reserved[i * size + 8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8 * size + (size - 1 - i)] = 1;
    reserved[(size - 1 - i) * size + 8] = 1;
  }
  base[(size - 8) * size + 8] = 1;
  if (spec.version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        reserved[i * size + (size - 11 + j)] = 1;
        reserved[(size - 11 + j) * size + i] = 1;
      }
    }
  }

  // Zig-zag place codeword bits
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let side = 0; side < 2; side++) {
        const c = rightCol - side;
        if (reserved[r * size + c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        base[r * size + c] = bit;
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = base;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.slice();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r * size + c] && maskBit(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    applyFormatAndVersion(candidate, size, spec.version, ecc, mask);
    const sc = penaltyScore(candidate, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  void bestMask;
  const matrix: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      row.push(bestModules[r * size + c] === 1);
    }
    matrix.push(row);
  }
  return matrix;
}

export function renderQrSvg(
  text: string,
  options?: { ecc?: QrEccLevel; pixelSize?: number; margin?: number },
): string {
  const ecc = options?.ecc ?? "M";
  const margin = options?.margin ?? 3;
  const pixelSize = options?.pixelSize ?? 220;
  const matrix = encodeQrMatrix(text, ecc);
  const dim = matrix.length + margin * 2;
  const parts: string[] = [];
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r][c]) {
        parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${parts.join("")}" fill="#111827"/></svg>`;
}
