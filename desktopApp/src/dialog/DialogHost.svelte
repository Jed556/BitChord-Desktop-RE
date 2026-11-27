<script lang="ts">
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDialogStore } from './dialogStore';
  import type { DialogAction } from './types';
  import { liquidGlass } from '@/desktop/glass';
  const store = readableStore(useDialogStore);
  const dialog = $derived($store.dialogs.at(-1));
  let modal = $state<HTMLDialogElement>();
  let value = $state(''),
    problem = $state(''),
    pending = $state(false);
  $effect(() => {
    if (dialog) {
      value = dialog.prompt?.defaultValue ?? '';
      problem = '';
      if (modal && !modal.open) modal.showModal();
    } else if (modal?.open) modal.close();
  });
  const close = (result?: unknown) => useDialogStore.getState().close(dialog?.id, result);
  const helpers = $derived({ close, dialogId: dialog?.id ?? '' });
  const actions = $derived(
    dialog?.actions ??
      [dialog?.secondaryAction, dialog?.primaryAction].filter(
        (action): action is DialogAction | string => !!action,
      ),
  );
  async function act(action: DialogAction | string) {
    if (typeof action === 'string') {
      close(true);
      return;
    }
    pending = true;
    problem = '';
    try {
      const result = await action.onClick?.(helpers);
      if (result !== false) close(true);
    } catch (error) {
      problem = String(error);
    } finally {
      pending = false;
    }
  }
  function submit() {
    const error = dialog?.prompt?.validate?.(value);
    if (error) problem = error;
    else close(value);
  }
</script>

<dialog
  bind:this={modal}
  use:liquidGlass
  class="dialog"
  aria-label={dialog?.ariaLabel ?? (typeof dialog?.title === 'string' ? dialog.title : 'Dialog')}
  oncancel={(event) => {
    event.preventDefault();
    if (dialog?.closeOnEscape !== false) close(null);
  }}
  onclick={(event) => {
    if (event.target === modal && dialog?.closeOnBackdropClick !== false) close(null);
  }}
  onkeydown={() => {}}
>
  {#if dialog}<div
      class="dialog-content"
      style:max-width={typeof dialog.maxWidth === 'number'
        ? `${dialog.maxWidth}px`
        : dialog.maxWidth}
    >
      <div class="section-heading">
        <h2>
          {#if typeof dialog.title === 'function'}{@render dialog.title(
              helpers,
            )}{:else}{dialog.title}{/if}
        </h2>
        {#if dialog.showCloseButton !== false}<button
            aria-label="Close dialog"
            onclick={() => close(null)}>×</button
          >{/if}
      </div>
      {#if typeof dialog.subtitle === 'function'}{@render dialog.subtitle(
          helpers,
        )}{:else if dialog.subtitle}<p class="muted">{dialog.subtitle}</p>{/if}
      {#if dialog.component}{@render dialog.component(
          helpers,
        )}{:else if typeof dialog.content === 'function'}{@render dialog.content(
          helpers,
        )}{:else if dialog.content}<p>{dialog.content}</p>{/if}
      {#if dialog.prompt}<form
          onsubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <p>{typeof dialog.prompt.message === 'string' ? dialog.prompt.message : ''}</p>
          <input
            aria-label={dialog.prompt.placeholder ?? 'Your response'}
            type={dialog.prompt.inputType ?? 'text'}
            placeholder={dialog.prompt.placeholder}
            bind:value
          />
          <div class="button-row">
            <button type="button" class="secondary" onclick={() => close(null)}
              >{dialog.prompt.cancelText ?? 'Cancel'}</button
            ><button class="primary" type="submit">{dialog.prompt.confirmText ?? 'Confirm'}</button>
          </div>
        </form>{/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
      <div class="button-row">
        {#each actions as action}<button
            class={typeof action === 'string' || action.variant === 'primary'
              ? 'primary'
              : 'secondary'}
            disabled={pending || (typeof action !== 'string' && action.disabled)}
            onclick={() => act(action)}
            >{#if typeof action === 'string'}{action}{:else if typeof action.label === 'function'}{@render action.label(
                helpers,
              )}{:else}{action.label}{/if}</button
          >{/each}
      </div>
    </div>{/if}
</dialog>
