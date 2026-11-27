import { observe } from '@/lib/reactivity.svelte';
import { tooltipManager } from './tooltipManager';
import { useTooltipStore } from './tooltipStore';
export function useTooltip() {
  const store = observe(useTooltipStore);
  return {
    get isRendered() {
      return store.current.isRendered;
    },
    get isVisible() {
      return store.current.isVisible;
    },
    get coords() {
      return store.current.coords;
    },
    get options() {
      return store.current.options;
    },
    show: tooltipManager.show.bind(tooltipManager),
    hide: tooltipManager.hide.bind(tooltipManager),
    updateCurrentText: tooltipManager.updateCurrentText.bind(tooltipManager),
    setFollowCursor: tooltipManager.setFollowCursor.bind(tooltipManager),
    setDefaultPosition: tooltipManager.setDefaultPosition.bind(tooltipManager),
  };
}
