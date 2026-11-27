<script lang="ts">
  import { ChevronRight } from 'lucide-svelte';
  import type { Snippet } from 'svelte';
  let {
    title,
    detail,
    icon,
    onSelect,
    trailing,
    emphasized = false,
  }: {
    title: string;
    detail: string;
    icon: Snippet;
    onSelect?: () => void;
    trailing?: Snippet;
    emphasized?: boolean;
  } = $props();
</script>

<div class="flex items-center justify-between p-4 hover:bg-quaternary transition-colors">
  {#if onSelect}<button
      type="button"
      class="flex min-w-0 flex-1 items-center gap-3.5 text-start"
      onclick={onSelect}
      >{@render icon()}<span class="flex min-w-0 flex-col"
        ><span
          class={`${emphasized ? 'type-title-2 font-bold' : 'type-body font-medium'} text-primary truncate`}
          >{title}</span
        ><span class={`${emphasized ? 'type-body' : 'type-callout'} text-secondary truncate`}
          >{detail}</span
        ></span
      ></button
    >
  {:else}<div class="flex min-w-0 flex-1 items-center gap-3.5">
      {@render icon()}
      <div class="flex min-w-0 flex-col">
        <span class="type-body font-medium text-primary truncate">{title}</span><span
          class="type-callout text-secondary truncate">{detail}</span
        >
      </div>
    </div>{/if}
  {#if trailing}{@render trailing()}{:else if onSelect}<ChevronRight
      size={18}
      class="text-secondary flex-none"
    />{/if}
</div>
