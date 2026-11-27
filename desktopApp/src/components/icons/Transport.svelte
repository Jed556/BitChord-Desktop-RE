<script lang="ts">
  import { transportIcons, speaker, waves } from './transportPaths';
  let {
    name,
    size = 24,
    level = 1,
    class: className = '',
  }: {
    name: keyof typeof transportIcons | 'BackwardIcon' | 'VolumeIcon';
    size?: number;
    level?: number;
    class?: string;
  } = $props();
  const icon = $derived(
    transportIcons[
      name === 'BackwardIcon' ? 'ForwardIcon' : name === 'VolumeIcon' ? 'PlayIcon' : name
    ],
  );
  const shown = $derived(level === 0 ? 0 : level < 1 / 3 ? 1 : level < 2 / 3 ? 2 : 3);
</script>

<svg
  width={size}
  height={size}
  viewBox={name === 'VolumeIcon' ? '0 0 64 64' : icon.viewBox}
  fill="currentColor"
  aria-hidden="true"
  class={className}
  style:transform={name === 'BackwardIcon' ? 'scaleX(-1)' : undefined}
>
  {#if name === 'VolumeIcon'}<path
      transform="translate(2,11.149)"
      d={speaker}
    />{#each waves as path, index}<path
        transform="translate(2,11.149)"
        d={path}
        opacity={index < shown ? 1 : 0.25}
      />{/each}
  {:else}{#each icon.paths as path}<path d={path} />{/each}{/if}
</svg>
