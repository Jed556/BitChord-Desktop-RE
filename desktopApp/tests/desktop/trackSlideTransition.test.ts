import { describe, expect, it } from 'vitest';
import type { Track } from '@/data/music/types';
import type { QueueEntry } from '@/playback/queue/timeline';
import {
  queueEntryToSlideItem,
  resolveSlideDirection,
  trackSlideNeighbor,
} from '@/desktop/trackSlideTransition';

function makeEntry(entryId: string, videoId: string): QueueEntry {
  const track: Track = {
    videoId,
    title: `Title ${videoId}`,
    artists: [{ name: `Artist ${videoId}`, id: null }],
    album: { name: `Album ${videoId}`, id: null },
    durationSec: 180,
    explicit: false,
    thumbnail: `https://img.example/${videoId}.jpg`,
    index: null,
    plays: null,
  };
  return { entryId, track, tier: 'context', source: null };
}

describe('trackSlideTransition helpers', () => {
  it('resolves neighbors forward, backward, with repeat-all wrap, and guards duplicates', () => {
    const q = [makeEntry('e1', 'v1'), makeEntry('e2', 'v2'), makeEntry('e3', 'v3')];

    expect(trackSlideNeighbor(q, 0, 'off', true)?.entryId).toBe('e2');
    expect(trackSlideNeighbor(q, 0, 'off', false)).toBeNull();
    expect(trackSlideNeighbor(q, 2, 'off', true)).toBeNull();
    expect(trackSlideNeighbor(q, 2, 'off', false)?.entryId).toBe('e2');

    // Repeat-all wraps at both ends.
    expect(trackSlideNeighbor(q, 2, 'all', true)?.entryId).toBe('e1');
    expect(trackSlideNeighbor(q, 0, 'all', false)?.entryId).toBe('e3');

    // Previous restart threshold blocks backward neighbor preview.
    expect(trackSlideNeighbor(q, 1, 'off', false, false)).toBeNull();

    // Single-track queue or duplicate key never previews itself.
    expect(trackSlideNeighbor([q[0]!], 0, 'all', true)).toBeNull();
    expect(trackSlideNeighbor([q[0]!, q[0]!], 0, 'off', true)).toBeNull();
  });

  it('snapshots queue entry metadata into slide items', () => {
    const item = queueEntryToSlideItem(makeEntry('e1', 'v1'));
    expect(item).toMatchObject({
      key: 'e1',
      videoId: 'v1',
      title: 'Title v1',
      artist: 'Artist v1',
      artworkUrl: 'https://img.example/v1.jpg',
    });
  });

  it('resolves directional slide from explicit transitions, suppresses AutoMix, and falls back to queue index', () => {
    expect(
      resolveSlideDirection({
        prevKey: 'e1',
        nextKey: 'e2',
        prevIndex: 0,
        nextIndex: 1,
        transitionKind: 'next',
        transitionChanged: true,
        isAutoMixPair: false,
      }),
    ).toBe(1);

    expect(
      resolveSlideDirection({
        prevKey: 'e2',
        nextKey: 'e1',
        prevIndex: 1,
        nextIndex: 0,
        transitionKind: 'previous',
        transitionChanged: true,
        isAutoMixPair: false,
      }),
    ).toBe(-1);

    expect(
      resolveSlideDirection({
        prevKey: 'e1',
        nextKey: 'e2',
        prevIndex: 0,
        nextIndex: 1,
        transitionKind: 'automix',
        transitionChanged: true,
        isAutoMixPair: true,
      }),
    ).toBe(0);

    expect(
      resolveSlideDirection({
        prevKey: 'e1',
        nextKey: 'e2',
        prevIndex: 0,
        nextIndex: 1,
        transitionKind: 'none',
        transitionChanged: true,
        isAutoMixPair: false,
      }),
    ).toBe(0);

    expect(
      resolveSlideDirection({
        prevKey: 'e1',
        nextKey: 'e2',
        prevIndex: 0,
        nextIndex: 1,
        transitionKind: 'next',
        transitionChanged: true,
        isAutoMixPair: true,
      }),
    ).toBe(0);

    // Fallback when store state moved index directly without transition bump.
    expect(
      resolveSlideDirection({
        prevKey: 'e1',
        nextKey: 'e2',
        prevIndex: 0,
        nextIndex: 1,
        transitionKind: 'none',
        transitionChanged: false,
        isAutoMixPair: false,
      }),
    ).toBe(1);
    expect(
      resolveSlideDirection({
        prevKey: 'e2',
        nextKey: 'e1',
        prevIndex: 1,
        nextIndex: 0,
        transitionKind: 'none',
        transitionChanged: false,
        isAutoMixPair: false,
      }),
    ).toBe(-1);
  });
});
