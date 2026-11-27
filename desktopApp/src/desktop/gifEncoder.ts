/**
 * Lightweight, zero-dependency GIF89a animated image encoder.
 *
 * Uses a unified multi-frame 8-bit averaged Median-Cut global palette (like ffmpeg palettegen)
 * with 4x4 ordered Bayer dithering so colors stay temporally stable across frames without shimmering.
 * Frames after the first are written as cropped delta rectangles (only the bounding box of changed
 * pixels, with unchanged pixels transparent), identical frames are merged into the previous frame's
 * delay, and LZW compression uses a generation-stamped dictionary so resets are O(1).
 */

export interface GifFrame {
  /** RGBA pixel buffer (length = width * height * 4). */
  data: Uint8ClampedArray | Uint8Array;
  /** Frame delay in milliseconds (default: 20ms = 50 fps, the Chromium/Discord GIF ceiling). */
  delayMs?: number;
}

/** Shortest GIF delay Chromium/Discord plays un-throttled (<= 1cs is clamped to 100ms). */
const MIN_DELAY_CS = 2;
const TRANSPARENT_INDEX = 255;

const BAYER_4X4 = [
  -2, 1, -1, 2,
  2, -1, 2, 0,
  -1, 1, -2, 1,
  2, 0, 1, -1,
];

interface ColorBox {
  start: number;
  end: number;
  count: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
}

function measureBox(bins: Uint16Array, hist: Int32Array, start: number, end: number): ColorBox {
  let rMin = 31;
  let rMax = 0;
  let gMin = 31;
  let gMax = 0;
  let bMin = 31;
  let bMax = 0;
  let count = 0;
  for (let i = start; i < end; i++) {
    const bin = bins[i]!;
    const r = (bin >> 10) & 31;
    const g = (bin >> 5) & 31;
    const b = bin & 31;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    count += hist[bin]!;
  }
  return { start, end, count, rMin, rMax, gMin, gMax, bMin, bMax };
}

/**
 * Builds a unified palette across one or more frames so colors do not shimmer between frames.
 */
export function buildUnifiedPalette(
  frames: GifFrame[],
  width: number,
  height: number,
  maxColors = 255,
): { palette: Uint8Array; binToPalette: Uint8Array } {
  const colorLimit = Math.max(2, Math.min(256, maxColors));
  const hist = new Int32Array(32768);
  const sumR = new Float64Array(32768);
  const sumG = new Float64Array(32768);
  const sumB = new Float64Array(32768);

  // Sample up to 16 evenly spaced frames across the clip to build the global histogram quickly
  const stride = Math.max(1, Math.floor(frames.length / 16));
  for (let f = 0; f < frames.length; f += stride) {
    const rgba = frames[f]!.data;
    let p = 0;
    for (let y = 0; y < height; y++) {
      const rowOffset = (y & 3) << 2;
      for (let x = 0; x < width; x++) {
        const dither = BAYER_4X4[rowOffset | (x & 3)]!;
        const idx = p << 2;
        const r = Math.max(0, Math.min(255, rgba[idx]! + dither));
        const g = Math.max(0, Math.min(255, rgba[idx + 1]! + dither));
        const b = Math.max(0, Math.min(255, rgba[idx + 2]! + dither));
        const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        hist[bin]! += 1;
        sumR[bin]! += r;
        sumG[bin]! += g;
        sumB[bin]! += b;
        p++;
      }
    }
  }

  // Ensure every bin that appears in ANY frame is registered in the histogram
  for (let f = 0; f < frames.length; f++) {
    if (f % stride === 0) continue;
    const rgba = frames[f]!.data;
    let p = 0;
    for (let y = 0; y < height; y++) {
      const rowOffset = (y & 3) << 2;
      for (let x = 0; x < width; x++) {
        const dither = BAYER_4X4[rowOffset | (x & 3)]!;
        const idx = p << 2;
        const r = Math.max(0, Math.min(255, rgba[idx]! + dither));
        const g = Math.max(0, Math.min(255, rgba[idx + 1]! + dither));
        const b = Math.max(0, Math.min(255, rgba[idx + 2]! + dither));
        const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        if (hist[bin] === 0) {
          hist[bin] = 1;
          sumR[bin] = r;
          sumG[bin] = g;
          sumB[bin] = b;
        }
        p++;
      }
    }
  }

  let activeCount = 0;
  for (let b = 0; b < 32768; b++) {
    if (hist[b]! > 0) activeCount++;
  }

  const activeBins = new Uint16Array(activeCount);
  let ptr = 0;
  for (let b = 0; b < 32768; b++) {
    if (hist[b]! > 0) activeBins[ptr++] = b;
  }

  const palette = new Uint8Array(256 * 3);
  const binToPalette = new Uint8Array(32768);

  if (activeCount <= colorLimit) {
    for (let i = 0; i < activeCount; i++) {
      const bin = activeBins[i]!;
      const count = hist[bin]!;
      palette[i * 3] = Math.round(sumR[bin]! / count);
      palette[i * 3 + 1] = Math.round(sumG[bin]! / count);
      palette[i * 3 + 2] = Math.round(sumB[bin]! / count);
      binToPalette[bin] = i;
    }
  } else {
    const boxes: ColorBox[] = [measureBox(activeBins, hist, 0, activeCount)];

    while (boxes.length < colorLimit) {
      let bestIdx = -1;
      let bestScore = -1;

      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i]!;
        if (box.end - box.start < 2) continue;
        const dr = (box.rMax - box.rMin) * 2;
        const dg = (box.gMax - box.gMin) * 3;
        const db = (box.bMax - box.bMin) * 1;
        const maxSpan = Math.max(dr, dg, db);
        if (maxSpan === 0) continue;
        const score = maxSpan * Math.sqrt(box.count);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) break;

      const box = boxes[bestIdx]!;
      const dr = (box.rMax - box.rMin) * 2;
      const dg = (box.gMax - box.gMin) * 3;
      const db = (box.bMax - box.bMin) * 1;
      const shift = dg >= dr && dg >= db ? 5 : dr >= db ? 10 : 0;

      const sub = activeBins.subarray(box.start, box.end);
      sub.sort((a, b) => ((a >> shift) & 31) - ((b >> shift) & 31));

      const halfCount = box.count >> 1;
      let acc = 0;
      let mid = box.start + 1;
      for (let i = box.start; i < box.end - 1; i++) {
        acc += hist[activeBins[i]!]!;
        if (acc >= halfCount) {
          mid = i + 1;
          break;
        }
      }

      boxes[bestIdx] = measureBox(activeBins, hist, box.start, mid);
      boxes.push(measureBox(activeBins, hist, mid, box.end));
    }

    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]!;
      let rTotal = 0;
      let gTotal = 0;
      let bTotal = 0;
      let cTotal = 0;
      for (let j = box.start; j < box.end; j++) {
        const bin = activeBins[j]!;
        rTotal += sumR[bin]!;
        gTotal += sumG[bin]!;
        bTotal += sumB[bin]!;
        cTotal += hist[bin]!;
        binToPalette[bin] = i;
      }
      if (cTotal > 0) {
        palette[i * 3] = Math.round(rTotal / cTotal);
        palette[i * 3 + 1] = Math.round(gTotal / cTotal);
        palette[i * 3 + 2] = Math.round(bTotal / cTotal);
      }
    }
  }

  return { palette, binToPalette };
}

/**
 * Quantizes a single RGBA frame into a 256-color RGB palette (768 bytes) and indexed pixels.
 */
export function quantizeFrame(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxColors = 256,
): { palette: Uint8Array; indices: Uint8Array } {
  const { palette, binToPalette } = buildUnifiedPalette([{ data: rgba }], width, height, maxColors);
  const indices = mapFrameToPalette(rgba, width, height, binToPalette);
  return { palette, indices };
}

function mapFrameToPalette(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  binToPalette: Uint8Array,
): Uint8Array {
  const indices = new Uint8Array(width * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const rowOffset = (y & 3) << 2;
    for (let x = 0; x < width; x++) {
      const dither = BAYER_4X4[rowOffset | (x & 3)]!;
      const idx = p << 2;
      const r = Math.max(0, Math.min(255, rgba[idx]! + dither));
      const g = Math.max(0, Math.min(255, rgba[idx + 1]! + dither));
      const b = Math.max(0, Math.min(255, rgba[idx + 2]! + dither));
      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      indices[p] = binToPalette[bin]!;
      p++;
    }
  }
  return indices;
}

/** Growable byte buffer: far cheaper than pushing millions of numbers into a JS array. */
class ByteWriter {
  private buf = new Uint8Array(1 << 16);
  length = 0;

  private ensure(extra: number): void {
    const needed = this.length + extra;
    if (needed <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < needed) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }

  byte(value: number): void {
    this.ensure(1);
    this.buf[this.length++] = value & 0xff;
  }

  bytes(values: ArrayLike<number>, count = values.length): void {
    this.ensure(count);
    for (let i = 0; i < count; i++) this.buf[this.length++] = values[i]! & 0xff;
  }

  u16(value: number): void {
    this.byte(value & 0xff);
    this.byte((value >> 8) & 0xff);
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/**
 * LZW dictionary keyed by (prefix << 8 | byte). Entries are valid only when their stamp matches the
 * current generation, so a dictionary reset is a single increment instead of rewriting 1M entries.
 */
interface LzwTable {
  codes: Int16Array;
  stamps: Uint32Array;
  generation: number;
}

function createLzwTable(): LzwTable {
  return { codes: new Int16Array(1 << 20), stamps: new Uint32Array(1 << 20), generation: 0 };
}

/**
 * Compresses 8-bit palette indices using GIF LZW variable-length codes and writes sub-blocks.
 */
function writeLzwData(out: ByteWriter, indices: Uint8Array, table: LzwTable): void {
  const minCodeSize = 8;
  out.byte(minCodeSize);

  const clearCode = 1 << minCodeSize; // 256
  const eoiCode = clearCode + 1; // 257
  const { codes, stamps } = table;

  let codeSize = minCodeSize + 1; // 9
  let nextCode = eoiCode + 1; // 258
  let generation = ++table.generation;

  let bitBuffer = 0;
  let bitCount = 0;
  const subBlock = new Uint8Array(255);
  let subLength = 0;

  const flushSubBlock = () => {
    if (subLength > 0) {
      out.byte(subLength);
      out.bytes(subBlock, subLength);
      subLength = 0;
    }
  };

  const emit = (code: number, bits: number) => {
    bitBuffer |= code << bitCount;
    bitCount += bits;
    while (bitCount >= 8) {
      subBlock[subLength++] = bitBuffer & 0xff;
      if (subLength === 255) flushSubBlock();
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };

  emit(clearCode, codeSize);

  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]!;
      const key = (prefix << 8) | k;
      if (stamps[key] === generation) {
        prefix = codes[key]!;
      } else {
        emit(prefix, codeSize);
        if (nextCode < 4096) {
          if (nextCode === 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
          codes[key] = nextCode++;
          stamps[key] = generation;
        } else {
          emit(clearCode, codeSize);
          generation = ++table.generation;
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }
    emit(prefix, codeSize);
  }

  emit(eoiCode, codeSize);
  if (bitCount > 0) {
    subBlock[subLength++] = bitBuffer & 0xff;
    if (subLength === 255) flushSubBlock();
  }
  flushSubBlock();
  out.byte(0x00); // Block terminator
}

interface PreparedFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  indices: Uint8Array;
  delayCs: number;
  transparent: boolean;
}

/**
 * Encodes a sequence of RGBA frames into a looping GIF89a byte array.
 * Per-frame millisecond delays are converted to centiseconds with error diffusion so the total
 * loop length matches the source (e.g. 33.3ms frames become 3,3,4 cs). Delays are clamped to >= 2cs
 * because Chromium/Discord's GIF decoder slows <= 1cs delays down to 100ms.
 */
export function encodeGif(
  width: number,
  height: number,
  frames: GifFrame[],
  defaultDelayMs = 20,
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('At least one frame is required to encode a GIF');
  }

  // One unified 255-color global palette across all frames (index 255 reserved for transparency)
  const { palette, binToPalette } = buildUnifiedPalette(frames, width, height, 255);

  const pixelCount = width * height;
  const screen = new Uint8Array(pixelCount);
  const prepared: PreparedFrame[] = [];
  let elapsedMs = 0;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const delayMs = Math.max(0, frame.delayMs ?? defaultDelayMs);
    const startCs = Math.round(elapsedMs / 10);
    elapsedMs += delayMs;
    const delayCs = Math.max(MIN_DELAY_CS, Math.round(elapsedMs / 10) - startCs);
    const indices = mapFrameToPalette(frame.data, width, height, binToPalette);

    if (i === 0) {
      screen.set(indices);
      prepared.push({ x: 0, y: 0, w: width, h: height, indices, delayCs, transparent: false });
      continue;
    }

    // Bounding box of pixels that differ from what is currently on screen
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0, p = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++) {
        if (indices[p] !== screen[p]) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < 0) {
      // Nothing changed: extend the previous frame instead of writing an empty one
      prepared[prepared.length - 1]!.delayCs += delayCs;
      continue;
    }

    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const sub = new Uint8Array(w * h);
    for (let y = 0, q = 0; y < h; y++) {
      let p = (minY + y) * width + minX;
      for (let x = 0; x < w; x++, p++, q++) {
        const idx = indices[p]!;
        if (idx === screen[p]) {
          sub[q] = TRANSPARENT_INDEX;
        } else {
          sub[q] = idx;
          screen[p] = idx;
        }
      }
    }
    prepared.push({ x: minX, y: minY, w, h, indices: sub, delayCs, transparent: true });
  }

  const out = new ByteWriter();
  const lzwTable = createLzwTable();

  // 1. Header ("GIF89a")
  out.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

  // 2. Logical Screen Descriptor
  out.u16(width);
  out.u16(height);
  out.byte(0xf7); // Global Color Table Flag = 1, Color Resolution = 7 (8-bit), Size = 7 (256 colors)
  out.byte(0x00); // Background color index
  out.byte(0x00); // Pixel aspect ratio

  // 3. Global Color Table (768 bytes shared across all frames)
  out.bytes(palette, 768);

  // 4. Netscape 2.0 Application Extension for infinite looping
  out.bytes([
    0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01,
    0x00, 0x00, 0x00,
  ]);

  // 5. Frames
  for (const frame of prepared) {
    const delayCs = Math.min(0xffff, frame.delayCs);
    // Graphic Control Extension: disposal 1 (do not dispose) + optional transparency flag
    out.bytes([0x21, 0xf9, 0x04, frame.transparent ? 0x05 : 0x04]);
    out.u16(delayCs);
    out.byte(frame.transparent ? TRANSPARENT_INDEX : 0x00);
    out.byte(0x00);

    // Image Descriptor (no local color table)
    out.byte(0x2c);
    out.u16(frame.x);
    out.u16(frame.y);
    out.u16(frame.w);
    out.u16(frame.h);
    out.byte(0x00);

    writeLzwData(out, frame.indices, lzwTable);
  }

  // 6. GIF Trailer
  out.byte(0x3b);

  return out.result();
}

/**
 * Evenly drops frames so roughly `1 / factor` of them remain, folding each dropped frame's delay
 * into the kept frame before it so the total loop duration is preserved.
 */
export function thinFrames(
  frames: GifFrame[],
  factor: number,
  minFrames = 12,
  defaultDelayMs = 20,
): GifFrame[] {
  const target = Math.max(Math.min(minFrames, frames.length), Math.floor(frames.length / factor));
  if (!(factor > 1) || target >= frames.length) return frames;

  const out: GifFrame[] = [];
  for (let k = 0; k < target; k++) {
    const start = Math.floor((k * frames.length) / target);
    const end = Math.floor(((k + 1) * frames.length) / target);
    let delayMs = 0;
    for (let i = start; i < end; i++) delayMs += frames[i]!.delayMs ?? defaultDelayMs;
    out.push({ data: frames[start]!.data, delayMs });
  }
  return out;
}

/**
 * Encodes a GIF, thinning frames until the result fits `maxBytes` (or `minFrames` is reached).
 */
export function encodeGifWithinBudget(
  width: number,
  height: number,
  frames: GifFrame[],
  options: { maxBytes: number; minFrames?: number; maxAttempts?: number },
): { bytes: Uint8Array; frameCount: number } {
  const minFrames = options.minFrames ?? 12;
  const maxAttempts = options.maxAttempts ?? 6;
  let current = frames;
  let bytes = encodeGif(width, height, current);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (bytes.length <= options.maxBytes || current.length <= minFrames) break;
    const factor = (bytes.length / options.maxBytes) * 1.08;
    const thinned = thinFrames(current, factor, minFrames);
    if (thinned.length === current.length) break;
    current = thinned;
    bytes = encodeGif(width, height, current);
  }

  return { bytes, frameCount: current.length };
}
