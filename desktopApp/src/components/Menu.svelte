<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { cubicIn, cubicOut } from 'svelte/easing';
  import { scale } from 'svelte/transition';
  import { portal } from '@/lib/portal';
  import { glassAppearance, liquidGlass } from '@/desktop/glass';
  let {
    anchor = null,
    point = null,
    placement = 'below-end',
    onClose,
    label,
    matchWidth = false,
    children,
  }: {
    anchor?: HTMLElement | null;
    point?: { x: number; y: number } | null;
    placement?: 'above-start' | 'below-end' | 'below-center';
    onClose: () => void;
    label: string;
    matchWidth?: boolean;
    children: Snippet;
  } = $props();
  let panel = $state<HTMLDivElement>();
  let backdrop = $state<HTMLDivElement>();
  let content = $state<HTMLDivElement>();
  let closing = $state(false);
  let settleTimer = 0;
  let position = $state<{
    left?: number;
    right?: number;
    top?: number;
    bottom?: number;
    maxHeight?: number;
    minWidth?: number;
  }>({});
  const transformOrigin = $derived.by(() => {
    const x =
      placement === 'below-center' && !point
        ? 'center'
        : position.right !== undefined
          ? 'right'
          : 'left';
    const y = position.bottom !== undefined ? 'bottom' : 'top';
    return `${x} ${y}`;
  });
  $effect(() => {
    const margin = 8;
    if (point) {
      const offset = 2;
      const menuWidth = panel?.offsetWidth || 240;
      const menuHeight = panel?.offsetHeight || 260;
      const spaceBelow = innerHeight - point.y - offset - margin;
      const spaceAbove = point.y - offset - margin;
      const above = spaceBelow < menuHeight && spaceAbove > spaceBelow;
      const fitsRight = point.x + offset + menuWidth <= innerWidth - margin;
      const fitsLeft = point.x - offset - menuWidth >= margin;
      const horizontal = fitsRight
        ? { left: Math.max(margin, point.x + offset) }
        : fitsLeft
          ? { right: Math.max(margin, innerWidth - point.x + offset) }
          : { left: Math.max(margin, Math.min(point.x + offset, innerWidth - menuWidth - margin)) };
      position = above
        ? {
            ...horizontal,
            bottom: Math.max(margin, innerHeight - point.y + offset),
            maxHeight: Math.max(160, spaceAbove),
          }
        : {
            ...horizontal,
            top: Math.max(margin, point.y + offset),
            maxHeight: Math.max(160, spaceBelow),
          };
      return;
    }
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect(),
      gap = 6;
    const menuWidth = panel?.offsetWidth || 185;
    const spaceBelow = innerHeight - rect.bottom - 2 * gap,
      spaceAbove = rect.top - 2 * gap;
    const above = placement === 'above-start' || (spaceBelow < 260 && spaceAbove > spaceBelow);
    const horizontal =
      placement === 'below-center'
        ? {
            left: Math.max(
              margin,
              Math.min(rect.left + rect.width / 2 - menuWidth / 2, innerWidth - menuWidth - margin),
            ),
          }
        : above && placement === 'above-start'
          ? { left: Math.max(margin, rect.left) }
          : { right: Math.max(margin, innerWidth - rect.right) };
    position = above
      ? {
          ...horizontal,
          bottom: innerHeight - rect.top + gap,
          maxHeight: Math.max(160, spaceAbove),
          ...(matchWidth ? { minWidth: rect.width } : {}),
        }
      : {
          ...horizontal,
          top: rect.bottom + gap,
          maxHeight: Math.max(160, spaceBelow),
          ...(matchWidth ? { minWidth: rect.width } : {}),
        };
  });
  onMount(() => {
    const opener = anchor ?? (document.activeElement as HTMLElement | null);
    panel
      ?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true });

    const RESIZE_DURATION = 220;
    const RESIZE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
    let lastRect = { width: panel?.offsetWidth ?? 0, height: panel?.offsetHeight ?? 0 };
    let animating = false;

    const finishResize = () => {
      clearTimeout(settleTimer);
      settleTimer = 0;
      animating = false;
      if (!panel) return;
      panel.style.transition = '';
      panel.style.width = '';
      panel.style.height = '';
      panel.style.overflowY = '';
      lastRect = { width: panel.offsetWidth, height: panel.offsetHeight };
    };

    const animateResize = () => {
      if (closing || !panel || !content) return;
      if (!glassAppearance.getState().motion) {
        if (animating) finishResize();
        else lastRect = { width: panel.offsetWidth, height: panel.offsetHeight };
        return;
      }
      if (lastRect.width === 0 || lastRect.height === 0) {
        lastRect = { width: panel.offsetWidth, height: panel.offsetHeight };
        return;
      }
      const computed = animating ? getComputedStyle(panel) : null;
      const fromW = computed ? parseFloat(computed.width) || panel.offsetWidth : lastRect.width;
      const fromH = computed ? parseFloat(computed.height) || panel.offsetHeight : lastRect.height;

      panel.style.transition = 'none';
      panel.style.width = '';
      panel.style.height = '';
      panel.style.overflowY = '';
      const targetW = panel.offsetWidth;
      const targetH = panel.offsetHeight;

      if (Math.abs(targetW - fromW) < 1 && Math.abs(targetH - fromH) < 1) {
        finishResize();
        return;
      }

      panel.style.width = `${fromW}px`;
      panel.style.height = `${fromH}px`;
      panel.style.overflowY = 'hidden';
      void panel.offsetHeight;
      animating = true;
      panel.style.transition = `width ${RESIZE_DURATION}ms ${RESIZE_EASING}, height ${RESIZE_DURATION}ms ${RESIZE_EASING}`;
      panel.style.width = `${targetW}px`;
      panel.style.height = `${targetH}px`;
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(finishResize, RESIZE_DURATION + 40);
    };

    const observer = content ? new MutationObserver(animateResize) : null;
    if (content && observer) {
      observer.observe(content, { childList: true, subtree: true, characterData: true });
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (
        event.target === panel &&
        (event.propertyName === 'height' || event.propertyName === 'width')
      ) {
        finishResize();
      }
    };
    panel?.addEventListener('transitionend', onTransitionEnd);

    const key = (event: KeyboardEvent) => {
      if (closing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        opener?.focus?.();
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const items = [
          ...(panel?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? []),
        ];
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : event.key === 'ArrowDown'
                ? index + 1
                : index - 1;
        items[(next + items.length) % items.length]?.focus();
      } else if (event.key === 'Tab') onClose();
    };
    const scroll = (event: Event) => {
      if (closing) return;
      if (!panel?.contains(event.target as Node)) onClose();
    };
    const resize = () => {
      if (closing) return;
      onClose();
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      panel?.removeEventListener('transitionend', onTransitionEnd);
      clearTimeout(settleTimer);
      settleTimer = 0;
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  });
</script>

<div class="contents" use:portal>
  <div
    bind:this={backdrop}
    class="fixed inset-0 z-[calc(var(--z-contextual-menus)-1)]"
    class:pointer-events-none={closing}
    role="presentation"
    onpointerdown={() => {
      if (!closing) onClose();
    }}
    aria-hidden="true"
  ></div>
  <div
    bind:this={panel}
    use:liquidGlass
    in:scale|global={{
      start: 0.96,
      duration: glassAppearance.getState().motion ? 140 : 0,
      easing: cubicOut,
    }}
    out:scale|global={{
      start: 0.96,
      duration: glassAppearance.getState().motion ? 110 : 0,
      easing: cubicIn,
    }}
    onintrostart={() => {
      closing = false;
      if (panel) panel.style.pointerEvents = '';
      if (backdrop) backdrop.style.pointerEvents = '';
    }}
    onoutrostart={() => {
      clearTimeout(settleTimer);
      settleTimer = 0;
      closing = true;
      if (panel) panel.style.pointerEvents = 'none';
      if (backdrop) backdrop.style.pointerEvents = 'none';
    }}
    class="fixed z-(--z-contextual-menus) max-w-[300px] min-w-[185px] overflow-x-hidden overflow-y-auto rounded-[10px] bg-thick-material p-[5px] shadow-[0_0_0_0.5px_var(--vibrantDivider),0_10px_40px_var(--glassMaterialShadowColor)] [backdrop-filter:saturate(2.2)_blur(32px)]"
    class:pointer-events-none={closing}
    style:transform-origin={transformOrigin}
    style:left={position.left === undefined ? undefined : `${position.left}px`}
    style:right={position.right === undefined ? undefined : `${position.right}px`}
    style:top={position.top === undefined ? undefined : `${position.top}px`}
    style:bottom={position.bottom === undefined ? undefined : `${position.bottom}px`}
    style:max-height={position.maxHeight === undefined ? undefined : `${position.maxHeight}px`}
    style:min-width={position.minWidth === undefined ? undefined : `${position.minWidth}px`}
    role="menu"
    aria-label={label}
  >
    <div bind:this={content} class="min-w-0">{@render children()}</div>
  </div>
</div>
