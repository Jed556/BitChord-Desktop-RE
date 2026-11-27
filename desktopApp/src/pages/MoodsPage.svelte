<script lang="ts">
  import { ChevronLeft, Loader2 } from 'lucide-svelte';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import MusicItemMenu from '@/components/music/MusicItemMenu.svelte';
  import TopPickArtCanvas from '@/components/music/TopPickArtCanvas.svelte';
  import { contextMenuPoint, type MusicMenuState } from '@/components/music/trackMenuContext';
  import PageHeader from '@/components/PageHeader.svelte';
  import { activateMood, ALL_MOODS, type TopPickMood } from '@/data/music/topPicks';
  import { reportDeviceError } from '@/desktop/deviceLibrary';
  import { useI18n } from '@/desktop/i18n';

  const i18n = useI18n();
  let activatingId = $state<string | null>(null);
  let contextMenu = $state<MusicMenuState | null>(null);

  async function handleSelect(mood: TopPickMood) {
    if (activatingId) return;
    activatingId = mood.id;
    try {
      await activateMood(mood);
    } catch (error) {
      reportDeviceError(error);
    } finally {
      if (activatingId === mood.id) activatingId = null;
    }
  }

  function openContextMenu(event: MouseEvent, mood: TopPickMood, label: string) {
    event.preventDefault();
    const opener = event.currentTarget as HTMLElement;
    contextMenu = {
      target: { kind: 'mood', mood, label },
      point: contextMenuPoint(event, opener),
      opener,
    };
  }
</script>

<div class="mx-(--body-gutter) pt-6">
  <a
    href="#/home"
    class="inline-flex items-center gap-1 rounded-md py-1 type-callout text-secondary transition-colors hover:text-primary"
  >
    <ChevronLeft size={16} />
    <span>{i18n.t('home', 'Home')}</span>
  </a>
</div>
<PageHeader title={i18n.t('find_your_mood', 'Find Your Mood')} />

<div
  class="grid grid-cols-2 gap-x-4 gap-y-6 px-(--body-gutter) pt-3 pb-12 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 lg:gap-x-5"
>
  {#each ALL_MOODS as mood (mood.id)}
    {@const label = i18n.t(mood.titleKey, mood.titleFallback)}
    <button
      type="button"
      class="flex min-w-0 flex-col text-start select-none"
      aria-label={label}
      onclick={() => handleSelect(mood)}
      oncontextmenu={(event) => openContextMenu(event, mood, label)}
    >
      <div
        class="artwork-stroke relative isolate aspect-square w-full overflow-hidden rounded-[12px] transition-transform duration-150 ease-out active:scale-[0.98]"
      >
        <TopPickArtCanvas kind="mood" mood={mood.id} still={true} class="absolute inset-0" />
        <div class="pointer-events-none absolute top-2.5 right-3 z-2 text-white/95 drop-shadow-xs">
          <LogoMark size={16.6} />
        </div>
        {#if activatingId === mood.id}
          <div
            class="pointer-events-none absolute inset-0 z-3 grid place-items-center bg-black/30 text-white backdrop-blur-xs"
          >
            <Loader2 size={22} class="animate-spin" />
          </div>
        {/if}
      </div>
      <span class="mt-2 w-full truncate type-callout text-primary">{label}</span>
    </button>
  {/each}
</div>
<MusicItemMenu menu={contextMenu} onClose={() => (contextMenu = null)} />
