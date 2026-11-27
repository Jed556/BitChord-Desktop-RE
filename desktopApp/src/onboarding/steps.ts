import type { Component } from 'svelte';
import { AudioLines, Plug, CirclePlay } from 'lucide-svelte';
import YouTubeStep from './steps/YouTubeStep.svelte';
import IntegrationsStep from './steps/IntegrationsStep.svelte';
import SourcesStep from './steps/SourcesStep.svelte';

export interface SetupContext {
  youtubeSignedIn: boolean;
}
export interface StepProps {
  onBusyChange?: (busy: boolean) => void;
}
export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  icon: typeof CirclePlay;
  component: Component<StepProps>;
  required?: boolean;
  isComplete?: (context: SetupContext) => boolean;
}

/** Add steps here; progress, navigation and skip controls follow this order. */
export const onboardingSteps: readonly [OnboardingStep, ...OnboardingStep[]] = [
  {
    id: 'youtube',
    title: 'Sign in to YouTube',
    description: 'Bring your library, liked songs and recommendations to BitChord.',
    icon: CirclePlay,
    component: YouTubeStep,
    required: true,
    isComplete: (context) => context.youtubeSignedIn,
  },
  {
    id: 'integrations',
    title: 'Make it yours',
    description:
      'Connect Spotify, share what you play on Discord, or keep a listening history with your scrobblers.',
    icon: Plug,
    component: IntegrationsStep,
  },
  {
    id: 'sources',
    title: 'Choose your music sources',
    description:
      'YouTube Music is ready to play. Add other sources and choose the order BitChord tries them.',
    icon: AudioLines,
    component: SourcesStep,
  },
];

export function firstIncompleteRequiredStep(
  steps: readonly OnboardingStep[],
  context: SetupContext,
) {
  return steps.findIndex((step) => step.required && !step.isComplete?.(context));
}

export function canAdvance(step: OnboardingStep, context: SetupContext) {
  return !step.required || step.isComplete?.(context) === true;
}
