<script lang="ts">
  import markSvg from '@/assets/logo-mark.svg?raw';
  const markup = markSvg.replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');
  let { size = 20, class: className = '' }: { size?: number; class?: string } = $props();
</script>

<span
  aria-hidden="true"
  class={className}
  style:display="inline-flex"
  style:width={`${size}px`}
  style:height={`${(size * 484) / 730}px`}>{@html markup}</span
>
