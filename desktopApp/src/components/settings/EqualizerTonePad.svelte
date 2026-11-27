<script lang="ts">
  import { formatGain } from '@/desktop/equalizer';
  let {
    tilt,
    contour,
    disabled = false,
    onChange,
  }: {
    tilt: number;
    contour: number;
    disabled?: boolean;
    onChange: (tilt: number, contour: number) => void;
  } = $props();
  let pad: HTMLDivElement;
  let tiltInput: HTMLInputElement;
  let activePointer = $state<number | null>(null);
  const snap = (value: number) => (Math.abs(value) < 0.6 ? 0 : Math.round(value * 2) / 2);
  function report(event: PointerEvent) {
    const rect = pad.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left - 20) / (rect.width - 40)));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top - 20) / (rect.height - 40)));
    const nextTilt = snap((x * 2 - 1) * 12),
      nextContour = snap((1 - y * 2) * 12);
    if (nextTilt !== tilt || nextContour !== contour) onChange(nextTilt, nextContour);
  }
  function start(event: PointerEvent) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    tiltInput.focus({ preventScroll: true });
    activePointer = event.pointerId;
    pad.setPointerCapture(event.pointerId);
    report(event);
  }
  function end(event: PointerEvent) {
    if (activePointer !== event.pointerId) return;
    activePointer = null;
    if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId);
  }
</script>

<div class="tone-control">
  <div class="pad-frame" class:disabled>
    <span class="axis forward">Forward</span><span class="axis warm">Warm</span>
    <span class="axis bright">Bright</span><span class="axis scooped">Scooped</span>
    <div
      bind:this={pad}
      class="tone-pad"
      class:dragging={activePointer !== null}
      role="group"
      aria-label="Tone pad"
      aria-disabled={disabled}
      onpointerdown={start}
      onpointermove={(event) => {
        if (!disabled && activePointer === event.pointerId) report(event);
      }}
      onpointerup={end}
      onpointercancel={end}
      onlostpointercapture={() => (activePointer = null)}
    >
      <div class="dot-grid" aria-hidden="true">
        {#each Array.from({ length: 11 }, (_, index) => index) as column}
          {#each Array.from({ length: 11 }, (_, index) => index) as row}
            <span
              style:left={`${column * 10}%`}
              style:top={`${row * 10}%`}
              class:axis-dot={column === 5 || row === 5}
            ></span>
          {/each}
        {/each}
      </div>
      <span
        class="puck-position"
        style:left={`calc(20px + (100% - 40px) * ${(tilt + 12) / 24})`}
        style:top={`calc(20px + (100% - 40px) * ${(12 - contour) / 24})`}
        aria-hidden="true"><span class="puck"></span></span
      >
    </div>
  </div>
  <div class="tone-readouts">
    <label class="readout"
      ><span>Tilt <output>{formatGain(tilt)} dB</output></span>
      <input
        bind:this={tiltInput}
        class="sr-only"
        type="range"
        aria-label="Tilt"
        aria-valuetext={`${formatGain(tilt)} dB, ${tilt < 0 ? 'warmer' : tilt > 0 ? 'brighter' : 'neutral'}`}
        min="-12"
        max="12"
        step="0.5"
        value={tilt}
        {disabled}
        oninput={(event) => onChange(+event.currentTarget.value, contour)}
      />
    </label>
    <label class="readout"
      ><span>Contour <output>{formatGain(contour)} dB</output></span>
      <input
        class="sr-only"
        type="range"
        aria-label="Contour"
        aria-valuetext={`${formatGain(contour)} dB, ${contour < 0 ? 'scooped' : contour > 0 ? 'forward' : 'neutral'}`}
        min="-12"
        max="12"
        step="0.5"
        value={contour}
        {disabled}
        oninput={(event) => onChange(tilt, +event.currentTarget.value)}
      />
    </label>
  </div>
</div>

<style>
  .tone-control {
    padding: 8px 12px 16px;
  }
  .pad-frame {
    position: relative;
    padding: 20px 40px;
  }
  .tone-pad {
    position: relative;
    height: 230px;
    touch-action: none;
    cursor: crosshair;
  }
  .disabled .tone-pad {
    cursor: default;
  }
  .dot-grid {
    position: absolute;
    inset: 20px;
    width: calc(100% - 40px);
    height: calc(100% - 40px);
    overflow: visible;
  }
  .dot-grid span {
    position: absolute;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--systemPrimary);
    opacity: 0.24;
    transform: translate(-50%, -50%);
  }
  .dot-grid .axis-dot {
    opacity: 0.45;
  }
  .axis {
    position: absolute;
    color: var(--systemSecondary);
    font-size: 11px;
    pointer-events: none;
  }
  .forward,
  .scooped {
    left: 50%;
    transform: translateX(-50%);
  }
  .forward {
    top: 5px;
  }
  .scooped {
    bottom: 5px;
  }
  .warm,
  .bright {
    top: 50%;
    transform: translateY(-50%);
  }
  .warm {
    left: 0;
  }
  .bright {
    right: 0;
  }
  .puck-position {
    position: absolute;
    width: 0;
    height: 0;
    pointer-events: none;
  }
  .puck {
    display: block;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: var(--systemPrimary);
    box-shadow: 0 3px 7px #0003;
    transform: translate(-50%, -50%);
    transition: transform 160ms ease;
  }
  .dragging .puck {
    transform: translate(-50%, -50%) scale(1.08);
  }
  .tone-readouts {
    display: flex;
    justify-content: center;
    gap: 18px;
    margin-top: 6px;
    font-size: 13px;
  }
  .readout {
    position: relative;
    padding: 6px;
    border-radius: 6px;
    color: var(--systemSecondary);
  }
  .readout output {
    margin-left: 8px;
    color: var(--systemPrimary);
    font-variant-numeric: tabular-nums;
  }
  .readout:focus-within {
    outline: 2px solid var(--keyColor);
    outline-offset: 2px;
  }
  @media (max-width: 480px) {
    .pad-frame {
      padding-inline: 32px;
    }
    .tone-control {
      padding-inline: 8px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .puck {
      transition: none;
    }
  }
</style>
