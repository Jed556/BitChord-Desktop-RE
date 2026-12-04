<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { slide } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { reorder } from '@/lib/reorder';
  import {
    CircleArrowDown,
    CloudOff,
    GripHorizontal,
    RefreshCw,
    Trash2,
    TriangleAlert,
  } from 'lucide-svelte';
  import PageHeader from '@/components/PageHeader.svelte';
  import Select from '@/components/Select.svelte';
  import SettingsRowIcon from '@/desktop/SettingsRowIcon.svelte';
  import { settingsUi } from './settingsStyles';
  import {
    ADDON_VERIFICATION_UNAVAILABLE,
    addonQualityOptions,
    sourceVerificationIssue,
    sourceOutputIssue,
    sourceNeedsUpdate,
    inspectSource,
    identifySource,
    initSources,
    useSources,
    type Source,
    type SourceHealth,
  } from '@/desktop/sources';
  import { sourceDetails, sourceDownloadDetail, jioSaavnWarning } from '@/desktop/sourceDetails';
  import { useI18n } from '@/desktop/i18n';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { desktop } from '@/desktop/api';
  import { useAudioOutput, refreshAudioOutputs } from '@/desktop/audioOutput';
  import {
    currentQuality,
    isMeteredConnection,
    useDesktopPreferences,
    usePlatformStatus,
  } from '@/desktop/preferences';
  let {
    embedded = false,
    onBusyChange,
  }: { embedded?: boolean; onBusyChange?: (busy: boolean) => void } = $props();
  const sources = readableStore(useSources),
    preferences = readableStore(useDesktopPreferences),
    platform = readableStore(usePlatformStatus),
    outputs = readableStore(useAudioOutput),
    i18n = useI18n();
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const slideDuration = import.meta.env.MODE === 'test' || prefersReduced ? 0 : 250;
  let url = $state(''),
    busy = $state<string | null>(null),
    problem = $state(''),
    health = $state<Record<string, SourceHealth>>({}),
    open = $state<string | null>(null),
    confirmJio = $state(false),
    editedUrls = $state<Record<string, string>>({});
  $effect(() => {
    onBusyChange?.(busy !== null);
  });
  const addedSources = $derived($sources.sources.filter((source) => source.kind !== 'jiosaavn'));
  const jioSaavn = $derived($sources.sources.find((source) => source.kind === 'jiosaavn'));
  const glyphs = {
    play: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z',
    add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  };
  const rowShell = 'flex min-h-[60px] items-center gap-3.5 px-4 py-2.5',
    number = 'w-[18px] flex-none type-title-3 text-secondary tabular-nums',
    title = 'type-title-3 truncate',
    detail = 'type-callout text-secondary',
    panelButton =
      'inline-flex cursor-pointer items-center gap-1.5 rounded-[12px] bg-quaternary px-2.5 py-[3px] type-callout-emphasized text-primary disabled:cursor-default disabled:opacity-50';
  const focusInput = (node: HTMLInputElement) => node.focus();
  onMount(() => {
    if (desktop) void initSources().catch((e) => (problem = String(e)));
    if (desktop) void refreshAudioOutputs().catch(() => {});
  });
  const probeKey = $derived(
    JSON.stringify([
      addedSources.map((s) => [s.id, s.url, s.manifest?.checkValidLossless]),
      $preferences.values.outputDeviceId,
      $platform.status.outputTransport,
      $outputs.devices,
    ]),
  );
  const ceiling = $derived.by(() => {
    $preferences;
    $platform;
    return currentQuality();
  });
  const connection = $derived.by(() => {
    $preferences;
    $platform;
    return isMeteredConnection() ? 'metered connection' : 'unmetered connection';
  });
  function outputIssue(source: Source) {
    // Subscribe the rows to device selection and OS route changes.
    $preferences;
    $platform;
    $outputs;
    return source.enabled ? sourceOutputIssue(source) : null;
  }
  async function probe(source: Source, live: () => boolean) {
    if (source.enabled && sourceOutputIssue(source)) return;
    const result = await inspectSource(source);
    if (!live()) return;
    const current = useSources.getState().sources.find((s) => s.id === source.id);
    if (current?.url !== source.url) return;
    health = { ...health, [source.id]: result.health };
    if (
      JSON.stringify([current.manifest, current.modules, current.addonOutdated]) !==
      JSON.stringify([result.source.manifest, result.source.modules, result.source.addonOutdated])
    ) {
      await save(
        useSources.getState().sources.map((s) =>
          s.id === source.id
            ? {
                ...s,
                manifest: result.source.manifest,
                modules: result.source.modules,
                addonOutdated: result.source.addonOutdated,
              }
            : s,
        ),
      );
    }
  }
  $effect(() => {
    probeKey;
    let live = true;
    if (desktop)
      for (const source of untrack(() => addedSources)) {
        void untrack(() => probe(source, () => live));
      }
    return () => {
      live = false;
    };
  });
  async function change(next: Source[]) {
    await useSources.getState().setSources(next);
  }
  async function save(next: Source[]) {
    try {
      await change(next);
    } catch (e) {
      problem = String(e);
    }
  }
  async function add() {
    if (!url.trim() || busy) return;
    busy = 'add';
    problem = '';
    try {
      const source = await identifySource(url.trim());
      const current = useSources.getState();
      if (current.sources.some((s) => s.url === source.url))
        throw new Error('This source is already added');
      await change([...current.sources, source]);
      url = '';
      open = null;
    } catch (error) {
      problem = String(error);
    } finally {
      busy = null;
    }
  }
  async function refresh(source: Source) {
    const nextUrl = (editedUrls[source.id] ?? source.url).trim();
    if (nextUrl && nextUrl !== source.url) {
      await save(
        $sources.sources.map((s) => (s.id === source.id ? { ...s, url: nextUrl } : s)),
      );
    }
    const current = useSources.getState().sources.find((s) => s.id === source.id) ?? source;
    busy = current.id;
    problem = '';
    try {
      await probe(current, () => true);
    } catch (e) {
      health = {
        ...health,
        [current.id]: { ok: false, text: e instanceof Error ? e.message : String(e) },
      };
    } finally {
      busy = null;
    }
  }
  function reorderSources(ids: string[]) {
    const current = useSources.getState().sources;
    const byId = new Map(current.map((source) => [source.id, source]));
    void save([
      ...ids.map((id) => byId.get(id)).filter((source): source is Source => !!source),
      ...current.filter((source) => source.kind === 'jiosaavn'),
    ]);
  }
  const patch = (source: Source, settings: Record<string, string>) =>
    void save(
      $sources.sources.map((s) =>
        s.id === source.id ? { ...s, settings: { ...s.settings, ...settings } } : s,
      ),
    );
</script>

{#snippet glyph(name: keyof typeof glyphs, size = 22)}<svg
    class="flex-none"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"><path d={glyphs[name]} /></svg
  >{/snippet}
<div class={embedded ? '' : settingsUi.centered}>
  {#if !embedded}<PageHeader title={i18n.t('source', 'Sources')} />{/if}
  <div class={embedded ? '' : settingsUi.body}>
    <h2 class={`${settingsUi.sectionHeader} !mt-0`}>Sources, tried in this order</h2>
    <section class={settingsUi.group}>
      <ul use:reorder={{ onChange: reorderSources }}>
        {#each addedSources as source, index (source.id)}
          {@const found = health[source.id]}
          {@const expanded = open === source.id}
          {@const awaitingOutput = outputIssue(source)}
          {@const dimmed = !source.enabled || !!awaitingOutput}
          {@const verificationIssue =
            $sources.verificationErrors?.[source.url] ?? sourceVerificationIssue(source)}
          {@const qualities = addonQualityOptions(source)}
          {@const officialAppOnly = !!verificationIssue || found?.text === ADDON_VERIFICATION_UNAVAILABLE}
          {@const status = awaitingOutput ??
            (officialAppOnly ? sourceDetails(source) : source.enabled && ['LOW', 'MEDIUM'].includes(ceiling)
              ? `Skipped on this ${connection} · quality is ${ceiling.toLowerCase()}`
              : found
                ? found.ok
                  ? sourceDetails(source)
                  : found.text
                : null) ??
            (desktop ? 'Checking…' : sourceDetails(source))}
          <li
            class="relative hairline-[76px] bg-[var(--opaqueShelfBG)]"
            data-reorder-id={source.id}
          >
            <div class={rowShell}>
              <span class={`${number} ${dimmed ? 'opacity-40' : ''}`}>{index + 1}</span>
              <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-start"
                aria-expanded={expanded}
                onclick={() => (open = expanded ? null : source.id)}
              >
                <span class={dimmed ? 'opacity-40' : ''}><SettingsRowIcon id="source" /></span>
                <span class={`flex min-w-0 flex-1 flex-col gap-0.5 ${dimmed ? 'opacity-40' : ''}`}>
                  <span class={title}>{source.name}</span>
                  <span
                    class={`${detail} ${awaitingOutput || (!officialAppOnly && found?.rejected) ? '!text-red' : ''}`}
                    role="status">{status}</span
                  >
                  <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span class="flex items-center gap-1 type-footnote text-secondary">
                      {#if sourceDownloadDetail(source) === 'Downloads allowed'}<CircleArrowDown
                          size={14}
                          aria-hidden="true"
                        />
                      {:else}<CloudOff size={14} aria-hidden="true" />{/if}
                      {sourceDownloadDetail(source)}
                    </span>
                    {#if officialAppOnly}
                      <span class="flex items-center gap-1 type-footnote text-red" title={ADDON_VERIFICATION_UNAVAILABLE}>
                        <TriangleAlert size={14} aria-hidden="true" /> Official App Only
                      </span>
                    {/if}
                    {#if sourceNeedsUpdate(source)}
                      <span
                        class="flex items-center gap-1 type-footnote text-red"
                        title="This add-on is out of date. Ask its developer to update it using the latest BitChord add-on docs."
                      >
                        <TriangleAlert size={14} aria-hidden="true" /> Outdated addon
                      </span>
                    {/if}
                  </span>
                </span>
              </button>
              <input
                type="checkbox"
                class={settingsUi.switch}
                aria-label={`Enable ${source.name}`}
                checked={source.enabled}
                onchange={(event) =>
                  save(
                    $sources.sources.map((s) =>
                      s.id === source.id ? { ...s, enabled: event.currentTarget.checked } : s,
                    ),
                  )}
              />
              {#if addedSources.length > 1}<button
                  type="button"
                  class="grid size-7 flex-none cursor-grab touch-none place-items-center rounded-[6px] text-secondary hover:text-primary focus-visible:text-primary active:cursor-grabbing"
                  aria-label={`Reorder ${source.name}. Use the up and down arrow keys.`}
                  data-reorder-handle
                  title="Drag to reorder"><GripHorizontal size={20} /></button
                >{/if}
            </div>
            {#if expanded}<div
                transition:slide={{ duration: slideDuration, easing: cubicOut }}
                class="flex flex-col gap-3 pr-4 pb-3.5 pl-[76px]"
              >
                {#if qualities.length > 1}
                  <div class="flex flex-wrap items-center justify-between gap-4">
                    <span class="type-title-3">Quality</span>
                    <Select
                      label={`${source.name} quality`}
                      value={qualities.find((q) => q.value === source.settings.quality)?.value ??
                        qualities[0]!.value}
                      options={qualities}
                      onChange={(quality) => patch(source, { quality })}
                    />
                  </div>
                {/if}
                {#each source.manifest?.settings?.filter((s) => s.key !== 'quality') ?? [] as setting (setting.key)}
                  {@const value = source.settings[setting.key] ?? String(setting.default ?? '')}
                  {@const label = setting.label || setting.key}
                  <div class="flex flex-wrap items-center justify-between gap-4">
                    <span class="type-title-3">{label}</span>
                    {#if setting.options?.length}<Select
                        {label}
                        {value}
                        options={setting.options.map((o) => ({
                          value: typeof o === 'string' ? o : o.value,
                          label: typeof o === 'string' ? o : o.label || o.value,
                        }))}
                        onChange={(next) => patch(source, { [setting.key]: next })}
                      />
                    {:else}<input
                        class={settingsUi.input}
                        aria-label={label}
                        {value}
                        oninput={(event) =>
                          patch(source, { [setting.key]: event.currentTarget.value })}
                      />{/if}
                  </div>
                {/each}
                <div class="flex items-center gap-2">
                  <input
                    type="url"
                    class="min-w-0 flex-1 rounded-[8px] border-0 bg-quaternary px-2.5 py-[5px] type-callout text-primary placeholder:text-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-key"
                    aria-label={`${source.name} URL`}
                    value={editedUrls[source.id] ?? source.url}
                    spellcheck={false}
                    autocapitalize="none"
                    oninput={(event) => {
                      editedUrls[source.id] = event.currentTarget.value;
                    }}
                    onchange={(event) => {
                      const next = event.currentTarget.value.trim();
                      if (next && next !== source.url) {
                        void save(
                          $sources.sources.map((s) => (s.id === source.id ? { ...s, url: next } : s)),
                        );
                      }
                    }}
                    onkeydown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur();
                      }
                    }}
                  />
                  <button
                    type="button"
                    class={`flex-none ${panelButton}`}
                    aria-label={`Test and refresh ${source.name}`}
                    disabled={!!busy}
                    onclick={() => refresh(source)}><RefreshCw size={13} /> Test</button
                  ><button
                    type="button"
                    class={`flex-none ${panelButton} !text-destructive`}
                    aria-label={`Remove ${source.name}`}
                    onclick={() => {
                      open = null;
                      void save($sources.sources.filter((s) => s.id !== source.id));
                    }}><Trash2 size={13} /> Remove</button
                  >
                </div>
              </div>{/if}
          </li>
        {/each}
        {#if jioSaavn}
          <li class="relative hairline-[76px] bg-[var(--opaqueShelfBG)]">
            <div class={rowShell}>
              <span class={`${number} ${jioSaavn.enabled ? '' : 'opacity-40'}`}
                >{addedSources.length + 1}</span
              >
              <span
                class={`flex min-w-0 flex-1 items-center gap-3.5 ${jioSaavn.enabled ? '' : 'opacity-40'}`}
              >
                <SettingsRowIcon id="output_device" />
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class={title}>JioSaavn</span>
                  <span class={detail}>{jioSaavnWarning}</span>
                </span>
              </span>
              <input
                type="checkbox"
                class={settingsUi.switch}
                aria-label="Enable JioSaavn"
                checked={jioSaavn.enabled}
                onchange={(event) => {
                  if (event.currentTarget.checked) {
                    event.currentTarget.checked = false;
                    confirmJio = true;
                  } else {
                    confirmJio = false;
                    void save(
                      $sources.sources.map((source) =>
                        source.kind === 'jiosaavn' ? { ...source, enabled: false } : source,
                      ),
                    );
                  }
                }}
              />
            </div>
            {#if confirmJio}
              <div
                transition:slide={{ duration: slideDuration, easing: cubicOut }}
                class="flex flex-col gap-3 pr-4 pb-3.5 pl-[76px]"
                role="group"
                aria-label="Confirm JioSaavn"
              >
                <p class={detail}>
                  JioSaavn offers lossy AAC audio up to 320 kbps. Catalogue matching may select a
                  different recording, even when the title and artist agree.
                </p>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class={panelButton}
                    onclick={() => {
                      confirmJio = false;
                      void save(
                        $sources.sources.map((source) =>
                          source.kind === 'jiosaavn' ? { ...source, enabled: true } : source,
                        ),
                      );
                    }}>Enable JioSaavn anyway</button
                  >
                  <button type="button" class={panelButton} onclick={() => (confirmJio = false)}
                    >Cancel</button
                  >
                </div>
              </div>
            {/if}
          </li>
        {/if}
        <li class="relative hairline-[76px] bg-[var(--opaqueShelfBG)]">
          <div class={rowShell}>
            <span class={number}>{$sources.sources.length + 1}</span><span
              class="flex min-w-0 flex-1 items-center gap-3.5"
              >{@render glyph('play')}<span class="flex min-w-0 flex-1 flex-col gap-0.5"
                ><span class={title}>YouTube Music</span><span class={detail}
                  >Lossy · Full catalogue · Radio</span
                ></span
              ></span
            ><span class="type-body-reduced text-secondary">Always on</span>
          </div>
        </li>
        <li class="relative hairline-[76px] bg-[var(--opaqueShelfBG)]">
          <button
            type="button"
            class={`${rowShell} w-full cursor-pointer text-start`}
            aria-expanded={open === 'add'}
            onclick={() => {
              problem = '';
              open = open === 'add' ? null : 'add';
            }}
            ><span class="w-[18px] flex-none"></span><span
              class="flex min-w-0 flex-1 items-center gap-3.5"
              >{@render glyph('add')}<span class="flex min-w-0 flex-1 flex-col gap-0.5"
                ><span class={title}>Add an addon</span><span class={detail}
                  >Point BitChord at an addon server you host or were given a link to</span
                ></span
              ></span
            ></button
          >
          {#if open === 'add'}<form
              transition:slide={{ duration: slideDuration, easing: cubicOut }}
              class="desktop-source-form !pt-0 !pl-[76px]"
              onsubmit={(event) => {
                event.preventDefault();
                void add();
              }}
            >
              <input
                aria-label="Repository or add-on URL"
                placeholder="Repository index or add-on URL"
                bind:value={url}
                spellcheck={false}
                autocapitalize="none"
                use:focusInput
              /><button disabled={!url.trim() || !!busy} type="submit"
                >{busy === 'add' ? 'Checking…' : 'Add Source'}</button
              >
            </form>{/if}
        </li>
      </ul>
    </section>
    <p class={settingsUi.footer}>
      If a source does not have a track or cannot be reached, BitChord tries the next one. Sources
      above YouTube can replace its recording when they return a better version. Accepts the same
      HTTP add-ons and category-based module indexes as Android.
    </p>
    {#if problem}<p class={`${settingsUi.footer} !text-red`} role="alert">{problem}</p>{/if}
  </div>
</div>

<style>
  .desktop-source-form {
    display: flex;
    gap: 8px;
    padding: 14px 16px;
  }
  .desktop-source-form input {
    min-width: 0;
    flex: 1;
    background: var(--systemQuinary);
    border: 0;
    border-radius: 6px;
    padding: 10px 12px;
    color: inherit;
    font: inherit;
    outline-offset: 3px;
  }
  .desktop-source-form button {
    border: 0;
    background: var(--systemQuinary);
    border-radius: 6px;
    padding: 8px 12px;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .desktop-source-form button:hover {
    background: var(--systemQuaternary);
  }
  .desktop-source-form button:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
