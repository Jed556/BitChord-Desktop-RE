<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '@/lib/queryClient';
  import OnboardingScreen from '@/onboarding/OnboardingScreen.svelte';
  import type { OnboardingStep } from '@/onboarding/steps';
  let {
    onfinish,
    steps,
  }: { onfinish?: () => Promise<void>; steps?: readonly [OnboardingStep, ...OnboardingStep[]] } =
    $props();
</script>

<QueryClientProvider client={queryClient}
  ><OnboardingScreen {onfinish} {steps} /></QueryClientProvider
>
