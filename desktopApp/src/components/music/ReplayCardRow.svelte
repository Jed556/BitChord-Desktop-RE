<script lang="ts">
  import { untrack } from 'svelte';
  import { aggregateListening, type ListeningEvent } from '@/desktop/listeningStats';
  import { meshPalette, type Rgb } from '@/lib/meshPalette';
  import { horizontalScroll } from '@/lib/useHorizontalScroll';
  import { horizontalFade } from '@/lib/horizontalFade';
  import { navigate } from '@/routes';
  import LogoMark from '@/components/icons/LogoMark.svelte';

  export type ReplayCardKind = 'minutes' | 'songs' | 'artists' | 'albums';

  interface ReplayCard {
    kind: ReplayCardKind;
    label: string;
    value: string;
    detail: string | null;
    artworkUrl: string | null;
  }

  let {
    events,
    holder = 'Listener',
    onCardClick,
  }: {
    events: ListeningEvent[];
    holder?: string;
    onCardClick?: (kind: ReplayCardKind) => void;
  } = $props();

  const totals = $derived(aggregateListening(events));

  const memberSince = $derived.by(() => {
    let earliest = Infinity;
    for (const event of events) {
      if (event.startedAt > 0 && event.startedAt < earliest) earliest = event.startedAt;
    }
    if (!Number.isFinite(earliest)) return null;
    const date = new Date(earliest);
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yy = String(date.getFullYear() % 100).padStart(2, '0');
    return `${mm}/${yy}`;
  });

  const cards = $derived.by<ReplayCard[]>(() => {
    if (!events.length || totals.ms <= 0) return [];
    const list: ReplayCard[] = [];
    const leadArt = totals.songs[0]?.track.thumbnail ?? null;
    const year = new Date().getFullYear();
    const minutes = Math.max(1, Math.round(totals.ms / 60_000));
    list.push({
      kind: 'minutes',
      label: 'MINUTES LISTENED',
      value: minutes.toLocaleString(),
      detail: `${totals.plays.toLocaleString()} ${totals.plays === 1 ? 'play' : 'plays'} · ${year}`,
      artworkUrl: leadArt,
    });
    const topSong = totals.songs[0];
    if (topSong) {
      const artists = topSong.track.artists.map((a) => a.name).join(', ');
      list.push({
        kind: 'songs',
        label: 'TOP SONG',
        value: topSong.track.title,
        detail: [artists, `${topSong.plays.toLocaleString()} ${topSong.plays === 1 ? 'play' : 'plays'}`]
          .filter(Boolean)
          .join(' · '),
        artworkUrl: topSong.track.thumbnail ?? leadArt,
      });
    }
    const topArtist = totals.artists[0];
    if (topArtist) {
      const artistArt =
        totals.songs.find((s) => s.track.artists.some((a) => a.name === topArtist[0]))?.track
          .thumbnail ?? leadArt;
      list.push({
        kind: 'artists',
        label: 'TOP ARTIST',
        value: topArtist[0],
        detail: `${Math.max(1, Math.round(topArtist[1] / 60_000)).toLocaleString()} min`,
        artworkUrl: artistArt,
      });
    }
    const topAlbum = totals.albums[0];
    if (topAlbum) {
      const albumArt =
        totals.songs.find((s) => s.track.album?.name === topAlbum[0])?.track.thumbnail ?? leadArt;
      list.push({
        kind: 'albums',
        label: 'TOP ALBUM',
        value: topAlbum[0],
        detail: `${Math.max(1, Math.round(topAlbum[1] / 60_000)).toLocaleString()} min`,
        artworkUrl: albumArt,
      });
    }
    return list;
  });

  let palettes = $state<Record<string, Rgb[]>>({});

  $effect(() => {
    const urls = [...new Set(cards.map((c) => c.artworkUrl).filter((u): u is string => !!u))];
    for (const url of urls) {
      if (untrack(() => palettes[url])) continue;
      void meshPalette(url)
        .then((cells) => {
          palettes = { ...palettes, [url]: cells };
        })
        .catch(() => {});
    }
  });

  function meshBackground(url: string | null): string {
    const fallback = 'linear-gradient(135deg, #74151b 0%, #440a0f 55%, #1e0407 100%)';
    const cells = url ? palettes[url] : null;
    if (!cells?.length) return fallback;
    const pick = [0, 3, 5, 10, 12, 15].map((i) => cells[i] ?? [80, 18, 24]);
    const pos = ['12% 16%', '86% 18%', '35% 52%', '74% 62%', '18% 88%', '88% 84%'];
    const layers = pick.map(
      ([r, g, b], i) => `radial-gradient(circle at ${pos[i]}, rgba(${r},${g},${b},0.92) 0%, transparent 62%)`,
    );
    const avg = cells[0]!;
    return `${layers.join(', ')}, rgb(${avg[0]}, ${avg[1]}, ${avg[2]})`;
  }
</script>

{#if cards.length > 0}
  <div class="pt-5 pb-4">
    <div
      data-replay-cards
      class="-my-[15px] flex gap-3 overflow-x-auto overflow-y-hidden overscroll-x-none scroll-px-(--body-gutter) px-(--body-gutter) py-[15px] snap-x snap-mandatory scroll-smooth motion-reduce:scroll-auto data-dragging:cursor-grabbing data-dragging:snap-none data-dragging:scroll-auto data-dragging:[&_*]:cursor-grabbing data-[scroll-input=wheel]:snap-none data-[scroll-input=wheel]:scroll-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      use:horizontalScroll
      use:horizontalFade
    >
      {#each cards as card (card.kind)}
        <button
          type="button"
          class="relative w-[290px] sm:w-[300px] shrink-0 aspect-[1.586/1] overflow-hidden rounded-[20px] text-left shadow-[0_12px_32px_rgba(0,0,0,0.42)] snap-start transition-transform duration-150 hover:scale-[1.01] active:scale-[0.99]"
          style:background={meshBackground(card.artworkUrl)}
          onclick={() => (onCardClick ? onCardClick(card.kind) : navigate('/replay'))}
        >
          <div
            class="pointer-events-none absolute inset-0"
            style:background="linear-gradient(180deg, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.30) 55%, rgba(0,0,0,0.55) 100%)"
          ></div>
          <div class="relative z-1 flex h-full flex-col px-[18px] py-[16px] text-white">
            <div class="flex items-start gap-2.5">
              <span
                class="flex-1 text-[10px] leading-[13px] font-bold tracking-[1.4px] text-white/72 uppercase"
                >Your listening experience</span
              >
              <LogoMark size={26} class="shrink-0 text-white" />
            </div>

            <div class="my-auto pt-2">
              <div
                class="line-clamp-2 text-[25px] leading-[28px] font-extrabold tracking-[-0.02em] text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
              >
                {card.value}
              </div>
              <div class="mt-0.5 text-[10px] font-bold tracking-[1.8px] text-white/65 uppercase">
                {card.label}
              </div>
            </div>

            <div class="mt-auto flex items-end gap-2.5">
              <div class="min-w-0 flex-1">
                <div
                  class="truncate font-mono text-[13px] font-semibold tracking-[1.6px] text-white/95 uppercase drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
                >
                  {(holder.trim() || 'Listener').toUpperCase()}
                </div>
                {#if card.detail}
                  <div class="truncate text-[11px] text-white/60">{card.detail}</div>
                {/if}
              </div>
              {#if memberSince}
                <div class="shrink-0 text-right">
                  <div
                    class="text-[7px] leading-[8px] font-semibold tracking-[0.8px] text-white/55 uppercase"
                  >
                    MEMBER<br />SINCE
                  </div>
                  <div
                    class="font-mono text-[12px] font-semibold tracking-[1.6px] text-white/95 drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
                  >
                    {memberSince}
                  </div>
                </div>
              {/if}
            </div>
          </div>
        </button>
      {/each}
    </div>
  </div>
{/if}
