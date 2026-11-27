<script lang="ts">
  import { useSuggestions } from '@/data/music/queries';
  let { query }: { query: string } = $props();
  const suggestions = useSuggestions(() => query);
</script>

<output>{suggestions.data?.queries.map((item) => item.text).join(', ') ?? ''}</output>
