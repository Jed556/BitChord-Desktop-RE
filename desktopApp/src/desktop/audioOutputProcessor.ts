// The output worklet batches the post-effects stereo mix into binary PCM packets.
// No microphone/input device is opened. Its graph output stays silent on native routes.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;
class BitChordOutputProcessor extends AudioWorkletProcessor {
  private session = 0;
  private frames = 0;
  private outstanding = 0;
  private packet = new ArrayBuffer(4 + 1024 * 2 * 4);
  private samples = new Float32Array(this.packet, 4);
  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<{ session: number } | { ack: true }>) => {
      if ('ack' in data) {
        this.outstanding--;
        return;
      }
      this.session = data.session;
      this.frames = 0;
      this.outstanding = 0;
    };
  }
  process(inputs: Float32Array[][]) {
    const input = inputs[0];
    if (!this.session || !input?.[0]) return true;
    const left = input[0],
      right = input[1] ?? left;
    for (let i = 0; i < left.length; i++) {
      this.samples[this.frames * 2] = left[i]!;
      this.samples[this.frames * 2 + 1] = right[i]!;
      if (++this.frames === 1024) {
        this.frames = 0;
        if (this.outstanding >= 8) continue;
        this.outstanding++;
        new DataView(this.packet).setUint32(0, this.session, true);
        this.port.postMessage(this.packet, [this.packet]);
        this.packet = new ArrayBuffer(4 + 1024 * 2 * 4);
        this.samples = new Float32Array(this.packet, 4);
      }
    }
    return true;
  }
}
registerProcessor('bitchord-native-output', BitChordOutputProcessor);
export {};
