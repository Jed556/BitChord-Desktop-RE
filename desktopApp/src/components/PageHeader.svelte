<script lang="ts">
  import { useI18n } from '@/desktop/i18n';
  let { title }: { title: string } = $props();
  const i18n = useI18n();
</script>

<div class="mx-(--body-gutter) pt-8"><h1 class="type-header-emphasized">{i18n.u(title)}</h1></div>
