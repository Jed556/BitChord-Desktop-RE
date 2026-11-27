// Keep the entry small so the HTML splash paints before loading the player.
import { bindStartupControls, failStartup, updateStartup } from './desktop/startup';
import { initializeSettingsStorage } from './desktop/settingsStorage';
import { initializePlaybackSessionStorage } from './state/playbackSession';

bindStartupControls();
updateStartup('Loading interface…', 12);
requestAnimationFrame(() => {
  void Promise.all([initializeSettingsStorage(), initializePlaybackSessionStorage()])
    .then(() => import('./bootstrap'))
    .then(({ mountApplication }) => mountApplication())
    .catch(failStartup);
});
