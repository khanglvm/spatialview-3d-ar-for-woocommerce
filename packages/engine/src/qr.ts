/**
 * Zero-dependency ISO/IEC 18004 Byte-Mode QR Code generator (Versions 1..10, ECC Level M).
 * Produces a crisp single-path SVG with zero external API calls.
 */

interface VersionSpec {
  version: number;
  size: number;
  dataBytes: number;
  eccPerBlock: number;
  blocks: number;
  align: number[];
}

// Level M specifications for QR versions 1 through 10 (up to 213 UTF-8 bytes)
const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, size: 21, dataBytes: 16, eccPerBlock: 10, blocks: 1, align: [] },
  { version: 2, size: 25, dataBytes: 28, eccPerBlock: 16, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 44, eccPerBlock: 26, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 64, eccPerBlock: 18, blocks: 2, align: [6, 26] },
  { version: 5, size: 37, dataBytes: 86, eccPerBlock: 24, blocks: 2, align: [6, 30] },
  { version: 6, size: 41, dataBytes: 108, eccPerBlock: 16, blocks: 4, align: [6, 34] },
  { version: 7, size: 45, dataBytes: 124, eccPerBlock: 18, blocks: 4, align: [6, 22, 38] },
  { version: 8, size: 49, dataBytes: 154, eccPerBlock: 22, blocks: 4, align: [6, 24, 42] },
  { version: 9, size: 53, dataBytes: 182, eccPerBlock: 22, blocks: 5, align: [6, 26, 46] },
  { version: 10, size: 57, dataBytes: 216, eccPerBlock: 26, blocks: 5, align: [6, 28, 50] },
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
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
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
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte (0100)
  pushBits(0b0100, 4);
  // Character count indicator: 8 bits for v1..9, 16 bits for v10+
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = spec.dataBytes * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.dataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    out[byteIdx++] = b;
  }

  const pads = [0xec, 0x11];
  let p = 0;
  while (byteIdx < spec.dataBytes) {
    out[byteIdx++] = pads[p++ & 1];
  }
  return out;
}

function interleaveBlocks(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const baseLen = Math.floor(spec.dataBytes / spec.blocks);
  const longBlocks = spec.dataBytes % spec.blocks;
  const shortBlocks = spec.blocks - longBlocks;

  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let b = 0; b < spec.blocks; b++) {
    const len = baseLen + (b >= shortBlocks ? 1 : 0);
    const slice = data.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, spec.eccPerBlock));
  }

  const total = spec.dataBytes + spec.blocks * spec.eccPerBlock;
  const result = new Uint8Array(total);
  let idx = 0;

  const maxDataLen = baseLen + (longBlocks > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      if (i < dataBlocks[b].length) {
        result[idx++] = dataBlocks[b][i];
      }
    }
  }
  for (let i = 0; i < spec.eccPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      result[idx++] = eccBlocks[b][i];
    }
  }
  return result;
}

function buildFormatBits(mask: number): number {
  // Error correction level M = 00
  const data = (0b00 << 3) | (mask & 7);
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function buildVersionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  return (version << 12) | rem;
}

export interface QrMatrix {
  size: number;
  modules: Uint8Array;
}

export function generateQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find((s) => {
    const overhead = s.version >= 10 ? 3 : 2;
    return bytes.length + overhead <= s.dataBytes;
  });

  if (!spec) {
    throw new Error(`QR payload too long (${bytes.length} bytes, max 213)`);
  }

  const n = spec.size;
  const modules = new Uint8Array(n * n);
  const isFunc = new Uint8Array(n * n);

  const setFunc = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    const i = y * n + x;
    modules[i] = dark ? 1 : 0;
    isFunc[i] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const dark = dist !== 2 && dist !== 4;
        setFunc(cx + dx, cy + dy, dark);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(n - 4, 3);
  drawFinder(3, n - 4);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(i, 6, i % 2 === 0);
    setFunc(6, i, i % 2 === 0);
  }

  // Alignment patterns
  const align = spec.align;
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      const cx = align[i];
      const cy = align[j];
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === align.length - 1) ||
        (i === align.length - 1 && j === 0);
      if (isCorner) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format info areas + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = n - 8; i < n; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(8, n - 8, true);

  // Version information for version >= 7
  if (spec.version >= 7) {
    const vBits = buildVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data + ECC bits in zigzag columns
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const allCodewords = interleaveBlocks(dataCodewords, spec);
  let bitIndex = 0;
  const totalBits = allCodewords.length * 8;

  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      const upward = ((right + 1) & 2) === 0;
      const y = upward ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const pos = y * n + x;
        if (!isFunc[pos]) {
          let dark = false;
          if (bitIndex < totalBits) {
            dark = ((allCodewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) === 1;
          }
          modules[pos] = dark ? 1 : 0;
          bitIndex++;
        }
      }
    }
  }

  // Apply Mask 0 ((x + y) % 2 === 0): deterministic and balanced for URLs
  const mask = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const pos = y * n + x;
      if (!isFunc[pos] && (x + y) % 2 === 0) {
        modules[pos] ^= 1;
      }
    }
  }

  // Write format bits
  const fmt = buildFormatBits(mask);
  for (let i = 0; i <= 5; i++) setFunc(8, i, ((fmt >>> i) & 1) === 1);
  setFunc(8, 7, ((fmt >>> 6) & 1) === 1);
  setFunc(8, 8, ((fmt >>> 7) & 1) === 1);
  setFunc(7, 8, ((fmt >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) setFunc(14 - i, 8, ((fmt >>> i) & 1) === 1);

  for (let i = 0; i < 8; i++) setFunc(n - 1 - i, 8, ((fmt >>> i) & 1) === 1);
  for (let i = 8; i < 15; i++) setFunc(8, n - 15 + i, ((fmt >>> i) & 1) === 1);
  setFunc(8, n - 8, true);

  return { size: n, modules };
}

export function renderQrSvg(url: string, label = 'QR code to open AR view on mobile'): string {
  const { size, modules } = generateQrMatrix(url);
  const quiet = 3;
  const viewSize = size + quiet * 2;
  const parts: string[] = [];

  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (modules[y * size + x]) {
        const start = x;
        while (x < size && modules[y * size + x]) x++;
        parts.push(`M${start + quiet} ${y + quiet}h${x - start}v1h-${x - start}z`);
      } else {
        x++;
      }
    }
  }

  const safeLabel = label.replace(/["&<>]/g, (c) =>
    c === '"' ? '&quot;' : c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" width="208" height="208" role="img" aria-label="${safeLabel}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/><path fill="#111827" d="${parts.join('')}"/></svg>`;
}
