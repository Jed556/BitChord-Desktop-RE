<script lang="ts">
  import type { Snippet } from 'svelte';
  import { navigate } from '@/routes';

  let {
    href = null,
    resolve,
    onNavigate,
    class: className = '',
    children,
  }: {
    href?: string | null;
    resolve?: () => Promise<string>;
    onNavigate?: (to: string) => void | Promise<void>;
    class?: string;
    children?: Snippet;
  } = $props();

  let busy = $state(false);

  const handleClick = async (e: MouseEvent) => {
    if (href && (!onNavigate || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey))
      return;
    if (!href && !resolve) return;
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      const to = href ?? (await resolve!());
      if (onNavigate) await onNavigate(to);
      else navigate(to);
    } finally {
      busy = false;
    }
  };
</script>

{#if href}
  <a href={`#${href}`} class={className} onclick={handleClick} aria-busy={busy || undefined}>
    {#if children}
      {@render children()}
    {/if}
  </a>
{:else}
  <button type="button" class={className} aria-busy={busy || undefined} onclick={handleClick}>
    {#if children}
      {@render children()}
    {/if}
  </button>
{/if}
