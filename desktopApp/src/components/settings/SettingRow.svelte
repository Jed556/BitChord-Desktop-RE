<script lang="ts">
  import { route } from '@/routes';
  import { settingsUi } from '@/pages/settingsStyles';
  import type { SettingRow } from '@/pages/settingsModel';
  import SettingsRowIcon from '@/desktop/SettingsRowIcon.svelte';
  import Toggle from './Toggle.svelte';
  import Select from '@/components/Select.svelte';
  let { row, busy = false }: { row: SettingRow; busy?: boolean } = $props();
</script>

{#if row.control?.kind === 'select' && row.control.presentation === 'page'}
  {@const control = row.control}
  <a
    data-setting={row.id}
    href={`#/settings/choice/${row.id}?from=${encodeURIComponent($route.path)}`}
    class={`${settingsUi.integration} ${settingsUi.linkRow}`}
  >
    <SettingsRowIcon id={row.id} /><span class={settingsUi.integrationName}
      >{row.title}{#if row.detail}<span class="mt-1 block text-xs font-normal text-secondary"
          >{row.detail}</span
        >{/if}</span
    >
    <span class="flex items-center gap-1 text-secondary"
      ><span class="text-sm"
        >{control.options.find((option) => option.value === control.value)?.label}</span
      ><SettingsRowIcon id="chevron" /></span
    >
  </a>
{:else if row.control}
  <div data-setting={row.id} data-subrow={row.subrow} class="relative">
    {#if row.control.kind === 'toggle'}<Toggle id={row.id} subrow={row.subrow} {...row.control} />
    {:else}{@const control = row.control}
      <div class={`${settingsUi.controlRow} hairline-[52px]`}>
        <span class="flex min-w-0 flex-1 items-center gap-3.5"
          ><SettingsRowIcon id={row.id} /><span class="min-w-0"
            ><span class="block">{row.title}</span>{#if row.detail}<span
                class="mt-1 block max-w-sm text-xs text-secondary">{row.detail}</span
              >{/if}</span
          ></span
        >
        {#if control.kind === 'select' && control.presentation === 'segmented'}
          <div class="settings-segments" role="group" aria-label={control.label}>
            {#each control.options as option}<button
                type="button"
                aria-pressed={control.value === option.value}
                onclick={(event) => control.onChange(option.value, event.currentTarget)}
                >{option.label}</button
              >{/each}
          </div>
        {:else if control.kind === 'select'}<Select
            label={control.label}
            value={control.value}
            options={control.options}
            onChange={control.onChange}
          />
        {:else if control.kind === 'slider'}<label class="flex min-w-40 items-center gap-3"
            ><span class="min-w-16 text-right text-sm text-secondary">{control.display}</span><input
              class="w-40 accent-[var(--systemPrimary)]"
              type="range"
              aria-label={control.label}
              min={control.min}
              max={control.max}
              step={control.step}
              value={control.value}
              disabled={control.disabled}
              oninput={(event) => control.onChange(+event.currentTarget.value)}
            /></label
          >
        {:else}<input
            aria-label={control.label}
            class={settingsUi.input}
            value={control.value}
            placeholder={control.placeholder}
            oninput={(event) => control.onChange(event.currentTarget.value)}
          />{/if}
      </div>{/if}
  </div>
{:else if row.to}<a
    data-setting={row.id}
    href={`#${row.to}`}
    class={`${settingsUi.integration} ${settingsUi.linkRow}`}
    ><SettingsRowIcon id={row.id} /><span class={settingsUi.integrationName}
      >{row.title}{#if row.detail}<span class="mt-1 block text-xs font-normal text-secondary"
          >{row.detail}</span
        >{/if}</span
    ><SettingsRowIcon id="chevron" /></a
  >
{:else}<button
    type="button"
    data-setting={row.id}
    disabled={busy}
    class={`${settingsUi.integration} ${settingsUi.linkRow} w-full text-left disabled:opacity-40`}
    onclick={row.action}
    ><SettingsRowIcon id={row.id} /><span class={settingsUi.integrationName}
      >{row.title}{#if row.detail}<span class="mt-1 block text-xs font-normal text-secondary"
          >{row.detail}</span
        >{/if}</span
    ><SettingsRowIcon id="chevron" /></button
  >{/if}
