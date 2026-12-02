<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { fade, scale } from 'svelte/transition';
  import { X } from 'lucide-svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { glassAppearance, liquidGlass } from './glass';

  let {
    title,
    onClose,
    children,
  }: {
    title: string;
    onClose: () => void;
    children: Snippet;
  } = $props();

  let surfaceEl = $state<HTMLDivElement>();
  let closeBtn = $state<HTMLButtonElement>();
  const appearance = readableStore(glassAppearance);
  const motion = $derived($appearance.motion);

  $effect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeBtn?.focus();
    return () => previous?.focus({ preventScroll: true });
  });

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (surfaceEl?.inert) return;
      event.stopPropagation();
      onClose();
    }
    if (event.key === 'Tab' && surfaceEl) {
      const nodes = Array.from(
        surfaceEl.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),[tabindex="0"]',
        ),
      ).filter((el) => el.getClientRects().length);
      const first = nodes[0];
      const last = nodes.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }
</script>

<div
  class="desktop-player-overlay"
  role="presentation"
  onkeydown={handleKeyDown}
>
  <div
    in:fade|global={{ duration: motion ? 180 : 0, easing: cubicOut }}
    out:fade|global={{ duration: motion ? 180 : 0, easing: cubicOut }}
    class="desktop-player-overlay-scrim"
    aria-hidden="true"
    onmousedown={onClose}
  ></div>
  <div
    bind:this={surfaceEl}
    use:liquidGlass
    in:scale|global={{ start: 0.92, duration: motion ? 220 : 0, easing: cubicOut }}
    out:scale|global={{ start: 0.92, duration: motion ? 180 : 0, easing: cubicOut }}
    class="desktop-player-overlay-surface"
    role="dialog"
    aria-modal="true"
    aria-label={title}
  >
    <button
      bind:this={closeBtn}
      class="desktop-overlay-close"
      aria-label={`Close ${title}`}
      title="Close"
      onclick={onClose}
    >
      <X size={19} />
    </button>
    {@render children()}
  </div>
</div>
