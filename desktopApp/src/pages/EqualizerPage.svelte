<script lang="ts">
  import Check from 'lucide-svelte/icons/check';
  import PageHeader from '@/components/PageHeader.svelte';
  import Select from '@/components/Select.svelte';
  import Toggle from '@/components/settings/Toggle.svelte';
  import EqualizerTonePad from '@/components/settings/EqualizerTonePad.svelte';
  import EqualizerBands from '@/components/settings/EqualizerBands.svelte';
  import { settingsUi } from './settingsStyles';
  import { EQ_PRESETS, matchingPreset } from '@/desktop/equalizer';
  import { useDesktopPreferences, type DesktopPreferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useI18n } from '@/desktop/i18n';
  const prefs = readableStore(useDesktopPreferences),
    i18n = useI18n();
  let error = $state('');
  const enabled = $derived($prefs.values.equalizerEnabled);
  const dynamic = $derived($prefs.values.equalizerMode === 'dynamic');
  const focused = $derived($prefs.values.eqWidth < 0.6);
  const preset = $derived(matchingPreset($prefs.values.equalizerBands));
  const balanceText = $derived(
    $prefs.values.equalizerBalance === 0
      ? 'Center'
      : `${Math.round(Math.abs($prefs.values.equalizerBalance) * 100)}% ${$prefs.values.equalizerBalance < 0 ? 'left' : 'right'}`,
  );
  async function change(value: Partial<DesktopPreferences>) {
    try {
      error = '';
      await useDesktopPreferences.getState().set(value);
    } catch (problem) {
      error = String(problem);
    }
  }
  function setBand(index: number, value: number) {
    const bands = [...useDesktopPreferences.getState().values.equalizerBands];
    bands[index] = value;
    void change({ equalizerBands: bands, equalizerPreset: matchingPreset(bands) });
  }
</script>

<div class={settingsUi.centered}>
  <a href="#/settings" class="mx-(--body-gutter) mt-6 inline-block text-sm text-secondary"
    >Settings</a
  >
  <PageHeader title={i18n.t('equalizer')} />
  <div class={settingsUi.body}>
    {#if error}<p role="alert" class={settingsUi.footer}>{error}</p>{/if}
    <section class={settingsUi.group}>
      <Toggle
        id="equalizer"
        label={i18n.t('equalizer')}
        checked={enabled}
        onChange={(equalizerEnabled) => change({ equalizerEnabled })}
      />
    </section>
    <p class={settingsUi.footer}>
      Shape the sound across all playback. Headroom and peak limiting help keep boosts clear.
    </p>
    <div class="eq-controls" class:inactive={!enabled}>
      <div class="mode-control" role="group" aria-label="Equalizer mode">
        {#each ['dynamic', 'manual'] as mode}
          <button
            type="button"
            aria-pressed={$prefs.values.equalizerMode === mode}
            disabled={!enabled}
            onclick={() => change({ equalizerMode: mode as 'dynamic' | 'manual' })}
            >{mode === 'dynamic' ? 'Dynamic' : 'Manual'}</button
          >
        {/each}
      </div>
      {#if dynamic}
        <h2 class={settingsUi.sectionHeader}>Tone</h2>
        <section class={settingsUi.group} aria-label="Dynamic equalizer">
          <EqualizerTonePad
            tilt={$prefs.values.eqTilt}
            contour={$prefs.values.eqContour}
            disabled={!enabled}
            onChange={(eqTilt, eqContour) => change({ eqTilt, eqContour })}
          />
          <div role="group" aria-label="Tone width">
            {#each [{ label: 'Broad', width: 1, selected: !focused }, { label: 'Focused', width: 0.7 / 2.2, selected: focused }] as option}
              <button
                type="button"
                class="choice-row"
                aria-pressed={option.selected}
                disabled={!enabled}
                onclick={() => change({ eqWidth: option.width })}
              >
                <span>{option.label}</span>{#if option.selected}<Check
                    size={20}
                    aria-hidden="true"
                  />{/if}
              </button>
            {/each}
          </div>
        </section>
        <p class={settingsUi.footer}>
          Drag left for warmer sound and right for brighter sound; down scoops the mids, up brings
          them forward. {focused
            ? 'Focused shapes a narrower range of mids.'
            : 'Broad shapes a wider range of mids.'} Tab to Tilt or Contour and use the arrow keys for
          fine adjustments.
        </p>
        <button
          type="button"
          class="reset-button"
          disabled={!enabled}
          onclick={() => change({ eqTilt: 0, eqContour: 0, eqWidth: 1 })}>Reset tone</button
        >
      {:else}
        <section class={`${settingsUi.group} preset-group`}>
          <div class={settingsUi.controlRow}>
            <span>Preset</span>
            <Select
              label="Equalizer preset"
              value={preset}
              disabled={!enabled}
              options={(preset === 'Custom'
                ? ['Custom', ...Object.keys(EQ_PRESETS)]
                : Object.keys(EQ_PRESETS)
              ).map((value) => ({ value, label: value }))}
              onChange={(name) => {
                const bands = EQ_PRESETS[name];
                if (bands) void change({ equalizerPreset: name, equalizerBands: [...bands] });
              }}
            />
          </div>
        </section>
        <h2 class={settingsUi.sectionHeader}>Bands</h2>
        <section class={settingsUi.group}>
          <EqualizerBands
            bands={$prefs.values.equalizerBands}
            disabled={!enabled}
            onChange={setBand}
          />
          <button
            type="button"
            class="choice-row reset-bands"
            disabled={!enabled}
            onclick={() =>
              change({ equalizerBands: [...EQ_PRESETS.Flat!], equalizerPreset: 'Flat' })}
            >Reset all bands</button
          >
        </section>
        <p class={settingsUi.footer}>
          Raise a band to boost it; lower it to cut it. Each band moves in 0.5 dB steps, up to ±12
          dB.
        </p>
      {/if}
      <h2 class={settingsUi.sectionHeader}>Balance</h2>
      <section class={`${settingsUi.group} balance-group`}>
        <label class="balance-label"
          ><span>Left</span><output>{balanceText}</output><span>Right</span>
          <span class="balance-slider">
            <span class="balance-rail" aria-hidden="true">
              <span
                class="balance-fill"
                style:left={`${50 + Math.min(0, $prefs.values.equalizerBalance) * 50}%`}
                style:width={`${Math.abs($prefs.values.equalizerBalance) * 50}%`}
              ></span>
            </span>
            <input
              type="range"
              aria-label="Balance"
              aria-valuetext={balanceText}
              min="-1"
              max="1"
              step="0.05"
              value={$prefs.values.equalizerBalance}
              disabled={!enabled}
              oninput={(event) => {
                const value = +event.currentTarget.value;
                void change({ equalizerBalance: Math.abs(value) < 0.04 ? 0 : value });
              }}
            />
          </span>
        </label>
      </section>
      <p class={settingsUi.footer}>
        Adjust the left and right channels. Center keeps both at the same level.
      </p>
    </div>
  </div>
</div>

<style>
  .eq-controls {
    transition: opacity 220ms ease;
  }
  .eq-controls.inactive {
    opacity: 0.38;
  }
  .mode-control {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 3px;
    padding: 3px;
    margin-top: 22px;
    border-radius: 9px;
    background: var(--systemQuinary);
  }
  .mode-control button {
    border-radius: 6px;
    padding: 7px 12px;
    font-size: 14px;
    color: var(--systemSecondary);
    cursor: pointer;
    transition:
      background-color 180ms ease,
      color 180ms ease;
  }
  .mode-control button[aria-pressed='true'] {
    background: var(--pageBG);
    color: var(--systemPrimary);
    box-shadow: 0 1px 3px #0002;
  }
  .choice-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 14px 16px;
    border-top: 1px solid var(--systemQuaternary);
    font-size: 16px;
    text-align: start;
    cursor: pointer;
    transition: background-color 160ms ease;
  }
  .choice-row:hover:enabled {
    background: var(--systemQuaternary);
  }
  .reset-bands {
    color: var(--systemRed);
  }
  .reset-button {
    margin: 12px 16px 0;
    padding: 4px 0;
    font-size: 13px;
    color: var(--keyColor);
    cursor: pointer;
  }
  .reset-button:hover:enabled {
    text-decoration: underline;
  }
  .preset-group {
    margin-top: 24px;
  }
  .balance-group {
    padding: 14px 16px;
  }
  .balance-label {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 12px;
    font-size: 15px;
  }
  .balance-label output {
    text-align: center;
    color: var(--systemSecondary);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .balance-slider {
    grid-column: 1 / -1;
    position: relative;
    height: 24px;
  }
  .balance-rail {
    position: absolute;
    top: 9.5px;
    left: 10px;
    right: 10px;
    height: 5px;
    border-radius: 3px;
    background: var(--systemQuaternary);
    pointer-events: none;
  }
  .balance-fill {
    position: absolute;
    height: 100%;
    border-radius: inherit;
    background: var(--systemPrimary);
  }
  .balance-label input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 24px;
    margin: 0;
    appearance: none;
    background: transparent;
    border-radius: 6px;
    cursor: pointer;
  }
  .balance-label input::-webkit-slider-runnable-track {
    height: 5px;
    background: transparent;
  }
  .balance-label input::-webkit-slider-thumb {
    appearance: none;
    width: 20px;
    height: 20px;
    margin-top: -7.5px;
    border: 1px solid var(--systemQuaternary);
    border-radius: 50%;
    background: var(--pageBG);
    box-shadow: 0 1px 4px #0003;
  }
  .balance-label input::-moz-range-track {
    height: 5px;
    background: transparent;
  }
  .balance-label input::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border: 1px solid var(--systemQuaternary);
    border-radius: 50%;
    background: var(--pageBG);
    box-shadow: 0 1px 4px #0003;
  }
  button:disabled,
  input:disabled {
    cursor: default;
  }
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--keyColor);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .eq-controls,
    .mode-control button,
    .choice-row {
      transition: none;
    }
  }
</style>
