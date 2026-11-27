import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import DesktopPlayerActions, { type PlayerPane } from '@/desktop/DesktopPlayerActions.svelte';
import { state } from '@/lib/reactivity.svelte';
import { usePlayer } from '@/state/player';
import { party, useParty } from '@/party/listenTogether';
import {
  DEFAULT_PREFERENCES,
  useDesktopPreferences,
  usePlatformStatus,
} from '@/desktop/preferences';

let target: HTMLDivElement;
let app: ReturnType<typeof mount>;
const pane = state<PlayerPane>('main');
const onOutput = vi.fn();
const onParty = vi.fn();
const initialParty = useParty.getState();

beforeEach(() => {
  pane.current = 'main';
  target = document.createElement('div');
  document.body.append(target);
  useParty.setState(initialParty);
  usePlayer.setState({ shuffle: false, repeat: 'off', autoplay: false });
  useDesktopPreferences.setState({ values: { ...DEFAULT_PREFERENCES } });
  usePlatformStatus.setState({
    status: { metered: false, outputName: 'Studio Speakers', outputKind: 'speaker' },
  });
  onOutput.mockClear();
  onParty.mockClear();
  app = mount(DesktopPlayerActions, {
    target,
    props: {
      get pane() {
        return pane.current;
      },
      onPane: (next) => {
        pane.current = next;
      },
      onOutput,
      onParty,
      reduced: true,
    },
  });
  flushSync();
});

afterEach(async () => {
  await unmount(app);
  target.remove();
  useParty.setState(initialParty);
});

const button = (label: string) =>
  target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
function click(label: string) {
  button(label).click();
  flushSync();
}

it('selects lyrics, replaces it with queue modes, and restores the row on close', () => {
  click('Lyrics');
  expect(button('Close lyrics').getAttribute('aria-pressed')).toBe('true');
  click('Up Next');
  expect(pane.current).toBe('queue');
  expect(button('Close queue').getAttribute('aria-pressed')).toBe('true');
  // Lyrics button stays available and active-toggleable when queue is open
  expect(button('Lyrics').hasAttribute('inert')).toBe(false);
  expect(target.querySelector('.desktop-output-modes')?.hasAttribute('inert')).toBe(true);
  expect(target.querySelector('.desktop-queue-modes')?.hasAttribute('inert')).toBe(false);
  click('Lyrics');
  expect(pane.current).toBe('lyrics');
  expect(button('Close lyrics').getAttribute('aria-pressed')).toBe('true');
  click('Close lyrics');
  expect(pane.current).toBe('main');
  expect(button('Lyrics').hasAttribute('inert')).toBe(false);
  expect(target.querySelector('.desktop-queue-modes')?.hasAttribute('inert')).toBe(true);
  click('Audio output');
  expect(onOutput).toHaveBeenCalledOnce();
});

it('updates selected modes, uses a standalone repeat-one numeral and gates rapid toggles', () => {
  const shuffle = vi.spyOn(usePlayer.getState(), 'toggleShuffle').mockImplementation(() => {
    usePlayer.setState({ shuffle: !usePlayer.getState().shuffle });
  });
  const autoplay = vi.spyOn(usePlayer.getState(), 'setAutoplay').mockImplementation((value) => {
    usePlayer.setState({ autoplay: value });
  });
  click('Up Next');
  click('Shuffle off');
  click('Shuffle on');
  expect(shuffle).toHaveBeenCalledOnce();
  expect(button('Shuffle on').getAttribute('aria-pressed')).toBe('true');
  click('AutoPlay off');
  click('AutoPlay on');
  expect(autoplay).toHaveBeenCalledOnce();
  usePlayer.setState({ repeat: 'one' });
  flushSync();
  expect(button('Repeat one').textContent?.trim()).toBe('1');
  expect(button('Repeat one').getAttribute('aria-pressed')).toBe('true');
});

it('shows the active party count while keeping the output glyph tied to the device', () => {
  useParty.setState({
    code: '123456',
    members: [{ memberId: 'host', displayName: 'Airpods Host', isHost: true } as never],
  });
  flushSync();
  const outputSvg = button('Audio output').querySelector('svg')!;
  expect(outputSvg.classList.contains('lucide-speaker')).toBe(true);
  expect(target.querySelector('.desktop-output-caption')?.textContent?.trim()).toBe(
    "Airpods's Jam",
  );
  expect(button('Listen Together · 1 members').getAttribute('aria-pressed')).toBe('true');
  expect(target.querySelector('.desktop-party-count')?.textContent).toBe('1');
  click('Listen Together · 1 members');
  expect(onParty).toHaveBeenCalledOnce();
  usePlatformStatus.setState({
    status: { metered: false, outputName: 'Wired Headphones', outputKind: 'headphones' },
  });
  flushSync();
  expect(button('Audio output').querySelector('svg')?.classList.contains('lucide-headphones')).toBe(
    true,
  );
});

it('uses party autoplay and disables modes for a listener in a host-locked party', () => {
  const local = vi.spyOn(usePlayer.getState(), 'setAutoplay').mockImplementation(() => {});
  const remote = vi.spyOn(party, 'setAutoplay').mockImplementation(() => {});
  useParty.setState({
    code: '123456',
    playback: { ...initialParty.playback, autoplayEnabled: true },
  });
  flushSync();
  click('Up Next');
  expect(button('AutoPlay on').getAttribute('aria-pressed')).toBe('true');
  click('AutoPlay on');
  expect(remote).toHaveBeenCalledWith(false);
  expect(local).not.toHaveBeenCalled();
  useParty.setState({ hostOnlyControl: true });
  flushSync();
  for (const mode of target.querySelectorAll<HTMLButtonElement>('.desktop-queue-modes button')) {
    expect(mode.disabled).toBe(true);
  }
});
