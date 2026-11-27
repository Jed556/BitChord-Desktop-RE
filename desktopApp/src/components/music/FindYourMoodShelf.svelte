<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-svelte';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import { shelfHeader, shelfSection } from '@/components/shelf';
  import { activateMood, CORE_MOODS, type TopPickMood } from '@/data/music/topPicks';
  import { reportDeviceError } from '@/desktop/deviceLibrary';
  import { useI18n } from '@/desktop/i18n';
  import { horizontalFade } from '@/lib/horizontalFade';
  import { horizontalScroll } from '@/lib/useHorizontalScroll';
  import MusicItemMenu from './MusicItemMenu.svelte';
  import TopPickArtCanvas from './TopPickArtCanvas.svelte';
  import { contextMenuPoint, type MusicMenuState } from './trackMenuContext';

  const i18n = useI18n();
  let list = $state<HTMLUListElement>();
  let edges = $state({ start: true, end: true });
  let activatingId = $state<string | null>(null);
  let contextMenu = $state<MusicMenuState | null>(null);

  const arrow =
    'absolute top-1/2 z-3 hidden h-13 w-7 -translate-y-1/2 place-items-center rounded-pill bg-thin-material text-secondary opacity-0 transition-[opacity,background-color,color] duration-(--duration-arrow) ease-linear [backdrop-filter:saturate(180%)_blur(60px)] hover:text-primary disabled:pointer-events-none lg:grid lg:enabled:group-hover/shelf:opacity-100';

  function measure() {
    if (!list) return;
    edges = {
      start: list.scrollLeft <= 2,
      end: list.scrollLeft + list.clientWidth >= list.scrollWidth - 2,
    };
  }

  function page(direction: number) {
    if (!list) return;
    const gutter = parseFloat(getComputedStyle(list).paddingInlineStart) || 0;
    list.scrollBy({ left: direction * (list.clientWidth - gutter * 2), behavior: 'smooth' });
  }

  onMount(() => {
    const el = list;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  });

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

<section class={shelfSection} data-find-your-mood-shelf>
  <div class={shelfHeader}>
    <h2 class="type-title-2-emphasized">
      <a href="#/moods" class="group/title inline-flex items-center gap-0.5">
        {i18n.t('find_your_mood', 'Find Your Mood')}<ChevronRight
          size={18}
          strokeWidth={2.6}
          class="text-secondary group-hover/title:text-primary"
        />
      </a>
    </h2>
    <a
      href="#/moods"
      class="ml-auto type-callout text-secondary transition-colors hover:text-primary"
    >
      {i18n.t('show_all', 'Show all')}
    </a>
  </div>
  <div class="group/shelf relative">
    <button
      class={`${arrow} left-1.5`}
      aria-label="Previous Page"
      title="Previous Page"
      disabled={edges.start}
      onclick={() => page(-1)}><ChevronLeft size={20} strokeWidth={2.4} /></button
    >
    <ul
      bind:this={list}
      data-shelf-scroll
      class="-my-[15px] flex gap-3.5 overflow-x-auto overflow-y-hidden overscroll-x-none scroll-px-(--body-gutter) px-(--body-gutter) py-[15px] snap-x snap-mandatory scroll-smooth motion-reduce:scroll-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden *:shrink-0 *:snap-start lg:gap-5"
      onscroll={measure}
      use:horizontalScroll
      use:horizontalFade
    >
      {#each CORE_MOODS as mood (mood.id)}
        {@const label = i18n.t(mood.titleKey, mood.titleFallback)}
        <li>
          <button
            type="button"
            class="flex w-[148px] flex-col text-start select-none sm:w-[158px] lg:w-[168px]"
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
                  <Loader2 size={20} class="animate-spin" />
                </div>
              {/if}
            </div>
            <span class="mt-2 w-full truncate type-callout text-primary">{label}</span>
          </button>
        </li>
      {/each}
    </ul>
    <button
      class={`${arrow} right-1.5`}
      aria-label="Next Page"
      title="Next Page"
      disabled={edges.end}
      onclick={() => page(1)}><ChevronRight size={20} strokeWidth={2.4} /></button
    >
  </div>
</section>
<MusicItemMenu menu={contextMenu} onClose={() => (contextMenu = null)} />
