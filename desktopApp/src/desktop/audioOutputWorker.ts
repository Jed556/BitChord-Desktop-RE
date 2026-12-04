// The worklet port is transferred directly to this worker. Lyrics layout and
// other WebView main-thread work can continue while native playback is fed.
self.onmessage = ({ data }: MessageEvent<{ port: MessagePort; session: number; url: string }>) => {
  const { port, session, url } = data;
  let writes = Promise.resolve();
  let failed = false;
  port.onmessage = ({ data: packet }: MessageEvent<ArrayBuffer>) => {
    // The worklet caps outstanding packets. A single writer preserves their order.
    writes = writes.then(async () => {
      if (failed) return;
      try {
        const response = await fetch(url, {
          method: 'POST',
          body: packet,
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) throw new Error('The selected audio device stopped accepting audio.');
        port.postMessage({ ack: true });
      } catch (error) {
        failed = true;
        self.postMessage(error instanceof Error ? error.message : String(error));
      }
    });
  };
  port.postMessage({ session });
};
self.postMessage('ready');
export {};
