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
    invoke: vi.fn(),
  };
}
const visible = (ctx: SettingsContext, query = '') =>
  filterSettings(settingsSections(ctx), query).flatMap((s) => s.rows);
describe('desktop settings visibility and actions', () => {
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
      'appearance',
      'local_music',
      'storage',
      'your_data',
      'miscellaneous',
      'language',
      'advanced_options',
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
    ctx.player = { ...ctx.player, automix: true };
    ctx.automix = { ...ctx.automix, mixingStyle: 'loops' };
    ctx.p = {
      ...ctx.p,
      animatedCoverArt: false,
      syncedLyrics: false,
      signatureApiEnabled: false,
    };
    const ids = visible(ctx).map((r) => r.id);
    expect(ids).toContain('blend-length');
    expect(ids).toContain('automix-model');
    expect(ids).toContain('automix_art_transition');
    expect(ids).toContain('automix_mini_art_transition');
    expect(
      visible(ctx).find((r) => r.id === 'automix_art_transition')?.subrow,
    ).toBe(true);
    expect(
      visible(ctx).find((r) => r.id === 'automix_mini_art_transition')?.subrow,
    ).toBe(true);
    for (const id of [
      'crossfade',
      'animated_cover_cellular',
      'spotify_canvas_background',
      'canvas_with_animated_cover',
      'prioritize_spotify_canvas',
      'lyrics_sources',
      'translation_language',
      'artist_signatures_url',
      'refresh_rate',
    ])
      expect(ids).not.toContain(id);
    expect(visible(ctx, 'crossfade')).toHaveLength(0);
  });
  it('hides Canvas sub-options when Spotify Canvas background is off', () => {
    const ctx = context();
    const appearance = settingsSections(ctx).find((section) => section.id === 'appearance')!.rows;
    const canvasRow = appearance.find((row) => row.id === 'spotify_canvas_background')!;
    expect(canvasRow.subrow).toBe(true);
    expect(canvasRow.control).toMatchObject({ kind: 'toggle', checked: true });
    if (canvasRow.control?.kind === 'toggle') canvasRow.control.onChange(false);
    expect(ctx.change).toHaveBeenCalledWith({ spotifyCanvasBackground: false });

    ctx.p = validatePreferences({ spotifyCanvasBackground: false });
    const visibleIds = visible(ctx).map((row) => row.id);
    expect(visibleIds).toContain('spotify_canvas_background');
    expect(visibleIds).not.toContain('canvas_with_animated_cover');
    expect(visibleIds).not.toContain('prioritize_spotify_canvas');
    expect(visibleIds).not.toContain('integrate_spotify_canvas');
  });
  it('offers simultaneous Spotify Canvas and animated cover art in Appearance', () => {
    const ctx = context();
    const appearance = settingsSections(ctx).find((section) => section.id === 'appearance')!.rows;
    const bothRow = appearance.find((row) => row.id === 'canvas_with_animated_cover')!;
    const prioritizeRow = appearance.find((row) => row.id === 'prioritize_spotify_canvas')!;
    expect(bothRow.subrow).toBe(true);
    expect(bothRow.control).toMatchObject({ kind: 'toggle', checked: false });
    expect(prioritizeRow.control).toMatchObject({
      kind: 'toggle',
      checked: false,
      disabled: false,
    });
    if (bothRow.control?.kind === 'toggle') bothRow.control.onChange(true);
    expect(ctx.change).toHaveBeenCalledWith({ canvasWithAnimatedCover: true });

    ctx.p = validatePreferences({ canvasWithAnimatedCover: true, prioritizeSpotifyCanvas: true });
    const updated = settingsSections(ctx).find((section) => section.id === 'appearance')!.rows;
    const disabledPrioritize = updated.find((row) => row.id === 'prioritize_spotify_canvas')!;
    expect(disabledPrioritize.control).toMatchObject({
      kind: 'toggle',
      checked: true,
      disabled: true,
    });
    expect(visible(ctx, 'apple').some((row) => row.id === 'canvas_with_animated_cover')).toBe(true);
  });
  it('searches group names, detail and account keywords without resurrecting hidden rows', () => {
    const ctx = context();
    expect(visible(ctx, '  SCROBBLING  ').map((r) => r.id)).toEqual(['account_integrations']);
    expect(visible(ctx, 'quality').some((r) => r.id === 'on_wifi')).toBe(true);
    expect(visible(ctx, 'metered by the OS').map((r) => r.id)).toEqual(['on_mobile_data']);
    expect(visible(ctx).find((r) => r.id === 'on_mobile_data')?.title).toBe('Metered');
    expect(visible(ctx).some((r) => r.id === 'connection-profile')).toBe(false);
    expect(visible(ctx, 'swipe')).toEqual([]);
    expect(visible(ctx, 'no-such-setting')).toEqual([]);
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
