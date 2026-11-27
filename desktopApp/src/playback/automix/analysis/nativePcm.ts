import { VOCAL_SR } from './constants';
import type { DecodedAnalysisAudio } from './preparePcm';

const MAX_SAMPLES = VOCAL_SR * 1200;
const GROW_BYTES = 1024 * 1024;
type GrowableBuffer = ArrayBuffer & {
  resizable?: boolean;
  resize?: (length: number) => void;
  transferToFixedLength?: (length?: number) => ArrayBuffer;
};
const GrowableArrayBuffer = ArrayBuffer as unknown as {
  new (length: number, options: { maxByteLength: number }): GrowableBuffer;
};

/** Lives only in the preparation worker, including unused capacity and old packets. */
export class NativePcmAssembler {
  private mono: GrowableBuffer = new GrowableArrayBuffer(0, { maxByteLength: MAX_SAMPLES * 4 });
  private frames = 0;
  private ended = false;
  private vocal: { offsetSec: number; left?: Float32Array; right?: Float32Array }[] = [];

  push(part: ArrayBuffer): DecodedAnalysisAudio | null {
    if (this.ended) throw new Error('Native PCM received after completion');
    if (!(part instanceof ArrayBuffer) || part.byteLength < 16)
      throw new Error('Invalid native PCM packet');
    const header = new DataView(part);
    const kind = header.getUint32(0, true);
    const offset = header.getUint32(4, true);
    const count = header.getUint32(8, true);
    const slot = header.getUint32(12, true);
    if (part.byteLength !== 16 + count * 4 || offset + count > MAX_SAMPLES)
      throw new Error('Invalid native PCM range');
    if (kind === 0) {
      if (offset !== this.frames || !count || slot !== 0)
        throw new Error('Noncontiguous native mono PCM');
      const needed = (this.frames + count) * 4;
      if (this.mono.byteLength < needed) {
        const capacity = Math.min(MAX_SAMPLES * 4, Math.ceil(needed / GROW_BYTES) * GROW_BYTES);
        if (this.mono.resizable && this.mono.resize) this.mono.resize(capacity);
        else {
          const next = new ArrayBuffer(
            Math.min(MAX_SAMPLES * 4, Math.max(capacity, this.mono.byteLength * 2)),
          );
          new Uint8Array(next).set(new Uint8Array(this.mono));
          this.mono = next;
        }
      }
      new Float32Array(this.mono).set(new Float32Array(part, 16), this.frames);
      this.frames += count;
    } else if (kind === 1) {
      if (slot >= 10 || !count || offset + count > this.frames)
        throw new Error('Invalid native vocal window');
      const index = Math.floor(slot / 2);
      const window = (this.vocal[index] ??= { offsetSec: offset / VOCAL_SR });
      const key = slot % 2 === 0 ? 'left' : 'right';
      if (window[key] || window.offsetSec !== offset / VOCAL_SR)
        throw new Error('Duplicate native vocal window');
      window[key] = new Float32Array(part, 16);
    } else if (kind === 2) {
      if (!this.frames || offset !== this.frames || count || slot)
        throw new Error('Incomplete native analysis PCM');
      this.ended = true;
      const samplesBuffer = this.mono.transferToFixedLength
        ? this.mono.transferToFixedLength(this.frames * 4)
        : this.mono.resizable && this.mono.resize
          ? (this.mono.resize(this.frames * 4), this.mono)
          : this.mono.slice(0, this.frames * 4);
      const vocalWindows = Array.from(this.vocal, (window) => {
        if (!window?.left || !window.right || window.left.length !== window.right.length)
          throw new Error('Incomplete native vocal channels');
        return { offsetSec: window.offsetSec, left: window.left, right: window.right };
      });
      return {
        samples: new Float32Array(samplesBuffer),
        vocalWindows,
        durationSec: this.frames / VOCAL_SR,
      };
    } else throw new Error('Unknown native PCM packet');
    return null;
  }
}
