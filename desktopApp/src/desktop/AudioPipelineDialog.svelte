<script lang="ts">
  import { onMount } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { fade, scale } from 'svelte/transition';
  import { normalizationGain } from './audioEffects';
  import { matchingPreset } from './equalizer';
  import { glassAppearance, liquidGlass } from './glass';
  import { currentOutputKind, outputName } from './audioOutput';
  import { useDeviceLibrary } from './deviceLibrary';
  import { useDesktopPreferences, usePlatformStatus } from './preferences';
  import { playbackStreams, sourceTracks } from './sources';
  import { usePlayer } from '@/state/player';
  import { readableStore } from '@/lib/reactivity.svelte';

  let { onClose }: { onClose: () => void } = $props();

  const preferencesStore = readableStore(useDesktopPreferences);
  const platformStore = readableStore(usePlatformStatus);
  const playerStore = readableStore(usePlayer);
  const deviceLibraryStore = readableStore(useDeviceLibrary);
  const appearance = readableStore(glassAppearance);

  const p = $derived($preferencesStore.values);
  const motion = $derived($appearance.motion);
  const platform = $derived($platformStore.status);
  const nowPlaying = $derived($playerStore.nowPlaying);
  const playing = $derived(
    $playerStore.status === 'playing' || $playerStore.status === 'buffering',
  );
  const volume = $derived($playerStore.volume);
  const muted = $derived($playerStore.muted);
  const playbackRate = $derived($playerStore.playbackRate);
  const automix = $derived($playerStore.automix);
  const entry = $derived($playerStore.queue[$playerStore.index]);

  const localFile = $derived(
    nowPlaying?.videoId
      ? ($deviceLibraryStore.local.find((t) => t.track.videoId === nowPlaying.videoId) ??
          $deviceLibraryStore.cached?.find((f) => f.track.videoId === nowPlaying.videoId))
      : undefined,
  );

  interface Point {
    x: number;
    y: number;
  }

  const NODE_RADIUS_PX = 11.5;
  const INTERACTION_RADIUS_PX = 24;
  const PULSE_DURATION_MS = 2400;
  const FLOW_FADE_IN_MS = 450;
  const FLOW_FADE_OUT_MS = 320;

  function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  function rgbaWhite(alpha: number): string {
    return `rgba(255, 255, 255, ${clamp(alpha, 0, 1).toFixed(4)})`;
  }

  function rateText(hz: number): string {
    if (hz >= 1_000_000) {
      const mhz = (hz / 1_000_000).toFixed(4).replace(/\.?0+$/, '');
      return `${mhz} MHz`;
    }
    const khz = (hz / 1000).toFixed(1).replace(/\.0$/, '');
    return `${khz} kHz`;
  }

  function bitExactVerdict(input: {
    sourceRateHz: number | null;
    outputRateHz: number | null;
    equalizerEnabled: boolean;
    spatialAudio: boolean;
    normalizationGainLinear: number;
    volume: number;
    muted: boolean;
    playbackRate: number;
    automix: boolean;
  }) {
    const reasons: string[] = [];
    if (Math.abs(input.normalizationGainLinear - 1) > 0.001) reasons.push('loudness normalization');
    if (input.equalizerEnabled) reasons.push('equalizer');
    if (input.spatialAudio) reasons.push('spatial audio');
    if (input.volume < 0.999 || input.muted) reasons.push('volume');
    if (Math.abs(input.playbackRate - 1) > 0.001) reasons.push('pitch/tempo');
    if (input.automix) reasons.push('automix');
    if (input.sourceRateHz && input.outputRateHz && input.sourceRateHz !== input.outputRateHz) {
      reasons.push('resampling');
    }
    if (reasons.length === 0) {
      return { bitExact: true, summary: 'Pure unaltered bit-exact transmission', label: 'Exact' };
    }
    return {
      bitExact: false,
      summary: `Altered by ${reasons.join(', ')}`,
      label: `Altered (${reasons[0]})`,
    };
  }

  const STAGE_ICON_PATHS: readonly string[] = [
    'M13.17 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8.83c0-.53-.21-1.04-.59-1.41l-4.83-4.83c-.37-.38-.88-.59-1.41-.59zM13 8V3.5L18.5 9H14c-.55 0-1-.45-1-1z',
    'M15 9H9v6h6V9zm-2 4h-2v-2h2v2zm8-2c0-.55-.45-1-1-1h-1V9c0-1.1-.9-2-2-2h-1V6c0-.55-.45-1-1-1s-1 .45-1 1v1h-2V6c0-.55-.45-1-1-1s-1 .45-1 1v1H9c-1.1 0-2 .9-2 2v1H6c-.55 0-1 .45-1 1s.45 1 1 1h1v2H6c-.55 0-1 .45-1 1s.45 1 1 1h1v1c0 1.1.9 2 2 2h1v1c0 .55.45 1 1 1s1-.45 1-1v-1h2v1c0 .55.45 1 1 1s1-.45 1-1v-1h1c1.1 0 2-.9 2-2v-1h1c.55 0 1-.45 1-1s-.45-1-1-1h-1v-2h1c.55 0 1-.45 1-1zm-4 6H7V7h10v10z',
    'M3 18c0 .55.45 1 1 1h5v-2H4c-.55 0-1 .45-1 1zM3 6c0 .55.45 1 1 1h9V5H4c-.55 0-1 .45-1 1zm10 14v-1h7c.55 0 1-.45 1-1s-.45-1-1-1h-7v-1c0-.55-.45-1-1-1s-1 .45-1 1v4c0 .55.45 1 1 1s1-.45 1-1zM7 10v1H4c-.55 0-1 .45-1 1s.45 1 1 1h3v1c0 .55.45 1 1 1s1-.45 1-1v-4c0-.55-.45-1-1-1s-1 .45-1 1zm14 2c0-.55-.45-1-1-1h-9v2h9c.55 0 1-.45 1-1zm-5-3c.55 0 1-.45 1-1V7h3c.55 0 1-.45 1-1s-.45-1-1-1h-3V4c0-.55-.45-1-1-1s-1 .45-1 1v4c0 .55.45 1 1 1z',
    'M8 18c.55 0 1-.45 1-1V7c0-.55-.45-1-1-1s-1 .45-1 1v10c0 .55.45 1 1 1zm4 4c.55 0 1-.45 1-1V3c0-.55-.45-1-1-1s-1 .45-1 1v18c0 .55.45 1 1 1zm-8-8c.55 0 1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1v2c0 .55.45 1 1 1zm12 4c.55 0 1-.45 1-1V7c0-.55-.45-1-1-1s-1 .45-1 1v10c0 .55.45 1 1 1zm4-7v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1z',
    'M3 10v4c0 .55.45 1 1 1h3l3.29 3.29c.63.63 1.71.18 1.71-.71V6.41c0-.89-1.08-1.34-1.71-.71L7 9H4c-.55 0-1 .45-1 1zm13.5 2c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 4.45v.2c0 .38.25.71.6.85C17.18 6.53 19 9.06 19 12s-1.82 5.47-4.4 6.5c-.36.14-.6.47-.6.85v.2c0 .63.63 1.07 1.21.85C18.6 19.11 21 15.84 21 12s-2.4-7.11-5.79-8.4c-.58-.23-1.21.22-1.21.85z',
  ];

  let columnRef = $state<HTMLDivElement>();
  let canvasRef = $state<HTMLCanvasElement>();
  let iconBoxRefs = $state<(HTMLDivElement | null)[]>([]);
  let iconSvgRefs = $state<(SVGSVGElement | null)[]>([]);
  let titleRefs = $state<(HTMLHeadingElement | null)[]>([]);

  const osReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isSignalActive = $derived(
    Boolean(nowPlaying) && playing && !p.reduceAnimation && !osReduced,
  );

  $effect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function drawSignalFlow(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    centers: Point[],
    flowAlpha: number,
    pulseProgress: number,
    interactionRadius: number,
  ) {
    ctx.clearRect(0, 0, width, height);
    if (centers.length < 5) return;
    const xCenter = centers[0]!.x;
    const yStart = centers[0]!.y;
    const yEnd = centers[4]!.y;

    // Background track
    ctx.beginPath();
    ctx.moveTo(xCenter, yStart);
    ctx.lineTo(xCenter, yEnd);
    ctx.strokeStyle = rgbaWhite(0.12);
    ctx.lineWidth = 1;
    ctx.stroke();

    // Active pulse
    if (flowAlpha > 0) {
      const pulseY = yStart + (yEnd - yStart) * pulseProgress;
      const pulseGrad = ctx.createLinearGradient(xCenter, pulseY - 40, xCenter, pulseY + 40);
      pulseGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      pulseGrad.addColorStop(0.5, rgbaWhite(0.7 * flowAlpha));
      pulseGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

      ctx.beginPath();
      ctx.moveTo(xCenter, Math.max(yStart, pulseY - 40));
      ctx.lineTo(xCenter, Math.min(yEnd, pulseY + 40));
      ctx.strokeStyle = pulseGrad;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Nodes
    for (let i = 0; i < 5; i++) {
      const cy = centers[i]!.y;
      const pulseY = yStart + (yEnd - yStart) * pulseProgress;
      const dist = Math.abs(pulseY - cy);
      const act = dist < interactionRadius ? 1 - dist / interactionRadius : 0;

      ctx.beginPath();
      ctx.arc(xCenter, cy, NODE_RADIUS_PX, 0, Math.PI * 2);
      ctx.fillStyle = '#121212';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(xCenter, cy, NODE_RADIUS_PX, 0, Math.PI * 2);
      ctx.strokeStyle = rgbaWhite(clamp(0.35 + 0.55 * act * flowAlpha, 0, 1));
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  $effect(() => {
    const col = columnRef;
    const canvas = canvasRef;
    if (!col || !canvas) return;

    let animState = { flowRaw: 0, flowAlpha: 0, pulseProgress: 0, lastTime: null as number | null };
    let rafId = 0;

    const measureAndRender = (flowAlpha: number, pulseProgress: number) => {
      const colRect = col.getBoundingClientRect();
      const width = col.clientWidth;
      const height = col.clientHeight;
      if (width <= 0 || height <= 0) return;

      const centers: Point[] = [];
      for (let i = 0; i < 5; i++) {
        const box = iconBoxRefs[i];
        if (!box) return;
        const r = box.getBoundingClientRect();
        centers.push({
          x: r.left - colRect.left + r.width / 2,
          y: r.top - colRect.top + r.height / 2,
        });
      }

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawSignalFlow(
          ctx,
          width,
          height,
          centers,
          flowAlpha,
          pulseProgress,
          INTERACTION_RADIUS_PX,
        );
      }
    };

    const tick = (now: number) => {
      const dt =
        animState.lastTime !== null ? Math.min(64, Math.max(0, now - animState.lastTime)) : 16;
      animState.lastTime = now;

      if (isSignalActive) {
        animState.flowRaw = clamp(animState.flowRaw + dt / FLOW_FADE_IN_MS, 0, 1);
        animState.flowAlpha = 1 - (1 - animState.flowRaw) ** 2;
        animState.pulseProgress = (animState.pulseProgress + dt / PULSE_DURATION_MS) % 1;
      } else {
        animState.flowRaw = clamp(animState.flowRaw - dt / FLOW_FADE_OUT_MS, 0, 1);
        animState.flowAlpha = animState.flowRaw ** 2;
        animState.pulseProgress =
          animState.flowAlpha <= 0.001 ? 0 : (animState.pulseProgress + dt / PULSE_DURATION_MS) % 1;
      }

      measureAndRender(animState.flowAlpha, animState.pulseProgress);
      if (isSignalActive || animState.flowAlpha > 0) rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => measureAndRender(animState.flowAlpha, animState.pulseProgress))
        : null;
    ro?.observe(col);

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  });

  const stream = $derived(nowPlaying?.stream);
  const external = $derived(nowPlaying ? playbackStreams.get(nowPlaying.videoId) : undefined);
  const srcTrack = $derived(nowPlaying ? sourceTracks.get(nowPlaying.videoId) : undefined);
  const track = $derived(entry?.track);

  const codecRaw = $derived(
    stream?.codec ?? external?.codec ?? localFile?.codec ?? srcTrack?.format ?? 'opus',
  );
  const codec = $derived(codecRaw.toUpperCase());
  const isLossless = $derived(/flac|alac|pcm|wav/i.test(codecRaw));
  const isDolby = $derived(/ec-?3|eac3|atmos|joc/i.test(codecRaw));

  const sourceRateHz = $derived(
    stream?.sampleRateHz ?? external?.sampleRateHz ?? localFile?.sampleRateHz ?? 48000,
  );
  const outputRateHz = $derived(platform.sampleRateHz ?? sourceRateHz ?? 48000);
  const bitDepth = $derived(
    stream?.bitDepth ?? external?.bitDepth ?? localFile?.bitDepth ?? (isLossless ? 16 : null),
  );
  const channels = $derived(stream?.channels ?? localFile?.channels ?? 2);
  const bitrateKbps = $derived(stream?.bitrateKbps ?? external?.bitrateKbps ?? null);
  const pcmDataRateKbps = $derived(
    isLossless ? Math.round((sourceRateHz * channels * (bitDepth ?? 16)) / 1000) : null,
  );

  const sourceName = $derived(
    stream?.sourceName ??
      external?.sourceName ??
      srcTrack?.sourceName ??
      (nowPlaying?.videoId.startsWith('bclocal:')
        ? 'Local Music'
        : stream?.client
          ? `YouTube Music (${stream.client})`
          : 'YouTube Music'),
  );

  const outKind = $derived(currentOutputKind());
  const loudnessDb = $derived(track?.loudnessDb ?? external?.loudnessDb ?? null);
  const normLinear = $derived(
    normalizationGain(
      loudnessDb,
      p.loudnessNormalization,
      outKind === 'speaker',
      p.loudnessOffOnSpeaker,
    ),
  );
  const normGainDb = $derived(20 * Math.log10(Math.max(1e-4, normLinear)));

  const verdict = $derived(
    bitExactVerdict({
      sourceRateHz,
      outputRateHz,
      equalizerEnabled: p.equalizerEnabled,
      spatialAudio: p.spatialAudio && !isDolby,
      normalizationGainLinear: normLinear,
      volume,
      muted,
      playbackRate,
      automix,
    }),
  );

  const isPassthrough = $derived(
    sourceRateHz === outputRateHz && Math.abs(playbackRate - 1) < 0.001,
  );
  const deviceLabel = $derived(outputName() || 'System default');

  const decoderName = $derived(
    stream?.mode === 'local' || stream?.mode === 'cache'
      ? `Native Media (${codec})`
      : stream?.mode === 'SABR'
        ? `Shaka MSE / SABR (${codec})`
        : `Shaka / Web Audio (${codec})`,
  );

  const eqPresetText = $derived(
    !p.equalizerEnabled
      ? 'Flat'
      : p.equalizerMode === 'dynamic'
        ? `Dynamic (Tilt ${p.eqTilt.toFixed(1)}, Contour ${p.eqContour.toFixed(1)})`
        : matchingPreset(p.equalizerBands),
  );

  const loudnessGainText = $derived(
    !p.loudnessNormalization
      ? 'Off'
      : loudnessDb === null || loudnessDb === undefined
        ? '—'
        : `${normGainDb >= 0 ? '+' : ''}${normGainDb.toFixed(1)} dB`,
  );

  const loudnessMeasuredText = $derived(
    loudnessDb !== null && loudnessDb !== undefined
      ? `${loudnessDb >= 0 ? '+' : ''}${loudnessDb.toFixed(1)} LUFS`
      : '—',
  );

  const stages = $derived([
    {
      title: 'Track Info',
      rows: [
        { label: 'Source', value: sourceName },
        { label: 'Format', value: codec },
        { label: 'Bit depth', value: isLossless && bitDepth ? `${bitDepth}-bit` : '—' },
        { label: 'Sample rate', value: rateText(sourceRateHz) },
        { label: 'Bitrate', value: bitrateKbps ? `${Math.round(bitrateKbps)} kbps` : '—' },
        { label: 'PCM data rate', value: pcmDataRateKbps ? `${pcmDataRateKbps} kbps` : '—' },
        {
          label: 'Channels',
          value: channels === 1 ? 'Mono' : channels === 2 ? 'Stereo' : `${channels} (Surround)`,
        },
      ],
    },
    {
      title: 'Decoder',
      rows: [
        { label: 'Decoder', value: decoderName },
        { label: 'Format', value: 'Float32' },
      ],
    },
    {
      title: 'Resampler',
      rows: [
        { label: 'I/O rate', value: `${rateText(sourceRateHz)} → ${rateText(outputRateHz)}` },
        { label: 'Type', value: isPassthrough ? 'None' : 'Resampler' },
        { label: 'Quality', value: isPassthrough ? 'Passthrough' : 'Resampled' },
      ],
    },
    {
      title: 'DSP',
      rows: [
        { label: 'PCM format', value: 'Float32' },
        { label: 'Sample rate', value: rateText(outputRateHz) },
        { label: 'Loudness gain', value: loudnessGainText },
        { label: 'Loudness measured', value: loudnessMeasuredText },
        { label: 'EQ preset', value: eqPresetText },
        { label: 'Stereo expand', value: p.spatialAudio && !isDolby ? '250%' : '100%' },
        { label: 'Output API', value: p.outputDeviceId === 'default' ? 'Web Audio' : 'CPAL' },
        { label: 'Bit-exact', value: verdict.label },
      ],
    },
    {
      title: 'Output Device',
      rows: [
        { label: 'Device', value: deviceLabel },
        {
          label: 'Route',
          value:
            outKind === 'headphones' ? 'HEADPHONES' : outKind === 'speaker' ? 'SPEAKER' : 'SYSTEM',
        },
        {
          label: 'Transport',
          value:
            outKind === 'headphones'
              ? 'Headphones / Headset'
              : outKind === 'speaker'
                ? 'Builtin Speaker'
                : 'System Audio',
        },
        {
          label: 'Direct',
          value:
            p.outputDeviceId === 'default'
              ? 'Not Supported (Mixed Path)'
              : 'Active (Direct CPAL Stream)',
        },
        { label: 'AudioTrack', value: `Float32 / ${rateText(outputRateHz)}` },
      ],
    },
  ]);
</script>

<div
  class="fixed inset-0 z-[calc(var(--z-contextual-menus)+4)] grid place-items-center p-4"
  role="presentation"
>
  <div
    in:fade|global={{ duration: motion ? 180 : 0, easing: cubicOut }}
    out:fade|global={{ duration: motion ? 180 : 0, easing: cubicOut }}
    class="absolute inset-0 bg-black/40"
    aria-hidden="true"
    onclick={onClose}
  ></div>
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Audio Pipeline"
    tabindex="-1"
    use:liquidGlass
    in:scale|global={{ start: 0.92, duration: motion ? 220 : 0, easing: cubicOut }}
    out:scale|global={{ start: 0.92, duration: motion ? 180 : 0, easing: cubicOut }}
    class="relative flex w-[320px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[14px] text-white shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.14),0_20px_60px_rgb(0_0_0/0.55)] select-none bg-[#121212]/90 backdrop-blur-[28px] backdrop-saturate-[1.8]"
  >
    <div class="flex flex-col items-center px-4 py-[19px] text-center">
      <h2 class="text-[17px] leading-[21px] font-semibold text-white">Audio Pipeline</h2>
      <p class="mt-1 text-[13px] leading-[17px] text-white/70">
        Live signal path, decoder to output
      </p>
    </div>

    <div class="max-h-[min(420px,68vh)] overflow-x-hidden overflow-y-auto">
      <div bind:this={columnRef} class="relative w-full">
        <canvas
          bind:this={canvasRef}
          class="pointer-events-none absolute inset-0 size-full"
          aria-hidden="true"
        ></canvas>

        {#each stages as stage, i}
          <div class="relative z-1 flex items-start gap-3.5 px-4 py-3">
            <div
              bind:this={iconBoxRefs[i]}
              class="relative flex size-[23px] shrink-0 items-center justify-center rounded-full"
            >
              <svg
                bind:this={iconSvgRefs[i]}
                viewBox="0 0 24 24"
                class="size-3.5 fill-white opacity-80"
                aria-hidden="true"
              >
                <path d={STAGE_ICON_PATHS[i]} />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <h3
                bind:this={titleRefs[i]}
                class="text-[14px] leading-[18px] font-semibold text-white"
              >
                {stage.title}
              </h3>
              <div class="mt-1 flex flex-col gap-0.5">
                {#each stage.rows as row}
                  <div class="w-full py-[1px] text-[12.5px] leading-[17px] break-words">
                    <span class="font-semibold text-white">{row.label}: </span>
                    <span class="font-normal text-white/80">{row.value}</span>
                  </div>
                {/each}
              </div>
            </div>
          </div>
          {#if i < stages.length - 1}
            <div class="mr-4 ml-[52px] h-[0.5px] bg-white/[0.14]" aria-hidden="true"></div>
          {/if}
        {/each}
      </div>
    </div>

    <div class="flex justify-end p-3">
      <button
        class="rounded-[8px] bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
        onclick={onClose}
      >
        Close
      </button>
    </div>
  </div>
</div>
