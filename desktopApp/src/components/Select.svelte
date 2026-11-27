<script lang="ts" generics="T extends string | number">
  import ChevronsUpDown from 'lucide-svelte/icons/chevrons-up-down';
  import Menu from './Menu.svelte';
  import MenuItem from './MenuItem.svelte';
  let {
    value,
    options,
    onChange,
    label,
    disabled = false,
  }: {
    value: T;
    options: readonly { value: T; label: string }[];
    onChange: (value: T, origin?: HTMLElement) => void;
    label: string;
    disabled?: boolean;
  } = $props();
  let anchor = $state<HTMLElement | null>(null);
  const current = $derived(options.find((option) => option.value === value));
  const close = () => (anchor = null);
</script>

<button
  type="button"
  class="inline-flex max-w-[240px] min-w-0 flex-none cursor-pointer items-center gap-1.5 rounded-[6px] bg-quaternary py-[3px] ps-2.5 pe-1.5 type-body text-primary transition-[background-color] duration-100 hover:brightness-125 aria-expanded:brightness-125 disabled:opacity-40"
  aria-haspopup="menu"
  aria-label={`${label}: ${current?.label ?? ''}`}
  aria-expanded={anchor !== null}
  {disabled}
  onclick={(event) => (anchor = anchor ? null : event.currentTarget)}
>
  <span class="min-w-0 truncate">{current?.label ?? ''}</span><ChevronsUpDown
    size={13}
    strokeWidth={2.4}
    class="flex-none text-secondary"
  />
</button>
{#if anchor}<Menu {anchor} onClose={close} {label} matchWidth
    >{#each options as option (String(option.value))}<MenuItem
        checked={option.value === value}
        onSelect={() => {
          const button = anchor;
          close();
          if (option.value !== value) onChange(option.value, button ?? undefined);
          button?.focus();
        }}>{option.label}</MenuItem
      >{/each}</Menu
  >{/if}
