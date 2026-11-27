<script lang="ts">
  let {
    value,
    min,
    max,
    step = 1,
    onChange,
    disabled = false,
    label,
  }: {
    value: number;
    min: number;
    max: number;
    step?: number;
    onChange: (value: number) => void;
    disabled?: boolean;
    label: string;
  } = $props();
  let track = $state<HTMLDivElement>();
  const percent = $derived(Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)));
  const update = (x: number) => {
    if (disabled || !track) return;
    const rect = track.getBoundingClientRect(),
      ratio = Math.min(1, Math.max(0, (x - rect.left) / rect.width));
    onChange(Math.min(max, Math.max(min, Math.round((min + ratio * (max - min)) / step) * step)));
  };
  function key(event: KeyboardEvent) {
    if (disabled) return;
    const direction = ['ArrowRight', 'ArrowUp'].includes(event.key)
      ? 1
      : ['ArrowLeft', 'ArrowDown'].includes(event.key)
        ? -1
        : 0;
    if (direction) {
      event.preventDefault();
      onChange(Math.max(min, Math.min(max, value + step * direction)));
    }
  }
</script>

<div
  bind:this={track}
  role="slider"
  aria-label={label}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuenow={value}
  aria-disabled={disabled}
  tabindex={disabled ? -1 : 0}
  onpointerdown={(event) => {
    if (!disabled) {
      event.currentTarget.setPointerCapture(event.pointerId);
      update(event.clientX);
    }
  }}
  onpointermove={(event) => {
    if (event.buttons) update(event.clientX);
  }}
  onkeydown={key}
  class={`relative flex h-8 w-full cursor-pointer touch-none select-none items-center ${disabled ? 'cursor-not-allowed opacity-40' : ''}`}
>
  <div
    class="pointer-events-none absolute top-1/2 -translate-y-1/2 left-0 h-3.5 rounded-full bg-primary transition-all duration-75"
    style:width={percent <= 2 ? '0px' : `max(0px, calc(${percent}% - 8px))`}
  ></div>
  <div
    class="pointer-events-none absolute top-1/2 -translate-y-1/2 right-0 h-3.5 rounded-full bg-quaternary transition-all duration-75"
    style:left={percent >= 98 ? '100%' : `min(100%, calc(${percent}% + 8px))`}
  ></div>
  <div
    class="pointer-events-none absolute top-1/2 h-6 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary transition-all duration-75"
    style:left={`clamp(2px, ${percent}%, calc(100% - 2px))`}
  ></div>
</div>
