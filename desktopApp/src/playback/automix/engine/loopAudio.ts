/** A sample-exact region; timestamps and duration still refer to the complete song. */
export interface LoopAudioRegion {
  channels: Float32Array[];
  sampleRate: number;
  startFrame: number;
  duration: number;
}

export type LoopAudio = AudioBuffer | LoopAudioRegion;

/** Keep the full decode inside this call so it can be collected before decoding the next song. */
export async function decodeLoopRegion(
  ctx: AudioContext,
  bytes: ArrayBuffer,
  startSec: number,
  endSec: number,
  stillWanted: () => boolean,
): Promise<LoopAudioRegion | null> {
  // decodeAudioData detaches its input; leave the compressed cache reusable.
  const decoded = await ctx.decodeAudioData(bytes.slice(0));
  if (!stillWanted()) return null;
  const from = Math.max(0, Math.floor(startSec * decoded.sampleRate));
  const to = Math.min(decoded.length, Math.ceil(endSec * decoded.sampleRate));
  if (to <= from) throw new Error('No loop audio in the requested region');
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, decoded.numberOfChannels); c++)
    channels.push(decoded.getChannelData(c).slice(from, to));
  if (channels.length === 1) channels.push(channels[0]!.slice());
  return { channels, sampleRate: decoded.sampleRate, startFrame: from, duration: decoded.duration };
}
