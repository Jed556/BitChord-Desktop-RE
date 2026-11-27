import { createStore as create } from 'zustand/vanilla';
import type { TooltipState } from './types';

interface TooltipStoreActions {
  setState: (partial: Partial<TooltipState>) => void;
  reset: () => void;
}

const initialState: TooltipState = {
  isRendered: false,
  isVisible: false,
  coords: {
    top: 0,
    left: 0,
    actualPosition: 'top',
  },
  options: {},
  contentRevision: 0,
  morphContent: false,
  followCursor: false,
  defaultPosition: 'top',
};

export const useTooltipStore = create<TooltipState & TooltipStoreActions>()((set) => ({
  ...initialState,
  setState: (partial) => set((state) => ({ ...state, ...partial })),
  reset: () => set(initialState),
}));
