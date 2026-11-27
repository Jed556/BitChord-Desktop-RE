import { observe } from '@/lib/reactivity.svelte';
import { useDialogStore } from './dialogStore';
import { dialogManager } from './dialogManager';

/**
 * Access reactive dialog state and manager methods during Svelte initialization.
 */
export function useDialog() {
  const store = observe(useDialogStore);

  return {
    get dialogs() {
      return store.current.dialogs;
    },
    get activeDialog() {
      return store.current.dialogs.at(-1);
    },
    get isOpen() {
      return store.current.dialogs.length > 0;
    },
    show: dialogManager.show,
    alert: dialogManager.alert,
    confirm: dialogManager.confirm,
    prompt: dialogManager.prompt,
    custom: dialogManager.custom,
    close: dialogManager.close,
    closeAll: dialogManager.closeAll,
    update: dialogManager.update,
  };
}
