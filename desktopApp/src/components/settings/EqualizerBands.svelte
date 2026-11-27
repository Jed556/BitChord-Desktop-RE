<script lang="ts">
  import { EQ_FREQUENCIES, formatFrequency, formatGain } from '@/desktop/equalizer';
  let {
    bands,
    disabled = false,
    onChange,
  }: {
    bands: number[];
    disabled?: boolean;
    onChange: (index: number, value: number) => void;
  } = $props();
</script>

<div class="bands" role="group" aria-label="Equalizer bands">
  <div class="scale" aria-hidden="true"><span>+12</span><span>0</span><span>−12</span></div>
  {#each EQ_FREQUENCIES as hz, index}
    {@const gain = bands[index] ?? 0}
    <label class="band">
      <output class:adjusted={gain !== 0}>{formatGain(gain)}</output>
      <span class="fader">
        <span class="track" aria-hidden="true"></span>
        <span
          class="fill"
          style:top={`${50 - (Math.max(0, gain) / 24) * 100}%`}
          style:height={`${(Math.abs(gain) / 24) * 100}%`}
          aria-hidden="true"
        ></span>
        <span class="zero" aria-hidden="true"></span>
        <input
          type="range"
          aria-orientation="vertical"
          aria-label={`${hz} Hz`}
          aria-valuetext={`${formatGain(gain)} dB`}
          min="-12"
          max="12"
          step="0.5"
          value={gain}
          {disabled}
          oninput={(event) => onChange(index, +event.currentTarget.value)}
        />
      </span>
      <span class="frequency">{formatFrequency(hz)}</span>
    </label>
  {/each}
</div>

<style>
  .bands {
    display: grid;
    grid-template-columns: 22px repeat(7, minmax(0, 1fr));
    padding: 20px 12px 18px;
  }
  .band {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    min-width: 0;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  output {
    color: var(--systemSecondary);
  }
  output.adjusted {
    color: var(--systemPrimary);
  }
  .fader {
    position: relative;
    display: block;
    width: 100%;
    height: 170px;
  }
  .track,
  .fill {
    position: absolute;
    width: 5px;
    left: calc(50% - 2.5px);
    border-radius: 3px;
    pointer-events: none;
  }
  .track {
    top: 0;
    bottom: 0;
    background: var(--systemQuaternary);
  }
  .fill {
    background: var(--systemPrimary);
  }
  .zero {
    position: absolute;
    width: 12px;
    height: 1px;
    left: calc(50% - 6px);
    top: 50%;
    background: var(--systemSecondary);
    pointer-events: none;
  }
  input {
    position: absolute;
    inset: -10px 0;
    width: 100%;
    height: calc(100% + 20px);
    appearance: none;
    writing-mode: vertical-lr;
    direction: rtl;
    background: transparent;
    cursor: ns-resize;
    touch-action: none;
    margin: 0;
    border-radius: 6px;
  }
  input::-webkit-slider-runnable-track {
    width: 5px;
    background: transparent;
  }
  input::-webkit-slider-thumb {
    appearance: none;
    width: 20px;
    height: 20px;
    margin-left: -7.5px;
    border: 1px solid color-mix(in srgb, var(--systemPrimary) 15%, transparent);
    border-radius: 50%;
    background: var(--pageBG);
    box-shadow: 0 1px 4px #0003;
  }
  input::-moz-range-track {
    width: 5px;
    background: transparent;
  }
  input::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border: 1px solid var(--systemQuaternary);
    border-radius: 50%;
    background: var(--pageBG);
    box-shadow: 0 1px 4px #0003;
  }
  input:focus-visible {
    outline: 2px solid var(--keyColor);
    outline-offset: 2px;
  }
  input:disabled {
    cursor: default;
  }
  .frequency {
    color: var(--systemSecondary);
  }
  .scale {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding-block: 32px;
    color: var(--systemSecondary);
    font-size: 10px;
    font-variant-numeric: tabular-nums;
  }
</style>
