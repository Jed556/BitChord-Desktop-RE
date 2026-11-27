import { NativePcmAssembler } from './nativePcm';
import { analysisAudioTransfers, preparePcm, type PreparedAnalysisAudio } from './preparePcm';

export type PreparationInput = { type: 'start' } | { type: 'packet'; packet: ArrayBuffer };
export type PreparationOutput =
  | { type: 'next' }
  | { type: 'prepared'; audio: PreparedAnalysisAudio }
  | { type: 'error'; message: string };

/** One worker owns one track and asks for a packet only after consuming the last. */
export function createNativePreparation(
  send: (output: PreparationOutput, transfer: ArrayBuffer[]) => void,
) {
  const controller = new AbortController();
  let state: 'new' | 'reading' | 'preparing' | 'done' = 'new';
  let assembler: NativePcmAssembler | null = null;
  return {
    dispose() {
      controller.abort();
      assembler = null;
      state = 'done';
    },
    async receive(input: PreparationInput) {
      if (controller.signal.aborted) return;
      try {
        if (input.type === 'start' && state === 'new') {
          assembler = new NativePcmAssembler();
          state = 'reading';
          send({ type: 'next' }, []);
          return;
        }
        if (input.type !== 'packet' || state !== 'reading' || !assembler)
          throw new Error('Unexpected native preparation message');
        const decoded = assembler.push(input.packet);
        if (!decoded) {
          send({ type: 'next' }, []);
          return;
        }
        state = 'preparing';
        assembler = null;
        const audio = await preparePcm(decoded, controller.signal, true);
        controller.signal.throwIfAborted();
        state = 'done';
        send({ type: 'prepared', audio }, analysisAudioTransfers(audio));
      } catch (error) {
        assembler = null;
        state = 'done';
        if (!controller.signal.aborted)
          send(
            { type: 'error', message: error instanceof Error ? error.message : String(error) },
            [],
          );
      }
    },
  };
}
