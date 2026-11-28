<script lang="ts">
  import { usePlayer } from '@/state/player';
  import { useDocumentVisible, useWindowFocused } from '@/lib/documentVisibility.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { playbackQualityBadge } from './playerLabels';
  import { isUpgradeRequested, racingLossless, useSources } from './sources';
  import { currentQuality, useDesktopPreferences } from './preferences';
  import Quality from '@/components/icons/Quality.svelte';
  import { Film } from 'lucide-svelte';

  let { onClick, playing }: { onClick?: () => void; playing?: boolean } = $props();

  const playerStore = readableStore(usePlayer);
  const sourcesStore = readableStore(useSources);
  const preferencesStore = readableStore(useDesktopPreferences);
  const racingStore = readableStore(racingLossless);
  const docVisible = useDocumentVisible();
  const windowFocused = useWindowFocused();
  const isPlaying = $derived(
    playing ?? ($playerStore.status === 'playing' || $playerStore.status === 'buffering'),
  );
  const glarePaused = $derived(!docVisible.current || !windowFocused.current || !isPlaying);

  const switching = $derived($playerStore.switchingVersion);
  const isSwitchingToVideo = $derived(Boolean(switching?.musicVideo));

  const nowPlaying = $derived($playerStore.nowPlaying);
  const videoId = $derived(nowPlaying?.videoId);
  const stream = $derived(nowPlaying?.stream);
  const isLoading = $derived(
    ($playerStore.status === 'loading' || $playerStore.status === 'buffering') && Boolean(nowPlaying)
  );
  const stillRacing = $derived(
    Boolean(videoId && ($racingStore.videoIds.has(videoId) || isUpgradeRequested(videoId)))
  );
  const effectiveQuality = $derived(currentQuality());
  const losslessRequested = $derived(
    Boolean(
      stillRacing ||
        ($sourcesStore.sources.some((s) => s.enabled) &&
          $sourcesStore.preferSources &&
          (effectiveQuality === 'LOSSLESS' || $sourcesStore.quality === 'LOSSLESS'))
    )
  );

  const badge = $derived(
    playbackQualityBadge({
      stream,
      isLoading,
      stillRacing,
      losslessRequested,
    })
  );

  const isUpgrading = $derived(badge?.kind === 'upgrading');
  const isShimmer = $derived(badge?.kind !== 'high' && !isUpgrading);
  const iconName = $derived(
    badge?.kind === 'lossless' || badge?.kind === 'upgrading'
      ? 'LosslessIcon'
      : badge?.kind === 'dolby'
        ? 'DolbyAtmosIcon'
        : 'HeadphonesIcon'
  );
</script>

{#if switching}
  <span
    class="desktop-quality-label is-pulsing"
    aria-live="polite"
  >
    <span class="desktop-quality-content">
      {#if isSwitchingToVideo}
        <Film size={13} class="shrink-0" />
      {:else}
        <Quality name="HeadphonesIcon" />
      {/if}
      <span>{isSwitchingToVideo ? 'Switching to Video' : 'Switching to Audio'}</span>
    </span>
  </span>
{:else if badge}
  {#if onClick && !isUpgrading}
    <button
      type="button"
      class="desktop-quality-label"
      aria-label={`Audio pipeline (${badge.text})`}
      title="View live audio pipeline"
      onclick={onClick}
    >
      <span class="desktop-quality-content">
        <Quality name={iconName} />
        <span>{badge.text}</span>
      </span>
      {#if isShimmer}
        <span
          class="desktop-quality-glare"
          data-paused={glarePaused || undefined}
          aria-hidden="true"
        >
          <span class="desktop-quality-glare-window">
            <span class="desktop-quality-glare-inner desktop-quality-content">
              <Quality name={iconName} />
              <span>{badge.text}</span>
            </span>
          </span>
        </span>
      {/if}
    </button>
  {:else}
    <span
      class="desktop-quality-label"
      class:is-pulsing={isUpgrading}
      aria-live={isUpgrading ? 'polite' : undefined}
    >
      <span class="desktop-quality-content">
        <Quality name={iconName} />
        <span>{badge.text}</span>
      </span>
      {#if isShimmer}
        <span
          class="desktop-quality-glare"
          data-paused={glarePaused || undefined}
          aria-hidden="true"
        >
          <span class="desktop-quality-glare-window">
            <span class="desktop-quality-glare-inner desktop-quality-content">
              <Quality name={iconName} />
              <span>{badge.text}</span>
            </span>
          </span>
        </span>
      {/if}
    </span>
  {/if}
{/if}
