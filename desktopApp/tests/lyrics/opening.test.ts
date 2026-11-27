import { expect, it } from 'vitest';
import { mountLyricsAt } from '@/lyrics/opening';

function renderer() {
  return Object.assign(document.createElement('div'), {
    currentTime: 0,
    lineMotion: 'staggered' as 'staggered' | 'uniform' | 'instant',
    updateComplete: Promise.resolve(true),
  });
}

it('mounts at the offset-adjusted playhead without a long staggered opening scroll', async () => {
  const host = document.createElement('div');
  const lyrics = renderer();
  const opening = mountLyricsAt(host, lyrics, 125_400);
  expect(host.firstChild).toBe(lyrics);
  expect(lyrics.currentTime).toBe(125_400);
  expect(lyrics.lineMotion).toBe('instant');
  await opening.ready;
  expect(lyrics.lineMotion).toBe('staggered');
});

it('keeps positioning instant through the follow-up render that parses TTML', async () => {
  const lyrics = renderer();
  let finishRender!: (value: boolean) => void;
  const rendered = new Promise<boolean>((resolve) => (finishRender = resolve));
  let reads = 0;
  Object.defineProperty(lyrics, 'updateComplete', {
    get: () => (++reads === 1 ? Promise.resolve(false) : rendered),
  });
  lyrics.lineMotion = 'uniform';
  const opening = mountLyricsAt(document.createElement('div'), lyrics, -500);
  await Promise.resolve();
  expect(lyrics.currentTime).toBe(0);
  expect(lyrics.lineMotion).toBe('instant');
  finishRender(true);
  await opening.ready;
  expect(lyrics.lineMotion).toBe('uniform');
});

it('does not restart motion after the lyrics view closes during rendering', async () => {
  const lyrics = renderer();
  const opening = mountLyricsAt(document.createElement('div'), lyrics, 45_000);
  opening.dispose();
  await opening.ready;
  expect(lyrics.lineMotion).toBe('instant');
});
