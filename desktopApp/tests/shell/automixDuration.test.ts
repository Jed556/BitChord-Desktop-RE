import { expect, it } from 'vitest';
import { automixDuration } from '@/shell/automixDuration';

it('shows the planned bars before and during a shortened mix', () => {
  expect(automixDuration({ transitionDuration: 8, beatSec: 0.5 })).toBe('4 Bars');
  expect(automixDuration({ transitionDuration: 2, beatSec: 0.5 })).toBe('1 Bar');
  expect(automixDuration({ transitionDuration: 7, beatSec: 0.5 })).toBe('3.5 Bars');
});

it('uses output time for both duration and beats when tempo changes', () => {
  expect(automixDuration({ transitionDuration: 8 / 1.2, beatSec: 0.5 / 1.2 })).toBe('4 Bars');
});

it('reports seconds without a beat grid and waits for a real plan', () => {
  expect(automixDuration({ transitionDuration: 6, beatSec: null })).toBe('6.0s');
  expect(automixDuration({ transitionDuration: null, beatSec: 0.5 })).toBeNull();
});
