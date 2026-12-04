import { describe, expect, it, vi } from 'vitest';
import {
  settingsSections,
  filterSettings,
  settingsOverview,
  settingsChoice,
  type SettingsContext,
} from '@/pages/settingsModel';
import { validatePreferences } from '@/desktop/preferences';
import { text } from '@/desktop/i18n';
import { useAnalysisSettings } from '@/playback/automix/performance';
import { useAutomixSettings } from '@/playback/automix/settings';
import { useTheme } from '@/state/theme';

function context(): SettingsContext {
  return {
    p: validatePreferences(null),
    platform: { metered: null, outputName: 'System output' },
    player: {
      automix: false,
      automixBars: 8,
      autoplay: true,
      crossfadeSec: 0,
      showNerdStats: false,
      setAutomix: vi.fn(),
      setAutomixBars: vi.fn(),
      setAutoplay: vi.fn(),
      setCrossfade: vi.fn(),
      setShowNerdStats: vi.fn(),
    } as unknown as SettingsContext['player'],
    analysis: useAnalysisSettings.getState(),
    automix: useAutomixSettings.getState(),
    theme: useTheme.getState(),
    folders: [],
    usage: null,
    supportsAtmos: false,
    t: (key, fallback) => text(key, fallback, 'en'),
    u: (title) => title,
    set: vi.fn(async () => {}),
    change: vi.fn(),
    run: vi.fn(),
    osSettings: vi.fn(),
    setLyrics: vi.fn(),
    setConfirm: vi.fn(),
    setMessage: vi.fn(),
    scanLocal: vi.fn(async () => {}),
    storageAction: vi.fn(async () => {}),
    openAudioOutput: vi.fn(),
    invoke: vi.fn(),
  };
}
const visible = (ctx: SettingsContext, query = '') =>
  filterSettings(settingsSections(ctx), query).flatMap((s) => s.rows);
describe('desktop settings visibility and actions', () => {
  it('defaults to stable releases and launch checks while keeping manual actions available', () => {
    const ctx = context();
    ctx.updates = { status: 'Installed', checking: false, check: vi.fn(), read: vi.fn() };
    const rows = visible(ctx);
    expect(rows.find(row => row.id === 'include_beta')?.control).toMatchObject({ checked: false });
    expect(rows.find(row => row.id === 'auto_check_updates')?.control).toMatchObject({ checked: true });
    expect(rows.find(row => row.id === 'update_frequency')?.control).toMatchObject({ value: 'launch' });
    ctx.p.autoCheckUpdates = false;
    expect(visible(ctx).some(row => row.id === 'update_frequency')).toBe(false);
    visible(ctx).find(row => row.id === 'check_updates')?.action?.();
    visible(ctx).find(row => row.id === 'release_notes')?.action?.();
    expect(ctx.updates.check).toHaveBeenCalledOnce();
    expect(ctx.updates.read).toHaveBeenCalledOnce();
  });

  it('offers both tray behaviors in Miscellaneous and preserves the saved close choice', () => {
    const ctx = context();
    const rows = settingsSections(ctx).find((section) => section.id === 'miscellaneous')!.rows;
    const minimize = rows.find((row) => row.id === 'minimize_to_tray')!.control!;
    const close = rows.find((row) => row.id === 'close_to_tray')!.control!;
    expect(minimize.kind).toBe('toggle');
    expect(close.kind).toBe('toggle');
    if (minimize.kind !== 'toggle' || close.kind !== 'toggle') return;
    expect(minimize.checked).toBe(false);
    expect(close.checked).toBe(true);
    minimize.onChange(true);
    expect(ctx.change).toHaveBeenLastCalledWith({ minimizeToTray: true });
    close.onChange(false);
    expect(ctx.change).toHaveBeenLastCalledWith({ stopMusicOnClose: true });
    close.onChange(true);
    expect(ctx.change).toHaveBeenLastCalledWith({ stopMusicOnClose: false });

    ctx.p = validatePreferences({ minimizeToTray: true, stopMusicOnClose: true });
    const saved = visible(ctx);
    expect(saved.find((row) => row.id === 'minimize_to_tray')!.control).toMatchObject({
      checked: true,
    });
    expect(saved.find((row) => row.id === 'close_to_tray')!.control).toMatchObject({
      checked: false,
    });
    expect(saved.some((row) => row.id === 'stop_music_on_close')).toBe(false);
    expect(saved.some((row) => row.id === 'play_next_on_swipe')).toBe(false);
  });
  it('disables tray behaviors while the tray icon is off', () => {
    const ctx = context();
    ctx.p = validatePreferences({ trayIconEnabled: false });
    for (const id of ['minimize_to_tray', 'close_to_tray']) {
      const row = visible(ctx).find((row) => row.id === id)!;
      expect(row.detail).toContain('Enable Tray icon');
      expect(row.control).toMatchObject({ kind: 'toggle', disabled: true });
      if (row.control?.kind === 'toggle') row.control.onChange(true);
    }
    expect(ctx.change).not.toHaveBeenCalled();
  });
  it('keeps account and quality controls on the overview and opens the other categories', () => {
    const sections = settingsSections(context());
    const overview = settingsOverview(sections);
    expect(overview.map((section) => section.id)).toEqual([
      'accounts',
      'audio_quality',
      'categories',
    ]);
    expect(overview[2]!.rows.map((row) => row.id)).toEqual([
      'downloads',
      'playback',
      'content_preferences',
      'appearance',
      'local_music',
      'storage',
      'your_data',
      'miscellaneous',
      'language',
    ]);
    expect(filterSettings(sections, 'advanced')).toMatchObject([
      { id: 'miscellaneous', rows: [{ id: 'smart_version_alignment' }, { id: 'show_nerd_stats' }] },
    ]);
    for (const row of overview[2]!.rows) {
      expect(row.to).toBe(`/settings/${row.id}`);
      expect(sections.find((section) => section.id === row.id)?.rows.length).toBeGreaterThan(0);
    }
    expect(
      filterSettings(sections, 'normalization')
        .flatMap((section) => section.rows)
        .map((row) => row.id),
    ).toContain('loudness_normalization');
  });
  it('choice pages use the original setters and return to their owning category', () => {
    const ctx = context();
    ctx.player = { ...ctx.player, automix: true };
    const sections = settingsSections(ctx);
    const wifi = settingsChoice(sections, 'on_wifi')!;
    expect(wifi.parent).toBe('/settings');
    wifi.control.onChange('HIGH');
    expect(ctx.change).toHaveBeenCalledWith({ wifiQuality: 'HIGH' });
    const downloads = settingsChoice(sections, 'download_quality')!;
    expect(downloads.parent).toBe('/settings/downloads');
    downloads.control.onChange('STANDARD');
    expect(ctx.change).toHaveBeenLastCalledWith({ downloadQuality: 'STANDARD' });
    expect(settingsChoice(sections, 'automix_performance')?.parent).toBe('/settings/playback');
    expect(settingsChoice(sections, 'theme')).toBeNull();
    expect(settingsChoice(sections, 'unknown')).toBeNull();
  });
  it('shows the controls belonging to the current playback and artwork modes', () => {
    const ctx = context();
    expect(visible(ctx).some((r) => r.id === 'crossfade')).toBe(true);
    expect(visible(ctx).some((r) => r.id === 'automix-style')).toBe(false);
    expect(visible(ctx).some((r) => r.id === 'automix_art_transition')).toBe(false);
    expect(visible(ctx).some((r) => r.id === 'automix_mini_art_transition')).toBe(false);
    expect(visible(ctx).some((r) => r.id === 'automix_performance')).toBe(false);
    expect(visible(ctx).some((r) => r.id === 'work_out_genres')).toBe(false);
    expect(visible(ctx).some((r) => r.id === 'loudness_off_on_speaker')).toBe(true);
    ctx.player = { ...ctx.player, automix: true };
    ctx.automix = { ...ctx.automix, mixingStyle: 'loops' };
    ctx.p = {
      ...ctx.p,
      loudnessNormalization: false,
      animatedCoverArt: false,
      syncedLyrics: false,
      signatureApiEnabled: false,
    };
    const ids = visible(ctx).map((r) => r.id);
    expect(ids).toContain('blend-length');
    expect(ids).toContain('automix_performance');
    expect(ids).toContain('automix_art_transition');
    expect(ids).not.toContain('loudness_off_on_speaker');
    expect(ids).not.toContain('automix_mini_art_transition');
    const artTransition = visible(ctx).find((r) => r.id === 'automix_art_transition')!;
    expect(artTransition.subrow).toBe(true);
    if (artTransition.control?.kind === 'toggle') artTransition.control.onChange(false);
    expect(ctx.change).toHaveBeenCalledWith({
      automixArtTransition: false,
      automixMiniArtTransition: false,
    });
    const outputDevice = visible(ctx).find((r) => r.id === 'output_device')!;
    expect(outputDevice.detail).toBe('System output');
    outputDevice.action?.();
    expect(ctx.openAudioOutput).toHaveBeenCalledOnce();
    for (const id of [
      'crossfade',
      'animated_cover_cellular',
      'spotify_canvas_background',
      'canvas_with_animated_cover',
      'prioritize_spotify_canvas',
      'reduce_dynamic_blur',
      'liquid_glass',
      'glass_performance',
      'lyrics_sources',
      'translation_language',
      'artist_signatures_url',
      'refresh_rate',
    ])
      expect(ids).not.toContain(id);
    expect(visible(ctx, 'crossfade')).toHaveLength(0);
  });
  it('consolidates Spotify Canvas modes and Glass & blur options cleanly', () => {
    const ctx = context();
    const appearance = settingsSections(ctx).find((section) => section.id === 'appearance')!.rows;
    const canvasMode = appearance.find((row) => row.id === 'spotify_canvas_mode')!;
    expect(canvasMode.subrow).toBe(true);
    expect(canvasMode.control).toMatchObject({ kind: 'select', value: 'fallback' });
    if (canvasMode.control?.kind === 'select') {
      canvasMode.control.onChange('off');
      expect(ctx.change).toHaveBeenLastCalledWith({
        spotifyCanvasBackground: false,
        canvasWithAnimatedCover: false,
        prioritizeSpotifyCanvas: false,
      });
      canvasMode.control.onChange('both');
      expect(ctx.change).toHaveBeenLastCalledWith({
        spotifyCanvasBackground: true,
        canvasWithAnimatedCover: true,
        prioritizeSpotifyCanvas: false,
      });
    }

    ctx.p = validatePreferences({ spotifyCanvasBackground: false });
    expect(visible(ctx).map((row) => row.id)).not.toContain('integrate_spotify_canvas');

    const glassStyle = appearance.find((row) => row.id === 'glass_style')!;
    expect(glassStyle.control).toMatchObject({ kind: 'select', value: 'frosted' });
    if (glassStyle.control?.kind === 'select') {
      glassStyle.control.onChange('liquid');
      expect(ctx.change).toHaveBeenLastCalledWith({
        reduceDynamicBlur: false,
        liquidGlass: true,
        glassPerformance: false,
      });
      glassStyle.control.onChange('light');
      expect(ctx.change).toHaveBeenLastCalledWith({
        reduceDynamicBlur: false,
        liquidGlass: false,
        glassPerformance: true,
      });
      glassStyle.control.onChange('solid');
      expect(ctx.change).toHaveBeenLastCalledWith({
        reduceDynamicBlur: true,
        liquidGlass: false,
        glassPerformance: false,
      });
    }

    ctx.p = validatePreferences({ windowBackdrop: 'MICA', liquidGlass: true });
    expect(visible(ctx).find((row) => row.id === 'window_backdrop')?.detail).toContain(
      'Liquid Glass',
    );
    expect(visible(ctx).some((row) => row.id === 'window_backdrop_app_background')).toBe(false);

    ctx.p = validatePreferences({ windowBackdrop: 'MICA', liquidGlass: false });
    expect(visible(ctx).some((row) => row.id === 'window_backdrop_app_background')).toBe(true);
    expect(visible(ctx, 'apple').some((row) => row.id === 'spotify_canvas_mode')).toBe(true);
  });
  it('searches group names, detail and account keywords without resurrecting hidden rows', () => {
    const ctx = context();
    expect(visible(ctx, '  SCROBBLING  ').map((r) => r.id)).toEqual([
      'account_integrations',
      'scrobbling_settings',
    ]);
    for (const id of [
      'discord_presence',
      'youtube_premium_audio',
      'scrobbling_settings',
      'spotify_account',
    ]) {
      expect(visible(ctx).some((r) => r.id === id)).toBe(false);
    }
    expect(visible(ctx, 'discord preview').map((r) => r.id)).toContain('discord_presence');
    expect(visible(ctx, 'youtube premium').map((r) => r.id)).toContain('youtube_premium_audio');
    expect(visible(ctx, 'spotify').map((r) => r.id)).toContain('spotify_account');
    expect(visible(ctx, 'glass solid').map((r) => r.id)).toContain('glass_style');
    expect(visible(ctx, 'equalizer bass').map((r) => r.id)).toContain('equalizer');
    expect(visible(ctx, 'quality').some((r) => r.id === 'on_wifi')).toBe(true);
    expect(visible(ctx, 'metered by the OS').map((r) => r.id)).toEqual(['on_mobile_data']);
    expect(visible(ctx).find((r) => r.id === 'on_mobile_data')?.title).toBe('Metered');
    expect(visible(ctx).some((r) => r.id === 'connection-profile')).toBe(false);
    expect(visible(ctx, 'swipe')).toEqual([]);
    expect(visible(ctx, 'no-such-setting')).toEqual([]);

    ctx.p = validatePreferences({ animatedCoverArt: false });
    expect(visible(ctx, 'spotify').map((r) => r.id)).toContain('animated_cover_art');
  });
  it('maps unlimited cache size back to the persisted sentinel', () => {
    const ctx = context();
    const cache = visible(ctx).find((r) => r.id === 'song_cache_limit')!.control!;
    expect(cache.kind).toBe('slider');
    if (cache.kind === 'slider') cache.onChange(10752);
    expect(ctx.change).toHaveBeenCalledWith({ audioCacheLimitMb: 0 });
  });
  it('keeps cache deletion and data import behind their confirmation dialogs', () => {
    const ctx = context(),
      rows = visible(ctx);
    rows.find((r) => r.id === 'clear_song_cache')!.action!();
    expect(ctx.setConfirm).toHaveBeenLastCalledWith('clear-songs');
    rows.find((r) => r.id === 'clear_image_cache')!.action!();
    expect(ctx.setConfirm).toHaveBeenLastCalledWith('clear-images');
    rows.find((r) => r.id === 'import_data')!.action!();
    expect(ctx.setConfirm).toHaveBeenLastCalledWith('import');
    expect(ctx.invoke).not.toHaveBeenCalled();
    expect(ctx.storageAction).not.toHaveBeenCalled();
  });
});
