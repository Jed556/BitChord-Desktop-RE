<script lang="ts">
  import { Activity, Check, Headphones, Settings2, Speaker } from 'lucide-svelte';
  import Earphones from '@/components/icons/Earphones.svelte';
  import { type PlatformStatus, useDesktopPreferences, usePlatformStatus } from './preferences';
  import { refreshAudioOutputs, selectAudioOutput, useAudioOutput } from './audioOutput';
  import { desktop, invoke } from './api';
  import PlayerOverlay from './PlayerOverlay.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';

  let {
    onClose,
    onOpenPipeline,
  }: {
    onClose: () => void;
    onOpenPipeline?: () => void;
  } = $props();

  const platformStatus = readableStore(usePlatformStatus);
  const preferences = readableStore(useDesktopPreferences);
  const audioOutputStore = readableStore(useAudioOutput);

  const status = $derived($platformStatus.status);
  const p = $derived($preferences.values);
  const devicesList = $derived($audioOutputStore.devices);
  const canSelect = $derived($audioOutputStore.canSelect);
  const busy = $derived($audioOutputStore.busy);
  const problem = $derived($audioOutputStore.problem);

  const report = (error: unknown) =>
    useAudioOutput.setState({ problem: error instanceof Error ? error.message : String(error) });

  $effect(() => {
    const refresh = () => {
      void refreshAudioOutputs().catch(report);
      if (desktop) {
        void invoke<PlatformStatus>('desktop_system_status')
          .then((newStatus) =>
            usePlatformStatus.setState({ status: { ...newStatus, connected: navigator.onLine } }),
          )
          .catch(() => {});
      }
    };
    refresh();
    const timer = setInterval(refresh, 2000);
    window.addEventListener('focus', refresh);
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
    };
  });

  const devices = $derived([
    { id: 'default', name: `System default · ${status.outputName}`, kind: status.outputKind },
    ...devicesList,
  ]);
</script>

<PlayerOverlay title="Audio output" {onClose}>
  <div class="desktop-output-content">
    <h2>Audio output</h2>
    <p class="desktop-output-detail">Choose where BitChord plays.</p>
    <div role="group" aria-label="Playback device" class="desktop-output-devices">
      {#each devices as device (device.id)}
        <button
          aria-pressed={p.outputDeviceId === device.id}
          disabled={busy || !canSelect}
          onclick={() => void selectAudioOutput(device).catch(() => {})}
        >
          {#if /earphones|earbuds|airpods|buds/i.test(device.name)}
            <Earphones size={20} />
          {:else if device.kind === 'headphones'}
            <Headphones size={20} />
          {:else}
            <Speaker size={20} />
          {/if}
          <span>{device.name}</span>
          {#if p.outputDeviceId === device.id}
            <Check size={18} />
          {/if}
        </button>
      {/each}
    </div>
    <button
      class="desktop-output-settings"
      onclick={() => void invoke('desktop_system_settings', { page: 'sound' }).catch(report)}
    >
      <Settings2 size={18} /> System sound settings
    </button>
    {#if onOpenPipeline}
      <button class="desktop-output-settings" onclick={onOpenPipeline}>
        <Activity size={18} /> View audio pipeline
      </button>
    {/if}
    <p class="desktop-output-detail">
      {canSelect
        ? 'Output precision and USB DAC preferences are managed by your system.'
        : 'Start playback to choose an output.'}
    </p>
    {#if problem}
      <p role="status" class="desktop-output-detail">{problem}</p>
    {/if}
  </div>
</PlayerOverlay>
