<script lang="ts">
  let { src, name, size = 24 }: { src: string | null; name: string; size?: number } = $props();
  const avatar =
    'inline-grid flex-none place-items-center rounded-full bg-quinary object-cover type-[600_11px/1] text-secondary';
</script>

{#if src}<img
    class={avatar}
    {src}
    alt=""
    width={size}
    height={size}
    referrerpolicy="no-referrer"
  />{:else}<span
    class={avatar}
    style:width={`${size}px`}
    style:height={`${size}px`}
    aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span
  >{/if}
