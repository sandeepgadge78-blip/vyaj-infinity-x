// 100% Offline ISO/IEC 18004 Vector SVG QR Code Generator (EC Level M, Versions 1-10)
// + Zero-Float BigInt UPI Payment URI Builder (no external API, privacy-safe).

import {money} from '@vyaj/financial-core';

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(deg: number): number[] {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1]!;
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return rem;
}

type QrSpec = readonly [number, number, number, number, number, number, number, readonly number[]];

const QR_M_SPECS: readonly QrSpec[] = [
  [1, 16, 10, 1, 16, 0, 0, []],
  [2, 28, 16, 1, 28, 0, 0, [6, 18]],
  [3, 44, 26, 1, 44, 0, 0, [6, 22]],
  [4, 64, 18, 2, 32, 0, 0, [6, 26]],
  [5, 86, 24, 2, 43, 0, 0, [6, 30]],
  [6, 108, 16, 4, 27, 0, 0, [6, 34]],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 216, 26, 4, 43, 1, 44, [6, 28, 50]]
];

function computeFormatBitsM(mask: number): number {
  const data = mask & 7;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (((rem >>> (i + 10)) & 1) !== 0) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    if (((rem >>> (i + 12)) & 1) !== 0) rem ^= 0x1f25 << i;
  }
  return (version << 12) | rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.trunc(r / 2) + Math.trunc(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function writeFormatAndVersion(grid: Uint8Array[], size: number, version: number, mask: number): void {
  const fmt = computeFormatBitsM(mask);
  for (let i = 0; i <= 5; i++) grid[8]![i] = (fmt >>> (14 - i)) & 1;
  grid[8]![7] = (fmt >>> 8) & 1;
  grid[8]![8] = (fmt >>> 7) & 1;
  grid[7]![8] = (fmt >>> 6) & 1;
  for (let i = 0; i <= 5; i++) grid[5 - i]![8] = (fmt >>> (5 - i)) & 1;

  for (let i = 0; i <= 6; i++) grid[size - 1 - i]![8] = (fmt >>> (14 - i)) & 1;
  for (let i = 0; i <= 7; i++) grid[8]![size - 8 + i] = (fmt >>> (7 - i)) & 1;
  grid[size - 8]![8] = 1;

  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = Math.trunc(i / 3);
      const b = (i % 3) + size - 11;
      grid[a]![b] = bit;
      grid[b]![a] = bit;
    }
  }
}

function calcPenalty(grid: Uint8Array[], size: number): number {
  let pen = 0;
  for (let r = 0; r < size; r++) {
    let runColor = grid[r]![0]!;
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r]![c] === runColor) {
        runLen += 1;
        if (runLen === 5) pen += 3;
        else if (runLen > 5) pen += 1;
      } else {
        runColor = grid[r]![c]!;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = grid[0]![c]!;
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r]![c] === runColor) {
        runLen += 1;
        if (runLen === 5) pen += 3;
        else if (runLen > 5) pen += 1;
      } else {
        runColor = grid[r]![c]!;
        runLen = 1;
      }
    }
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r]![c]!;
      if (v === grid[r]![c + 1] && v === grid[r + 1]![c] && v === grid[r + 1]![c + 1]) pen += 3;
    }
  }
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (grid[r]![c]) dark += 1;
  }
  const pct = (dark * 100) / (size * size);
  pen += Math.trunc(Math.abs(pct - 50) / 5) * 10;
  return pen;
}

export function buildQrMatrix(text: string): Readonly<{size: number; version: number; grid: readonly Uint8Array[]}> {
  const bytes = new TextEncoder().encode(text);
  let spec: QrSpec | null = null;
  for (const s of QR_M_SPECS) {
    const overhead = s[0] <= 9 ? 2 : 3;
    if (bytes.length <= s[1] - overhead) {
      spec = s;
      break;
    }
  }
  if (!spec) throw new RangeError('QR_PAYLOAD_TOO_LARGE');

  const [version, totalDataBytes, ecPerBlock, g1Count, g1Data, g2Count, g2Data, alignCenters] = spec;
  const size = version * 4 + 17;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i]!, 8);
  const capBits = totalDataBytes * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  let padToggle = true;
  while (bits.length < capBits) {
    pushBits(padToggle ? 0xec : 0x11, 8);
    padToggle = !padToggle;
  }

  const dataBytes = new Uint8Array(totalDataBytes);
  for (let i = 0; i < totalDataBytes; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j]!;
    dataBytes[i] = b;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i++) {
    const blk = dataBytes.subarray(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < g2Count; i++) {
    const blk = dataBytes.subarray(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }

  const codewords: number[] = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) codewords.push(blk[i]!);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) codewords.push(ec[i]!);
  }

  const baseGrid = Array.from({length: size}, () => new Uint8Array(size));
  const isFunc = Array.from({length: size}, () => new Uint8Array(size));
  const setFunc = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      baseGrid[r]![c] = val ? 1 : 0;
      isFunc[r]![c] = 1;
    }
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  for (const ar of alignCenters) {
    for (const ac of alignCenters) {
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 9) || (ar >= size - 9 && ac <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  for (let i = 0; i <= 8; i++) {
    isFunc[8]![i] = 1;
    isFunc[i]![8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8]![i] = 1;
    isFunc[i]![8] = 1;
  }
  if (version >= 7) {
    for (let r = 0; r < 6; r++) {
      for (let c = size - 11; c < size - 8; c++) {
        isFunc[r]![c] = 1;
        isFunc[c]![r] = 1;
      }
    }
  }

  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let goingUp = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const row = goingUp ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (isFunc[row]![c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        baseGrid[row]![c] = bit;
      }
    }
    goingUp = !goingUp;
  }

  let bestGrid = baseGrid;
  let bestPen = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseGrid.map(row => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r]![c] && maskCondition(mask, r, c)) {
          candidate[r]![c] = candidate[r]![c]! ^ 1;
        }
      }
    }
    writeFormatAndVersion(candidate, size, version, mask);
    const pen = calcPenalty(candidate, size);
    if (pen < bestPen) {
      bestPen = pen;
      bestGrid = candidate;
    }
  }

  return Object.freeze({size, version, grid: Object.freeze(bestGrid)});
}

// Exact BigInt paise -> decimal string (e.g. 125050n -> "1250.50") with ZERO float math.
function exactPaiseDecimal(paise: bigint): string {
  const v = money(paise);
  if (v <= 0n) return '';
  const whole = v / 100n;
  const frac = (v % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}`;
}

export function buildBigIntUpiUri(args: {
  upiId: string;
  payeeName?: string;
  amountPaise?: bigint;
  note?: string;
}): string {
  const pa = args.upiId.trim();
  if (!pa || !/^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,40}$/.test(pa)) return '';
  const am = args.amountPaise !== undefined ? exactPaiseDecimal(args.amountPaise) : '';
  const enc = new TextEncoder();

  const make = (pn: string, tn: string) => {
    const parts = [
      `pa=${encodeURIComponent(pa)}`,
      `pn=${encodeURIComponent(pn)}`,
      ...(am ? [`am=${encodeURIComponent(am)}`] : []),
      'cu=INR',
      ...(tn ? [`tn=${encodeURIComponent(tn)}`] : [])
    ];
    return `upi://pay?${parts.join('&')}`;
  };

  const cleanPn = (args.payeeName ?? 'Vyaj Hishob').trim().slice(0, 40) || 'Vyaj Hishob';
  const cleanTn = (args.note ?? 'Vyaj Payment').trim().slice(0, 40);
  for (const uri of [make(cleanPn, cleanTn), make(cleanPn, 'Vyaj'), make('Vyaj', '')]) {
    if (enc.encode(uri).length <= 208) return uri;
  }
  return make('Vyaj', '');
}

export function generateQrSvgDataUrl(text: string, margin = 4): string {
  if (!text) return '';
  const {size, grid} = buildQrMatrix(text);
  const full = size + margin * 2;
  const paths: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (grid[r]![c]) {
        const start = c;
        while (c < size && grid[r]![c]) c++;
        const w = c - start;
        paths.push(`M${start + margin},${r + margin}h${w}v1h-${w}z`);
      } else {
        c++;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#ffffff"/><path d="${paths.join('')}" fill="#000000"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
