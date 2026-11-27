import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import VideoQuality from '@/shell/VideoQuality.svelte';
import { useVideo } from '@/state/video';

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
  useVideo.setState({
    videoId: 'vid-1',
    heights: [1080, 720, 480],
    quality: 'auto',
    activeHeight: 1080,
  });
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target.remove();
  vi.restoreAllMocks();
});

function render(placement?: 'above-start' | 'below-end' | 'below-center') {
  app = mount(VideoQuality, {
    target,
    props: placement ? { placement } : {},
  });
  flushSync();
  return target;
}

describe('VideoQuality', () => {
  it('renders the active resolution pill when multiple heights exist', () => {
    const el = render('below-center');
    const button = el.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(button).not.toBeNull();
    expect(button?.textContent?.trim()).toBe('FullHD');
  });

  it('centers the menu beneath the toggle when placement is below-center', () => {
    vi.stubGlobal('innerWidth', 1200);
    vi.stubGlobal('innerHeight', 800);

    const el = render('below-center');
    const button = el.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 420, 60, 28));

    button.click();
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    // Anchor center is 300 + 60 / 2 = 330; default fallback menuWidth is 185 -> left = 330 - 92.5 = 237.5
    expect(menu?.style.left).toBe('237.5px');
    expect(menu?.style.top).toBe('454px');
    expect(menu?.style.right).toBe('');
  });

  it('clamps the centered menu within viewport margins when near an edge', () => {
    vi.stubGlobal('innerWidth', 400);
    vi.stubGlobal('innerHeight', 800);

    const el = render('below-center');
    const button = el.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 200, 44, 28));

    button.click();
    flushSync();

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.style.left).toBe('8px');
  });
});
