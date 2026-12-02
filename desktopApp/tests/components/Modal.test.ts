import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { glassAppearance } from '@/desktop/glass';
import DialogHost from '@/dialog/DialogHost.svelte';
import { dialogManager, useDialogStore } from '@/dialog';
import ModalToggleHarness from '../support/ModalToggleHarness.svelte';

interface RecordedAnimation {
  element: HTMLElement;
  keyframes: Keyframe[];
  duration: number;
  finish: () => void;
  finished: boolean;
  cancelled: boolean;
}

function installAnimateStub() {
  const original = HTMLElement.prototype.animate;
  const recorded: RecordedAnimation[] = [];

  HTMLElement.prototype.animate = function (
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ) {
    const duration = typeof options === 'number' ? options : (options?.duration ?? 0);
    const frames = Array.isArray(keyframes) ? keyframes : [];
    const entry: RecordedAnimation = {
      element: this,
      keyframes: frames,
      duration: Number(duration),
      finished: false,
      cancelled: false,
      finish: () => {
        if (entry.finished || entry.cancelled) return;
        entry.finished = true;
        anim.playState = 'finished';
        anim.onfinish?.(new Event('finish') as AnimationPlaybackEvent);
      },
    };

    const anim = {
      playState: 'running' as AnimationPlayState,
      currentTime: 0,
      onfinish: null as ((ev: AnimationPlaybackEvent) => void) | null,
      effect: null as AnimationEffect | null,
      cancel() {
        entry.cancelled = true;
        anim.playState = 'idle';
      },
    };

    if (entry.duration === 0) {
      queueMicrotask(() => {
        if (!entry.cancelled) entry.finish();
      });
    } else {
      recorded.push(entry);
    }

    return anim as unknown as Animation;
  };

  return {
    recorded,
    finishPending: () => {
      for (const entry of [...recorded]) {
        if (!entry.finished && !entry.cancelled) entry.finish();
      }
    },
    restore: () => {
      HTMLElement.prototype.animate = original;
    },
  };
}

async function settleMicrotasks(turns = 4) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

describe('Dialog & Modal out animations', () => {
  const initialAppearance = glassAppearance.getState();
  let stub: ReturnType<typeof installAnimateStub>;
  let app: ReturnType<typeof mount> | undefined;
  let target: HTMLDivElement;

  beforeEach(() => {
    stub = installAnimateStub();
    target = document.createElement('div');
    document.body.append(target);
    useDialogStore.setState({ dialogs: [] });
  });

  afterEach(async () => {
    if (app) await unmount(app);
    app = undefined;
    target.remove();
    useDialogStore.setState({ dialogs: [] });
    glassAppearance.setState(initialAppearance);
    stub.restore();
    document.querySelectorAll('[role="presentation"]').forEach((el) => el.remove());
  });

  it('plays fade-out and scale-out animations on close and removes DOM after completion', async () => {
    glassAppearance.setState({ mode: 'frosted', motion: true });
    const onClose = vi.fn();
    app = mount(ModalToggleHarness, { target, props: { onClose } }) as ReturnType<typeof mount>;
    const harness = app as unknown as { setOpen: (v: boolean) => void };
    flushSync();

    harness.setOpen(true);
    flushSync();
    await settleMicrotasks();

    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(stub.recorded.map((a) => a.duration).sort((a, b) => a - b)).toEqual([180, 220]);
    stub.finishPending();
    stub.recorded.length = 0;

    harness.setOpen(false);
    flushSync();
    await settleMicrotasks();

    // Still mounted while exit animations are running, and marked inert
    const panel = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(panel).not.toBeNull();
    expect(panel?.inert).toBe(true);

    // Escape presses during outro are ignored
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();

    // Two exit animations: scrim fade-out (180ms) and panel scale-out (180ms -> scale(0.92))
    expect(stub.recorded).toHaveLength(2);
    const scrimOut = stub.recorded.find((a) => a.element.getAttribute('aria-hidden') === 'true');
    const panelOut = stub.recorded.find((a) => a.element.getAttribute('role') === 'dialog');
    expect(scrimOut?.duration).toBe(180);
    expect(scrimOut?.keyframes.at(-1)?.opacity).toBe('0');
    expect(panelOut?.duration).toBe(180);
    expect(panelOut?.keyframes.at(-1)?.transform).toContain('scale(0.92)');
    expect(panelOut?.keyframes.at(-1)?.opacity).toBe('0');

    stub.finishPending();
    await settleMicrotasks();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('unmounts immediately without exit animations when motion is disabled', async () => {
    glassAppearance.setState({ mode: 'frosted', motion: false });
    app = mount(ModalToggleHarness, { target }) as ReturnType<typeof mount>;
    const harness = app as unknown as { setOpen: (v: boolean) => void };
    flushSync();

    harness.setOpen(true);
    flushSync();
    await settleMicrotasks();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(stub.recorded).toHaveLength(0);

    harness.setOpen(false);
    flushSync();
    await settleMicrotasks();
    expect(stub.recorded).toHaveLength(0);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('renders DialogHost via Modal with enter/out animations, content retention, and dismiss guards', async () => {
    glassAppearance.setState({ mode: 'frosted', motion: true });
    app = mount(DialogHost, { target });
    flushSync();

    const alertPromise = dialogManager.alert({
      title: 'Notice',
      message: 'Saved changes',
      closeOnEscape: false,
      closeOnBackdropClick: false,
    });
    flushSync();
    await settleMicrotasks();

    const dialogEl = document.body.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialogEl).not.toBeNull();
    expect(dialogEl?.textContent).toContain('Saved changes');
    expect(stub.recorded.map((a) => a.duration).sort((a, b) => a - b)).toEqual([180, 220]);
    stub.finishPending();
    stub.recorded.length = 0;

    // Escape and backdrop click are blocked when disabled
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    dialogEl?.previousElementSibling?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    flushSync();
    expect(useDialogStore.getState().dialogs).toHaveLength(1);

    // Click primary action to close
    const okBtn = dialogEl?.querySelector<HTMLButtonElement>('button.primary');
    expect(okBtn).not.toBeNull();
    okBtn?.click();
    flushSync();
    await settleMicrotasks();

    await expect(alertPromise).resolves.toBeUndefined();

    // Content remains rendered while outro animation plays
    const closingEl = document.body.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(closingEl).not.toBeNull();
    expect(closingEl?.textContent).toContain('Notice');
    expect(closingEl?.textContent).toContain('Saved changes');
    expect(stub.recorded).toHaveLength(2);
    expect(stub.recorded.every((a) => a.duration === 180)).toBe(true);

    stub.finishPending();
    await settleMicrotasks();

    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('retains prompt input and resolves value while DialogHost animates out', async () => {
    glassAppearance.setState({ mode: 'frosted', motion: true });
    app = mount(DialogHost, { target });
    flushSync();

    const promptPromise = dialogManager.prompt({
      title: 'New playlist',
      message: 'Enter a name',
      defaultValue: 'Late Night',
    });
    flushSync();
    await settleMicrotasks();

    stub.finishPending();
    stub.recorded.length = 0;

    const dialogEl = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const input = dialogEl?.querySelector<HTMLInputElement>('input');
    const form = dialogEl?.querySelector<HTMLFormElement>('form');
    expect(input?.value).toBe('Late Night');
    expect(form).not.toBeNull();

    if (input) {
      input.value = 'Chill Mix';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    flushSync();
    await settleMicrotasks();

    await expect(promptPromise).resolves.toBe('Chill Mix');

    // Prompt DOM & input value stay mounted during outro
    const closingEl = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(closingEl).not.toBeNull();
    expect(closingEl?.querySelector<HTMLInputElement>('input')?.value).toBe('Chill Mix');
    expect(stub.recorded).toHaveLength(2);
    expect(stub.recorded.every((a) => a.duration === 180)).toBe(true);

    stub.finishPending();
    await settleMicrotasks();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});
