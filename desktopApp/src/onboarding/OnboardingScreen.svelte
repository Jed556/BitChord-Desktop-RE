<script lang="ts">
  import { tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { ArrowLeft, ArrowRight, Check } from 'lucide-svelte';
  import LogoMark from '@/components/icons/LogoMark.svelte';
  import { useYtAuth } from '@/extension/useYtAuth';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { completeOnboarding } from './state';
  import {
    canAdvance,
    firstIncompleteRequiredStep,
    onboardingSteps,
    type OnboardingStep,
  } from './steps';

  let {
    steps = onboardingSteps,
    onfinish = completeOnboarding,
  }: {
    steps?: readonly [OnboardingStep, ...OnboardingStep[]];
    onfinish?: () => Promise<void>;
  } = $props();
  const youtube = useYtAuth();
  const preferences = readableStore(useDesktopPreferences);
  const context = $derived({
    youtubeSignedIn:
      youtube.current.state === 'ready' &&
      !!(youtube.current.auth.signedIn && youtube.current.auth.active),
  });
  let index = $state(0);
  let busy = $state(false);
  let saving = $state(false);
  let problem = $state('');
  let heading = $state<HTMLHeadingElement>();
  let viewport = $state<HTMLDivElement>();
  let direction = $state(1);
  const step = $derived(steps[index]!);
  const last = $derived(index === steps.length - 1);
  const duration = $derived(
    $preferences.values.reduceAnimation ||
      (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      ? 0
      : 180,
  );

  // A lost/revoked session must never leave an unfinished required step behind.
  $effect(() => {
    const required = firstIncompleteRequiredStep(steps, context);
    if (required >= 0 && required < index) {
      index = required;
      busy = false;
    }
  });
  $effect(() => {
    index;
    void tick().then(() => {
      heading?.focus({ preventScroll: true });
      viewport?.scrollTo({ top: 0 });
    });
  });

  function navigate(next: number) {
    if (busy || saving || next < 0 || next >= steps.length) return;
    const required = firstIncompleteRequiredStep(steps, context);
    if (next > index && (!canAdvance(step, context) || (required >= 0 && required < next))) return;
    direction = next > index ? 1 : -1;
    problem = '';
    index = next;
  }

  async function finish() {
    if (busy || saving) return;
    const required = firstIncompleteRequiredStep(steps, context);
    if (required >= 0) {
      navigate(required);
      return;
    }
    saving = true;
    problem = '';
    try {
      await onfinish();
    } catch (error) {
      problem = `Could not save setup. ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      saving = false;
    }
  }

  function next() {
    if (!canAdvance(step, context)) return;
    if (last) void finish();
    else navigate(index + 1);
  }
</script>

<section class="onboarding" aria-labelledby="onboarding-title">
  <header class="setup-brand"><LogoMark size={21} /><span>BitChord Desktop</span></header>
  <div class="setup-progress">
    <div class="progress-caption">
      <span>Welcome to BitChord</span><span>Step {index + 1} of {steps.length}</span>
    </div>
    <ol aria-label="Setup progress">
      {#each steps as item, i (item.id)}
        <li aria-current={i === index ? 'step' : undefined}>
          <button
            class:reached={i <= index}
            disabled={i >= index || busy || saving}
            aria-label={`Step ${i + 1}: ${item.title}`}
            onclick={() => navigate(i)}
          >
            <span class="progress-track"><span class="progress-fill"></span></span>
          </button>
        </li>
      {/each}
    </ol>
  </div>
  <div class="setup-layout">
    {#key step.id}
      <div class="step-content" in:fly={{ x: direction * 28, duration }}>
        <div class="setup-heading">
          <span class="step-icon"><step.icon size={27} strokeWidth={1.7} /></span>
          <div>
            <div class="step-label">
              {step.required ? 'Required' : 'Optional · set up now or later'}
            </div>
            <h1 id="onboarding-title" tabindex="-1" bind:this={heading}>{step.title}</h1>
            <p>{step.description}</p>
          </div>
        </div>
        <div class="step-scroll" bind:this={viewport}>
          <step.component onBusyChange={(value) => (busy = value)} />
        </div>
      </div>
    {/key}
  </div>
  <footer>
    <div class="setup-actions">
      <div>
        {#if index > 0}<button
            class="back"
            disabled={busy || saving}
            onclick={() => navigate(index - 1)}><ArrowLeft size={16} />Back</button
          >{/if}
      </div>
      <div class="forward-actions">
        {#if !step.required}<button class="skip" disabled={busy || saving} onclick={next}
            >{last ? 'Skip & finish' : 'Skip this step'}</button
          >{/if}
        <button
          class="continue"
          disabled={busy || saving || !canAdvance(step, context)}
          onclick={next}
        >
          {saving ? 'Saving…' : last ? 'Start listening' : 'Continue'}
          {#if last}<Check size={16} />{:else}<ArrowRight size={16} />{/if}
        </button>
      </div>
    </div>
    {#if problem}<p class="setup-error" role="alert">{problem}</p>
    {:else}<p class="footer-note">
        {step.required
          ? 'Connect your YouTube account to continue.'
          : 'You can change these options anytime in Settings.'}
      </p>{/if}
  </footer>
</section>

<style>
  .onboarding {
    position: absolute;
    inset: var(--desktop-titlebar-height, 32px) 0 0;
    display: flex;
    flex-direction: column;
    background: var(--pageBG);
    color: var(--systemPrimary);
    overflow: hidden;
  }
  .setup-brand {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 18px 28px 6px;
    font-size: 13px;
    font-weight: 600;
    flex: none;
  }
  .setup-progress {
    width: min(100%, 676px);
    padding: 22px 28px 30px;
    margin: 0 auto;
    flex: none;
  }
  .progress-caption {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    color: var(--systemSecondary);
    font-size: 11px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  ol {
    display: flex;
    gap: 7px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    flex: 1;
    min-width: 0;
  }
  li button {
    display: block;
    width: 100%;
    padding: 6px 0;
    border-radius: 4px;
  }
  .progress-track {
    display: block;
    height: 4px;
    border-radius: 4px;
    background: var(--systemQuaternary);
    overflow: hidden;
  }
  .progress-fill {
    display: block;
    width: 100%;
    height: 100%;
    background: var(--keyColor);
    transform: scaleX(0);
    transform-origin: left;
    transition: transform 300ms var(--ease-out-panel);
  }
  .reached .progress-fill {
    transform: scaleX(1);
  }
  .setup-layout {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 28px 22px;
  }
  .step-content {
    display: flex;
    flex-direction: column;
    width: min(100%, 620px);
    max-height: 100%;
    min-height: 0;
  }
  .setup-heading {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr);
    gap: 16px;
    padding-bottom: 26px;
    flex: none;
  }
  .step-icon {
    color: var(--keyColor);
    padding-top: 23px;
  }
  .step-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--systemSecondary);
    margin-bottom: 7px;
  }
  h1 {
    font-size: clamp(24px, 3vw, 30px);
    font-weight: 650;
    line-height: 1.2;
    letter-spacing: -0.7px;
    margin: 0;
    outline: none;
    text-wrap: balance;
  }
  .setup-heading p {
    margin: 10px 0 0;
    max-width: 540px;
    font-size: 13px;
    line-height: 1.65;
    color: var(--systemSecondary);
    text-wrap: pretty;
  }
  .step-scroll {
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 4px 8px 16px 4px;
    margin: -4px -8px -16px -4px;
    scrollbar-gutter: stable;
    overscroll-behavior: contain;
  }
  footer {
    flex: none;
    padding: 20px 28px 24px;
    border-top: 1px solid var(--systemQuinary);
  }
  .setup-actions {
    max-width: 620px;
    margin: 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
  }
  .forward-actions {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  button {
    cursor: pointer;
    transition:
      background 180ms,
      color 180ms,
      transform 180ms;
  }
  button:disabled {
    cursor: default;
  }
  .setup-actions button:disabled {
    opacity: 0.4;
  }
  button:focus-visible {
    outline: 2px solid var(--keyColor);
    outline-offset: 4px;
  }
  .setup-actions button:active:not(:disabled) {
    transform: scale(0.97);
  }
  .back,
  .continue {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    min-height: 40px;
    border-radius: 9px;
    padding: 10px 16px;
    font-size: 13px;
    font-weight: 600;
  }
  .back {
    padding-left: 0;
    color: var(--systemSecondary);
  }
  .back:hover:not(:disabled),
  .skip:hover:not(:disabled) {
    color: var(--systemPrimary);
  }
  .continue {
    background: var(--keyColor);
    color: white;
    min-width: 124px;
  }
  .continue:hover:not(:disabled) {
    background: var(--keyColor-rollover);
  }
  .skip {
    min-height: 40px;
    color: var(--systemSecondary);
    font-size: 12px;
  }
  .footer-note,
  .setup-error {
    max-width: 620px;
    margin: 12px auto 0;
    color: var(--systemSecondary);
    font-size: 11px;
    line-height: 1.5;
  }
  .setup-error {
    color: var(--systemRed, #d60017);
    overflow-wrap: anywhere;
  }
  @media (max-width: 520px) {
    .setup-brand {
      padding-left: 20px;
    }
    .setup-progress {
      padding: 18px 20px 24px;
    }
    .setup-layout {
      padding: 0 20px 20px;
    }
    .setup-heading {
      grid-template-columns: 1fr;
      gap: 10px;
    }
    .step-icon {
      display: none;
    }
    footer {
      padding: 16px 20px 20px;
    }
    .forward-actions {
      gap: 10px;
    }
    .continue {
      min-width: 100px;
      padding-inline: 12px;
    }
  }
  @media (max-height: 650px) {
    .setup-brand {
      display: none;
    }
    .setup-progress {
      padding-top: 16px;
      padding-bottom: 18px;
    }
    .setup-heading {
      padding-bottom: 18px;
    }
    footer {
      padding-top: 14px;
      padding-bottom: 16px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    button,
    .progress-fill {
      transition: none;
    }
  }
  :global([data-reduce-animation='true']) .onboarding button,
  :global([data-reduce-animation='true']) .progress-fill {
    transition: none;
  }
</style>
