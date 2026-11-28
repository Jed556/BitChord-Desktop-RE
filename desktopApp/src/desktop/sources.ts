import {
  currentQuality,
  atmosAllowed,
  preferences,
  useDesktopPreferences,
  isMeteredConnection,
} from './preferences';
import { createStore as create } from 'zustand/vanilla';
import type { Track } from '@/data/music/types';
import {
  ranked,
  queries,
  sharesArtist,
  withinSeconds,
  DURATION_LIMIT_SEC,
  type MatchCandidate,
} from '@/data/match/trackMatcher';
import { nativeJson, nativeRequest, readStore, writeStore, invoke } from './api';
import { currentOutputTransport } from './audioOutput';

export type Quality = 'LOSSLESS' | 'HIGH' | 'MEDIUM' | 'LOW';
export interface SourceSetting {
  key: string;
  type?: string;
  label?: string;
  default?: string | number | boolean;
  options?: (string | { label?: string; value: string })[];
}
export interface AddonManifest {
  id: string;
  name?: string;
  version?: string;
  resources?: string[];
  allowDownloads?: boolean | number | string;
  settings?: SourceSetting[];
  bitchordAuth?: boolean | number | string;
  checkValidLossless?: boolean | number | string;
}
export interface SpineModule {
  id: string;
  name: string;
  version?: string;
  description?: string;
  download: string;
  tags?: string[];
  labels?: string[];
}
export interface Source {
  id: string;
  name: string;
  url: string;
  kind: 'addon' | 'modules' | 'jiosaavn';
  enabled: boolean;
  manifest?: AddonManifest;
  /** Last conclusive manifest check; retained through temporary server failures. */
  addonOutdated?: boolean;
  modules?: SpineModule[];
  settings: Record<string, string>;
}
export interface SourceTrack extends Track {
  sourceId: string;
  nativeId: string;
  moduleId?: string;
  sourceName: string;
  format: string;
  quality: string;
  streamURL?: string;
  allowDownloads: boolean;
  atmos?: boolean;
  hiRes?: boolean;
}
export interface ExternalStream {
  sourceId?: string;
  mode?: 'addon' | 'local' | 'cache';
  loudnessDb?: number | null;
  url: string;
  headers: Record<string, string>;
  codec: string | null;
  container: string | null;
  sampleRateHz: number | null;
  bitDepth: number | null;
  bitrateKbps: number | null;
  quality: string;
  sourceName: string;
  manifest: 'dash' | 'hls' | null;
  mimeType: string | null;
  atmos?: boolean;
  /** Automatic substitutes must pass a decoded-duration check before playback. */
  expectedDurationSec?: number | null;
}

interface SourcesState {
  ready: boolean;
  sources: Source[];
  quality: Quality;
  preferSources: boolean;
  verificationErrors: Record<string, string>;
  setSources: (sources: Source[]) => Promise<void>;
  setQuality: (quality: Quality) => Promise<void>;
  setPreferSources: (on: boolean) => Promise<void>;
}

export const jioSaavnSource: Source = {
  id: 'jiosaavn',
  name: 'JioSaavn',
  url: 'https://www.jiosaavn.com/api.php',
  kind: 'jiosaavn',
  enabled: false,
  settings: {},
};

/** User-added sources keep their order; the optional built-in stays before YouTube. */
export function withBuiltInSources(sources: Source[]): Source[] {
  const stored = sources.find((source) => source.kind === 'jiosaavn');
  return [
    ...sources.filter((source) => source.kind !== 'jiosaavn'),
    { ...jioSaavnSource, ...(stored ? { id: stored.id, enabled: stored.enabled } : {}) },
  ];
}

export function downloadsAllowed(source: Source): boolean {
  return manifestFlag(source.manifest?.allowDownloads) ?? true;
}

export function manifestFlag(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim().toLowerCase();
  if (['true', 'yes', 'on'].includes(text)) return true;
  if (['false', 'no', 'off'].includes(text)) return false;
  return text && Number.isFinite(Number(text)) ? Number(text) !== 0 : null;
}

export function sourceNeedsUpdate(source: Source): boolean {
  return (
    source.kind === 'addon' &&
    (source.addonOutdated ??
      (source.manifest ? !manifestFlag(source.manifest.bitchordAuth) : false))
  );
}

export function sourceOutputIssue(source: Source): string | null {
  if (source.kind !== 'addon' || !manifestFlag(source.manifest?.checkValidLossless)) return null;
  const transport = currentOutputTransport();
  if (['wired', 'usb', 'hdmi', 'displayport', 'spdif', 'builtin'].includes(transport)) return null;
  return transport === 'bluetooth'
    ? 'Needs a lossless output · can’t tell which Bluetooth codec is in use'
    : 'Needs a lossless output · can’t verify the current output; use a wired, USB or HDMI device';
}

function parseAddonManifest(document: unknown): AddonManifest {
  if (!document || typeof document !== 'object' || Array.isArray(document))
    throw new Error('That URL answered, but not with an add-on manifest');
  const manifest = document as AddonManifest;
  if (typeof manifest.id !== 'string' || !manifest.id.trim())
    throw new Error('That URL answered, but not with an add-on manifest');
  if (
    manifest.resources !== undefined &&
    (!Array.isArray(manifest.resources) || !manifest.resources.every((r) => typeof r === 'string'))
  )
    throw new Error('This add-on has an invalid resources list');
  if (manifest.resources?.length && !manifest.resources.some((r) => r.toLowerCase() === 'search'))
    throw new Error(
      `This add-on declares ${manifest.resources.join(', ')} — BitChord needs search`,
    );
  return manifest;
}

export interface SourceHealth {
  ok: boolean;
  text: string;
  rejected?: boolean;
}

const ADDON_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'User-Agent': 'BitChord/v1.10',
};
const ATMOS_HINT = /atmos|dolby|eac3[_-]?joc|ec-?3/i;
const HI_RES_HINT = /hi[-_ ]?res|24[-_ ]?bit/i;
const TRANSPORT_NAMES = new Set(['dash', 'hls', 'mpd', 'm3u8', 'none']);
const AUDIO_CODECS = new Set([
  'flac',
  'alac',
  'wav',
  'aiff',
  'mp3',
  'aac',
  'he-aac',
  'm4a',
  'mp4',
  'ogg',
  'opus',
  'vorbis',
  'webm',
  'eac3-joc',
  'ec3-joc',
]);
const MAX_ADDON_RETRIES = 2;
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 8_000;

/** Check the saved endpoint itself so discovery fallbacks cannot mask its failure. */
export async function inspectSource(
  source: Source,
): Promise<{ source: Source; health: SourceHealth }> {
  try {
    const found =
      source.kind === 'addon'
        ? {
            ...source,
            manifest: parseAddonManifest(
              await nativeJson(endpoint(source, 'manifest.json'), { headers: ADDON_HEADERS }),
            ),
          }
        : {
            ...(await identifySource(source.url)),
            id: source.id,
            enabled: source.enabled,
            settings: source.settings,
          };
    if (found.kind === 'addon') found.addonOutdated = !manifestFlag(found.manifest?.bitchordAuth);
    return { source: found, health: { ok: true, text: '' } };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const status =
      error && typeof error === 'object' && 'status' in error ? Number(error.status) : null;
    const invalid =
      detail.startsWith('That URL answered') ||
      detail.startsWith('This add-on has an invalid') ||
      detail.startsWith('This add-on declares');
    const rejected = invalid || (status !== null && [400, 404, 410, 422].includes(status));
    const text =
      status === 404
        ? 'No manifest at that URL'
        : status === 429
          ? 'Can’t reach it right now · This add-on is rate limiting BitChord'
          : rejected || (error && typeof error === 'object' && 'addonVerificationRequired' in error)
            ? detail
            : `Can’t reach it right now · ${detail}`;
    return {
      source: rejected && source.kind === 'addon' ? { ...source, addonOutdated: true } : source,
      health: { ok: false, text, rejected },
    };
  }
}

let saving = Promise.resolve();
function persist(key: string, value: unknown): Promise<void> {
  const task = saving.catch(() => {}).then(() => writeStore(key, value));
  saving = task;
  return task;
}
export const useSources = create<SourcesState>((set, get) => ({
  ready: false,
  sources: withBuiltInSources([]),
  quality: 'LOSSLESS',
  preferSources: true,
  verificationErrors: {},
  async setSources(sources) {
    sources = withBuiltInSources(sources);
    set({ sources, verificationErrors: {} });
    clearSourceCaches();
    await persist('sources', sources);
  },
  async setQuality(quality) {
    await useDesktopPreferences
      .getState()
      .set(isMeteredConnection() ? { cellularQuality: quality } : { wifiQuality: quality });
    set({ quality });
    clearSourceCaches();
    await persist('quality', { quality, preferSources: get().preferSources });
  },
  async setPreferSources(preferSources) {
    set({ preferSources });
    await persist('quality', { quality: get().quality, preferSources });
  },
}));
let startup: Promise<void> | null = null;
export function initSources(): Promise<void> {
  if (useSources.getState().ready) return Promise.resolve();
  return (startup ??= Promise.all([
    readStore<Source[]>('sources'),
    readStore<{ quality?: Quality; preferSources?: boolean }>('quality'),
  ])
    .then(([sources, quality]) => {
      useSources.setState({
        ready: true,
        sources: withBuiltInSources(Array.isArray(sources) ? sources : []),
        quality: currentQuality(),
        preferSources: quality?.preferSources ?? true,
      });
    })
    .catch((error) => {
      startup = null;
      throw error;
    }));
}

export function parseIndex(value: unknown): SpineModule[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const modules = Object.entries(value)
    .filter(
      ([key]) =>
        key.startsWith('category:') && !['category:artworks', 'category:testing'].includes(key),
    )
    .flatMap(([, rows]) => (Array.isArray(rows) ? rows : []))
    .filter(
      (m): m is SpineModule =>
        !!m && typeof m === 'object' && typeof m.id === 'string' && typeof m.download === 'string',
    );
  return [...new Map(modules.map((m) => [m.id, m])).values()];
}

export function normalizeSourceUrl(raw: string): string {
  const url = new URL(raw.trim());
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('Enter an HTTP or HTTPS address');
  url.hash = '';
  url.pathname = url.pathname.replace(/\/manifest\.json\/?$/i, '').replace(/\/+$/, '') || '/';
  return url.toString().replace(/\/$/, '');
}

function endpoint(source: Source, path: string, params: Record<string, string> = {}): string {
  const url = new URL(source.url);
  url.pathname = `${url.pathname.replace(/\/$/, '')}/${path}`;
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export async function identifySource(raw: string): Promise<Source> {
  const requested = new URL(raw.trim());
  if (!['http:', 'https:'].includes(requested.protocol))
    throw new Error('Enter an HTTP or HTTPS address');
  const base = normalizeSourceUrl(raw);
  const manifestAddress = new URL(base);
  manifestAddress.pathname = `${manifestAddress.pathname.replace(/\/$/, '')}/manifest.json`;
  const attempts = requested.pathname.endsWith('.json')
    ? [requested.toString(), manifestAddress.toString()]
    : [manifestAddress.toString(), requested.toString()];
  let reason = 'No compatible source answered';
  for (const url of [...new Set(attempts)]) {
    try {
      const document = await nativeJson<Record<string, unknown>>(url, { headers: ADDON_HEADERS });
      const modules = parseIndex(document);
      if (modules.length)
        return {
          id: crypto.randomUUID(),
          name: String(document.name || requested.hostname),
          url,
          kind: 'modules',
          modules,
          enabled: true,
          settings: {},
        };
      const manifest = parseAddonManifest(document);
      return {
        id: crypto.randomUUID(),
        name: manifest.name || manifest.id,
        url: normalizeSourceUrl(url),
        kind: 'addon',
        manifest,
        addonOutdated: !manifestFlag(manifest.bitchordAuth),
        enabled: true,
        settings: {},
      };
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
  }
  const source: Source = {
    id: crypto.randomUUID(),
    name: requested.hostname,
    url: base,
    kind: 'addon',
    addonOutdated: true,
    enabled: true,
    settings: {},
  };
  try {
    const probe = await nativeJson<{ tracks?: unknown[] }>(
      endpoint(source, 'search', { q: 'music' }),
      { headers: ADDON_HEADERS },
    );
    if (Array.isArray(probe.tracks)) return source;
  } catch {
    /* Keep the explanatory manifest error. */
  }
  throw new Error(reason);
}

export function addonQualityOptions(source: Source): { value: string; label: string }[] {
  const options = source.manifest?.settings?.find((s) => s.key === 'quality')?.options ?? [];
  const unique = new Map<string, { value: string; label: string }>();
  for (const option of options) {
    const value = typeof option === 'string' ? option : option?.value;
    if (typeof value !== 'string' || !value.trim() || unique.has(value)) continue;
    unique.set(value, {
      value,
      label: typeof option === 'object' && typeof option.label === 'string' ? option.label : value,
    });
  }
  return [...unique.values()];
}

export const ADDON_VERIFICATION_UNAVAILABLE =
  'This add-on requires official Android app verification, which is unavailable on desktop.';
export function sourceVerificationIssue(source: Source): string | null {
  const flag = source.manifest?.bitchordAuth;
  return source.kind === 'addon' && manifestFlag(flag)
    ? ADDON_VERIFICATION_UNAVAILABLE
    : (useSources.getState().verificationErrors[source.url] ?? null);
}
const quietUntil = new Map<string, number>();

function retryAfterMs(retryAfter: unknown, attempt: number): number {
  const stated =
    typeof retryAfter === 'string' || typeof retryAfter === 'number'
      ? Number(String(retryAfter).trim()) * 1000
      : NaN;
  const fallback = BACKOFF_BASE_MS << attempt;
  const raw = Number.isFinite(stated) && stated > 0 ? stated : fallback;
  return Math.min(BACKOFF_CAP_MS, Math.max(BACKOFF_BASE_MS, raw));
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function addonJson<T>(source: Source, url: string, signal?: AbortSignal): Promise<T> {
  const issue = sourceOutputIssue(source) ?? sourceVerificationIssue(source);
  if (issue) throw new Error(issue);
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const waitMs = (quietUntil.get(source.url) ?? 0) - Date.now();
    if (waitMs > 0) await abortableDelay(waitMs, signal);
    try {
      return await nativeJson<T>(url, { headers: ADDON_HEADERS });
    } catch (error) {
      if (error && typeof error === 'object' && 'addonVerificationRequired' in error) {
        useSources.setState((state) => ({
          verificationErrors: {
            ...state.verificationErrors,
            [source.url]: ADDON_VERIFICATION_UNAVAILABLE,
          },
        }));
        throw error;
      }
      const status =
        error && typeof error === 'object' && 'status' in error ? Number(error.status) : null;
      if (status === 429 && attempt < MAX_ADDON_RETRIES) {
        const retryAfter =
          error && typeof error === 'object' && 'retryAfter' in error
            ? error.retryAfter
            : undefined;
        const delayMs = retryAfterMs(retryAfter, attempt);
        quietUntil.set(source.url, Date.now() + delayMs);
        await abortableDelay(delayMs, signal);
        continue;
      }
      throw error;
    }
  }
}

export function qualityValue(quality: Quality, options: SourceSetting['options'] = []): string {
  const values = options.map((o) => (typeof o === 'string' ? o : o.value));
  const patterns =
    quality === 'LOSSLESS'
      ? [/hi.?res|max|best/i, /lossless|flac|hifi/i, /high/i]
      : quality === 'HIGH'
        ? [/high|320|best/i, /normal|medium/i]
        : quality === 'MEDIUM'
          ? [/medium|128|normal/i, /high/i]
          : [/low|64/i, /normal/i];
  for (const pattern of patterns) {
    const found = values.find((v) => pattern.test(v));
    if (found) return found;
  }
  return values.length ? values[0]! : quality;
}
export function sourceParams(source: Source, quality: Quality): Record<string, string> {
  const params: Record<string, string> = {};
  for (const setting of source.manifest?.settings ?? [])
    if (setting.default !== undefined) params[setting.key] = String(setting.default);
  Object.assign(params, source.settings);
  const options = addonQualityOptions(source);
  params.quality =
    quality === 'LOSSLESS'
      ? (options.find((o) => o.value === source.settings.quality)?.value ??
        options[0]?.value ??
        (source.manifest ? quality : source.settings.quality || quality))
      : qualityValue(quality, options);
  if (atmosAllowed() && !('atmos' in params)) params.atmos = 'auto';
  return params;
}

export const playbackStreams = new Map<string, ExternalStream>();
export const bypassedOriginals = new Set<string>();
const requestedUpgrades = new Set<string>();

/** The source list is ordered from most preferred to least preferred. */
export function qualityUpgradeSources(
  sources: Source[],
  stream: { mode?: string; sourceId?: string | null } | null | undefined,
): Source[] {
  if (!stream || stream.mode === 'local') return [];
  if (stream.sourceId) {
    const index = sources.findIndex((source) => source.id === stream.sourceId);
    return index < 0 ? [] : sources.slice(0, index).filter((source) => source.enabled);
  }
  // An add-on without an identifiable owner cannot be ranked reliably.
  if (stream.mode === 'addon') return [];
  return sources.filter((source) => source.enabled);
}

/** Tracks which songs currently have a lossless lookup/upgrade in flight (matching mobile's NerdStats.racingLossless). */
export const racingLossless = create<{ videoIds: Set<string> }>((set) => ({
  videoIds: new Set<string>(),
}));
const losslessRaces = new Map<string, Set<symbol>>();

/** Each lookup/handoff owns its indicator until it finishes or is cancelled. */
export function beginLosslessRace(videoId: string): () => void {
  const races = losslessRaces.get(videoId) ?? new Set<symbol>();
  const lease = Symbol();
  races.add(lease);
  losslessRaces.set(videoId, races);
  onLosslessRaceStart(videoId);
  return () => {
    if (losslessRaces.get(videoId) !== races) return;
    races.delete(lease);
    if (!races.size) {
      losslessRaces.delete(videoId);
      onLosslessRaceEnd(videoId);
    }
  };
}

export function onLosslessRaceStart(videoId: string): void {
  racingLossless.setState((state) => ({
    videoIds: new Set(state.videoIds).add(videoId),
  }));
}

export function onLosslessRaceEnd(videoId: string): void {
  if (losslessRaces.get(videoId)?.size) return;
  racingLossless.setState((state) => {
    if (!state.videoIds.has(videoId)) return state;
    const next = new Set(state.videoIds);
    next.delete(videoId);
    return { videoIds: next };
  });
}

export function isUpgradeRequested(videoId: string): boolean {
  return requestedUpgrades.has(videoId);
}

export function isOriginalBypassed(videoId: string): boolean {
  return bypassedOriginals.has(videoId);
}
export function setOriginalBypassed(videoId: string, bypassed: boolean): void {
  requestedUpgrades.delete(videoId);
  losslessRaces.delete(videoId);
  onLosslessRaceEnd(videoId);
  if (bypassed) {
    bypassedOriginals.add(videoId);
    playbackStreams.delete(videoId);
  } else {
    bypassedOriginals.delete(videoId);
  }
}
/** An explicit menu request can retry a source even when automatic matching is off. */
export function requestQualityUpgrade(videoId: string): void {
  setOriginalBypassed(videoId, false);
  // Keep the current stream as a fallback if the preferred sources cannot match it.
  clearSourceCaches();
  requestedUpgrades.add(videoId);
  onLosslessRaceStart(videoId);
}
export function rememberPlaybackStream(videoId: string, stream: ExternalStream) {
  playbackStreams.delete(videoId);
  playbackStreams.set(videoId, stream);
  while (playbackStreams.size > 32) playbackStreams.delete(playbackStreams.keys().next().value!);
}
export const sourceTracks = new Map<string, SourceTrack>();
const MAX_SOURCE_TRACKS = 256;
function trackOf(
  source: Source,
  row: Record<string, unknown>,
  module?: SpineModule,
): SourceTrack | null {
  if (row.id === undefined || !row.title) return null;
  const nativeId = String(row.id);
  const videoId = `bcsrc:${source.id}:${module?.id ? `${encodeURIComponent(module.id)}:` : ''}${encodeURIComponent(nativeId)}`;
  const artist = String(row.artist || '');
  const album = String(row.album || '');
  const audioModes = Array.isArray(row.audioModes)
    ? row.audioModes.map((mode) => String(mode)).join(' ')
    : '';
  const rowQualityHint = `${row.audioQuality ?? ''} ${row.format ?? ''}`;
  const atmos =
    row.atmos === true ||
    ATMOS_HINT.test(`${rowQualityHint} ${row.audioMode ?? ''} ${audioModes}`);
  const hiRes = !atmos && HI_RES_HINT.test(rowQualityHint);
  const durationSec = positive(row.duration);
  const track: SourceTrack = {
    videoId,
    title: String(row.title),
    artists: artist ? [{ name: artist, id: null }] : [],
    album: album ? { name: album, id: null } : null,
    durationSec: durationSec !== null ? Math.floor(durationSec) : null,
    explicit: row.explicit === true,
    thumbnail: String(row.artworkURL || row.albumArtworkURL || row.albumCover || '') || null,
    index: typeof row.trackNumber === 'number' ? row.trackNumber : null,
    plays: null,
    sourceId: source.id,
    nativeId,
    moduleId: module?.id,
    sourceName: module ? `${source.name} · ${module.name}` : source.name,
    format: String(row.format || ''),
    quality: String(row.audioQuality || row.quality || ''),
    streamURL: typeof row.streamURL === 'string' ? row.streamURL : undefined,
    allowDownloads: downloadsAllowed(source),
    ...(atmos ? { atmos: true } : {}),
    ...(hiRes ? { hiRes: true } : {}),
  };
  sourceTracks.delete(videoId);
  sourceTracks.set(videoId, track);
  while (sourceTracks.size > MAX_SOURCE_TRACKS) {
    sourceTracks.delete(sourceTracks.keys().next().value!);
  }
  return track;
}

const answers = new Map<string, { at: number; value: Promise<SourceTrack[]> }>();
const streams = new Map<string, { at: number; value: Promise<ExternalStream> }>();
const rejectedStreams = new Map<string, number>();
export function rejectPlaybackStream(stream: ExternalStream) {
  rejectedStreams.set(stream.url, Date.now() + 60_000);
  while (rejectedStreams.size > 128) rejectedStreams.delete(rejectedStreams.keys().next().value!);
}
export function pruneSourceCaches(now = Date.now()): void {
  for (const [key, entry] of answers) {
    if (now - entry.at >= 60_000) answers.delete(key);
  }
  for (const [key, entry] of streams) {
    if (now - entry.at >= 20_000) streams.delete(key);
  }
  for (const [url, expiresAt] of rejectedStreams) {
    if (expiresAt <= now) rejectedStreams.delete(url);
  }
  while (sourceTracks.size > 64) {
    sourceTracks.delete(sourceTracks.keys().next().value!);
  }
}
export function clearSourceCaches() {
  answers.clear();
  streams.clear();
  rejectedStreams.clear();
  quietUntil.clear();
  losslessRaces.clear();
  racingLossless.setState({ videoIds: new Set() });
}

export async function searchSource(
  source: Source,
  query: string,
  quality: Quality = useSources.getState().quality,
  options?: { title?: string; artist?: string; signal?: AbortSignal },
): Promise<SourceTrack[]> {
  if (!query.trim()) return [];
  const issue = sourceOutputIssue(source) ?? sourceVerificationIssue(source);
  if (issue) throw new Error(issue);
  const title = options?.title?.trim() ?? '';
  const artist = options?.artist?.trim() ?? '';
  const key = JSON.stringify([
    source.id,
    source.url,
    source.settings,
    query,
    quality,
    atmosAllowed(),
    title,
    artist,
  ]);
  const known = answers.get(key);
  if (known && Date.now() - known.at < 60_000) return known.value;
  const value = (async () => {
    if (source.kind === 'jiosaavn') {
      const { searchJioSaavn } = await import('./jiosaavn');
      return (await searchJioSaavn(query))
        .map((row) => trackOf(source, row))
        .filter((t): t is SourceTrack => !!t);
    }
    if (source.kind === 'modules') {
      const { searchModules } = await import('./modules');
      return (await searchModules(source, query, quality)).flatMap(({ module, rows }) =>
        rows.map((row) => trackOf(source, row, module)).filter((t): t is SourceTrack => !!t),
      );
    }
    const params: Record<string, string> = { ...sourceParams(source, quality), q: query };
    if (title) params.title = title;
    if (artist) params.artist = artist;
    const response = await addonJson<{ tracks?: Record<string, unknown>[]; error?: string }>(
      source,
      endpoint(source, 'search', params),
      options?.signal,
    );
    if (response.error && !response.tracks?.length) throw new Error(response.error);
    return (response.tracks ?? [])
      .map((row) => trackOf(source, row))
      .filter((t): t is SourceTrack => !!t);
  })();
  answers.set(key, { at: Date.now(), value });
  value.catch(() => {
    if (answers.get(key)?.value === value) answers.delete(key);
  });
  return value;
}

export interface SourceSearchResult {
  source: Source;
  tracks: SourceTrack[];
  error: string | null;
}
export async function searchSources(query: string): Promise<SourceSearchResult[]> {
  await initSources();
  return Promise.all(
    useSources
      .getState()
      .sources.filter((s) => s.enabled)
      .map(async (source) => {
        try {
          return { source, tracks: await searchSource(source, query), error: null };
        } catch (error) {
          return {
            source,
            tracks: [],
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
  );
}

function positive(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function parseStream(row: Record<string, unknown>, sourceName: string): ExternalStream {
  const encryption = row.encrypted ?? row.drm;
  if (
    encryption === true ||
    (typeof encryption === 'string' &&
      encryption.trim() &&
      !['false', 'none'].includes(encryption.toLowerCase()))
  )
    throw new Error('This stream is encrypted and cannot be played');
  const url = String(row.url || row.streamUrl || row.streamURL || '');
  if (!url) throw new Error(String(row.error || 'This source returned no stream URL'));
  const parsedUrl = new URL(url);
  if (!['http:', 'https:'].includes(parsedUrl.protocol))
    throw new Error('The source returned an unsupported stream address');
  const qualityText = [row.quality, row.streamQuality, row.audioQuality, row.format]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .join(' ');
  const rawCodec = [row.codec, row.fileCodec, row.format]
    .map((value) => (typeof value === 'string' ? value.trim().toLowerCase() : ''))
    .find((value) => value && !TRANSPORT_NAMES.has(value));
  const mimeType = typeof row.mimeType === 'string' ? row.mimeType : null;
  const mimeSubtype = mimeType?.split('/')[1]?.split(';')[0]?.trim().toLowerCase() || null;
  const lastSegment = parsedUrl.pathname.split('/').pop() ?? '';
  const dot = lastSegment.lastIndexOf('.');
  const urlExt = dot > 0 ? lastSegment.slice(dot + 1).toLowerCase() : '';
  const codec =
    rawCodec ||
    (mimeSubtype && AUDIO_CODECS.has(mimeSubtype) ? mimeSubtype : null) ||
    (AUDIO_CODECS.has(urlExt) ? urlExt : null);
  const audioModes = Array.isArray(row.audioModes)
    ? row.audioModes.map((mode) => String(mode)).join(' ')
    : '';
  const atmos =
    row.atmos === true ||
    ATMOS_HINT.test(`${codec ?? ''} ${qualityText} ${row.audioMode ?? ''} ${audioModes}`);
  if (atmos && !atmosAllowed())
    throw new Error('Dolby audio requires an E-AC-3 decoder and Dolby Atmos enabled in Settings');
  const container = String(row.container || row.containerFormat || '').toLowerCase() || null;
  const transport = String(row.manifest || row.mediaType || container || row.format || '')
    .trim()
    .toLowerCase();
  const manifest =
    /dash|mpd/.test(transport) || /\.mpd(?:\?|$)/i.test(url)
      ? 'dash'
      : /hls|m3u8|mpegurl/.test(transport) || /\.m3u8(?:\?|$)/i.test(url)
        ? 'hls'
        : null;
  const rate =
    positive(row.sampleRate) ??
    (() => {
      const match = /([\d.]+)\s*kHz/i.exec(qualityText);
      const n = match ? Number(match[1]) : NaN;
      return Number.isFinite(n) && n > 0 ? n * 1000 : null;
    })();
  const bitDepth =
    positive(row.bitDepth) ??
    (() => {
      const match = /(\d{1,2})\s*-?\s*bit/i.exec(qualityText);
      const n = match ? Number(match[1]) : NaN;
      return Number.isFinite(n) && n >= 8 && n <= 32 ? n : null;
    })();
  const bitrate =
    positive(row.bitrate) ??
    (() => {
      const match = /(\d{2,4})\s*kbps/i.exec(qualityText);
      const n = match ? Number(match[1]) : NaN;
      return Number.isFinite(n) && n > 0 ? n : null;
    })();
  return {
    url,
    loudnessDb:
      typeof row.loudnessDb === 'number' && Number.isFinite(row.loudnessDb) ? row.loudnessDb : null,
    headers: (row.headers && typeof row.headers === 'object' ? row.headers : {}) as Record<
      string,
      string
    >,
    codec,
    container,
    sampleRateHz: rate && rate < 1000 ? rate * 1000 : rate,
    bitDepth,
    bitrateKbps: bitrate && bitrate > 3000 ? bitrate / 1000 : bitrate,
    quality: String(row.quality || row.streamQuality || row.audioQuality || ''),
    sourceName,
    manifest,
    mimeType:
      mimeType ??
      (manifest === 'dash'
        ? 'application/dash+xml'
        : manifest === 'hls'
          ? 'application/x-mpegURL'
          : codec === 'flac'
            ? 'audio/flac'
            : null),
    ...(atmos ? { atmos: true } : {}),
  };
}

export async function resolveSourceTrack(
  track: SourceTrack,
  quality = currentQuality(),
  signal?: AbortSignal,
): Promise<ExternalStream> {
  await initSources();
  signal?.throwIfAborted();
  const source = useSources.getState().sources.find((s) => s.id === track.sourceId);
  if (!source?.enabled) throw new Error('This source has been disabled or removed');
  const issue = sourceOutputIssue(source) ?? sourceVerificationIssue(source);
  if (issue) throw new Error(issue);
  const key = JSON.stringify([track.videoId, source.settings, quality, atmosAllowed()]);
  const known = streams.get(key);
  if (known && Date.now() - known.at < 20_000) return known.value;
  const value = (async () => {
    if (source.kind === 'jiosaavn') {
      const { streamJioSaavn } = await import('./jiosaavn');
      return parseStream(await streamJioSaavn(track.nativeId), track.sourceName);
    }
    if (source.kind === 'modules') {
      const { moduleStream } = await import('./modules');
      const row = await moduleStream(source, track, quality);
      return parseStream(
        { ...((row.track || {}) as object), url: row.streamUrl },
        track.sourceName,
      );
    }
    const resources = source.manifest?.resources;
    const inlineOnly =
      !track.nativeId ||
      (!!resources?.length && !resources.some((r) => r.toLowerCase() === 'stream'));
    if (inlineOnly && track.streamURL) {
      return parseStream(
        { url: track.streamURL, format: track.format, audioQuality: track.quality },
        track.sourceName,
      );
    }
    try {
      const answer = await addonJson<Record<string, unknown>>(
        source,
        endpoint(
          source,
          `stream/${encodeURIComponent(track.nativeId)}`,
          sourceParams(source, quality),
        ),
        signal,
      );
      if (String(answer.url || answer.streamUrl || answer.streamURL || '') || !track.streamURL) {
        return parseStream(answer, track.sourceName);
      }
    } catch (error) {
      if (
        !track.streamURL ||
        (error instanceof Error && error.name === 'AbortError') ||
        (error && typeof error === 'object' && 'addonVerificationRequired' in error)
      ) {
        throw error;
      }
    }
    return parseStream(
      { url: track.streamURL, format: track.format, audioQuality: track.quality },
      track.sourceName,
    );
  })().then((stream) => ({ ...stream, sourceId: source.id }));
  streams.set(key, { at: Date.now(), value });
  value.catch(() => {
    if (streams.get(key)?.value === value) streams.delete(key);
  });
  return value;
}

export async function resolvePlaybackAudio(
  track: Track,
  { fastStart = false, signal }: { fastStart?: boolean; signal?: AbortSignal } = {},
): Promise<ExternalStream | null> {
  signal?.throwIfAborted();
  // A YouTube song can start without waiting for add-on searches. Files already
  // on this device are equally quick; source-only tracks still need their owner.
  if (fastStart && !/^(bcsrc:|bclocal:)/.test(track.videoId)) {
    if (isOriginalBypassed(track.videoId)) return null;
    const { resolveStoredAudio } = await import('./deviceLibrary');
    return resolveStoredAudio(track.videoId);
  }
  // Explicit quality actions must reach the sources even when an older file is cached.
  if (isUpgradeRequested(track.videoId) || isOriginalBypassed(track.videoId))
    return resolveExternal(track, { signal });
  const { resolveStoredAudio } = await import('./deviceLibrary');
  return (await resolveStoredAudio(track.videoId)) ?? (await resolveExternal(track, { signal }));
}

/** Conservative upstream bitrate floors: unknown size/format is never evidence of a short file. */
export function streamTooShort(
  bytes: number | null,
  stream: ExternalStream,
  expectedSec: number | null,
): boolean {
  if (!bytes || bytes <= 0 || !expectedSec || stream.manifest) return false;
  const lossless = /flac|alac|pcm|wav|aiff/i.test(`${stream.codec} ${stream.container}`);
  const floorKbps = lossless ? 200 : Math.min(stream.bitrateKbps || 64, 64);
  return (bytes * 8) / (floorKbps * 1000) < expectedSec - DURATION_LIMIT_SEC;
}
async function probeStreamBytes(stream: ExternalStream): Promise<number | null> {
  if (stream.manifest) return null;
  try {
    return await invoke<number | null>('desktop_stream_size', {
      url: stream.url,
      headers: stream.headers,
    });
  } catch {
    return null;
  }
}

function isAtmosStream(stream: ExternalStream): boolean {
  return Boolean(stream.atmos) || ATMOS_HINT.test(`${stream.codec ?? ''} ${stream.quality}`);
}
function isKnownLossyStream(stream: ExternalStream): boolean {
  if (/^(?:mp3|aac|he-?aac|ogg|opus|vorbis)$/i.test(stream.codec ?? '')) return true;
  const containerOrCodec = stream.codec ?? stream.container ?? '';
  return (
    /^(?:m4a|mp4|webm)$/i.test(containerOrCodec) &&
    !/lossless|hi[-_ ]?res|flac|alac|24[-_ ]?bit/i.test(stream.quality)
  );
}
function isLosslessStream(stream: ExternalStream): boolean {
  if (
    /flac|alac|pcm|wav|aiff/i.test(
      `${stream.codec ?? ''} ${stream.container ?? ''} ${stream.mimeType ?? ''}`,
    )
  )
    return true;
  if (/\.(?:flac|alac|wav|aiff)(?:[?#]|$)/i.test(stream.url)) return true;
  return (
    !isKnownLossyStream(stream) &&
    /lossless|hi[-_ ]?res|flac|alac|hifi|24[-_ ]?bit/i.test(stream.quality)
  );
}
function statesNothingLossy(stream: ExternalStream): boolean {
  return !isKnownLossyStream(stream) && stream.bitrateKbps === null;
}
function orderMatches<T extends MatchCandidate & { original: SourceTrack }>(
  matches: T[],
  target: { title: string; durationSec?: number | null },
  wantsLossless: boolean,
): T[] {
  const tierRank = (track: SourceTrack) => {
    if (atmosAllowed() && track.atmos) return 3;
    if (!wantsLossless) return 0;
    if (track.hiRes) return 2;
    if (/flac|alac|lossless|hifi/i.test(`${track.quality} ${track.format}`)) return 1;
    return 0;
  };
  const sortByTier = (items: T[]) => [...items].sort((a, b) => tierRank(b.original) - tierRank(a.original));
  if (target.durationSec == null) return sortByTier(matches);
  const close = matches.filter((m) => withinSeconds(m, target, 3));
  if (!close.length) return sortByTier(matches);
  const wider = matches.filter((m) => !withinSeconds(m, target, 3));
  return [...sortByTier(close), ...sortByTier(wider)];
}

export async function resolveExternal(
  track: Track,
  options: {
    forDownload?: boolean;
    quality?: Quality;
    signal?: AbortSignal;
    above?: {
      mode?: string;
      sourceId?: string | null;
      codec?: string | null;
      bitrateKbps?: number | null;
    };
  } = {},
): Promise<ExternalStream | null> {
  await initSources();
  options.signal?.throwIfAborted();
  const chosen =
    sourceTracks.get(track.videoId) || ('sourceId' in track ? (track as SourceTrack) : null);
  if (chosen) {
    const owner = useSources.getState().sources.find((s) => s.id === chosen.sourceId);
    if (options.forDownload && (!chosen.allowDownloads || (owner && !downloadsAllowed(owner))))
      throw new Error('This source does not allow downloads');
    return resolveSourceTrack(chosen, options.quality ?? currentQuality(), options.signal);
  }
  const requestedUpgrade = !options.forDownload && requestedUpgrades.delete(track.videoId);
  const previous = requestedUpgrade ? playbackStreams.get(track.videoId) : undefined;
  const upgradeSources = requestedUpgrade
    ? qualityUpgradeSources(useSources.getState().sources, previous ?? { mode: 'direct' })
    : options.above
      ? qualityUpgradeSources(useSources.getState().sources, options.above)
      : useSources.getState().sources.filter((source) => source.enabled);
  if (!requestedUpgrade && !useSources.getState().preferSources) return null;
  if (!options.forDownload && bypassedOriginals.has(track.videoId)) return null;
  const quality = requestedUpgrade ? 'LOSSLESS' : (options.quality ?? currentQuality());
  if (['LOW', 'MEDIUM'].includes(quality)) return null;
  const isLosslessSearch = quality === 'LOSSLESS' && !options.forDownload;
  const endRace = isLosslessSearch ? beginLosslessRace(track.videoId) : undefined;
  try {
    const target = {
      title: track.title,
      artist: track.artists.map((a) => a.name).join(', '),
      durationSec: track.durationSec,
      album: track.album?.name,
      isExplicit: track.explicit,
    };
    const playing = previous ?? options.above;
    let settleFor: ExternalStream | null = null;
    for (const source of upgradeSources) {
      if (sourceOutputIssue(source) || sourceVerificationIssue(source)) continue;
      if (options.forDownload && !downloadsAllowed(source)) continue;
      // JioSaavn is a lossy fallback even with Lossless selected. Never use it
      // to replace an existing lossless stream or a higher-ranked source.
      if (
        source.kind === 'jiosaavn' &&
        playing &&
        (/flac|alac|pcm|wav|aiff|atmos|dolby|eac-?3|ec-?3/i.test(playing.codec ?? '') ||
          !playing.bitrateKbps ||
          320 - playing.bitrateKbps < 128)
      )
        continue;
      try {
        for (const query of queries(target)) {
          options.signal?.throwIfAborted();
          const candidates = await searchSource(source, query, quality, {
            title: target.title,
            artist: target.artist,
            signal: options.signal,
          });
          options.signal?.throwIfAborted();
          if (!options.forDownload && bypassedOriginals.has(track.videoId)) return null;
          const matches = orderMatches(
            ranked(
              candidates
                .map((t) => ({
                  ...t,
                  artist: t.artists.map((a) => a.name).join(', '),
                  album: t.album?.name ?? null,
                  original: t,
                }))
                .filter(
                  (candidate) =>
                    (!target.artist.trim() || sharesArtist(target.artist, candidate.artist)) &&
                    (!target.durationSec ||
                      candidate.durationSec == null ||
                      withinSeconds(candidate, target, DURATION_LIMIT_SEC)),
                ),
              target,
            ),
            target,
            quality === 'LOSSLESS',
          );
          for (const match of matches) {
            options.signal?.throwIfAborted();
            const original = match.original;
            if (options.forDownload && !original.allowDownloads) continue;
            let stream: ExternalStream;
            try {
              stream = await resolveSourceTrack(original, quality, options.signal);
              if ((rejectedStreams.get(stream.url) ?? 0) > Date.now()) continue;
              if (
                streamTooShort(
                  await probeStreamBytes(stream),
                  stream,
                  target.durationSec ?? original.durationSec,
                )
              )
                continue;
            } catch {
              options.signal?.throwIfAborted();
              if (sourceVerificationIssue(source)) break;
              continue;
            }
            // Lower/unknown renditions remain playable when selected directly,
            // but cannot establish an improvement over YouTube automatically.
            if (source.kind === 'jiosaavn' && stream.bitrateKbps !== 320) continue;
            options.signal?.throwIfAborted();
            if (!options.forDownload && bypassedOriginals.has(track.videoId)) return null;
            const expectedDurationSec = target.durationSec ?? original.durationSec;
            if (quality !== 'LOSSLESS') {
              return { ...stream, expectedDurationSec };
            }
            if (source.kind === 'jiosaavn') {
              return { ...stream, expectedDurationSec };
            }
            if (
              isLosslessStream(stream) ||
              (atmosAllowed() && isAtmosStream(stream)) ||
              statesNothingLossy(stream)
            ) {
              return { ...stream, expectedDurationSec };
            }
            if (
              stream.bitrateKbps !== null &&
              (!playing ||
                (!/flac|alac|pcm|wav|aiff|atmos|dolby|eac-?3|ec-?3/i.test(playing.codec ?? '') &&
                  playing.bitrateKbps != null &&
                  stream.bitrateKbps - playing.bitrateKbps >= 96)) &&
              (playing || stream.bitrateKbps > 256)
            ) {
              if (!settleFor || stream.bitrateKbps > (settleFor.bitrateKbps ?? 0)) {
                settleFor = { ...stream, expectedDurationSec };
              }
            }
          }
        }
      } catch {
        options.signal?.throwIfAborted();
        /* The source failed; the next source and YouTube remain usable. */
      }
    }
    return settleFor ?? previous ?? null;
  } finally {
    endRace?.();
  }
}
