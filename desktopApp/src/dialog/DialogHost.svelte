<script lang="ts">
  import Modal from '@/components/Modal.svelte';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useDialogStore } from './dialogStore';
  import type { DialogAction, DialogItem } from './types';
  const store = readableStore(useDialogStore);
  const dialog = $derived($store.dialogs.at(-1));
  let value = $state(''),
    problem = $state(''),
    pending = $state(false);
  let lastDialogId: string | undefined;
  $effect(() => {
    const current = dialog;
    if (current && current.id !== lastDialogId) {
      lastDialogId = current.id;
      value = current.prompt?.defaultValue ?? '';
      problem = '';
      pending = false;
    } else if (!current) {
      lastDialogId = undefined;
    }
  });
  const close = (id: string, result?: unknown) => useDialogStore.getState().close(id, result);
  const helpersFor = (item: DialogItem) => ({
    close: (result?: unknown) => close(item.id, result),
    dialogId: item.id,
  });
  const actionsFor = (item: DialogItem) =>
    item.actions ??
    [item.secondaryAction, item.primaryAction].filter(
      (action): action is DialogAction | string => !!action,
    );
  async function act(item: DialogItem, action: DialogAction | string) {
    if (typeof action === 'string') {
      close(item.id, true);
      return;
    }
    pending = true;
    problem = '';
    try {
      const result = await action.onClick?.(helpersFor(item));
      if (result !== false) close(item.id, true);
    } catch (error) {
      problem = String(error);
    } finally {
      pending = false;
    }
  }
  function submit(item: DialogItem) {
    const error = item.prompt?.validate?.(value);
    if (error) problem = error;
    else close(item.id, value);
  }
</script>

{#each $store.dialogs.slice(-1) as activeDialog (activeDialog.id)}
  {@const helpers = helpersFor(activeDialog)}
  {@const actions = actionsFor(activeDialog)}
  <Modal
    label={activeDialog.ariaLabel ??
      (typeof activeDialog.title === 'string' ? activeDialog.title : 'Dialog')}
    role={activeDialog.role ?? 'dialog'}
    closeOnEscape={activeDialog.closeOnEscape !== false}
    closeOnBackdropClick={activeDialog.closeOnBackdropClick !== false}
    onClose={() => close(activeDialog.id, null)}
    class={`dialog overflow-y-auto ${activeDialog.surfaceClassName ?? ''}`.trim()}
  >
    <div
      class="dialog-content"
      style:max-width={typeof activeDialog.maxWidth === 'number'
        ? `${activeDialog.maxWidth}px`
        : activeDialog.maxWidth}
    >
      <div class="section-heading">
        <h2>
          {#if typeof activeDialog.title === 'function'}{@render activeDialog.title(
              helpers,
            )}{:else}{activeDialog.title}{/if}
        </h2>
        {#if activeDialog.showCloseButton !== false}<button
            aria-label="Close dialog"
            onclick={() => close(activeDialog.id, null)}>×</button
          >{/if}
      </div>
      {#if typeof activeDialog.subtitle === 'function'}{@render activeDialog.subtitle(
          helpers,
        )}{:else if activeDialog.subtitle}<p class="muted">{activeDialog.subtitle}</p>{/if}
      {#if activeDialog.component}{@render activeDialog.component(
          helpers,
        )}{:else if typeof activeDialog.content === 'function'}{@render activeDialog.content(
          helpers,
        )}{:else if activeDialog.content}<p>{activeDialog.content}</p>{/if}
      {#if activeDialog.prompt}<form
          onsubmit={(event) => {
            event.preventDefault();
            submit(activeDialog);
          }}
        >
          <p>{typeof activeDialog.prompt.message === 'string' ? activeDialog.prompt.message : ''}</p>
          <input
            aria-label={activeDialog.prompt.placeholder ?? 'Your response'}
            type={activeDialog.prompt.inputType ?? 'text'}
            placeholder={activeDialog.prompt.placeholder}
            bind:value
          />
          <div class="button-row">
            <button type="button" class="secondary" onclick={() => close(activeDialog.id, null)}
              >{activeDialog.prompt.cancelText ?? 'Cancel'}</button
            ><button class="primary" type="submit"
              >{activeDialog.prompt.confirmText ?? 'Confirm'}</button
            >
          </div>
        </form>{/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
      <div class="button-row">
        {#each actions as action}<button
            class={typeof action === 'string' || action.variant === 'primary'
              ? 'primary'
              : 'secondary'}
            disabled={pending || (typeof action !== 'string' && action.disabled)}
            onclick={() => act(activeDialog, action)}
            >{#if typeof action === 'string'}{action}{:else if typeof action.label === 'function'}{@render action.label(
                helpers,
              )}{:else}{action.label}{/if}</button
          >{/each}
      </div>
    </div>
  </Modal>
{/each}
