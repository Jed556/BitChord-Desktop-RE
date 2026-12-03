import { createStore as create } from 'zustand/vanilla';
import { autoMixVisualFeed } from '@/playback/automix/visualFeed';
import { desktop, invoke, readStore, writeStore } from './api';

export type StreamingQuality = 'LOSSLESS' | 'HIGH' | 'MEDIUM' | 'LOW';
export type WindowBackdrop = 'OFF' | 'MICA' | 'ACRYLIC';
export const updateIntervals = {
  launch: 0,
  tenMinutes: 600_000,
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 604_800_000,
} as const;
export interface DesktopPreferences {
  autoCheckUpdates: boolean;
  includeBetaUpdates: boolean;
  updateFrequency: keyof typeof updateIntervals;
  outputDeviceId: string;
  outputDeviceName: string;
  wifiQuality: StreamingQuality;
  cellularQuality: StreamingQuality;
  dolbyAtmos: boolean;
  youtubePremiumAudio: boolean;
  downloadQuality: 'STANDARD' | 'HIGH' | 'LOSSLESS';
  wifiOnlyDownloads: boolean;
  exportDownloads: boolean;
  preferMusicOnly: boolean;
  hideRecents: boolean;
  hideHomeVideos: boolean;
  hideTopPicks: boolean;
  hideHomeMoods: boolean;
  squareVideoThumbnails: boolean;
  loudnessNormalization: boolean;
  loudnessOffOnSpeaker: boolean;
  skipSilence: boolean;
  spatialAudio: boolean;
  equalizerEnabled: boolean;
  equalizerMode: 'dynamic' | 'manual';
  equalizerBands: number[];
  equalizerPreset: string;
  equalizerBalance: number;
  eqTilt: number;
  eqContour: number;
  eqWidth: number;
  windowBackdrop: WindowBackdrop;
  windowTransparency: number;
  windowBackdropAppBackground: boolean;
  reduceAnimation: boolean;
  reduceDynamicBlur: boolean;
  liquidGlass: boolean;
  fullBleedArtwork: boolean;
  legacyMeshGradient: boolean;
  playerTheme: 'default' | 'simple' | 'legacy';
  disableBlendEffects: boolean;
  glassPerformance: boolean;
  fullBleedDetailArtwork: boolean;
  animatedCoverArt: boolean;
  automixArtTransition: boolean;
  automixMiniArtTransition: boolean;
  canvasOverCellular: boolean;
  prioritizeSpotifyCanvas: boolean;
  canvasWithAnimatedCover: boolean;
  spotifyCanvasBackground: boolean;
  signatureApiEnabled: boolean;
  signatureApiUrl: string;
  syncedLyrics: boolean;
  lyricsBlur: boolean;
  lyricsOffsetMs: number;
  translationLanguage: string;
  filterNonMusicAudio: boolean;
  showCacheFolder: boolean;
  audioCacheLimitMb: number;
  replayGenres: boolean;
  dontRepeatSuggestions: boolean;
  trayIconEnabled: boolean;
  minimizeToTray: boolean;
  stopMusicOnClose: boolean;
  hideVolumeBar: boolean;
  showQueueHistory: boolean;
  hideSongStatus: boolean;
  language: string;
  smartVersionAlignment: boolean;
}
export const DEFAULT_PREFERENCES: DesktopPreferences = {
  autoCheckUpdates: true,
  includeBetaUpdates: false,
  updateFrequency: 'launch',
  outputDeviceId: 'default',
  outputDeviceName: '',
  wifiQuality: 'LOSSLESS',
  cellularQuality: 'LOSSLESS',
  dolbyAtmos: false,
  youtubePremiumAudio: false,
  downloadQuality: 'LOSSLESS',
  wifiOnlyDownloads: true,
  exportDownloads: false,
  preferMusicOnly: false,
  hideRecents: false,
  hideHomeVideos: false,
  hideTopPicks: false,
  hideHomeMoods: false,
  squareVideoThumbnails: false,
  loudnessNormalization: true,
  loudnessOffOnSpeaker: true,
  skipSilence: false,
  spatialAudio: false,
  equalizerEnabled: false,
  equalizerMode: 'dynamic',
  equalizerBands: [0, 0, 0, 0, 0, 0, 0],
  equalizerPreset: 'Flat',
  equalizerBalance: 0,
  eqTilt: 0,
  eqContour: 0,
  eqWidth: 1,
  windowBackdrop: 'OFF',
  windowTransparency: 0,
  windowBackdropAppBackground: true,
  reduceAnimation: false,
  reduceDynamicBlur: false,
  liquidGlass: false,
  fullBleedArtwork: false,
  legacyMeshGradient: false,
  playerTheme: 'default',
  disableBlendEffects: false,
  glassPerformance: false,
  fullBleedDetailArtwork: false,
  animatedCoverArt: true,
  automixArtTransition: true,
  automixMiniArtTransition: true,
  canvasOverCellular: false,
  prioritizeSpotifyCanvas: false,
  canvasWithAnimatedCover: false,
  spotifyCanvasBackground: true,
  signatureApiEnabled: false,
  signatureApiUrl: '',
  syncedLyrics: true,
  lyricsBlur: true,
  lyricsOffsetMs: 0,
  translationLanguage: '',
  filterNonMusicAudio: true,
  showCacheFolder: true,
  audioCacheLimitMb: 512,
  replayGenres: true,
  dontRepeatSuggestions: false,
  trayIconEnabled: true,
  minimizeToTray: false,
  stopMusicOnClose: false,
  hideVolumeBar: false,
  showQueueHistory: false,
  hideSongStatus: false,
  language: 'system',
  smartVersionAlignment: true,
};
const KEY = 'bitchord:desktop-preferences';
function cachePreferences(values: DesktopPreferences) {
  // The native file owns URLs which may contain credentials; keep them out of
  // the renderer's unencrypted local-storage cache.
  localStorage.setItem(KEY, JSON.stringify(desktop ? { ...values, signatureApiUrl: '' } : values));
}
export function validatePreferences(value: unknown): DesktopPreferences {
  const result = {
    ...DEFAULT_PREFERENCES,
    equalizerBands: [...DEFAULT_PREFERENCES.equalizerBands],
  };
  if (!value || typeof value !== 'object') return result;
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(result) as (keyof DesktopPreferences)[]) {
    const fallback = result[key];
    const item = v[key];
    if (typeof fallback === 'boolean' && typeof item === 'boolean')
      Object.assign(result, { [key]: item });
    if (typeof fallback === 'string' && typeof item === 'string' && item.length < 4096)
      Object.assign(result, { [key]: item });
  }
  if (!Object.hasOwn(updateIntervals, result.updateFrequency)) result.updateFrequency = 'launch';
  for (const key of ['wifiQuality', 'cellularQuality'] as const)
    if (!['LOSSLESS', 'HIGH', 'MEDIUM', 'LOW'].includes(result[key])) result[key] = 'LOSSLESS';
  if (!['STANDARD', 'HIGH', 'LOSSLESS'].includes(result.downloadQuality))
    result.downloadQuality = 'LOSSLESS';
  if (!['dynamic', 'manual'].includes(result.equalizerMode)) result.equalizerMode = 'dynamic';
  if (!['OFF', 'MICA', 'ACRYLIC'].includes(result.windowBackdrop)) result.windowBackdrop = 'OFF';
  if (!['default', 'simple', 'legacy'].includes(String(v.playerTheme)))
    result.playerTheme = v.legacyMeshGradient === true ? 'legacy' : 'default';
  result.legacyMeshGradient = result.playerTheme === 'legacy';
  const number = (key: string, fallback: number, min: number, max: number) =>
    typeof v[key] === 'number' && Number.isFinite(v[key])
      ? Math.min(max, Math.max(min, v[key]))
      : fallback;
  const cache = number('audioCacheLimitMb', 512, -Infinity, Infinity);
  result.windowTransparency = Math.round(number('windowTransparency', 0, 0, 100));
  result.audioCacheLimitMb =
    cache === 0 ? 0 : Math.min(10240, Math.max(512, Math.round(cache / 512) * 512)); // 0 is unlimited.
  result.lyricsOffsetMs = Math.round(number('lyricsOffsetMs', 0, -5000, 5000));
  result.eqTilt = number('eqTilt', 0, -12, 12);
  result.eqContour = number('eqContour', 0, -12, 12);
  result.eqWidth = number('eqWidth', 1, 0.25, 2);
  result.equalizerBalance = number('equalizerBalance', 0, -1, 1);
  if (Array.isArray(v.equalizerBands) && v.equalizerBands.length === 7)
    result.equalizerBands = v.equalizerBands.map((n) =>
      typeof n === 'number' && Number.isFinite(n) ? Math.min(12, Math.max(-12, n)) : 0,
    );
  return result;
}
function load() {
  try {
    return validatePreferences(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return validatePreferences(null);
  }
}
let saving = Promise.resolve();
export const useDesktopPreferences = create<{
  values: DesktopPreferences;
  error: string | null;
  set: (change: Partial<DesktopPreferences>) => Promise<void>;
}>((set, get) => ({
  values: load(),
  error: null,
  async set(change) {
    if ('legacyMeshGradient' in change && !('playerTheme' in change))
      change = { ...change, playerTheme: change.legacyMeshGradient ? 'legacy' : 'default' };
    const values = validatePreferences({ ...get().values, ...change });
    if ('automixArtTransition' in change) {
      autoMixVisualFeed.notePreferenceToggle('main', values.automixArtTransition);
    }
    if ('automixMiniArtTransition' in change) {
      autoMixVisualFeed.notePreferenceToggle('mini', values.automixMiniArtTransition);
    }
    cachePreferences(values);
    set({ values, error: null });
    if (!desktop) return;
    const task = saving.catch(() => {}).then(() => writeStore('preferences', values));
    saving = task;
    try {
      await task;
    } catch (error) {
      set({ error: String(error) });
      throw error;
    }
  },
}));
export function atmosAllowed() {
  return (
    preferences().dolbyAtmos &&
    typeof document !== 'undefined' &&
    !!document.createElement('audio').canPlayType('audio/mp4; codecs="ec-3"')
  );
}
export const preferences = () => useDesktopPreferences.getState().values;
export interface PlatformStatus {
  metered: boolean | null;
  connected?: boolean;
  outputName: string;
  outputKind: string;
  outputTransport?: string;
  sampleRateHz?: number;
}
export const usePlatformStatus = create<{ status: PlatformStatus }>(() => ({
  status: {
    metered: null,
    connected: navigator.onLine,
    outputName: 'System default output',
    outputKind: 'unknown',
  },
}));
export function isMeteredConnection(): boolean | null {
  return usePlatformStatus.getState().status.metered;
}
export function currentQuality(): StreamingQuality {
  return isMeteredConnection() ? preferences().cellularQuality : preferences().wifiQuality;
}
export const qualityMaxKbps = (quality: StreamingQuality) =>
  ({ LOSSLESS: Infinity, HIGH: Infinity, MEDIUM: 128, LOW: 64 })[quality];
/** Native settings are authoritative; local storage is the fast renderer cache. */
export async function initDesktopPreferences() {
  if (!desktop) return;
  const saved = await readStore<Partial<DesktopPreferences>>('preferences');
  const values = validatePreferences(saved ?? useDesktopPreferences.getState().values);
  if (!saved) await writeStore('preferences', values);
  cachePreferences(values);
  useDesktopPreferences.setState({ values, error: null });
}
export function initializeDesktopPreferences() {
  if (!desktop) return () => {};
  let nativeHidden = false;
  const isHidden = () =>
    (typeof document !== 'undefined' && document.hidden) || nativeHidden;
  const refresh = () => {
    if (isHidden()) return;
    void invoke<PlatformStatus>('desktop_system_status')
      .then((status) =>
        usePlatformStatus.setState({ status: { ...status, connected: navigator.onLine } }),
      )
      .catch(() => {});
  };
  const onNativeVisibility = (event: Event) => {
    const detail = (event as CustomEvent<{ hidden?: boolean }>).detail;
    if (typeof detail?.hidden === 'boolean') {
      nativeHidden = detail.hidden;
      if (!nativeHidden) refresh();
    }
  };
  refresh();
  const timer = setInterval(refresh, 60_000);
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('bitchord:window-visibility', onNativeVisibility);
  return () => {
    clearInterval(timer);
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('bitchord:window-visibility', onNativeVisibility);
  };
}
