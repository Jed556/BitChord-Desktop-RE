/**
 * Zero-phase, Blackman-windowed sinc downsampling for the analysis rates.
 * AudioBufferSourceNode's rate conversion can alias; a low-pass FIR must run
 * before decimation. The symmetric kernel keeps beat timestamps aligned.
 */
export async function resampleMono(
  input: Float32Array,
  divisor: 2 | 4,
  signal: AbortSignal,
  startOut = 0,
  endOut = Math.floor(input.length / divisor),
): Promise<Float32Array> {
  signal.throwIfAborted();
  // A 32-sample Blackman kernel and 90% cutoff preserve the decoder's response.
  const radius = 16;
  const cutoff = 0.45 / divisor;
  const weights = new Float64Array(radius + 1);
  let total = 0;
  for (let k = 0; k <= radius; k++) {
    const sinc = k === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * k) / (Math.PI * k);
    const window =
      0.42 + 0.5 * Math.cos((Math.PI * k) / radius) + 0.08 * Math.cos((2 * Math.PI * k) / radius);
    weights[k] = sinc * window;
    total += weights[k]! * (k === 0 ? 1 : 2);
  }
  for (let k = 0; k <= radius; k++) weights[k]! /= total;
  const totalOut = Math.floor(input.length / divisor);
  const start = Math.max(0, Math.floor(startOut));
  const stop = Math.min(totalOut, Math.ceil(endOut));
  const length = Math.max(0, stop - start);
  const output = new Float32Array(length);
  // Yield between small batches so cancellation and the UI stay responsive.
  for (let from = 0; from < output.length; from += 32768) {
    signal.throwIfAborted();
    const end = Math.min(from + 32768, output.length);
    for (let i = from; i < end; i++) {
      const center = (start + i) * divisor;
      let value = input[center]! * weights[0]!;
      if (center >= radius && center + radius < input.length) {
        for (let k = 1; k <= radius; k++) {
          value += (input[center - k]! + input[center + k]!) * weights[k]!;
        }
      } else {
        for (let k = 1; k <= radius; k++) {
          value += ((input[center - k] ?? 0) + (input[center + k] ?? 0)) * weights[k]!;
        }
      }
      output[i] = value;
    }
    if (end < output.length) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  return output;
}
