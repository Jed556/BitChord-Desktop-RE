<script lang="ts">
  import { settingsUi } from '@/pages/settingsStyles';
  import SettingsRowIcon from '@/desktop/SettingsRowIcon.svelte';
  let {
    label,
    detail,
    checked,
    onChange,
    disabled = false,
    id,
    subrow = false,
  }: {
    label: string;
    detail?: string;
    checked: boolean;
    onChange: (on: boolean) => void;
    disabled?: boolean;
    id?: string;
    subrow?: boolean;
  } = $props();
</script>

<label
  class={subrow
    ? 'flex items-center justify-between gap-4 px-4 pb-2.5 type-title-3'
    : `${settingsUi.controlRow}${id ? ' hairline-[52px]' : ''}`}
>
  {#if id && !subrow}<span class="flex min-w-0 flex-1 items-center gap-3.5"
      ><SettingsRowIcon {id} /><span class={settingsUi.rowText}
        ><span>{label}</span>{#if detail}<span class={settingsUi.rowDetail}>{detail}</span
          >{/if}</span
      ></span
    >
  {:else}<span class={settingsUi.rowText}
      ><span>{label}</span>{#if detail}<span class={settingsUi.rowDetail}>{detail}</span>{/if}</span
    >{/if}
  <input
    type="checkbox"
    class={settingsUi.switch}
    {checked}
    {disabled}
    aria-label={label}
    onchange={(event) => onChange(event.currentTarget.checked)}
  />
</label>
