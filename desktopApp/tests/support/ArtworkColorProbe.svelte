<script lang="ts">
  import { useArtworkColor } from '@/lib/artworkColor';
  let { url }: { url: string | null } = $props();
  const value = useArtworkColor(() => url);
  export const color = () => value.current;
</script>
