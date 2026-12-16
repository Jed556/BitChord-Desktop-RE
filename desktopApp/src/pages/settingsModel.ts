import { PERFORMANCE_CHOICES, type useAnalysisSettings } from '@/playback/automix/performance';
import { AUTOMIX_BARS } from '@/playback/automix/choices';
import { BEAT_MODELS, MIXING_STYLES, type useAutomixSettings } from '@/playback/automix/settings';
import { LANGUAGES } from '@/desktop/i18n';
import type { DesktopPreferences } from '@/desktop/preferences';
import type { usePlayer } from '@/state/player';
import type { useTheme } from '@/state/theme';

export interface StorageUsage {
  cacheBytes: number;
  imageBytes: number;
  downloadBytes: number;
  cachedSongs: number;
  downloadedSongs: number;
  localSongs: number;
}
export type ConfirmAction = 'clear-songs' | 'clear-images' | 'import' | null;
export type SettingControl =
  | {
      kind: 'toggle';
      label: string;
      detail?: string;
      checked: boolean;
      disabled?: boolean;
      onChange: (value: boolean) => void;
    }
  | {
      kind: 'select';
      label: string;
      value: string | number;
      options: readonly { value: string | number; label: string }[];
      presentation?: 'page' | 'segmented';
      onChange: (value: string | number, origin?: HTMLElement) => void;
    }
  | {
      kind: 'slider';
      label: string;
      value: number;
      min: number;
      max: number;
      step: number;
      display: string;
      disabled: boolean;
      onChange: (value: number) => void;
    }
  | {
      kind: 'field';
      label: string;
      value: string;
      placeholder?: string;
      onChange: (value: string) => void;
    };
export interface SettingRow {
  id: string;
  title: string;
  detail?: string;
  keywords?: string;
  control?: SettingControl;
  to?: string;
  action?: () => void;
  show?: boolean;
  searchOnly?: boolean;
  subrow?: boolean;
}
export interface SettingSection {
  id: string;
  title: string;
  rows: SettingRow[];
}
export interface SettingsContext {
  p: DesktopPreferences;
  platform: { metered: boolean | null; outputName: string };
  player: ReturnType<typeof usePlayer.getState>;
  theme: ReturnType<typeof useTheme.getState>;
  analysis: ReturnType<typeof useAnalysisSettings.getState>;
  automix: ReturnType<typeof useAutomixSettings.getState>;
  folders: string[];
  usage: StorageUsage | null;
  startup?: {
    enabled: boolean | null;
    saving: boolean;
    change: (enabled: boolean) => void;
  };
  updates?: {
    status: string;
    checking: boolean;
    check: () => void;
    read: () => void;
  };
  supportsAtmos: boolean;
  t: (key: string, fallback?: string) => string;
  u: (title: string) => string;
  set: (value: Partial<DesktopPreferences>) => Promise<void>;
  change: (value: Partial<DesktopPreferences>) => void;
  run: (work: () => Promise<unknown>, success?: string) => void;
  osSettings: (page: string) => void;
  openAudioOutput?: () => void;
  setLyrics: (value: boolean) => void;
  setConfirm: (value: ConfirmAction) => void;
  setMessage: (value: string) => void;
  scanLocal: (choose?: 'folder' | 'files') => Promise<void>;
  storageAction: (action: string) => Promise<void>;
  invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
}

const humanBytes = (n: number) =>
  n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : `${(n / 1048576).toFixed(1)} MB`;
export function settingsSections(context: SettingsContext): SettingSection[] {
  const {
    p,
    platform,
    player,
    theme,
    analysis,
    automix,
    folders,
    usage,
    startup,
    supportsAtmos,
    t,
    u,
    set,
    change,
    run,
    osSettings,
    openAudioOutput,
    setLyrics,
    setConfirm,
    setMessage,
    scanLocal,
    storageAction,
    invoke,
  } = context;
  const metered = platform.metered;
  const startupTitle = 'Start on startup';
  const startupDetail = 'Open BitChord automatically when you sign in to your computer.';
  const bool = <K extends keyof DesktopPreferences>(
    key: K,
    label: string,
    detail?: string,
    disabled = false,
  ): SettingControl => ({
    kind: 'toggle',
    label,
    detail,
    checked: !!p[key],
    disabled,
    onChange: (value) => {
      if (!disabled) change({ [key]: value });
    },
  });
  const toggle = (
    id: string,
    key: keyof DesktopPreferences,
    detail?: string,
    show = true,
  ): SettingRow => ({ id, title: t(id), detail, show, control: bool(key, t(id), detail) });
  const choice = <T extends string | number>(
    label: string,
    value: T,
    options: readonly { value: T; label: string }[],
    onChange: (value: T, origin?: HTMLElement) => void,
  ): SettingControl => ({
    kind: 'select',
    label,
    value,
    options,
    onChange: (value, origin) => onChange(value as T, origin),
  });
  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (value: number) => void,
    display = String(value),
    disabled = false,
  ): SettingControl => ({
    kind: 'slider',
    label,
    value,
    min,
    max,
    step,
    onChange,
    display,
    disabled,
  });
  const field = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    placeholder?: string,
  ): SettingControl => ({ kind: 'field', label, value, onChange, placeholder });
  const qualityChoices = [
    { value: 'LOSSLESS', label: 'Lossless' },
    { value: 'HIGH', label: 'High' },
    { value: 'MEDIUM', label: 'Medium · 128 kbps' },
    { value: 'LOW', label: 'Low · 64 kbps' },
  ] as const;
  const liquidActive = p.liquidGlass && !p.reduceDynamicBlur && !p.glassPerformance;
  const glassStyle = p.reduceDynamicBlur
    ? 'solid'
    : p.liquidGlass && !p.glassPerformance
      ? 'liquid'
      : p.glassPerformance
        ? 'light'
        : 'frosted';
  const glassDetails = {
    liquid: 'Refractive glass with translucent tint and light-catching edges.',
    frosted: 'Standard frosted blur in navigation, players, menus and dialogs.',
    light: 'Lighter frosted blur without refraction for lower GPU usage.',
    solid: 'Solid opaque surfaces with no dynamic blur or refraction.',
  } as const;
  const spotifyCanvasMode = !p.spotifyCanvasBackground
    ? 'off'
    : p.canvasWithAnimatedCover
      ? 'both'
      : p.prioritizeSpotifyCanvas
        ? 'prefer'
        : 'fallback';
  const spotifyCanvasDetails = {
    off: 'Keep the blurred artwork background behind the expanded player.',
    fallback: 'Show Spotify Canvas when no animated album cover is available.',
    prefer: 'Prefer Spotify Canvas in the full-screen background over animated album covers.',
    both: 'Show Spotify Canvas in the full-screen background and animated album art together.',
  } as const;
  const activeOutputName =
    p.outputDeviceId !== 'default' && p.outputDeviceName
      ? p.outputDeviceName
      : platform.outputName;
  // Keep desktop behavior while following the v1.9 category and choice-page hierarchy.
  const sections: SettingSection[] = [
    {
      id: 'accounts',
      title: '',
      rows: [
        {
          id: 'account_integrations',
          title: t('account_integrations'),
          detail: 'YouTube Music, Spotify, Discord, Last.fm, ListenBrainz',
          keywords: 'scrobbling timing primary artist youtube premium audio 256kbps opus',
          to: '/settings/accounts',
        },
        {
          id: 'discord_presence',
          title: 'Discord Rich Presence',
          detail: 'Profile, activity type, audio quality, animated artwork, buttons and preview',
          keywords: 'discord rpc rich presence status avatar username preview animated gif button',
          to: '/settings/discord',
          searchOnly: true,
        },
        {
          id: 'youtube_premium_audio',
          title: 'YouTube Premium audio',
          detail: 'Stream ~256 kbps Opus when signed in with YouTube Music',
          keywords: 'youtube music account premium 256kbps opus high quality channel switch',
          to: '/settings/accounts',
          searchOnly: true,
        },
        {
          id: 'scrobbling_settings',
          title: 'Scrobbling (Last.fm & ListenBrainz)',
          detail: 'Scrobble tracks, primary artist, now playing, sync likes and timing',
          keywords:
            'last.fm lastfm listenbrainz scrobble timing delay duration threshold love likes primary artist now playing',
          to: '/settings/accounts',
          searchOnly: true,
        },
        {
          id: 'spotify_account',
          title: 'Spotify',
          detail: 'Connect Spotify to load playlists and Spotify Canvas',
          keywords: 'spotify account playlists canvas sign in connect',
          to: '/settings/accounts',
          searchOnly: true,
        },
        {
          id: 'listen_together',
          title: t('listen_together'),
          keywords: 'jam party sync friends room',
          to: '/settings/listen-together',
        },
      ],
    },
    {
      id: 'audio_quality',
      title: t('audio_quality'),
      rows: [
        {
          id: 'source',
          title: t('source'),
          detail: t('sources_subtitle'),
          keywords: 'addons modules plugins providers jiosaavn lossless hifi',
          to: '/settings/sources',
        },
        {
          id: 'on_wifi',
          title: t('on_wifi'),
          detail: metered === false ? 'In use · unmetered connection' : undefined,
          control: choice(t('on_wifi'), p.wifiQuality, [...qualityChoices], (value) =>
            change({ wifiQuality: value }),
          ),
        },
        {
          id: 'on_mobile_data',
          title: 'Metered',
          detail:
            metered === true
              ? 'In use · metered connection'
              : 'Applies to connections marked as metered by the OS.',
          control: choice('Metered', p.cellularQuality, [...qualityChoices], (value) =>
            change({ cellularQuality: value }),
          ),
        },
        {
          id: 'dolby_atmos',
          title: t('dolby_atmos'),
          control: bool(
            'dolbyAtmos',
            t('dolby_atmos'),
            supportsAtmos
              ? 'Prefer E-AC-3 when a configured source offers it.'
              : 'The current system webview does not expose an E-AC-3 decoder.',
            !supportsAtmos,
          ),
        },
      ],
    },
    {
      id: 'downloads',
      title: t('downloads'),
      rows: [
        {
          id: 'download_quality',
          title: t('download_quality'),
          detail: 'Quality for files you keep, independent of streaming quality.',
          keywords: 'offline lossless',
          control: choice(
            t('download_quality'),
            p.downloadQuality,
            [
              { value: 'LOSSLESS', label: 'Lossless · original source file' },
              { value: 'HIGH', label: 'High · best compressed audio' },
              { value: 'STANDARD', label: 'Standard · 128 kbps' },
            ],
            (value) => change({ downloadQuality: value }),
          ),
        },
        toggle(
          'download_wifi_only',
          'wifiOnlyDownloads',
          'Use unmetered connections for saved downloads.',
        ),
        toggle(
          'export_compatible_downloads',
          'exportDownloads',
          'Also copy saved audio into your Music/BitChord folder.',
        ),
        {
          id: 'export-now',
          title: 'Export saved downloads now',
          action: () =>
            run(
              () => storageAction('export-downloads'),
              'Saved downloads exported to Music/BitChord.',
            ),
        },
      ],
    },
    {
      id: 'playback',
      title: t('playback'),
      rows: [
        {
          id: 'output_device',
          title: u('Output Device'),
          detail: activeOutputName,
          keywords: 'audio speaker headphones dac device sound',
          action: () => (openAudioOutput ? openAudioOutput() : osSettings('sound')),
        },
        toggle(
          'loudness_normalization',
          'loudnessNormalization',
          t('loudness_normalization_subtitle'),
        ),
        {
          id: 'loudness_off_on_speaker',
          title: 'Disable normalization on speakers',
          detail: 'Keep the original level on the system speakers.',
          show: p.loudnessNormalization,
          control: bool(
            'loudnessOffOnSpeaker',
            'Disable normalization on speakers',
            'Keep the original level on the system speakers.',
          ),
        },
        {
          id: 'crossfade',
          title: t('crossfade'),
          show: !player.automix,
          control: slider(
            t('crossfade'),
            player.crossfadeSec,
            0,
            12,
            1,
            player.setCrossfade,
            player.crossfadeSec ? `${player.crossfadeSec}s` : u('Off'),
          ),
        },
        {
          id: 'automix',
          title: 'AutoMix',
          control: {
            kind: 'toggle',
            label: 'AutoMix',
            detail: 'Choose transitions from tempo, vocals and song structure.',
            checked: player.automix,
            onChange: player.setAutomix,
          },
        },
        {
          id: 'automix_art_transition',
          title: t('automix_art_transition', 'Art transition'),
          detail: 'Smoothly blends cover art in the player and mini-player during AutoMix.',
          keywords: 'automix cover art mini player pill dissolve transition',
          show: player.automix,
          control: {
            kind: 'toggle',
            label: t('automix_art_transition', 'Art transition'),
            detail: 'Smoothly blends cover art in the player and mini-player during AutoMix.',
            checked: p.automixArtTransition || p.automixMiniArtTransition,
            onChange: (value) =>
              change({ automixArtTransition: value, automixMiniArtTransition: value }),
          },
        },
        {
          id: 'automix-style',
          title: 'Mixing style',
          detail:
            'Mobile adapts each transition. DJ loops repeat instrumental sections and ramp tempo.',
          show: player.automix,
          control: choice(
            'Mixing style',
            automix.mixingStyle,
            MIXING_STYLES,
            automix.setMixingStyle,
          ),
        },
        {
          id: 'automix-model',
          title: 'AI beat model',
          keywords: 'automix beat detection artificial intelligence',
          detail:
            'Runs on your device. Changing the model reanalyses songs as they play; the current transition finishes first. Vocal detection uses open-unmix with either model.',
          show: player.automix && BEAT_MODELS.length > 1,
          control: choice(
            'AI beat model',
            automix.beatModel,
            [...BEAT_MODELS],
            automix.setBeatModel,
          ),
        },
        {
          id: 'automix_performance',
          title: t('automix_performance'),
          show: player.automix,
          control: choice(
            t('automix_performance'),
            analysis.performanceMode,
            PERFORMANCE_CHOICES,
            analysis.setPerformanceMode,
          ),
        },
        {
          id: 'blend-length',
          title: 'Blend length',
          show: player.automix && automix.mixingStyle === 'loops',
          control: choice(
            'Blend length',
            player.automixBars,
            AUTOMIX_BARS.map((value) => ({ value, label: `Up to ${value} bars` })),
            player.setAutomixBars,
          ),
        },
        {
          id: 'autoplay',
          title: 'AutoPlay',
          control: {
            kind: 'toggle',
            label: 'AutoPlay',
            detail: 'Keep playing similar music when the queue ends.',
            checked: player.autoplay,
            onChange: player.setAutoplay,
          },
        },
        toggle(
          'skip_silence',
          'skipSilence',
          'Skip confirmed silent sections after the audio has been analyzed.',
        ),
        toggle('spatial_audio', 'spatialAudio', 'Stereo widening. Bypassed for Dolby Atmos audio.'),
        {
          id: 'equalizer',
          title: t('equalizer'),
          detail: 'Dynamic tone controls, seven bands and presets.',
          keywords: 'eq bands presets bass treble tilt contour balance dynamic manual',
          to: '/settings/equalizer',
        },
      ],
    },
    {
      id: 'content_preferences',
      title: t('content_preferences', 'Content Preferences'),
      rows: [
        {
          ...toggle('prefer_music_only', 'preferMusicOnly', t('prefer_music_only_subtitle')),
          keywords: 'content preferences video audio music video convert song',
        },
        {
          id: 'hide_recents',
          title: t('hide_recents', 'Hide Recents'),
          detail: 'Hide the Recents shelf on Home.',
          keywords: 'content preferences recents recent history feed home',
          control: bool(
            'hideRecents',
            t('hide_recents', 'Hide Recents'),
            'Hide the Recents shelf on Home.',
          ),
        },
        {
          id: 'hide_home_videos',
          title: t('hide_home_videos', 'Hide videos from Home'),
          detail: t(
            'hide_home_videos_subtitle',
            'Shelves of only videos go too. Search, artists and playlists still show them.',
          ),
          keywords: 'content preferences video music video feed home',
          control: bool(
            'hideHomeVideos',
            t('hide_home_videos', 'Hide videos from Home'),
            t(
              'hide_home_videos_subtitle',
              'Shelves of only videos go too. Search, artists and playlists still show them.',
            ),
          ),
        },
        {
          id: 'hide_top_picks',
          title: t('hide_top_picks', 'Hide Top Picks for You'),
          detail: 'Hide the Top Picks for You shelf on Home.',
          keywords: 'content preferences top picks recommendations feed home',
          control: bool(
            'hideTopPicks',
            t('hide_top_picks', 'Hide Top Picks for You'),
            'Hide the Top Picks for You shelf on Home.',
          ),
        },
        {
          id: 'hide_home_moods',
          title: t('hide_home_moods', 'Hide Find Your Mood'),
          detail: 'Hide the Find Your Mood shelf on Home.',
          keywords: 'content preferences mood moods find your mood feed home',
          control: bool(
            'hideHomeMoods',
            t('hide_home_moods', 'Hide Find Your Mood'),
            'Hide the Find Your Mood shelf on Home.',
          ),
        },
        {
          id: 'square_video_thumbnails',
          title: t('square_video_thumbnails', 'Square video thumbnails'),
          detail: t(
            'square_video_thumbnails_subtitle',
            'Show music videos as squares everywhere, including the player.',
          ),
          keywords: 'content preferences video thumbnail cover artwork player',
          control: bool(
            'squareVideoThumbnails',
            t('square_video_thumbnails', 'Square video thumbnails'),
            t(
              'square_video_thumbnails_subtitle',
              'Show music videos as squares everywhere, including the player.',
            ),
          ),
        },
      ],
    },
    {
      id: 'appearance',
      title: t('appearance'),
      rows: [
        {
          id: 'theme',
          title: t('theme'),
          control: choice(
            t('theme'),
            theme.preference,
            [
              { value: 'system', label: u('System') },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ],
            theme.setPreference,
          ),
        },
        {
          id: 'window_backdrop',
          title: 'Window material',
          detail: liquidActive
            ? 'Paused while Liquid Glass is active.'
            : 'Native desktop backdrop material behind the window chrome (Mica or Acrylic).',
          keywords: 'backdrop mica acrylic transparency',
          control: choice(
            'Window material',
            p.windowBackdrop,
            [
              { value: 'OFF', label: u('Off') },
              { value: 'MICA', label: 'Mica' },
              { value: 'ACRYLIC', label: 'Acrylic' },
            ],
            (value) => change({ windowBackdrop: value }),
          ),
        },
        {
          id: 'window_transparency',
          title: 'Transparency',
          detail: 'Adjust background transparency while keeping text and controls opaque.',
          keywords: 'app window transparency opacity',
          control: slider(
            'Transparency',
            p.windowTransparency,
            0,
            100,
            1,
            (value) => change({ windowTransparency: value }),
            p.windowTransparency ? `${p.windowTransparency}%` : u('Off'),
          ),
        },
        {
          id: 'window_backdrop_app_background',
          title: 'App background material',
          detail:
            'Let the window material show through the main page content as well as the sidebar.',
          keywords: 'backdrop mica acrylic page background',
          show: p.windowBackdrop !== 'OFF' && !liquidActive,
          control: bool(
            'windowBackdropAppBackground',
            'App background material',
            'Let the window material show through the main page content as well as the sidebar.',
          ),
        },
        toggle(
          'reduce_animation',
          'reduceAnimation',
          'Keep artwork backgrounds and glass highlights still, and simplify transitions.',
        ),
        {
          id: 'glass_style',
          title: 'Glass & blur',
          detail: glassDetails[glassStyle],
          keywords:
            'glass blur liquid frosted solid performance reduce dynamic blur refraction',
          control: choice(
            'Glass & blur',
            glassStyle,
            [
              { value: 'liquid', label: 'Liquid Glass' },
              { value: 'frosted', label: 'Frosted' },
              { value: 'light', label: 'Light frosted (performance)' },
              { value: 'solid', label: 'Solid (no blur)' },
            ],
            (value) => {
              if (value === 'liquid')
                change({ reduceDynamicBlur: false, liquidGlass: true, glassPerformance: false });
              else if (value === 'frosted')
                change({ reduceDynamicBlur: false, liquidGlass: false, glassPerformance: false });
              else if (value === 'light')
                change({ reduceDynamicBlur: false, liquidGlass: false, glassPerformance: true });
              else
                change({ reduceDynamicBlur: true, liquidGlass: false, glassPerformance: false });
            },
          ),
        },
        {
          id: 'player_theme',
          title: 'Player theme',
          control: choice(
            'Player theme',
            p.playerTheme,
            [
              { value: 'default', label: 'Default' },
              { value: 'simple', label: 'Simple' },
              { value: 'legacy', label: 'Legacy' },
            ],
            (playerTheme) => change({ playerTheme }),
          ),
        },
        {
          id: 'disable_blend_effects',
          title: 'Disable blend effects',
          detail: 'Show player text, icons and menus in plain white.',
          control: bool('disableBlendEffects', 'Disable blend effects'),
        },
        toggle(
          'full_screen_cover_art',
          'fullBleedArtwork',
          'Extend artwork behind the expanded player.',
        ),
        {
          id: 'full_bleed_detail_artwork',
          title: 'Full-screen album and playlist covers',
          detail: 'Extend the cover to the edges of album and playlist pages.',
          control: bool('fullBleedDetailArtwork', 'Full-screen album and playlist covers'),
        },
        {
          ...toggle('animated_cover_art', 'animatedCoverArt', t('animated_cover_art_subtitle')),
          keywords: 'motion apple music spotify canvas animated',
        },
        {
          id: 'animated_cover_cellular',
          title: 'Animated cover art on metered connections',
          detail: 'Allow animated artwork on metered connections.',
          keywords: 'animated cover art cellular metered',
          show: p.animatedCoverArt,
          control: bool(
            'canvasOverCellular',
            'Animated cover art on metered connections',
            'Allow animated artwork on metered connections.',
          ),
        },
        {
          id: 'spotify_canvas_mode',
          title: 'Spotify Canvas',
          detail: spotifyCanvasDetails[spotifyCanvasMode],
          keywords:
            'spotify canvas apple animated album art background cover priority both simultaneously video',
          show: p.animatedCoverArt,
          control: choice(
            'Spotify Canvas',
            spotifyCanvasMode,
            [
              { value: 'off', label: 'Off' },
              { value: 'fallback', label: 'When no animated cover' },
              { value: 'prefer', label: 'Prefer Spotify Canvas' },
              { value: 'both', label: 'Together with animated cover' },
            ],
            (value) => {
              if (value === 'off')
                change({
                  spotifyCanvasBackground: false,
                  canvasWithAnimatedCover: false,
                  prioritizeSpotifyCanvas: false,
                });
              else if (value === 'fallback')
                change({
                  spotifyCanvasBackground: true,
                  canvasWithAnimatedCover: false,
                  prioritizeSpotifyCanvas: false,
                });
              else if (value === 'prefer')
                change({
                  spotifyCanvasBackground: true,
                  canvasWithAnimatedCover: false,
                  prioritizeSpotifyCanvas: true,
                });
              else
                change({
                  spotifyCanvasBackground: true,
                  canvasWithAnimatedCover: true,
                  prioritizeSpotifyCanvas: false,
                });
            },
          ),
        },
        {
          id: 'integrate_spotify_canvas',
          title: t('integrate_spotify_canvas'),
          show: p.animatedCoverArt && p.spotifyCanvasBackground,
          to: '/settings/accounts',
        },
        toggle('artist_signatures', 'signatureApiEnabled', t('artist_signatures_subtitle')),
        {
          id: 'artist_signatures_url',
          title: t('artist_signatures_url'),
          show: p.signatureApiEnabled,
          control: field(
            t('artist_signatures_url'),
            p.signatureApiUrl,
            (value) => change({ signatureApiUrl: value }),
            'https://your-signature-api.example',
          ),
        },
        toggle('synced_lyrics', 'syncedLyrics', t('synced_lyrics_subtitle')),
        toggle(
          'blur_unfocused_lyrics',
          'lyricsBlur',
          t('blur_unfocused_lyrics_subtitle'),
          p.syncedLyrics,
        ),
        {
          id: 'lyrics_sources',
          title: t('lyrics_sources'),
          keywords: 'providers timing offset syllable delay paxsenix',
          show: p.syncedLyrics,
          action: () => setLyrics(true),
        },
        {
          id: 'translation_language',
          title: t('translation_language'),
          show: p.syncedLyrics,
          control: choice(
            t('translation_language'),
            p.translationLanguage,
            [
              { value: '', label: t('translation_language_subtitle', 'Follows the app language') },
              ...LANGUAGES.filter((l) => l.value !== 'system'),
            ],
            (value) => change({ translationLanguage: value }),
          ),
        },
      ],
    },
    {
      id: 'local_music',
      title: t('local_music'),
      rows: [
        {
          id: 'local_music_folder',
          title: t('local_music_folder'),
          detail: folders.length ? folders.join(', ') : 'Music and Downloads folders',
          action: () => run(() => scanLocal('folder')),
        },
        {
          id: 'use_all_audio_folders',
          title: t('use_all_audio_folders'),
          show: folders.length > 0,
          action: () =>
            run(async () => {
              await storageAction('all-folders');
              await scanLocal();
            }),
        },
        toggle(
          'filter_non_music_audio',
          'filterNonMusicAudio',
          'Exclude clips under 30 seconds, recordings, podcasts, alarms and ringtones.',
        ),
      ],
    },
    {
      id: 'storage',
      title: t('storage'),
      rows: [
        toggle('show_cache_folder', 'showCacheFolder', t('show_cache_folder_subtitle')),
        {
          id: 'song_cache_limit',
          title: t('song_cache_limit'),
          detail: usage
            ? `${humanBytes(usage.cacheBytes)} used · ${usage.cachedSongs} cached songs`
            : '',
          control: slider(
            t('song_cache_limit'),
            p.audioCacheLimitMb === 0 ? 10752 : p.audioCacheLimitMb,
            512,
            10752,
            512,
            (value) => change({ audioCacheLimitMb: value === 10752 ? 0 : value }),
            p.audioCacheLimitMb === 0 ? 'Unlimited' : humanBytes(p.audioCacheLimitMb * 1048576),
          ),
        },
        {
          id: 'clear_song_cache',
          title: t('clear_song_cache'),
          detail: 'Move cached songs to the system trash. Saved downloads stay available.',
          action: () => setConfirm('clear-songs'),
        },
        {
          id: 'clear_image_cache',
          title: t('clear_image_cache'),
          detail: usage ? `${humanBytes(usage.imageBytes)} of cached artwork` : '',
          action: () => setConfirm('clear-images'),
        },
      ],
    },
    {
      id: 'your_data',
      title: t('your_data'),
      rows: [
        {
          id: 'replay',
          title: t('replay'),
          detail: t('replay_subtitle'),
          keywords: 'stats history wrapped top songs artists',
          to: '/replay',
        },
        {
          id: 'export_data',
          title: t('export_data'),
          detail:
            'Export settings, collections and listening statistics. Browser account sessions and audio files are excluded.',
          action: () =>
            run(
              () =>
                invoke('desktop_export_data', {
                  renderer: Object.fromEntries(
                    Object.entries(localStorage).filter(([key]) => key.startsWith('bitchord:')),
                  ),
                }),
              'Data exported.',
            ),
        },
        {
          id: 'import_data',
          title: t('import_data'),
          detail: 'Restore a BitChord Desktop backup.',
          action: () => setConfirm('import'),
        },
      ],
    },
    {
      id: 'miscellaneous',
      title: t('miscellaneous'),
      rows: [
        toggle(
          'dont_repeat_songs',
          'dontRepeatSuggestions',
          'Avoid repeating played songs in radio suggestions.',
        ),
        {
          id: 'start_on_startup',
          title: startupTitle,
          detail: startupDetail,
          keywords: 'launch login log in boot autostart',
          show: !!startup,
          control: startup && {
            kind: 'toggle',
            label: startupTitle,
            detail: startupDetail,
            checked: startup.enabled === true,
            disabled: startup.enabled === null || startup.saving,
            onChange: startup.change,
          },
        },
        {
          id: 'tray_icon',
          title: 'Tray icon',
          detail: 'Show the BitChord icon and quick controls in the system tray.',
          keywords: 'system tray menu notification area',
          control: bool(
            'trayIconEnabled',
            'Tray icon',
            'Show the BitChord icon and quick controls in the system tray.',
          ),
        },
        {
          id: 'minimize_to_tray',
          title: 'Minimize to tray',
          detail: p.trayIconEnabled
            ? 'Keep BitChord running in the system tray when minimizing the window.'
            : 'Enable Tray icon to minimize BitChord to the system tray.',
          keywords: 'window minimize system tray toolbar taskbar notification area',
          control: bool('minimizeToTray', 'Minimize to tray', undefined, !p.trayIconEnabled),
        },
        {
          id: 'close_to_tray',
          title: 'Close to tray',
          detail: p.trayIconEnabled
            ? 'Keep BitChord and music running in the system tray when closing the window.'
            : 'Enable Tray icon to close BitChord to the system tray.',
          keywords: 'window close system tray toolbar taskbar notification area stop music',
          control: {
            kind: 'toggle',
            label: 'Close to tray',
            checked: !p.stopMusicOnClose,
            disabled: !p.trayIconEnabled,
            onChange: (value) => {
              if (p.trayIconEnabled) change({ stopMusicOnClose: !value });
            },
          },
        },
        toggle(
          'hide_volume_bar',
          'hideVolumeBar',
          'Hide the volume slider in the expanded player.',
        ),
        toggle('show_queue_history', 'showQueueHistory', t('show_queue_history_subtitle')),
        toggle('hide_song_status', 'hideSongStatus', t('hide_song_status_subtitle')),
        {
          ...toggle(
            'smart_version_alignment',
            'smartVersionAlignment',
            t('smart_version_alignment_subtitle'),
          ),
          keywords: t('advanced_options'),
        },
        {
          id: 'show_nerd_stats',
          title: t('show_nerd_stats'),
          keywords: `${t('advanced_options')} codec bitrate sample rate khz bit depth debug telemetry`,
          control: {
            kind: 'toggle',
            label: t('show_nerd_stats'),
            detail: t('show_nerd_stats_subtitle'),
            checked: player.showNerdStats,
            onChange: player.setShowNerdStats,
          },
        },
      ],
    },
    {
      id: 'language',
      title: t('language'),
      rows: [
        {
          id: 'app_language',
          title: t('app_language'),
          detail: 'Uses the original mobile translations for settings and navigation.',
          keywords: 'locale translate language',
          control: choice(t('app_language'), p.language, LANGUAGES, (value) => {
            void set({ language: value }).catch((error) => setMessage(String(error)));
          }),
        },
      ],
    },
  ];
  if (context.updates) {
    const { status, checking, check, read } = context.updates;
    sections.push({
      id: 'updates',
      title: 'Updates',
      rows: [
        { id: 'check_updates', title: checking ? 'Checking for updates…' : 'Check for updates', detail: status, action: check },
        { id: 'release_notes', title: 'Release notes', action: read },
        { id: 'include_beta', title: 'Include beta releases', control: bool('includeBetaUpdates', 'Include beta releases') },
        { id: 'auto_check_updates', title: 'Check automatically', control: bool('autoCheckUpdates', 'Check automatically') },
        {
          id: 'update_frequency', title: 'Check frequency', show: p.autoCheckUpdates,
          control: choice('Check frequency', p.updateFrequency, [
            { value: 'launch', label: 'On launch' },
            { value: 'tenMinutes', label: 'Every 10 minutes' },
            { value: 'hourly', label: 'Hourly' },
            { value: 'daily', label: 'Daily' },
            { value: 'weekly', label: 'Weekly' },
          ], updateFrequency => change({ updateFrequency })),
        },
      ],
    });
  }
  const subrows = new Set([
    'download_wifi_only',
    'export_compatible_downloads',
    'loudness_off_on_speaker',
    'automix_art_transition',
    'automix_performance',
    'window_backdrop_app_background',
    'animated_cover_cellular',
    'spotify_canvas_mode',
    'integrate_spotify_canvas',
    'minimize_to_tray',
    'close_to_tray',
  ]);
  const choices = new Set(['on_wifi', 'on_mobile_data', 'download_quality', 'automix_performance']);
  for (const section of sections) {
    for (const row of section.rows) {
      row.subrow = subrows.has(row.id);
      if (row.control?.kind === 'select') {
        if (choices.has(row.id)) row.control.presentation = 'page';
        if (row.id === 'theme') row.control.presentation = 'segmented';
      }
    }
  }
  return sections;
}

export function settingsOverview(sections: SettingSection[]): SettingSection[] {
  const main = sections.filter((section) => ['accounts', 'audio_quality'].includes(section.id));
  const categories = sections.filter((section) => !main.includes(section));
  return [
    ...main,
    {
      id: 'categories',
      title: '',
      rows: categories.map((section) => ({
        id: section.id,
        title: section.title,
        to: `/settings/${section.id}`,
      })),
    },
  ];
}

export function settingsChoice(sections: SettingSection[], id: string) {
  for (const section of sections) {
    const row = section.rows.find((row) => row.id === id);
    if (
      row?.show !== false &&
      row?.control?.kind === 'select' &&
      row.control.presentation === 'page'
    ) {
      return {
        row,
        control: row.control,
        parent: ['accounts', 'audio_quality'].includes(section.id)
          ? '/settings'
          : `/settings/${section.id}`,
      };
    }
  }
  return null;
}

export function filterSettings(sections: SettingSection[], search: string): SettingSection[] {
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return sections
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => {
        if (row.show === false) return false;
        if (!terms.length) return !row.searchOnly;
        const haystack = `${section.title} ${row.id} ${row.title} ${row.detail ?? ''} ${row.keywords ?? ''}`
          .toLocaleLowerCase();
        return terms.every((term) => haystack.includes(term));
      }),
    }))
    .filter((section) => section.rows.length > 0);
}
