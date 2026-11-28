<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-svelte';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import { shelfHeader, shelfSection } from '@/components/shelf';
  import { fetchArtistMotion } from '@/data/apple/motionArt';
  import { canvasForAlbum } from '@/data/canvas/repository';
  import { useMotionAllowed } from '@/data/canvas/useCanvas';
  import { activateTopPick, type TopPick } from '@/data/music/topPicks';
  import { reportDeviceError } from '@/desktop/deviceLibrary';
  import { useI18n } from '@/desktop/i18n';
  import { artworkAtPixels } from '@/lib/artwork';
  import { useWindowFocused } from '@/lib/documentVisibility.svelte';
  import { horizontalFade } from '@/lib/horizontalFade';
  import { observe } from '@/lib/reactivity.svelte';
  import { horizontalScroll } from '@/lib/useHorizontalScroll';
  import { useUi } from '@/state/ui';
  import Artwork from './Artwork.svelte';
  import MotionArtwork from './MotionArtwork.svelte';
  import MusicItemMenu from './MusicItemMenu.svelte';
  import { skeletonBlock } from './skeleton';
  import TopPickArtCanvas from './TopPickArtCanvas.svelte';
  import { collagePaletteFor } from './topPicksArt';
  import { contextMenuPoint, type MusicMenuState } from './trackMenuContext';

  let {
    picks,
    loading = false,
    feedReady = true,
  }: {
    picks: TopPick[] | null;
    loading?: boolean;
    feedReady?: boolean;
  } = $props();

  const ui = observe(useUi);
  const motionAllowed = useMotionAllowed();
  const windowFocused = useWindowFocused();
  const i18n = useI18n();

  let sectionEl = $state<HTMLElement>();
  let list = $state<HTMLUListElement>();
  let edges = $state({ start: true, end: true });
  let activatingId = $state<string | null>(null);
  let settled = $state(true);
  let shelfInView = $state(true);
  let visibleIds = $state<string[]>([]);
  let motionClips = $state<Record<string, { url: string; fallbackUrl?: string | null } | null>>({});
  let contextMenu = $state<MusicMenuState | null>(null);

  const arrow =
    'absolute top-1/2 z-3 hidden h-13 w-7 -translate-y-1/2 place-items-center rounded-pill bg-thin-material text-secondary opacity-0 transition-[opacity,background-color,color] duration-(--duration-arrow) ease-linear [backdrop-filter:saturate(180%)_blur(60px)] hover:text-primary disabled:pointer-events-none lg:grid lg:enabled:group-hover/shelf:opacity-100';

  function isBranded(kind: TopPick['kind']): boolean {
    return (
      kind === 'PERSONAL_STATION' ||
      kind === 'DISCOVERY_STATION' ||
      kind === 'MOOD' ||
      kind === 'ARTIST_AND_SIMILAR'
    );
  }

  function isMotionCapable(pick: TopPick): boolean {
    return pick.kind === 'LATEST_RELEASE' || pick.kind === 'FEATURED_ARTIST';
  }

  function measure() {
    if (!list) return;
    edges = {
      start: list.scrollLeft <= 2,
      end: list.scrollLeft + list.clientWidth >= list.scrollWidth - 2,
    };
    const listRect = list.getBoundingClientRect();
    const nextVisible: string[] = [];
    for (const item of list.querySelectorAll<HTMLElement>('[data-pick-id]')) {
      const rect = item.getBoundingClientRect();
      const overlap = Math.min(rect.right, listRect.right) - Math.max(rect.left, listRect.left);
      if (overlap >= rect.width * 0.45 && item.dataset.pickId) {
        nextVisible.push(item.dataset.pickId);
      }
    }
    visibleIds = nextVisible;
  }

  function page(direction: number) {
    if (!list) return;
    const gutter = parseFloat(getComputedStyle(list).paddingInlineStart) || 0;
    list.scrollBy({ left: direction * (list.clientWidth - gutter * 2), behavior: 'smooth' });
  }

  // Only one visible motion-capable Top Pick card may play video at a time once scrolling settles.
  const clipOwner = $derived.by(() => {
    if (
      !feedReady ||
      !settled ||
      !shelfInView ||
      !windowFocused.current ||
      ui.current.fullScreen ||
      !motionAllowed.current ||
      !picks?.length
    )
      return null;
    for (const id of visibleIds) {
      const pick = picks.find((p) => p.id === id);
      if (pick && isMotionCapable(pick) && motionClips[id] !== null) {
        return id;
      }
    }
    return null;
  });

  $effect(() => {
    const ownerId = clipOwner;
    if (!ownerId || !picks) return;
    if (ownerId in motionClips) return;
    const pick = picks.find((p) => p.id === ownerId);
    if (!pick) return;

    let cancelled = false;
    void (async () => {
      try {
        const result =
          pick.kind === 'LATEST_RELEASE'
            ? await canvasForAlbum({ album: pick.title, artist: pick.subtitle })
            : pick.kind === 'FEATURED_ARTIST'
              ? await fetchArtistMotion(pick.title)
              : null;
        if (!cancelled) {
          motionClips = {
            ...motionClips,
            [ownerId]: result ? { url: result.url, fallbackUrl: result.fallbackUrl } : null,
          };
        }
      } catch {
        if (!cancelled) {
          motionClips = { ...motionClips, [ownerId]: null };
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  });

  onMount(() => {
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const onScrollActivity = () => {
      settled = false;
      measure();
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settled = true;
        measure();
      }, 400);
    };

    const pageRoot = document.getElementById('scrollable-page');
    pageRoot?.addEventListener('scroll', onScrollActivity, { passive: true });
    window.addEventListener('resize', measure);
    measure();

    return () => {
      clearTimeout(settleTimer);
      pageRoot?.removeEventListener('scroll', onScrollActivity);
      window.removeEventListener('resize', measure);
    };
  });

  $effect(() => {
    picks?.length;
    const el = list;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  });

  $effect(() => {
    const el = sectionEl;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const root = document.getElementById('scrollable-page');
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry) shelfInView = entry.isIntersecting;
      },
      { root, threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  });

  async function handleSelect(pick: TopPick) {
    if (activatingId) return;
    activatingId = pick.id;
    try {
      await activateTopPick(pick);
    } catch (error) {
      reportDeviceError(error);
    } finally {
      if (activatingId === pick.id) activatingId = null;
    }
  }

  function openContextMenu(event: MouseEvent, pick: TopPick) {
    event.preventDefault();
    const opener = event.currentTarget as HTMLElement;
    contextMenu = {
      target: { kind: 'top-pick', pick },
      point: contextMenuPoint(event, opener),
      opener,
    };
  }
</script>

{#if picks === null && loading}
  <section class={shelfSection} aria-busy="true" aria-label="Loading Top Picks">
    <div class={shelfHeader}>
      <div class={`${skeletonBlock} h-[18px] w-44 rounded-[4px]`}></div>
    </div>
    <div class="flex gap-3.5 overflow-hidden px-(--body-gutter) py-1">
      {#each { length: 4 } as _}
        <div
          class={`${skeletonBlock} aspect-[3/4] w-[220px] shrink-0 rounded-[12px] sm:w-[236px] lg:w-[252px]`}
        ></div>
      {/each}
    </div>
  </section>
{:else if picks && picks.length > 0}
  <section bind:this={sectionEl} class={shelfSection} data-top-picks-shelf>
    <div class={shelfHeader}>
      <h2 class="type-title-2-emphasized">
        {i18n.t('top_picks_for_you', 'Top Picks for You')}
      </h2>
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
        onscroll={() => {
          settled = false;
          measure();
        }}
        use:horizontalScroll
        use:horizontalFade
      >
        {#each picks as pick (pick.id)}
          {@const palette =
            pick.kind === 'ARTIST_AND_SIMILAR' ? collagePaletteFor(pick.id) : null}
          {@const activeMotion = clipOwner === pick.id ? (motionClips[pick.id] ?? null) : null}
          <li data-pick-id={pick.id}>
            <button
              type="button"
              class="artwork-stroke group/pick relative isolate flex aspect-[3/4] w-[220px] flex-col overflow-hidden rounded-[12px] bg-[#1c1c1e] text-start select-none transition-transform duration-200 ease-out active:scale-[0.985] sm:w-[236px] lg:w-[252px]"
              aria-label={`${pick.eyebrow ? `${pick.eyebrow}: ` : ''}${pick.title}${pick.subtitle ? ` — ${pick.subtitle}` : ''}`}
              onclick={() => handleSelect(pick)}
              oncontextmenu={(event) => openContextMenu(event, pick)}
            >
              {#if pick.kind === 'PERSONAL_STATION'}
                <TopPickArtCanvas kind="personal" class="absolute inset-0" />
              {:else if pick.kind === 'DISCOVERY_STATION'}
                <TopPickArtCanvas kind="discovery" class="absolute inset-0" />
              {:else if pick.kind === 'MOOD'}
                <TopPickArtCanvas
                  kind="mood"
                  mood={pick.mood ?? 'FEEL_GOOD'}
                  class="absolute inset-0"
                />
              {:else if pick.kind === 'ARTIST_AND_SIMILAR' && palette}
                <div
                  class="absolute inset-0"
                  style:background={`linear-gradient(180deg, ${palette.top} 0%, ${palette.bottom} 100%)`}
                >
                  {#if feedReady}
                    {#if pick.secondaryArtUrls[1]}
                      <div
                        class="absolute aspect-square w-[29%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full shadow-md"
                        style:left="45.7%"
                        style:top="60.8%"
                      >
                        <Artwork
                          url={pick.secondaryArtUrls[1]}
                          size={80}
                          maxPixels={120}
                          aspect={1}
                          radius="9999px"
                        />
                      </div>
                    {/if}
                    {#if pick.secondaryArtUrls[0]}
                      <div
                        class="absolute aspect-square w-[33.3%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full shadow-md"
                        style:left="76%"
                        style:top="48%"
                      >
                        <Artwork
                          url={pick.secondaryArtUrls[0]}
                          size={96}
                          maxPixels={120}
                          aspect={1}
                          radius="9999px"
                        />
                      </div>
                    {/if}
                    {#if pick.artworkUrl}
                      <div
                        class="absolute aspect-square w-[59.4%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full shadow-lg"
                        style:left="37%"
                        style:top="25.7%"
                      >
                        <Artwork
                          url={pick.artworkUrl}
                          size={150}
                          maxPixels={226}
                          aspect={1}
                          radius="9999px"
                        />
                      </div>
                    {/if}
                  {/if}
                  <div
                    class="pointer-events-none absolute inset-0"
                    style:background="linear-gradient(180deg, transparent 52%, rgba(0,0,0,0.38) 76%, rgba(0,0,0,0.74) 100%)"
                  ></div>
                </div>
              {:else if pick.kind === 'LATEST_RELEASE' || pick.kind === 'NEW_RELEASE_MIX'}
                <div class="absolute inset-0 bg-[#1c1c1e]">
                  {#if feedReady && pick.artworkUrl}
                    <img
                      src={artworkAtPixels(pick.artworkUrl, 60)}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      class="pointer-events-none absolute inset-x-0 bottom-0 h-[46%] w-full scale-125 object-cover opacity-90 blur-2xl"
                    />
                  {/if}
                  <div
                    class="relative aspect-square w-full overflow-hidden"
                    style:mask-image="linear-gradient(to bottom, #000 78%, transparent 100%)"
                    style:-webkit-mask-image="linear-gradient(to bottom, #000 78%, transparent 100%)"
                  >
                    <Artwork
                      url={feedReady ? pick.artworkUrl : null}
                      size={226}
                      maxPixels={226}
                      aspect={1}
                      radius={0}
                    />
                    {#if activeMotion}
                      <MotionArtwork
                        motion={activeMotion}
                        playing={windowFocused.current && shelfInView && !ui.current.fullScreen}
                        class="pointer-events-none absolute inset-0 size-full object-cover"
                      />
                    {/if}
                  </div>
                  <div
                    class="pointer-events-none absolute inset-0"
                    style:background="linear-gradient(180deg, transparent 50%, rgba(0,0,0,0.42) 72%, rgba(0,0,0,0.68) 100%)"
                  ></div>
                </div>
              {:else if pick.kind === 'FEATURED_ARTIST'}
                <div class="absolute inset-0 bg-[#1c1c1e]">
                  <Artwork
                    url={feedReady ? pick.artworkUrl : null}
                    size={226}
                    maxPixels={320}
                    aspect={3 / 4}
                    radius={0}
                  />
                  {#if activeMotion}
                    <MotionArtwork
                      motion={activeMotion}
                      playing={windowFocused.current && shelfInView && !ui.current.fullScreen}
                      class="pointer-events-none absolute inset-0 size-full object-cover"
                    />
                  {/if}
                  <div
                    class="pointer-events-none absolute inset-0"
                    style:background="linear-gradient(180deg, transparent 48%, rgba(0,0,0,0.52) 72%, rgba(0,0,0,0.82) 100%)"
                  ></div>
                </div>
              {/if}

              {#if isBranded(pick.kind)}
                <div class="pointer-events-none absolute top-3 right-3.5 z-4 text-white/95 drop-shadow-xs">
                  <LogoMark size={22.6} />
                </div>
              {/if}

              {#if activatingId === pick.id}
                <div
                  class="pointer-events-none absolute top-3 left-3.5 z-4 grid size-6 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md"
                >
                  <Loader2 size={14} class="animate-spin" />
                </div>
              {/if}

              <div
                class="relative z-4 mt-auto flex w-full flex-col items-start px-4 pt-6 pb-3.5 text-white"
              >
                {#if pick.eyebrow}
                  <span class="line-clamp-1 text-[12px] leading-[15px] font-medium text-white/78">
                    {pick.eyebrow}
                  </span>
                {/if}
                <span
                  class="mt-0.5 line-clamp-2 text-[16px] leading-[20px] font-bold tracking-[-0.015em] text-white"
                >
                  {pick.title}
                </span>
                {#if pick.subtitle}
                  <span class="mt-0.5 line-clamp-2 text-[13px] leading-[16px] font-normal text-white/80">
                    {pick.subtitle}
                  </span>
                {/if}
              </div>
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
{/if}
<MusicItemMenu menu={contextMenu} onClose={() => (contextMenu = null)} />
