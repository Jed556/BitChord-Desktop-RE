import type { Track } from '@/data/music/types';
import type { QueueEntry } from '@/playback/queue/timeline';

export const MUSIC_ONLY_TIMEOUT_MS = 15_000;
export const wantsMusicOnly = (entry: QueueEntry) =>
  Boolean(
    entry.track.musicVideo &&
    entry.versionOverride !== 'video' &&
    !/^(bcsrc:|bclocal:)/.test(entry.track.videoId),
  );

/** Removed queue entries cannot commit late lookup results. */
export class MusicOnlyPreparation {
  private jobs = new Map<
    string,
    { videoId: string; pending: boolean; controller: AbortController; result: Promise<QueueEntry> }
  >();
  constructor(private resolve: (track: Track, signal: AbortSignal) => Promise<Track | null>) {}
  pending(entry: QueueEntry) {
    const job = this.jobs.get(entry.entryId);
    return wantsMusicOnly(entry) && (!job || job.videoId !== entry.track.videoId || job.pending);
  }
  prepare(entry: QueueEntry, skip = false): Promise<QueueEntry> {
    const known = this.jobs.get(entry.entryId);
    if (known?.videoId === entry.track.videoId) return known.result;
    known?.controller.abort();
    const controller = new AbortController();
    const job = {
      videoId: entry.track.videoId,
      pending: true,
      controller,
      result: Promise.resolve(entry),
    };
    job.result = new Promise<QueueEntry>((resolve) => {
      let finished = false;
      const finish = (track: Track | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', aborted);
        job.pending = false;
        resolve(
          track && !controller.signal.aborted
            ? { ...entry, track: { ...track, musicVideo: false } }
            : entry,
        );
      };
      const aborted = () => finish(null);
      const timer = setTimeout(() => controller.abort(), MUSIC_ONLY_TIMEOUT_MS);
      controller.signal.addEventListener('abort', aborted, { once: true });
      if (skip || !wantsMusicOnly(entry)) finish(null);
      else
        void Promise.resolve()
          .then(() =>
            controller.signal.aborted ? null : this.resolve(entry.track, controller.signal),
          )
          .then(finish, () => finish(null));
    });
    this.jobs.set(entry.entryId, job);
    return job.result;
  }
  retain(entries: readonly QueueEntry[]) {
    const current = new Map(entries.map((e) => [e.entryId, e]));
    for (const [id, job] of this.jobs)
      if (
        !current.has(id) ||
        current.get(id)!.track.videoId !== job.videoId ||
        current.get(id)!.versionOverride === 'video'
      ) {
        job.controller.abort();
        this.jobs.delete(id);
      }
  }
  reset() {
    for (const job of this.jobs.values()) job.controller.abort();
    this.jobs.clear();
  }
}
