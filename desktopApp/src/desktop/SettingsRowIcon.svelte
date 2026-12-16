<script lang="ts">
  import paths from './icons/settingsIconPaths.json';
  const settingIcons: Record<string, keyof typeof paths> = {
    updates: 'download',
    check_updates: 'cached',
    release_notes: 'notes',
    include_beta: 'auto_awesome',
    auto_check_updates: 'cached',
    update_frequency: 'history',
    account_integrations: 'person',
    discord_presence: 'groups',
    youtube_premium_audio: 'auto_awesome',
    scrobbling_settings: 'history',
    spotify_account: 'smart_display',
    listen_together: 'groups',
    source: 'extension',
    on_wifi: 'wifi',
    on_mobile_data: 'signal_cellular_alt',
    dolby_atmos: 'dolby',
    download_quality: 'download',
    download_wifi_only: 'wifi',
    export_compatible_downloads: 'file_upload',
    'export-now': 'file_upload',
    prefer_music_only: 'smart_display',
    output_device: 'graphic_eq',
    loudness_normalization: 'volume_up',
    loudness_off_on_speaker: 'speaker',
    crossfade: 'waves',
    automix: 'auto_awesome',
    automix_art_transition: 'animation',
    'automix-model': 'auto_awesome',
    'automix-style': 'waves',
    automix_performance: 'tune',
    'blend-length': 'waves',
    autoplay: 'all_inclusive',
    skip_silence: 'volume_off',
    spatial_audio: 'surround_sound',
    equalizer: 'tune',
    content_preferences: 'smart_display',
    hide_recents: 'visibility_off',
    hide_home_videos: 'visibility_off',
    hide_top_picks: 'auto_awesome',
    hide_home_moods: 'auto_awesome',
    square_video_thumbnails: 'fullscreen',
    theme: 'brightness_4',
    window_backdrop: 'blur_on',
    window_transparency: 'blur_on',
    window_backdrop_app_background: 'gradient',
    reduce_animation: 'motion_photos_off',
    glass_style: 'auto_awesome',
    reduce_dynamic_blur: 'blur_off',
    liquid_glass: 'auto_awesome',
    full_screen_cover_art: 'fullscreen',
    full_bleed_detail_artwork: 'fullscreen',
    player_theme: 'gradient',
    disable_blend_effects: 'gradient',
    legacy_mesh_gradient: 'gradient',
    animated_cover_art: 'animation',
    animated_cover_cellular: 'signal_cellular_alt',
    spotify_canvas_mode: 'smart_display',
    spotify_canvas_background: 'smart_display',
    canvas_with_animated_cover: 'animation',
    integrate_spotify_canvas: 'smart_display',
    prioritize_spotify_canvas: 'prioritize_spotify_canvas',
    artist_signatures: 'draw',
    artist_signatures_url: 'cloud',
    synced_lyrics: 'notes',
    blur_unfocused_lyrics: 'blur_on',
    lyrics_sources: 'language',
    translation_language: 'translate',
    local_music_folder: 'folder',
    use_all_audio_folders: 'library_music',
    filter_non_music_audio: 'filter_alt',
    show_cache_folder: 'cached',
    song_cache_limit: 'storage',
    clear_song_cache: 'delete_sweep',
    clear_image_cache: 'delete_sweep',
    replay: 'bar_chart',
    work_out_genres: 'local_offer',
    export_data: 'file_upload',
    import_data: 'file_download',
    dont_repeat_songs: 'history',
    start_on_startup: 'play_circle',
    tray_icon: 'visibility_off',
    minimize_to_tray: 'visibility_off',
    close_to_tray: 'visibility_off',
    hide_volume_bar: 'volume_off',
    show_queue_history: 'history',
    hide_song_status: 'visibility_off',
    app_language: 'language',
    smart_version_alignment: 'graphic_eq',
    show_nerd_stats: 'bar_chart',
    downloads: 'download',
    playback: 'play_circle',
    appearance: 'appearance',
    local_music: 'library_music',
    storage: 'storage',
    your_data: 'your_data',
    miscellaneous: 'miscellaneous',
    language: 'language',
    advanced_options: 'advanced',
    chevron: 'chevron',
    check: 'check',
  };

  interface IconPath {
    viewBox: string;
    paths: string[];
    evenodd?: boolean;
    stroke?: boolean;
    name?: string;
    transform?: string;
    filledStroke?: number;
  }
  let { id }: { id: string } = $props();
  const name = $derived(settingIcons[id] ?? 'tune');
  const icon: IconPath = $derived(paths[name]);
</script>

<svg
  data-settings-icon={icon.name ?? name}
  class={`size-[22px] flex-none${name === 'notes' || name === 'volume_off' ? ' rtl:-scale-x-100' : ''}`}
  width="22"
  height="22"
  viewBox={icon.viewBox}
  aria-hidden="true"
  focusable="false"
  fill={icon.stroke ? 'none' : 'currentColor'}
  fill-rule={icon.evenodd ? 'evenodd' : undefined}
  stroke={icon.stroke || icon.filledStroke ? 'currentColor' : undefined}
  stroke-width={icon.filledStroke ?? (icon.stroke ? 2.2 : undefined)}
  stroke-linecap="round"
  stroke-linejoin="round"
  ><g transform={icon.transform}
    >{#each icon.paths as d}<path {d} />{/each}</g
  ></svg
>
