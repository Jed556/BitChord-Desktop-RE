import { startScrobbling } from './scrobbling';
import { getAudio, usePlayer } from '@/state/player';
import { useAppleSettings } from '@/data/apple/motionArt';
import { useSpotifySettings } from '@/data/spotify/canvas';
import {
  initializeDesktopPreferences,
  preferences,
  useDesktopPreferences,
  usePlatformStatus,
  currentQuality,
} from './preferences';
import { useSources } from './sources';
import { effectiveLanguage } from './i18n';
import { startListeningStatistics } from './listeningStats';
import { startSilenceSkipping } from './silence';
import { pauseDownload, useDeviceLibrary } from './deviceLibrary';
import { setEffectsCodec } from './audioEffects';
import { useLocalDiscord } from './nativeDiscord';
import { invoke } from './api';
import { initializeWindowAppearance } from './windowAppearance';
import { navigate } from '@/routes';
import { useUi } from '@/state/ui';
import './settings.css';

export function startDesktopRuntime() {
  const offScrobble = startScrobbling(),
    offNative = initializeDesktopPreferences(),
    offStats = startListeningStatistics(),
    offSilence = startSilenceSkipping(),
    offAppearance = initializeWindowAppearance();

  let lastShellKey = '';

  const syncShell = (force = false) => {
    const p = preferences();
    const player = usePlayer.getState();
    const np = player.nowPlaying;
    const playing = player.status === 'playing';
    const hasTrack = Boolean(np);
    const title = np?.title ?? '';
    const artist = np?.artist ?? '';
    const album = player.queue[player.index]?.track.album?.name ?? '';
    const artworkUrl = np?.artworkUrl ?? null;
    const discordRpcEnabled = useLocalDiscord.getState().enabled;
    const trayVisible = p.trayIconEnabled;
    const audio = getAudio();
    const positionMs = Math.max(0, Math.round((audio?.currentTime ?? 0) * 1000));
    const durationSec = Number.isFinite(audio?.duration) ? audio!.duration : (np?.durationSec ?? 0);
    const durationMs = Math.max(0, Math.round(durationSec * 1000));

    const key = JSON.stringify([
      title,
      artist,
      album,
      artworkUrl,
      playing,
      hasTrack,
      discordRpcEnabled,
      trayVisible,
    ]);
    if (!force && key === lastShellKey) return;
    lastShellKey = key;

    void invoke('desktop_shell_sync', {
      state: {
        title,
        artist,
        album,
        artworkUrl,
        playing,
        hasTrack,
        positionMs,
        durationMs,
        discordRpcEnabled,
        trayVisible,
      },
    }).catch(() => {});
  };

  const apply = () => {
    const p = preferences(),
      root = document.documentElement;
    root.dataset.windowBackdropAppBackground = String(p.windowBackdropAppBackground);
    root.lang = effectiveLanguage();
    const metered = usePlatformStatus.getState().status.metered;
    const motion = p.animatedCoverArt && (!metered || p.canvasOverCellular) && !p.reduceAnimation;
    useAppleSettings.getState().setMotion(motion);
    useSpotifySettings.getState().setCanvas(motion);
    useSources.setState({ quality: currentQuality() });
    if (p.wifiOnlyDownloads && metered === true)
      for (const job of useDeviceLibrary.getState().jobs)
        if (!job.cache && ['queued', 'downloading'].includes(job.status))
          void pauseDownload(job.id).catch(() => {});
    syncShell();
  };

  const offPrefs = useDesktopPreferences.subscribe(apply),
    offNetwork = usePlatformStatus.subscribe(apply);
  const offPlayer = usePlayer.subscribe((state) => {
    setEffectsCodec(state.nowPlaying?.stream?.codec);
    syncShell();
  });
  const offDiscord = useLocalDiscord.subscribe(() => syncShell());

  const toggle = () => usePlayer.getState().togglePlay();
  const onPlay = () => {
    if (usePlayer.getState().status !== 'playing') usePlayer.getState().togglePlay();
  };
  const onPause = () => {
    if (usePlayer.getState().status === 'playing') usePlayer.getState().togglePlay();
  };
  const onNext = () => {
    void usePlayer.getState().next();
  };
  const onPrevious = () => {
    void usePlayer.getState().previous();
  };
  const onToggleDiscord = () => {
    const cur = useLocalDiscord.getState().enabled;
    useLocalDiscord.getState().setEnabled(!cur);
  };
  const onNavigateSettings = () => {
    const ui = useUi.getState();
    if (ui.fullScreen) ui.setFullScreen(false);
    if (ui.drawerOpen) ui.setDrawerOpen(false);
    navigate('/settings');
  };

  window.addEventListener('bitchord:toggle-play', toggle);
  window.addEventListener('bitchord:media-play', onPlay);
  window.addEventListener('bitchord:media-pause', onPause);
  window.addEventListener('bitchord:media-next', onNext);
  window.addEventListener('bitchord:media-previous', onPrevious);
  window.addEventListener('bitchord:toggle-discord-rpc', onToggleDiscord);
  window.addEventListener('bitchord:navigate-settings', onNavigateSettings);

  apply();
  syncShell(true);

  return () => {
    offScrobble();
    offNative();
    offStats();
    offSilence();
    offAppearance();
    offPrefs();
    offNetwork();
    offPlayer();
    offDiscord();
    window.removeEventListener('bitchord:toggle-play', toggle);
    window.removeEventListener('bitchord:media-play', onPlay);
    window.removeEventListener('bitchord:media-pause', onPause);
    window.removeEventListener('bitchord:media-next', onNext);
    window.removeEventListener('bitchord:media-previous', onPrevious);
    window.removeEventListener('bitchord:toggle-discord-rpc', onToggleDiscord);
    window.removeEventListener('bitchord:navigate-settings', onNavigateSettings);
  };
}
