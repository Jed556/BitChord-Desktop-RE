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
}
type OutputContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };
let context: OutputContext | null = null;
let input: GainNode | null = null;
let processor: AudioWorkletNode | null = null;
let preparing: Promise<AudioWorkletNode> | null = null;
let session = 0;
let pending = 0;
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
function directOutput() {
  session = 0;
  processor?.port.postMessage({ session: 0 });
  processor?.disconnect();
  if (input && context) {
    input.disconnect();
    input.connect(context.destination);
  }
}
async function recoverOutput(error: unknown) {
  directOutput();
  await invoke('desktop_audio_stop').catch(() => {});
  await useDesktopPreferences
    .getState()
    .set({ outputDeviceId: 'default', outputDeviceName: '' })
    .catch(() => {});
  useAudioOutput.setState({
    problem: `Audio output became unavailable. Using the system default. ${error instanceof Error ? error.message : String(error)}`,
  });
}
function prepareProcessor() {
  if (!context) return Promise.reject(new Error('Start playback before choosing an output.'));
  const ctx = context;
  return (preparing ??= ctx.audioWorklet
    .addModule(processorUrl)
    .then(() => {
      const node = new AudioWorkletNode(ctx, 'bitchord-native-output', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
      });
      node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
        const sentSession = new DataView(data).getUint32(0, true);
        if (!session || sentSession !== session) return;
        // Bounded in-flight writes prevent a blocked renderer from queuing stale audio.
        if (pending >= 32) return;
        pending++;
        void invoke('desktop_audio_write', data)
          .catch((error) => {
            if (session === sentSession) void recoverOutput(error);
          })
          .finally(() => {
            pending--;
          });
      };
      node.onprocessorerror = () => {
        if (session) void recoverOutput('The audio output processor stopped.');
      };
      processor = node;
      return node;
    })
    .catch((error) => {
      preparing = null;
      throw error;
    }));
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
        const node = await prepareProcessor();
        const started = await invoke<StartedOutput>('desktop_audio_start', {
          deviceId: device.id,
          sampleRate: context.sampleRate,
        });
        chosen = started.device;
        useAudioOutput.setState((state) => ({
          devices: [...state.devices.filter((d) => d.id !== chosen.id), chosen],
        }));
        session = started.session;
        node.port.postMessage({ session });
        input!.disconnect();
        node.disconnect();
        input!.connect(node);
        // Connecting the silent worklet output keeps the Web Audio render graph running.
        node.connect(context.destination);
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
    useAudioOutput.setState({ busy: false });
  }
}
