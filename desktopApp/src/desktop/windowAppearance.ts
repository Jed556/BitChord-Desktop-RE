import { useTheme } from '@/state/theme';
import { invoke } from './api';
import { preferences, useDesktopPreferences } from './preferences';

/** The effective backdrop after Liquid Glass suppression. When Liquid Glass is
 *  active the native window material (Mica / Acrylic) is turned off so the two
 *  translucency layers don't stack and cause double-opacity artefacts. */
function effectiveBackdrop(): string {
  const p = preferences();
  if (p.liquidGlass && !p.reduceDynamicBlur && !p.glassPerformance) return 'OFF';
  return p.windowBackdrop;
}

/** Keep the native material and the text drawn over it in the same appearance. */
export function initializeWindowAppearance() {
  let lastKey = '';
  let revision = 0;
  const apply = () => {
    const { windowTransparency } = preferences();
    const backdrop = effectiveBackdrop();
    const root = document.documentElement;
    root.style.setProperty('--window-background-opacity', `${100 - windowTransparency}%`);
    const theme = useTheme.getState().theme;
    const key = `${backdrop}:${theme}`;
    if (key === lastKey) return;
    lastKey = key;
    const current = ++revision;
    root.dataset.windowBackdrop = backdrop;
    void invoke<boolean>('desktop_set_backdrop', { backdrop, theme })
      .then((applied) => {
        if (current === revision) root.dataset.windowBackdrop = applied ? backdrop : 'OFF';
      })
      .catch(() => {
        if (current === revision) root.dataset.windowBackdrop = 'OFF';
      });
  };
  const offTheme = useTheme.subscribe(apply);
  const offPreferences = useDesktopPreferences.subscribe(apply);
  apply();
  return () => {
    revision++;
    offTheme();
    offPreferences();
  };
}
