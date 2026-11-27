<script lang="ts">
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import { glassAppearance, liquidGlass } from '@/desktop/glass';
  import { readableStore } from '@/lib/reactivity.svelte';
  const appearance = readableStore(glassAppearance);
  const title = $derived(
    $appearance.mode === 'liquid'
      ? 'Liquid Glass'
      : $appearance.mode === 'solid'
        ? 'Solid surfaces'
        : 'Frosted glass',
  );
</script>

<figure
  class="appearance-preview mb-6 overflow-hidden rounded-[14px]"
  aria-label="Live appearance preview"
>
  <div class="appearance-preview-art" aria-hidden="true"><span>BitChord</span></div>
  <div use:liquidGlass class="appearance-preview-surface" data-appearance-preview>
    <span class="appearance-preview-logo"><LogoMark size={23} /></span>
    <span class="flex min-w-0 flex-1 flex-col gap-1"
      ><span class="type-title-3 font-semibold">{title}</span><span
        class="type-callout text-secondary"
        >{$appearance.mode === 'solid'
          ? 'Clear, opaque surfaces'
          : 'Your music shines through'}</span
      ></span
    >
    <span class="appearance-preview-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
  </div>
  <figcaption class="appearance-preview-caption">Appearance preview</figcaption>
</figure>

<style>
  .appearance-preview {
    position: relative;
    height: 180px;
    margin-inline: 0;
    background: #6b6480;
    isolation: isolate;
  }
  .appearance-preview-art {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background:
      radial-gradient(ellipse at 5% 10%, #eca777 0, transparent 52%),
      radial-gradient(ellipse at 90% 90%, #637f9b 0, transparent 60%), #a28091;
  }
  .appearance-preview-art::after {
    content: '';
    position: absolute;
    width: 180px;
    height: 180px;
    top: -55px;
    right: 12%;
    border-radius: 30px;
    border: 22px solid #ffffff3d;
    transform: rotate(-24deg);
  }
  .appearance-preview-art > span {
    position: absolute;
    left: 24px;
    top: 7px;
    color: #fff5;
    font-size: 66px;
    font-weight: 700;
    letter-spacing: -4px;
  }
  .appearance-preview-surface {
    position: absolute;
    left: 24px;
    right: 24px;
    top: 54px;
    min-height: 72px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px 20px;
    border-radius: 24px;
  }
  .appearance-preview-logo {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: none;
    border-radius: 12px;
    background: var(--systemQuinary);
  }
  .appearance-preview-caption {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 12px;
    text-align: center;
    font-size: 11px;
    color: #fff;
    text-shadow: 0 1px 4px #0006;
  }
  .appearance-preview-bars {
    display: flex;
    align-items: center;
    gap: 3px;
    height: 20px;
  }
  .appearance-preview-bars i {
    width: 3px;
    height: 12px;
    border-radius: 2px;
    background: currentColor;
  }
  .appearance-preview-bars i:nth-child(2) {
    height: 20px;
  }
  .appearance-preview-bars i:nth-child(3) {
    height: 16px;
  }
  @media (max-width: 600px) {
    .appearance-preview-surface {
      left: 14px;
      right: 14px;
      padding-inline: 14px;
    }
  }
</style>
