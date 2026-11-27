<script lang="ts">
  import { useHostAccess } from '@/extension/useHostAccess';
  let { origins }: { origins: string[] } = $props();
  const permissions = useHostAccess(() => origins);
</script>

<output>{permissions.access}</output>
