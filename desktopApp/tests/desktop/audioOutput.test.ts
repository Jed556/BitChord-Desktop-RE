// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/desktop/api', () => ({
  desktop: true,
  invoke: vi.fn(),
  writeStore: vi.fn(async () => {}),
}));
vi.mock('@/desktop/audioOutputProcessor.ts?worker&url', () => ({
  default: 'native-output-worklet.js',
}));
import { invoke } from '@/desktop/api';

const usb = { id: 'native:wasapi:usb', name: 'USB Headphones', kind: 'headphones' };
const speakers = { id: 'native:wasapi:speakers', name: 'Studio Speakers', kind: 'speaker' };
const commands = vi.mocked(invoke);
let node: {
  port: {
    onmessage: ((event: MessageEvent) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
  };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};
let gain: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
let output: typeof import('@/desktop/audioOutput');
const audioContext = () =>
  ({
    sampleRate: 48000,
    destination: {},
    audioWorklet: { addModule: vi.fn(async () => {}) },
  }) as unknown as AudioContext;
beforeEach(async () => {
  vi.resetModules();
  commands.mockReset();
  commands.mockImplementation(async (command, args) => {
    if (command === 'desktop_audio_outputs') return [usb, speakers];
    if (command === 'desktop_audio_start') {
      const id = (args as { deviceId: string }).deviceId;
      return { session: 7, sampleRate: 48000, device: id === usb.id ? usb : speakers };
    }
  });
  // Import the stores after resetModules so they are the exact instances used by the output service.
  const prefs = await import('@/desktop/preferences');
  prefs.useDesktopPreferences.setState({ values: prefs.validatePreferences(null) });
  prefs.usePlatformStatus.setState({
    status: { metered: false, outputName: 'System Speakers', outputKind: 'speaker' },
  });
  node = { port: { onmessage: null, postMessage: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
  gain = { connect: vi.fn(), disconnect: vi.fn() };
  vi.stubGlobal(
    'GainNode',
    class {
      constructor() {
        return gain;
      }
    },
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      constructor() {
        return node;
      }
    },
  );
  output = await import('@/desktop/audioOutput');
});
async function values() {
  return (await import('@/desktop/preferences')).preferences();
}

describe('native playback outputs', () => {
  it('lists every native output without relying on browser device permissions', async () => {
    const enumerate = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { enumerateDevices: enumerate },
    });
    await output.refreshAudioOutputs();
    expect(output.useAudioOutput.getState().devices).toEqual([usb, speakers]);
    expect(enumerate).not.toHaveBeenCalled();
    expect(output.useAudioOutput.getState().loading).toBe(false);
  });
  it('keeps native IDs distinct when two devices have the same name', async () => {
    commands.mockResolvedValueOnce([usb, { ...usb, id: 'native:wasapi:usb2' }]);
    await output.refreshAudioOutputs();
    expect(output.useAudioOutput.getState().devices).toHaveLength(2);
  });
  it('persists a selection only after the native stream opens, preserving the shared mix', async () => {
    output.attachAudioOutput(audioContext());
    let finish!: (value: unknown) => void;
    commands.mockImplementation(async (command) => {
      if (command === 'desktop_audio_start')
        return new Promise((resolve) => {
          finish = resolve;
        });
    });
    const work = output.selectAudioOutput(usb);
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect((await values()).outputDeviceId).toBe('default');
    expect(gain.disconnect).not.toHaveBeenCalled();
    finish({ session: 7, device: usb, sampleRate: 48000 });
    await work;
    expect(output.outputName()).toBe('USB Headphones');
    expect(node.port.postMessage).toHaveBeenCalledWith({ session: 7 });
    expect(gain.connect).toHaveBeenLastCalledWith(node);
  });
  it('retains the current route if a newly selected output fails', async () => {
    output.attachAudioOutput(audioContext());
    await output.selectAudioOutput(usb);
    commands.mockRejectedValueOnce(new Error('Device disconnected'));
    await expect(output.selectAudioOutput(speakers)).rejects.toThrow('disconnected');
    expect((await values()).outputDeviceId).toBe(usb.id);
    expect(output.outputName()).toBe(usb.name);
    expect(output.useAudioOutput.getState().busy).toBe(false);
  });
  it('returns to the automatic system route and stops native playback', async () => {
    const ctx = audioContext();
    output.attachAudioOutput(ctx);
    await output.selectAudioOutput(usb);
    await output.selectAudioOutput({ id: 'default', name: 'Default' });
    expect(commands).toHaveBeenCalledWith('desktop_audio_stop');
    expect(gain.connect).toHaveBeenLastCalledWith(ctx.destination);
    expect(output.outputName()).toBe('System Speakers');
  });
  it('ignores old-session packets and recovers the system route if the active device disappears', async () => {
    const ctx = audioContext();
    output.attachAudioOutput(ctx);
    await output.selectAudioOutput(usb);
    const packet = new ArrayBuffer(12);
    new DataView(packet).setUint32(0, 6, true);
    node.port.onmessage!({ data: packet } as MessageEvent);
    expect(commands.mock.calls.filter(([name]) => name === 'desktop_audio_write')).toHaveLength(0);
    new DataView(packet).setUint32(0, 7, true);
    commands.mockRejectedValueOnce(new Error('Device removed'));
    node.port.onmessage!({ data: packet } as MessageEvent);
    await vi.waitFor(async () => expect((await values()).outputDeviceId).toBe('default'));
    expect(output.useAudioOutput.getState().problem).toContain('system default');
    expect(gain.connect).toHaveBeenLastCalledWith(ctx.destination);
  });
  it('refreshes hotplugged devices without changing the selected route', async () => {
    output.attachAudioOutput(audioContext());
    await output.selectAudioOutput(usb);
    commands.mockResolvedValueOnce([usb, speakers]);
    await output.refreshAudioOutputs();
    commands.mockResolvedValueOnce([usb]);
    await output.refreshAudioOutputs();
    expect(output.useAudioOutput.getState().devices).toEqual([usb]);
    expect((await values()).outputDeviceId).toBe(usb.id);
  });
  it('rejects another selection while the previous stream is opening', async () => {
    output.attachAudioOutput(audioContext());
    let finish!: (value: unknown) => void;
    commands.mockImplementation(
      async () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = output.selectAudioOutput(usb);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await expect(output.selectAudioOutput(speakers)).rejects.toThrow('already in progress');
    finish({ session: 7, device: usb, sampleRate: 48000 });
    await first;
  });
});
