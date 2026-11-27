import { encodeGifWithinBudget, type GifFrame } from './gifEncoder';

export interface GifEncodeRequest {
  id: number;
  width: number;
  height: number;
  frames: GifFrame[];
  maxBytes: number;
  minFrames: number;
}

export type GifEncodeResponse =
  | { id: number; bytes: Uint8Array; frameCount: number }
  | { id: number; error: string };

const scope = self as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<GifEncodeRequest>) => void): void;
  postMessage(message: GifEncodeResponse, transfer?: Transferable[]): void;
};

scope.addEventListener('message', ({ data }) => {
  try {
    const { bytes, frameCount } = encodeGifWithinBudget(data.width, data.height, data.frames, {
      maxBytes: data.maxBytes,
      minFrames: data.minFrames,
    });
    scope.postMessage({ id: data.id, bytes, frameCount }, [bytes.buffer as ArrayBuffer]);
  } catch (error) {
    scope.postMessage({ id: data.id, error: String(error) });
  }
});
