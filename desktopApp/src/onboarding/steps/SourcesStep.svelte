<script lang="ts">
  import SourcesPage from '@/pages/SourcesPage.svelte';
  import type { StepProps } from '../steps';
  let { onBusyChange }: StepProps = $props();
</script>

<SourcesPage embedded {onBusyChange} />
