// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { BEAT_MODELS, useAutomixSettings } from '@/playback/automix/settings';
afterEach(() => {
  useAutomixSettings.setState({ beatModel: 'final0', mixingStyle: 'mobile' });
});
it('persists the shipped model independently of the mixing style', () => {
  useAutomixSettings.getState().setBeatModel('final0');
  useAutomixSettings.getState().setMixingStyle('loops');
  const stored = JSON.parse(localStorage.getItem('bitchord:automix')!);
  expect(stored.state).toMatchObject({ beatModel: 'final0', mixingStyle: 'loops' });
  useAutomixSettings.getState().setMixingStyle('mobile');
  expect(useAutomixSettings.getState().beatModel).toBe('final0');
  expect(BEAT_MODELS.map((m) => m.url)).toEqual(['/models/beat_this_final0_q8.onnx']);
});

it.each(['mobile', 'loops'] as const)(
  'replaces the retired saved model while preserving the %s mixing style',
  async (mixingStyle) => {
    localStorage.setItem(
      'bitchord:automix',
      JSON.stringify({ state: { beatModel: 'mobile', mixingStyle }, version: 0 }),
    );
    await useAutomixSettings.persist.rehydrate();
    expect(useAutomixSettings.getState()).toMatchObject({ beatModel: 'final0', mixingStyle });
  },
);
