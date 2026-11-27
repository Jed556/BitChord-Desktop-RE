<script lang="ts">
  import { useDocumentVisible } from '@/lib/documentVisibility.svelte';
  import { useWindowMemory } from '@/lib/memoryManager';
  import { readableStore } from '@/lib/reactivity.svelte';

  let {
    motion,
    class: className = '',
    playing = true,
    onReadyChange,
  }: {
    motion: { url: string; fallbackUrl?: string | null };
    class?: string;
    playing?: boolean;
    onReadyChange?: (ready: boolean) => void;
  } = $props();

  let videoEl = $state<HTMLVideoElement>();
  let currentUrl = $state('');
  let ready = $state(false);
  // Metadata can be refreshed without changing the clip. Keep its loaded frame,
  // loop position and selected fallback until the actual source URL changes.
  const url = $derived(motion.url);
  const visible = useDocumentVisible();
  const windowMemory = readableStore(useWindowMemory);
  const suspended = $derived($windowMemory.imagesSuspended);
  const animate = $derived(playing && visible.current && !suspended);

  const nativeHls = () =>
    typeof document !== 'undefined' &&
    document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';

  $effect(() => {
    currentUrl = url;
    ready = false;
  });

  $effect(() => {
    onReadyChange?.(ready);
  });

  $effect(() => {
    const el = videoEl;
    if (!el || suspended) {
      ready = false;
      return;
    }

    const retry = () => {
      if (motion.fallbackUrl && currentUrl !== motion.fallbackUrl) {
        currentUrl = motion.fallbackUrl;
      }
    };

    const isHls =
      currentUrl.includes('.m3u8') ||
      currentUrl.includes('/m3u8') ||
      currentUrl.includes('application/vnd.apple.mpegurl');

    if (!isHls) {
      el.src = currentUrl;
      el.addEventListener('error', retry, { once: true });
      return () => {
        el.removeEventListener('error', retry);
        if (el.getAttribute('src')) {
          el.removeAttribute('src');
          el.load();
        }
      };
    }

    let destroyed = false;
    let hlsInstance: import('hls.js').default | null = null;

    void import('hls.js').then(({ default: Hls }) => {
      if (destroyed) return;
      if (!Hls.isSupported()) {
        if (!nativeHls()) return;
        el.src = currentUrl;
        el.addEventListener('error', retry, { once: true });
        return;
      }
      hlsInstance = new Hls({
        capLevelToPlayerSize: true,
        maxBufferLength: 10,
        maxMaxBufferLength: 15,
        backBufferLength: 0,
        enableWorker: true,
      });
      hlsInstance.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) retry();
      });
      hlsInstance.loadSource(currentUrl);
      hlsInstance.attachMedia(el);
    });

    return () => {
      destroyed = true;
      hlsInstance?.destroy();
      el.removeEventListener('error', retry);
      if (el.getAttribute('src')) {
        el.removeAttribute('src');
        el.load();
      }
    };
  });

  $effect(() => {
    const el = videoEl;
    if (!el) return;
    if (animate) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  });
</script>

<video
  bind:this={videoEl}
  class={className}
  data-ready={ready || undefined}
  muted
  loop
  playsinline
  preload="auto"
  autoplay={animate}
  disablepictureinpicture
  aria-hidden="true"
  onloadeddata={() => (ready = true)}
  onplaying={() => (ready = true)}
></video>
