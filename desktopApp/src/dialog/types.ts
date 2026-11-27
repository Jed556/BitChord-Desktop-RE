import type { Snippet } from 'svelte';
export type DialogContent =
  string | Snippet<[{ close: (result?: unknown) => void; dialogId: string }]>;

export type DialogVariant = 'default' | 'confirmation' | 'alert' | 'danger' | 'success';

export interface DialogAction {
  id?: string;
  label: DialogContent;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  autoFocus?: boolean;
  disabled?: boolean;
  onClick?: (helpers: {
    close: (result?: unknown) => void;
    dialogId: string;
  }) => boolean | void | Promise<boolean | void>;
}

export interface DialogOptions {
  id?: string;
  title?: DialogContent;
  subtitle?: DialogContent;
  content?: DialogContent;
  icon?: DialogContent;
  variant?: DialogVariant;
  prompt?: PromptOptions;

  /** Primary confirm/ok button */
  primaryAction?: DialogAction | string;
  /** Secondary cancel button */
  secondaryAction?: DialogAction | string;
  /** Custom list of actions in footer */
  actions?: DialogAction[];

  /** Display the 'X' button in top right (default: true) */
  showCloseButton?: boolean;
  /** Dismiss when clicking the backdrop (default: true) */
  closeOnBackdropClick?: boolean;
  /** Dismiss when pressing Escape key (default: true) */
  closeOnEscape?: boolean;

  /** Maximum width class or style, e.g. 480 or 'max-w-md' (default: 'min(500px, calc(100vw - 32px))') */
  maxWidth?: string | number;
  /** Additional class names */
  className?: string;
  surfaceClassName?: string;
  backdropClassName?: string;

  /** ARIA accessibility properties */
  role?: 'dialog' | 'alertdialog';
  ariaLabel?: string;
  ariaDescribedBy?: string;

  /** Callback fired when dialog is closed */
  onClose?: (result?: unknown) => void;

  /** Custom component render */
  component?: Exclude<DialogContent, string>;
}

export interface DialogItem extends DialogOptions {
  id: string;
  resolve?: (value: any) => void;
  reject?: (reason?: any) => void;
}

export interface AlertOptions extends Omit<
  DialogOptions,
  'actions' | 'primaryAction' | 'secondaryAction'
> {
  message?: DialogContent;
  buttonText?: string;
}

export interface ConfirmOptions extends Omit<
  DialogOptions,
  'actions' | 'primaryAction' | 'secondaryAction'
> {
  message?: DialogContent;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface PromptOptions extends Omit<
  DialogOptions,
  'actions' | 'primaryAction' | 'secondaryAction' | 'content'
> {
  message?: DialogContent;
  defaultValue?: string;
  placeholder?: string;
  inputType?: 'text' | 'password' | 'email' | 'url' | 'number';
  confirmText?: string;
  cancelText?: string;
  validate?: (value: string) => string | null | undefined;
}
