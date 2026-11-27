import { invoke } from './api';

/** Shared native drag behavior for the titlebar and sidebar brand area. */
export function handleWindowDrag(event: MouseEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  void invoke('desktop_window', { action: event.detail === 2 ? 'maximize' : 'drag' }).catch(
    console.error,
  );
}
