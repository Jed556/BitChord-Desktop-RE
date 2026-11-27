import { createStore as create } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
export type PerformanceMode = 'efficient' | 'balanced' | 'performance';
export const PERFORMANCE_CHOICES: { value: PerformanceMode; label: string }[] = [
  { value: 'efficient', label: 'Efficient · 1 thread' },
  { value: 'balanced', label: 'Balanced · 2 threads' },
  { value: 'performance', label: 'Performance · 4 threads' },
];
export const requestedThreads = (mode: PerformanceMode) =>
  ({ efficient: 1, balanced: 2, performance: 4 })[mode];
export const useAnalysisSettings = create<{
  performanceMode: PerformanceMode;
  setPerformanceMode: (mode: PerformanceMode) => void;
}>()(
  persist(
    (set) => ({
      performanceMode: 'balanced',
      setPerformanceMode: (performanceMode) => set({ performanceMode }),
    }),
    { name: 'bitchord:automix-performance' },
  ),
);
