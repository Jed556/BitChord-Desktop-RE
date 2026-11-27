<script lang="ts">
  import { Globe, Languages } from 'lucide-svelte';
  import Spinner from '@/components/common/Spinner.svelte';

  type LyricsControlElement = HTMLElement & { updateComplete?: Promise<unknown> };

  let {
    element = null,
    kind,
    onToggle,
    loading = false,
    active = undefined,
  }: {
    element?: LyricsControlElement | null;
    kind: 'romanization' | 'translation';
    onToggle?: () => void;
    loading?: boolean;
    active?: boolean;
  } = $props();

  let available = $state(false);
  let pressed = $state(false);

  const selector = $derived(`[aria-label="Toggle ${kind}"]`);

  $effect(() => {
    let cancelled = false;
    const currentElement = element;
    const currentSelector = selector;

    const sync = () => {
      const button = currentElement?.shadowRoot?.querySelector<HTMLButtonElement>(currentSelector);
      available = Boolean(button && !button.disabled);
      pressed = button?.getAttribute('aria-pressed') === 'true';
    };

    sync();

    if (!currentElement) return;

    const observer = new MutationObserver(sync);
    void Promise.resolve(currentElement.updateComplete).then(() => {
      if (cancelled || !currentElement.shadowRoot) return;
      sync();
      observer.observe(currentElement.shadowRoot, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-pressed', 'disabled'],
      });
    });

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  });

  const isPressed = $derived(active !== undefined ? active : pressed);
  const isDisabled = $derived((!available && !onToggle) || loading);

  const handleClick = () => {
    if (onToggle) {
      onToggle();
    } else {
      element?.shadowRoot?.querySelector<HTMLButtonElement>(selector)?.click();
    }
  };
</script>

<button
  type="button"
  class="grid size-8 shrink-0 place-items-center rounded-full bg-quinary text-secondary hover:bg-quaternary aria-pressed:text-primary disabled:opacity-40 transition-colors"
  aria-label={`Toggle ${kind}`}
  title={kind === 'romanization' ? 'Romanization' : 'Translation'}
  aria-pressed={isPressed}
  disabled={isDisabled}
  onclick={handleClick}
>
  {#if loading}
    <Spinner size={16} class="text-secondary" />
  {:else if kind === 'romanization'}
    <Globe size={17} />
  {:else}
    <Languages size={17} />
  {/if}
</button>
