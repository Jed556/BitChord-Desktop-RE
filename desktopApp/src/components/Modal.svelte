<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { fade, scale } from 'svelte/transition';
  import { portal } from '@/lib/portal';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { glassAppearance, liquidGlass } from '@/desktop/glass';
  let {
    label,
    onClose,
    class: className,
    children,
    glass = true,
    role = 'dialog',
    closeOnBackdropClick = true,
    closeOnEscape = true,
  }: {
    label: string;
    onClose: () => void;
    class: string;
    children: Snippet;
    glass?: boolean;
    role?: 'dialog' | 'alertdialog';
    closeOnBackdropClick?: boolean;
    closeOnEscape?: boolean;
  } = $props();
  function surface(node: HTMLElement, enabled: boolean) {
    let material = enabled ? liquidGlass(node) : undefined;
    return {
      update(enabled: boolean) {
        material?.destroy();
        material = enabled ? liquidGlass(node) : undefined;
      },
      destroy() {
        material?.destroy();
      },
    };
  }
  let panel = $state<HTMLDivElement>();
  const appearance = readableStore(glassAppearance);
  const motion = $derived($appearance.motion);
  onMount(() => {
    const opener = document.activeElement as HTMLElement | null;
    const focusable = () =>
      [
        ...(panel?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ) ?? []),
      ].filter((element) => !element.hidden);
    (focusable()[0] ?? panel)?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (panel?.inert) return;
      if (document.querySelector('[role="menu"]')) return;
      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab') {
        const items = focusable();
        const first = items[0],
          last = items.at(-1);
        if (!first) {
          event.preventDefault();
          panel?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  });
</script>

<div
  class="fixed inset-0 z-(--z-modal) grid place-items-center p-6"
  use:portal
  role="presentation"
>
  <div
    in:fade|global={{ duration: motion ? 180 : 0, easing: cubicOut }}
    out:fade|global={{ duration: motion ? 180 : 0, easing: cubicOut }}
    class="absolute inset-0 bg-scrim"
    aria-hidden="true"
    onpointerdown={() => {
      if (closeOnBackdropClick) onClose();
    }}
  ></div>
  <div
    bind:this={panel}
    use:surface={glass}
    in:scale|global={{ start: 0.92, duration: motion ? 220 : 0, easing: cubicOut }}
    out:scale|global={{ start: 0.92, duration: motion ? 180 : 0, easing: cubicOut }}
    {role}
    aria-modal="true"
    aria-label={label}
    tabindex="-1"
    class="relative {className}"
  >
    {@render children()}
  </div>
</div>
