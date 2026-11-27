<script lang="ts">
  interface Props {
    size?: number;
    strokeWidth?: number;
    class?: string;
    track?: boolean;
    'aria-hidden'?: boolean | 'true' | 'false';
  }

  let {
    size = 20,
    strokeWidth = 2.4,
    class: className = '',
    track = false,
    'aria-hidden': ariaHidden = true,
  }: Props = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  class="animate-spin spinner-ring {className}"
  aria-hidden={ariaHidden}
>
  {#if track}
    <circle
      cx="12"
      cy="12"
      r="9"
      stroke="currentColor"
      stroke-width={strokeWidth}
      opacity="0.2"
    />
  {/if}
  <circle
    cx="12"
    cy="12"
    r="9"
    stroke="currentColor"
    stroke-width={strokeWidth}
    stroke-linecap="round"
    class="spinner-arc"
  />
</svg>
