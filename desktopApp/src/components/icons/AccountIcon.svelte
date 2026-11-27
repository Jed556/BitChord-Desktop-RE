<script lang="ts">
  import { accountIcons } from './accountPaths';
  let { name, class: className = 'size-6' }: { name: keyof typeof accountIcons; class?: string } =
    $props();
</script>

<svg class={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
  >{#each accountIcons[name] as d}<path {d} />{/each}</svg
>
