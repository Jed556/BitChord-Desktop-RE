import { createStore as create } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';

import type { BeatModel } from './modelChoices';
export { BEAT_MODELS, type BeatModel } from './modelChoices';
export type MixingStyle = 'mobile' | 'loops';
export const MIXING_STYLES: { value: MixingStyle; label: string }[] = [
  { value: 'mobile', label: 'Mobile · adaptive transitions' },
  { value: 'loops', label: 'DJ loops · tempo ramps' },
];

export const useAutomixSettings = create<{
  beatModel: BeatModel;
  mixingStyle: MixingStyle;
  setBeatModel: (model: BeatModel) => void;
  setMixingStyle: (style: MixingStyle) => void;
}>()(
  persist(
    (set) => ({
      beatModel: 'final0',
      mixingStyle: 'mobile',
      setBeatModel: (beatModel) => set({ beatModel }),
      setMixingStyle: (mixingStyle) => set({ mixingStyle }),
    }),
    {
      name: 'bitchord:automix',
      merge: (saved, current) => {
        const value = saved as Partial<typeof current> | null;
        return {
          ...current,
          // The older mobile export was retired; use the model shipped by both apps.
          beatModel: 'final0',
          mixingStyle: value?.mixingStyle === 'loops' ? 'loops' : 'mobile',
        };
      },
    },
  ),
);
