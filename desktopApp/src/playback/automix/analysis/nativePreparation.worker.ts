import { createNativePreparation, type PreparationInput } from './nativePreparation';

const preparation = createNativePreparation((output, transfer) =>
  postMessage(output, { transfer }),
);
self.onmessage = (event: MessageEvent<PreparationInput>) => {
  void preparation.receive(event.data);
};
