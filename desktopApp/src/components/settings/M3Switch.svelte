<script lang="ts">
  let {
    checked,
    onChange,
    disabled = false,
    label,
  }: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled?: boolean;
    label: string;
  } = $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={checked}
  aria-label={label}
  {disabled}
  onclick={(event) => {
    event.stopPropagation();
    onChange(!checked);
  }}
  class={`relative inline-flex h-7 w-12 flex-none cursor-pointer items-center rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${checked ? 'border-2 border-primary bg-primary' : 'border-2 border-tertiary bg-quaternary'} ${disabled ? 'cursor-not-allowed opacity-40' : ''}`}
  ><span
    class={`pointer-events-none inline-block rounded-full transition-all duration-200 ${checked ? 'size-5 translate-x-5 bg-page' : 'size-3.5 translate-x-1 bg-tertiary'}`}
  ></span></button
>
