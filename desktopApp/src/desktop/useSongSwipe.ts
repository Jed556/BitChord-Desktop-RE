import { read, type Value } from '@/lib/reactivity.svelte';
import type { Track } from '@/data/music/types';
import { usePlayer } from '@/state/player';
import { desktop } from './api';
import { preferences } from './preferences';
export function useSongSwipe(input: Value<Track>) {
  const start = { current: null as { x: number; y: number } | null },
    consumed = { current: false };
  return {
    onPointerDown: (event: PointerEvent) => {
      const interactive = (event.target as HTMLElement).closest('button,a,input');
      if (!desktop || event.button !== 0 || (interactive && !interactive.classList.contains('track-main')))
        return;
      start.current = { x: event.clientX, y: event.clientY };
      consumed.current = false;
    },
    onPointerUp: (event: PointerEvent) => {
      const point = start.current;
      start.current = null;
      if (!point) return;
      const dx = event.clientX - point.x,
        dy = event.clientY - point.y;
      if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      consumed.current = true;
      usePlayer.getState().addToQueue([read(input)]);
      (event.currentTarget as HTMLElement).animate(
        [{ transform: `translateX(${Math.sign(dx) * 16}px)` }, { transform: 'translateX(0)' }],
        { duration: preferences().reduceAnimation ? 0 : 180, easing: 'ease-out' },
      );
    },
    onPointerCancel: () => {
      start.current = null;
    },
    onClickCapture: (event: MouseEvent) => {
      if (consumed.current) {
        event.preventDefault();
        event.stopPropagation();
        consumed.current = false;
      }
    },
  };
}

/** Svelte action: native capture behavior and listener cleanup belong to the row. */
export function songSwipe(element: HTMLElement, track: Track) {
  let current = track;
  const handlers = useSongSwipe(() => current);
  element.addEventListener('pointerdown', handlers.onPointerDown);
  element.addEventListener('pointerup', handlers.onPointerUp);
  element.addEventListener('pointercancel', handlers.onPointerCancel);
  element.addEventListener('click', handlers.onClickCapture, true);
  return {
    update(next: Track) { current = next; },
    destroy() {
      element.removeEventListener('pointerdown', handlers.onPointerDown);
      element.removeEventListener('pointerup', handlers.onPointerUp);
      element.removeEventListener('pointercancel', handlers.onPointerCancel);
      element.removeEventListener('click', handlers.onClickCapture, true);
    },
  };
}
