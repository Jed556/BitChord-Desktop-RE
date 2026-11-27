<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cubicIn, cubicOut } from 'svelte/easing';
  import { fade, scale } from 'svelte/transition';
  import { X } from 'lucide-svelte';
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
  const motion = glassAppearance.getState().motion;

  $effect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeBtn?.focus();
    return () => previous?.focus({ preventScroll: true });
  });

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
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
    in:fade={{ duration: motion ? 180 : 0, easing: cubicOut }}
    out:fade={{ duration: motion ? 150 : 0, easing: cubicIn }}
    class="desktop-player-overlay-scrim"
    aria-hidden="true"
    onmousedown={onClose}
  ></div>
  <div
    bind:this={surfaceEl}
    use:liquidGlass
    in:scale={{ start: 0.92, duration: motion ? 220 : 0, easing: cubicOut }}
    out:scale={{ start: 0.95, duration: motion ? 150 : 0, easing: cubicIn }}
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
