import type { DialogContent } from './types';
import { useDialogStore } from './dialogStore';
import type {
  AlertOptions,
  ConfirmOptions,
  DialogAction,
  DialogItem,
  DialogOptions,
  PromptOptions,
} from './types';

/**
 * AutoMIDIPlayer-style unified Dialog Manager.
 * Allows triggering alert, confirmation, prompt, and custom dialogs imperatively
 * from anywhere in the app with smooth scale-in & fade-in animations.
 */
export const dialogManager = {
  /**
   * Opens a dialog with custom options and returns a Promise that resolves
   * when the dialog is dismissed or an action is chosen.
   */
  show<T = unknown>(options: DialogOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      useDialogStore.getState().open(options, resolve, reject);
    });
  },

  /**
   * Displays an alert dialog with a single confirm/dismiss button.
   */
  alert(messageOrOptions: string | AlertOptions): Promise<void> {
    const opts: AlertOptions =
      typeof messageOrOptions === 'string' ? { message: messageOrOptions } : messageOrOptions;

    const primaryAction: DialogAction = {
      id: 'ok',
      label: opts.buttonText ?? 'OK',
      variant: 'primary',
      autoFocus: true,
      onClick: ({ close }) => {
        close(true);
        return false;
      },
    };

    return new Promise<void>((resolve) => {
      useDialogStore.getState().open(
        {
          ...opts,
          title: opts.title ?? 'Alert',
          content: opts.message ?? opts.content,
          primaryAction,
          role: 'alertdialog',
          onClose: opts.onClose,
        },
        () => resolve(),
      );
    });
  },

  /**
   * Displays a confirmation dialog (e.g. Cancel / Confirm).
   * Resolves true if confirmed, false if cancelled or dismissed.
   */
  confirm(messageOrOptions: string | ConfirmOptions): Promise<boolean> {
    const opts: ConfirmOptions =
      typeof messageOrOptions === 'string' ? { message: messageOrOptions } : messageOrOptions;

    const primaryAction: DialogAction = {
      id: 'confirm',
      label: opts.confirmText ?? 'Confirm',
      variant: opts.danger ? 'danger' : 'primary',
      autoFocus: true,
      onClick: ({ close }) => {
        close(true);
        return false;
      },
    };

    const secondaryAction: DialogAction = {
      id: 'cancel',
      label: opts.cancelText ?? 'Cancel',
      variant: 'secondary',
      onClick: ({ close }) => {
        close(false);
        return false;
      },
    };

    return new Promise<boolean>((resolve) => {
      useDialogStore.getState().open(
        {
          ...opts,
          title: opts.title ?? 'Confirm',
          content: opts.message ?? opts.content,
          primaryAction,
          secondaryAction,
          role: 'alertdialog',
          onClose: opts.onClose,
        },
        (val) => resolve(val === true),
      );
    });
  },

  /**
   * Displays a prompt dialog with a text input.
   * Resolves with the entered text or null if cancelled.
   */
  prompt(options: PromptOptions): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      const id = useDialogStore.getState().open(
        {
          id: options.id,
          title: options.title ?? 'Input',
          subtitle: options.subtitle,
          icon: options.icon,
          maxWidth: options.maxWidth ?? 420,
          showCloseButton: options.showCloseButton ?? true,
          closeOnBackdropClick: options.closeOnBackdropClick ?? true,
          closeOnEscape: options.closeOnEscape ?? true,
          prompt: options,
          onClose: (result) => {
            options.onClose?.(result);
            resolve(typeof result === 'string' ? result : null);
          },
        },
        (val) => resolve(typeof val === 'string' ? val : null),
      );
    });
  },

  /**
   * Opens a custom component dialog.
   */
  custom<T = unknown>(
    component: Exclude<DialogContent, string>,
    options?: Partial<DialogOptions>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      useDialogStore.getState().open(
        {
          ...options,
          component: component as any,
        },
        resolve,
        reject,
      );
    });
  },

  /**
   * Closes a dialog by id, or the topmost dialog if id is not specified.
   */
  close(id?: string, result?: unknown): void {
    useDialogStore.getState().close(id, result);
  },

  /**
   * Closes all currently open dialogs.
   */
  closeAll(): void {
    useDialogStore.getState().closeAll();
  },

  /**
   * Updates options on an active dialog.
   */
  update(id: string, updates: Partial<DialogOptions>): void {
    useDialogStore.getState().update(id, updates);
  },

  /**
   * Returns whether a dialog (or any dialog if id is omitted) is currently open.
   */
  isOpen(id?: string): boolean {
    const { dialogs } = useDialogStore.getState();
    if (!id) return dialogs.length > 0;
    return dialogs.some((d) => d.id === id);
  },

  /**
   * Returns the topmost active dialog item, if any.
   */
  getActive(): DialogItem | undefined {
    const { dialogs } = useDialogStore.getState();
    return dialogs[dialogs.length - 1];
  },
};

if (import.meta.env.DEV && typeof window !== 'undefined') {
  Object.assign(window, { __bcDialog: dialogManager });
}
