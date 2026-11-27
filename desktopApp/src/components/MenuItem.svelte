<script lang="ts">
  import Check from 'lucide-svelte/icons/check';
  import type { Snippet } from 'svelte';
  let {
    onSelect,
    icon,
    checked = undefined,
    destructive = false,
    disabled = false,
    trailing,
    children,
  }: {
    onSelect: () => void;
    icon?: Snippet;
    checked?: boolean | null;
    destructive?: boolean;
    disabled?: boolean;
    trailing?: Snippet;
    children: Snippet;
  } = $props();
</script>

<button
  type="button"
  class="flex min-h-7 w-full items-center gap-2 rounded-[5px] px-2 py-1 text-start type-body text-primary enabled:hover:bg-quinary focus-visible:bg-quinary disabled:text-tertiary data-destructive:text-destructive"
  role={checked === undefined ? 'menuitem' : 'menuitemradio'}
  aria-checked={checked === undefined ? undefined : !!checked}
  data-destructive={destructive || undefined}
  {disabled}
  onclick={onSelect}
>
  {#if checked !== undefined}<span class="inline-grid w-3.5 flex-none place-items-center text-key"
      >{#if checked}<Check size={14} strokeWidth={2.6} />{/if}</span
    >{/if}
  {#if icon}<span class="inline-grid w-5 flex-none place-items-center text-secondary"
      >{@render icon()}</span
    >{/if}
  <span class="min-w-0 flex-1 truncate">{@render children()}</span>
  {#if trailing}<span class="flex-none text-secondary">{@render trailing()}</span>{/if}
</button>
