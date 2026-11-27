<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { portal } from '@/lib/portal';
  import { liquidGlass } from '@/desktop/glass';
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
  let position = $state<{
    left?: number;
    right?: number;
    top?: number;
    bottom?: number;
    maxHeight?: number;
    minWidth?: number;
  }>({});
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
    const key = (event: KeyboardEvent) => {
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
      if (!panel?.contains(event.target as Node)) onClose();
    };
    const resize = () => onClose();
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  });
</script>

<div class="contents" use:portal>
  <div
    class="fixed inset-0 z-[calc(var(--z-contextual-menus)-1)]"
    role="presentation"
    onpointerdown={onClose}
    aria-hidden="true"
  ></div>
  <div
    bind:this={panel}
    use:liquidGlass
    class="fixed z-(--z-contextual-menus) max-w-[300px] min-w-[185px] animate-menu-in overflow-y-auto rounded-[10px] bg-thick-material p-[5px] shadow-[0_0_0_0.5px_var(--vibrantDivider),0_10px_40px_var(--glassMaterialShadowColor)] [backdrop-filter:saturate(2.2)_blur(32px)]"
    style:left={position.left === undefined ? undefined : `${position.left}px`}
    style:right={position.right === undefined ? undefined : `${position.right}px`}
    style:top={position.top === undefined ? undefined : `${position.top}px`}
    style:bottom={position.bottom === undefined ? undefined : `${position.bottom}px`}
    style:max-height={position.maxHeight === undefined ? undefined : `${position.maxHeight}px`}
    style:min-width={position.minWidth === undefined ? undefined : `${position.minWidth}px`}
    role="menu"
    aria-label={label}
  >
    {@render children()}
  </div>
</div>
