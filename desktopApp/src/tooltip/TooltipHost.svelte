<script lang="ts">
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { portal } from '@/lib/portal';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { tooltipManager } from './tooltipManager';
  import { useTooltipStore } from './tooltipStore';
  import { animateTextSweep } from './textSweep';

  const tooltip = readableStore(useTooltipStore);
  const revision = $derived($tooltip.contentRevision);
  const visible = $derived($tooltip.isVisible);
  let wrapper = $state<HTMLDivElement>();
  let surface = $state<HTMLDivElement>();
  let content = $state<HTMLDivElement>();
  let label = $state<HTMLSpanElement>();
  let animations: Animation[] = [];
  let outgoing: HTMLElement | null = null;
  let destroyed = false;

  function cancelMorph() {
    animations.forEach((animation) => animation.cancel());
    animations = [];
    outgoing?.remove();
    outgoing = null;
  }

  onMount(() => {
    tooltipManager.initGlobal();
    return () => tooltipManager.destroyGlobal();
  });

  onDestroy(() => {
    destroyed = true;
    cancelMorph();
  });

  $effect(() => {
    if (!visible) cancelMorph();
  });

  // Capture the old shell before Svelte changes the label, as in AutoMIDIPlayer.
  $effect.pre(() => {
    const currentRevision = revision;
    untrack(() => {
      const before = surface?.getBoundingClientRect();
      const oldLabel = label?.cloneNode(true) as HTMLSpanElement | undefined;
      const oldWidth = label?.offsetWidth;
      const morph = tooltipManager.morphContent && tooltipManager.isVisible;

      void (async () => {
        await tick();
        if (destroyed || currentRevision !== tooltipManager.contentRevision || !wrapper) return;
        tooltipManager.updatePosition();
        await tick();
        if (
          destroyed ||
          currentRevision !== tooltipManager.contentRevision ||
          !wrapper ||
          !surface ||
          !content ||
          !label
        )
          return;
        cancelMorph();
        const root = document.documentElement;
        if (
          !morph ||
          !before ||
          !tooltipManager.isVisible ||
          !wrapper.animate ||
          root.matches('.no-animations, .reduce-animation, [data-reduce-animation="true"]') ||
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        )
          return;

        const after = surface.getBoundingClientRect();
        if (!before.width || !before.height || !after.width || !after.height) return;
        const duration = 180;
        const timing = { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
        animations.push(
          wrapper.animate(
            [
              { translate: `${before.left - after.left}px ${before.top - after.top}px` },
              { translate: '0px 0px' },
            ],
            timing,
          ),
        );
        animations.push(
          surface.animate(
            [
              {
                transform: `scale(${before.width / after.width}, ${before.height / after.height})`,
              },
              { transform: 'scale(1, 1)' },
            ],
            timing,
          ),
        );
        animations.push(
          content.animate(
            [
              {
                clipPath: `inset(0px ${after.width - before.width}px ${after.height - before.height}px 0px)`,
              },
              { clipPath: 'inset(0px 0px 0px 0px)' },
            ],
            timing,
          ),
        );

        if (oldLabel && oldLabel.textContent !== label.textContent) {
          outgoing = oldLabel;
          const sweep = animateTextSweep(label, oldLabel, content, duration, oldWidth);
          animations.push(...sweep);
          void sweep[1].finished
            .then(() => {
              oldLabel.remove();
              if (outgoing === oldLabel) outgoing = null;
            })
            .catch(() => {});
        }
      })();
    });
  });

  function registerBox(node: HTMLElement) {
    tooltipManager.registerTooltipElement(node);
    let frame: number | null = null;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
              frame = null;
              tooltipManager.updatePosition();
            });
          });
    observer?.observe(node);
    return {
      destroy() {
        observer?.disconnect();
        if (frame !== null) cancelAnimationFrame(frame);
        tooltipManager.registerTooltipElement(null);
      },
    };
  }
</script>

<div use:portal class="bitchord-tooltip-portal-root">
  {#if $tooltip.isRendered}
    <div
      bind:this={wrapper}
      role="tooltip"
      aria-hidden={!$tooltip.isVisible}
      class="bitchord-tooltip-wrapper pos-{$tooltip.coords.actualPosition}"
      class:interactive={$tooltip.options.interactive}
      style:top={`${$tooltip.coords.top}px`}
      style:left={`${$tooltip.coords.left}px`}
    >
      <div
        class="bitchord-tooltip-anim pos-{$tooltip.coords.actualPosition}"
        class:is-visible={$tooltip.isVisible}
      >
        <div
          use:registerBox
          class="bitchord-tooltip-box {$tooltip.options.variant || 'dark'} {$tooltip.options
            .className || ''}"
          style:--tooltip-max-width={$tooltip.options.maxWidth}
        >
          <div bind:this={surface} class="bitchord-tooltip-surface"></div>
          <div bind:this={content} class="bitchord-tooltip-content">
            <span bind:this={label} class="bitchord-tooltip-label">{$tooltip.options.text}</span>
          </div>
          {#if $tooltip.options.arrow}
            <div class="bitchord-tooltip-arrow arrow-{$tooltip.coords.actualPosition}"></div>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>
