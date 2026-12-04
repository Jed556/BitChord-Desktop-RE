import { createStore as create } from 'zustand/vanilla';
import { desktop, invoke } from './api';
import { preferences, useDesktopPreferences, usePlatformStatus } from './preferences';
import processorUrl from './audioOutputProcessor.ts?worker&url';
export interface OutputDevice {
  id: string;
  name: string;
  kind?: string;
  transport?: string;
}
interface StartedOutput {
  session: number;
  device: OutputDevice;
  sampleRate: number;
  writeUrl: string;
}
type OutputContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };
let context: OutputContext | null = null;
let input: GainNode | null = null;
interface NativeRoute {
  node: AudioWorkletNode;
  worker: Worker;
  failure?: string;
}
let route: NativeRoute | null = null;
let moduleReady: Promise<void> | null = null;
export const useAudioOutput = create<{
  devices: OutputDevice[];
  canSelect: boolean;
  busy: boolean;
  loading: boolean;
  problem: string | null;
}>(() => ({ devices: [], canSelect: false, busy: false, loading: false, problem: null }));
export function outputName() {
  const p = preferences();
  return p.outputDeviceId !== 'default' && p.outputDeviceName
    ? p.outputDeviceName
    : usePlatformStatus.getState().status.outputName;
}
export function currentOutputKind() {
  const p = preferences();
  if (p.outputDeviceId === 'default') return usePlatformStatus.getState().status.outputKind;
  return (
    useAudioOutput.getState().devices.find((d) => d.id === p.outputDeviceId)?.kind ??
    (/headphone|headset/i.test(p.outputDeviceName)
      ? 'headphones'
      : /speaker/i.test(p.outputDeviceName)
        ? 'speaker'
        : 'unknown')
  );
}
/** Transport metadata comes from the OS, never from a device's display name. */
export function currentOutputTransport(): string {
  const p = preferences();
  return p.outputDeviceId === 'default'
    ? (usePlatformStatus.getState().status.outputTransport ?? 'unknown')
    : (useAudioOutput.getState().devices.find((d) => d.id === p.outputDeviceId)?.transport ??
        'unknown');
}
function releaseRoute() {
  route?.worker.terminate();
  route?.node.disconnect();
  route = null;
}
function directOutput() {
  releaseRoute();
  if (input && context) {
    input.disconnect();
    input.connect(context.destination);
  }
}
async function recoverOutput(error: unknown) {
  useAudioOutput.setState({ busy: true });
  directOutput();
  await invoke('desktop_audio_stop').catch(() => {});
  await useDesktopPreferences
    .getState()
    .set({ outputDeviceId: 'default', outputDeviceName: '' })
    .catch(() => {});
  useAudioOutput.setState({
    busy: false,
    problem: `Audio output became unavailable. Using the system default. ${error instanceof Error ? error.message : String(error)}`,
  });
}
async function startNativeOutput(ctx: AudioContext, deviceId: string) {
  await (moduleReady ??= ctx.audioWorklet.addModule(processorUrl).catch((error) => {
    moduleReady = null;
    throw error;
  }));
  const node = new AudioWorkletNode(ctx, 'bitchord-native-output', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
  });
  const worker = new Worker(new URL('./audioOutputWorker.ts', import.meta.url), { type: 'module' });
  const next: NativeRoute = { node, worker };
  const fail = (error: string) => {
    if (route !== next) return;
    // A replaced worker can receive its final response while the new native
    // stream is opening. Only recover if its route survives that switch.
    next.failure = error;
    if (!useAudioOutput.getState().busy) void recoverOutput(error);
  };
  try {
    // Confirm the worker loaded before replacing a working native device.
    await new Promise<void>((resolve, reject) => {
      worker.onmessage = () => resolve();
      worker.onerror = () => reject(new Error('The audio output worker could not start.'));
    });
    const started = await invoke<StartedOutput>('desktop_audio_start', {
      deviceId,
      sampleRate: ctx.sampleRate,
    });
    releaseRoute();
    route = next;
    worker.onerror = () => fail('The audio output worker stopped.');
    worker.onmessage = ({ data }: MessageEvent<string>) => fail(data);
    node.onprocessorerror = () => fail('The audio output processor stopped.');
    worker.postMessage({ port: node.port, session: started.session, url: started.writeUrl }, [
      node.port,
    ]);
    input!.disconnect();
    input!.connect(node);
    // The silent graph output keeps the worklet rendering on the audio thread.
    node.connect(ctx.destination);
    return started.device;
  } catch (error) {
    if (route === next) await recoverOutput(error);
    else worker.terminate();
    throw error;
  }
}
/** Ordinary playback and AutoMix both feed this post-effects output. */
export function attachAudioOutput(audioContext: AudioContext): AudioNode {
  context = audioContext as OutputContext;
  input = new GainNode(audioContext);
  input.connect(audioContext.destination);
  useAudioOutput.setState({
    canSelect: desktop ? !!audioContext.audioWorklet : typeof context.setSinkId === 'function',
  });
  const p = preferences();
  if (p.outputDeviceId !== 'default') {
    void selectAudioOutput({ id: p.outputDeviceId, name: p.outputDeviceName }).catch(async () => {
      await useDesktopPreferences
        .getState()
        .set({ outputDeviceId: 'default', outputDeviceName: '' })
        .catch(() => {});
      useAudioOutput.setState({
        problem:
          'The saved output is unavailable. Using the system default. Choose your output again.',
      });
    });
  }
  return input;
}
let refreshing: Promise<void> | null = null;
function devicesEqual(a: OutputDevice[], b: OutputDevice[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((dev, i) => {
    const other = b[i];
    return (
      other !== undefined &&
      dev.id === other.id &&
      dev.name === other.name &&
      dev.kind === other.kind &&
      dev.transport === other.transport
    );
  });
}
export function refreshAudioOutputs(): Promise<void> {
  return (refreshing ??= (async () => {
    useAudioOutput.setState({ loading: true });
    try {
      if (desktop) {
        const devices = await invoke<OutputDevice[]>('desktop_audio_outputs');
        const prev = useAudioOutput.getState().devices;
        if (!devicesEqual(prev, devices)) {
          useAudioOutput.setState({ devices });
        }
        return;
      }
      const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? [];
      const seen = new Set<string>();
      const outputs: OutputDevice[] = [];
      for (const device of devices) {
        if (
          device.kind !== 'audiooutput' ||
          !device.deviceId ||
          ['default', 'communications'].includes(device.deviceId) ||
          seen.has(device.deviceId)
        )
          continue;
        seen.add(device.deviceId);
        outputs.push({
          id: device.deviceId,
          name: device.label || `Audio output ${outputs.length + 1}`,
        });
      }
      const prev = useAudioOutput.getState().devices;
      if (!devicesEqual(prev, outputs)) {
        useAudioOutput.setState({ devices: outputs });
      }
    } finally {
      useAudioOutput.setState({ loading: false });
      refreshing = null;
    }
  })());
}
export async function selectAudioOutput(device: OutputDevice) {
  if (!context || !useAudioOutput.getState().canSelect)
    throw new Error('Start playback before choosing an audio output.');
  if (useAudioOutput.getState().busy)
    throw new Error('An audio output change is already in progress.');
  useAudioOutput.setState({ busy: true, problem: null });
  try {
    let chosen = device;
    if (desktop) {
      if (device.id === 'default') {
        // The default stays attached to the system's automatic route, including future changes.
        await invoke('desktop_audio_stop');
        directOutput();
      } else {
        chosen = await startNativeOutput(context, device.id);
        useAudioOutput.setState((state) => ({
          devices: [...state.devices.filter((d) => d.id !== chosen.id), chosen],
        }));
      }
    } else {
      if (!context.setSinkId) throw new Error('This webview uses the system output.');
      await context.setSinkId(device.id === 'default' ? '' : device.id);
    }
    await useDesktopPreferences.getState().set({
      outputDeviceId: chosen.id,
      outputDeviceName: chosen.id === 'default' ? '' : chosen.name,
    });
  } catch (error) {
    useAudioOutput.setState({ problem: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    if (route?.failure) await recoverOutput(route.failure);
    else useAudioOutput.setState({ busy: false });
  }
}
