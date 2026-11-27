<script lang="ts">
  import AccountsPage from '@/pages/AccountsPage.svelte';
  import type { StepProps } from '../steps';
  let { onBusyChange }: StepProps = $props();
</script>

<AccountsPage embedded {onBusyChange} />
