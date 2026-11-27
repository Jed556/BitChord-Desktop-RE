import { invoke } from './api';
import { handleWindowDrag } from './windowDrag';

let progress = 0;
let stopControls: (() => void) | undefined;

export function updateStartup(status: string, value: number) {
  progress = Math.max(progress, Math.min(100, value));
  const text = document.getElementById('startup-status');
  if (text) text.textContent = status;
  const bar = document.getElementById('startup-progress');
  bar?.setAttribute('aria-valuenow', String(progress));
  bar?.setAttribute('aria-valuetext', status);
  const fill = document.getElementById('startup-progress-fill');
  if (fill) fill.style.transform = `scaleX(${progress / 100})`;
}

export function bindStartupControls() {
  const screen = document.getElementById('startup-screen');
  if (!screen) return;
  const events = new AbortController();
  const signal = events.signal;
  const native = '__TAURI_INTERNALS__' in window;
  screen.querySelector<HTMLElement>('.startup-titlebar')?.toggleAttribute('hidden', !native);
  screen
    .querySelector('.startup-drag')
    ?.addEventListener('mousedown', (event) => handleWindowDrag(event as MouseEvent), { signal });
  for (const button of screen.querySelectorAll<HTMLButtonElement>('[data-startup-action]')) {
    button.addEventListener(
      'click',
      () => {
        void invoke('desktop_window', { action: button.dataset.startupAction }).catch(
          console.error,
        );
      },
      { signal },
    );
  }
  screen
    .querySelector('#startup-retry')
    ?.addEventListener('click', () => location.reload(), { signal });
  // The shell mounts underneath the splash; keep its player shortcuts inactive.
  window.addEventListener('keydown', (event) => event.stopImmediatePropagation(), {
    capture: true,
    signal,
  });
  stopControls = () => events.abort();
}

export function finishStartup() {
  updateStartup('Ready', 100);
  const screen = document.getElementById('startup-screen');
  if (!screen) return;
  // Let the completed bar paint, then reveal the already mounted interface.
  setTimeout(() => {
    screen.classList.add('startup-finished');
    setTimeout(() => {
      stopControls?.();
      screen.remove();
      document.getElementById('app')?.removeAttribute('inert');
      document.getElementById('app')?.removeAttribute('aria-hidden');
    }, 240);
  }, 180);
}

export function failStartup(error: unknown) {
  console.error('BitChord startup failed:', error);
  updateStartup('Unable to start BitChord. Please try again.', progress);
  document.getElementById('startup-retry')?.removeAttribute('hidden');
}

export interface StartupTask {
  label: string;
  run: () => Promise<void>;
}

/** Count completed local initialization tasks, including failures, without hanging startup. */
export async function loadStartupResources(
  tasks: StartupTask[],
  report = updateStartup,
  timeoutMs = 15_000,
): Promise<string[]> {
  let completed = 0;
  const pending = new Set(tasks.map((task) => task.label));
  report(pending.size ? [...pending].join(' · ') : 'Preparing your music…', 52);
  return (
    await Promise.all(
      tasks.map(async (task) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let problem: string | undefined;
        try {
          await Promise.race([
            Promise.resolve().then(task.run),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error('Timed out. Restart BitChord to try again.')),
                timeoutMs,
              );
            }),
          ]);
        } catch (error) {
          problem = `${task.label}: ${String(error)}`;
        } finally {
          clearTimeout(timer);
          pending.delete(task.label);
          completed++;
          report(
            pending.size ? [...pending].join(' · ') : 'Preparing your music…',
            52 + (40 * completed) / tasks.length,
          );
        }
        return problem;
      }),
    )
  ).filter((problem): problem is string => Boolean(problem));
}
