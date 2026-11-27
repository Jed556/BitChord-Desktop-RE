import { requestAnalysis } from './workerRequest';
import { requestedThreads, useAnalysisSettings } from '../performance';
import { useAutomixSettings, type BeatModel } from '../settings';
import { registerBackgroundTrimmer } from '@/lib/memoryManager';
// Adapted from AutoMix's src/lib/analysis/analyzer.ts (https://github.com/heydavidf/automix),
// Copyright (C) 2026 David Finnegan. AGPL-3.0-only: see ../LICENSE and ../NOTICE.md.
// BitChord: the audio comes from YouTube (fetchTrackAudio) instead of a local
// file, the queue is keyed by video id and takes priorities, and results are
// kept in memory as well as IndexedDB so the mix loop can read them synchronously.
import { trackLog } from '@/playback/trackLog';
import { getAnalysis, putAnalysis } from '../db';
import { fetchTrackAudio, type TrackAudio } from '../fetchAudio';
import { prepareAnalysisAudio } from './prepareAudio';
import { LruCache } from '@/lib/lruCache';
import type { TrackAnalysis, TrackTags, TrackStructure } from './types';
import { ANALYSIS_VERSION } from './types';

export type AnalysisStatus = 'pending' | 'analyzing' | 'done' | 'error';

/** A failed analysis is asked for again after this long. */
const RETRY_FAILED_MS = 60_000;
/** BitChord: compressed audio kept for the loop mix to decode from (current, next, a few around). */
const KEEP_BYTES_FOR = 3;
const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
const MAX_RESULTS = 16;
const WORKER_IDLE_MS = 3_000;

/**
 * Sequential analysis queue: fetch -> decode at 44.1k -> mono downmix ->
 * transfer to the essentia worker -> persist TrackAnalysis to IndexedDB. One
 * track at a time bounds preparation. Windows streams native PCM; other
 * formats/platforms retain the existing Web Audio decode fallback.
 */
class Analyzer {
  private generation = 0;
  private activeRequest: AbortController | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly downloads = new Set<AbortController>();
  private readonly protectedKeys = new Set<string>();
  constructor() {
    registerBackgroundTrimmer(() => this.pruneForBackground());
    useAutomixSettings.subscribe((state, previous) => {
      if (state.beatModel !== previous.beatModel) {
        this.release();
        this.results.clear();
        this.status.clear();
        this.phases.clear();
        this.failedAt.clear();
        for (const listener of this.listeners) listener();
        return;
      }
      if (state.mixingStyle !== previous.mixingStyle && state.mixingStyle !== 'mobile') {
        let dropped = false;
        for (const [id, result] of this.results) {
          if (!result.skipped) continue;
          this.results.delete(id);
          this.status.delete(id);
          this.phases.delete(id);
          this.failedAt.delete(id);
          dropped = true;
        }
        if (dropped) for (const listener of this.listeners) listener();
      }
    });
  }
  private worker: Worker | null = null;
  private workerThreads = 0;
  private queue: { videoId: string; tags: TrackTags }[] = [];
  private running = false;
  private readonly phases = new Map<string, string>();
  private readonly results = new Map<string, TrackAnalysis>();
  private readonly status = new Map<string, AnalysisStatus>();
  private readonly listeners = new Set<() => void>();
  private readonly failedAt = new Map<string, number>();
  /** BitChord: each recent track's compressed audio (~5 MB), so a mix can decode the bars it loops. */
  private readonly bytes = new LruCache<string, Promise<TrackAudio>>(
    KEEP_BYTES_FOR,
    MAX_AUDIO_BYTES,
  );

  /** Marks active playback keys to retain during background memory trims. */
  setProtectedKeys(keys: Iterable<string | null | undefined>): void {
    this.protectedKeys.clear();
    for (const key of keys) {
      if (key) this.protectedKeys.add(key);
    }
  }

  /** Drops retained compressed bytes for a finished track. */
  dropAudioBytes(videoId: string | null | undefined): void {
    if (videoId) this.bytes.delete(videoId);
  }

  /** Evicts idle compressed audio and stale analysis results while minimized/backgrounded. */
  pruneForBackground(keepIds: Iterable<string> = this.protectedKeys): void {
    const keep = new Set(keepIds);
    if (useAutomixSettings.getState().mixingStyle !== 'loops') {
      this.bytes.clear();
    } else {
      this.bytes.retain(keep);
    }
    if (keep.size > 0) {
      for (const [id, state] of this.status) {
        if (state === 'pending' || state === 'analyzing' || keep.has(id)) continue;
        this.status.delete(id);
        this.results.delete(id);
        this.phases.delete(id);
        this.failedAt.delete(id);
      }
      return;
    }
    const settledIds: string[] = [];
    for (const [id, state] of this.status) {
      if (state !== 'pending' && state !== 'analyzing') settledIds.push(id);
    }
    const dropCount = Math.max(0, settledIds.length - 8);
    for (let i = 0; i < dropCount; i++) {
      const id = settledIds[i]!;
      this.status.delete(id);
      this.results.delete(id);
      this.phases.delete(id);
      this.failedAt.delete(id);
    }
  }

  /** Disabling AutoMix cancels analysis, but leaves completed results available for a restart. */
  release(): void {
    this.generation++;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.activeRequest?.abort(new Error('AutoMix analysis stopped'));
    this.worker?.terminate();
    this.worker = null;
    this.queue = [];
    for (const download of this.downloads) download.abort();
    this.downloads.clear();
    this.bytes.clear();
    for (const [id, status] of this.status) {
      if (status === 'pending' || status === 'analyzing') {
        this.status.delete(id);
        this.phases.delete(id);
        this.results.delete(id);
      }
    }
    for (const listener of this.listeners) listener();
  }

  private releaseIdleWorker(): void {
    clearTimeout(this.idleTimer);
    const worker = this.worker;
    if (!worker) return;
    this.idleTimer = setTimeout(() => {
      if (this.worker !== worker) return;
      worker.terminate();
      this.worker = null;
      this.idleTimer = undefined;
    }, WORKER_IDLE_MS);
  }

  private retireWorker(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.worker?.terminate();
    this.worker = null;
  }

  /** The track's compressed audio: fetched once, kept for the last few tracks. */
  audioBytes(videoId: string): Promise<ArrayBuffer> {
    return this.trackAudio(videoId).then((a) => a.bytes);
  }

  private trackAudio(videoId: string): Promise<TrackAudio> {
    let held = this.bytes.get(videoId);
    if (held) return held;
    const controller = new AbortController();
    this.downloads.add(controller);
    held = fetchTrackAudio(
      videoId,
      AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
    ).finally(() => this.downloads.delete(controller));
    this.bytes.set(videoId, held);
    void held.then(
      (audio) => {
        if (this.bytes.peek(videoId) === held)
          this.bytes.set(videoId, held!, audio.bytes.byteLength);
      },
      () => {
        if (this.bytes.peek(videoId) === held) this.bytes.delete(videoId);
      },
    );
    return held;
  }

  /** The analysis of [videoId], if it is done. */
  get(videoId: string): TrackAnalysis | null {
    const status = this.status.get(videoId);
    if (status) {
      this.status.delete(videoId);
      this.status.set(videoId, status);
    }
    return this.results.get(videoId) ?? null;
  }

  phaseOf(videoId: string): string | null {
    return this.phases.get(videoId) ?? null;
  }
  private phase(videoId: string, message: string) {
    this.phases.set(videoId, message);
    for (const listener of this.listeners) listener();
  }

  statusOf(videoId: string): AnalysisStatus | null {
    return this.status.get(videoId) ?? null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Asks for [videoId] to be analyzed. A cached analysis resolves at once;
   * `urgent` puts it at the head of the queue (the playing and next tracks
   * outrank AutoPlay candidates).
   */
  request(videoId: string, tags: TrackTags, urgent = false): void {
    const known = this.status.get(videoId);
    if (known === 'done' || known === 'analyzing') return;
    // a failure (a refused download, a network blip) is tried again after a while, not given up on
    if (known === 'error' && Date.now() - (this.failedAt.get(videoId) ?? 0) < RETRY_FAILED_MS)
      return;
    if (known === 'pending') {
      if (urgent) {
        const at = this.queue.findIndex((q) => q.videoId === videoId);
        if (at > 0) this.queue.unshift(...this.queue.splice(at, 1));
      }
      return;
    }
    this.setStatus(videoId, 'pending');
    const generation = this.generation;
    const model = useAutomixSettings.getState().beatModel;
    void getAnalysis(videoId, model)
      .then((cached) => {
        if (
          generation === this.generation &&
          this.status.get(videoId) === 'pending' &&
          cached?.beatModel === model &&
          cached.analysisVersion === ANALYSIS_VERSION
        ) {
          this.results.set(videoId, cached);
          this.queue = this.queue.filter((q) => q.videoId !== videoId);
          this.setStatus(videoId, 'done');
        }
      })
      .catch(() => {});
    if (urgent) this.queue.unshift({ videoId, tags });
    else this.queue.push({ videoId, tags });
    void this.run();
  }

  private setStatus(videoId: string, status: AnalysisStatus) {
    this.status.delete(videoId);
    this.status.set(videoId, status);
    for (const [id, state] of this.status) {
      if (this.status.size <= MAX_RESULTS) break;
      if (state === 'pending' || state === 'analyzing') continue;
      this.status.delete(id);
      this.results.delete(id);
      this.phases.delete(id);
      this.failedAt.delete(id);
    }
    for (const l of this.listeners) l();
  }

  private ensureWorker(): Worker {
    // Fetching/decoding a queued song does not need to keep the previous WASM heap alive.
    // Only cancel retirement when a worker is actually needed for inference again.
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const threads = requestedThreads(useAnalysisSettings.getState().performanceMode);
    if (this.worker && this.workerThreads === threads) return this.worker;
    this.worker?.terminate();
    this.workerThreads = threads;
    const worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    return worker;
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    // Let the cache lookups above answer before downloading anything.
    await new Promise((r) => setTimeout(r, 50));
    while (this.queue.length > 0) {
      if (useAnalysisSettings.getState().performanceMode === 'efficient')
        await new Promise((r) => setTimeout(r, 250));
      if (!this.queue.length) break;
      const { videoId, tags } = this.queue.shift()!;
      if (this.status.get(videoId) !== 'pending') continue;
      this.setStatus(videoId, 'analyzing');
      const started = performance.now();
      const generation = this.generation;
      const model = useAutomixSettings.getState().beatModel;
      try {
        const controller = new AbortController();
        this.activeRequest = controller;
        let watchdog: ReturnType<typeof setTimeout> | undefined;
        const analysis = await Promise.race([
          this.analyzeOne(videoId, tags, controller.signal, model),
          new Promise<never>((_, reject) => {
            watchdog = setTimeout(() => {
              const reason = new Error('AutoMix source analysis timed out; using crossfade');
              controller.abort(reason);
              reject(reason);
            }, 150_000);
          }),
        ]).finally(() => clearTimeout(watchdog));
        if (generation !== this.generation) continue;
        if (!this.queue.length) this.retireWorker();
        this.results.set(videoId, analysis);
        if (!analysis.skipped) {
          await putAnalysis(analysis);
          if (generation !== this.generation) continue;
          trackLog.i(
            `automix analysis: ${analysis.bpm?.toFixed(1) ?? '?'} BPM, ${analysis.keyName ?? '?'}, grid ${analysis.gridConfidence.toFixed(2)} in ${Math.round(performance.now() - started)}ms`,
            videoId,
          );
        } else {
          trackLog.i('automix analysis skipped: content guard (music video)', videoId);
        }
        this.setStatus(videoId, 'done');
      } catch (e) {
        if (generation !== this.generation) continue;
        trackLog.w(`automix analysis failed: ${String(e)}`, videoId);
        this.failedAt.set(videoId, Date.now());
        this.bytes.delete(videoId);
        this.phase(videoId, String(e));
        this.worker?.terminate();
        this.worker = null;
        this.setStatus(videoId, 'error');
      } finally {
        this.activeRequest = null;
      }
    }
    this.running = false;
    this.retireWorker();
  }

  private async analyzeOne(
    videoId: string,
    tags: TrackTags,
    signal: AbortSignal,
    beatModel: BeatModel,
  ): Promise<TrackAnalysis> {
    this.phase(videoId, 'reading source audio');
    const { bytes: arrayBuffer, musicVideo } = await this.trackAudio(videoId);
    signal.throwIfAborted();
    if (musicVideo && useAutomixSettings.getState().mixingStyle === 'mobile') {
      this.bytes.delete(videoId);
      return skippedVideoAnalysis(videoId, tags, beatModel);
    }
    this.phase(videoId, 'decoding audio');
    const { samples, sampleRate, durationSec, beatWindows, vocalWindows, structuralPcm } =
      await prepareAnalysisAudio(arrayBuffer, signal, import.meta.env.VITE_DESKTOP === '1');
    if (useAutomixSettings.getState().mixingStyle !== 'loops') {
      this.bytes.delete(videoId);
    }
    let structure: TrackStructure | undefined;
    if (structuralPcm) {
      this.phase(videoId, 'analysing song structure');
      const { invoke } = await import('@/desktop/api');
      signal.throwIfAborted();
      structure = await invoke<TrackStructure>(
        'desktop_automix_analyze',
        structuralPcm.buffer as ArrayBuffer,
      );
      signal.throwIfAborted();
    }

    this.phase(videoId, 'starting analysis worker');
    const worker = this.ensureWorker();
    signal.throwIfAborted();
    const response = await requestAnalysis(
      worker,
      {
        type: 'analyze',
        beatModel,
        threads: this.workerThreads,
        fileKey: videoId,
        samples,
        sampleRate,
        beatWindows,
        vocalWindows,
      },
      [
        samples.buffer,
        ...beatWindows.map((w) => w.pcm.buffer),
        ...vocalWindows.flatMap((w) => [w.left.buffer, w.right.buffer]),
      ],
      (message) => this.phase(videoId, message),
      signal,
    ).finally(() => {
      if (this.worker === worker) this.releaseIdleWorker();
    });

    if (response.type === 'error' || !response.result) {
      throw new Error(response.message ?? 'analysis failed');
    }
    return {
      fileKey: videoId,
      path: `youtube:${videoId}`,
      tags,
      durationSec,
      ...response.result,
      musicVideo,
      structure,
      beatModel,
      analysisVersion: ANALYSIS_VERSION,
    };
  }
}

function skippedVideoAnalysis(
  videoId: string,
  tags: TrackTags,
  beatModel: BeatModel,
): TrackAnalysis {
  return {
    fileKey: videoId,
    path: `youtube:${videoId}`,
    tags,
    durationSec: 0,
    bpm: null,
    beatIntervalSec: null,
    firstDownbeatSec: null,
    gridConfidence: 0,
    camelot: null,
    keyName: null,
    keyConfidence: 0,
    energy: 0.5,
    energyCurve: [],
    introEndSec: null,
    outroStartSec: null,
    musicVideo: true,
    skipped: true,
    beatModel,
    analysisVersion: ANALYSIS_VERSION,
  };
}

export const analyzer = new Analyzer();
