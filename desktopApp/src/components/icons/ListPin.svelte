<script lang="ts">
  let {
    size = 17,
    strokeWidth = 2,
    class: className = '',
  }: {
    size?: number;
    strokeWidth?: number;
    class?: string;
  } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  data-icon="list-pin"
  class={`shrink-0 ${className}`.trim()}
>
  <path d="M11 5H3" />
  <path d="M11 12H3" />
  <path d="M11 19H3" />
  <path d="M15 6h6" />
  <path d="M16 6v9" />
  <path d="M20 6v9" />
  <path d="M14 15h8" />
  <path d="M18 15v6" />
</svg>
