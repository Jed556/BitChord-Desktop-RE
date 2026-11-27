import { createStore as create } from 'zustand/vanilla';
import type { DialogItem, DialogOptions } from './types';

let nextDialogIndex = 1;

interface DialogStoreState {
  dialogs: DialogItem[];
  open: (options: DialogOptions, resolve?: (val: any) => void, reject?: (reason?: any) => void) => string;
  close: (id?: string, result?: unknown) => void;
  closeAll: () => void;
  update: (id: string, updates: Partial<DialogOptions>) => void;
}

export const useDialogStore = create<DialogStoreState>()((set, get) => ({
  dialogs: [],

  open: (options, resolve, reject) => {
    const id = options.id || `dialog_${Date.now()}_${nextDialogIndex++}`;
    const item: DialogItem = {
      ...options,
      id,
      resolve,
      reject,
    };

    set((state) => ({
      dialogs: [...state.dialogs.filter((d) => d.id !== id), item],
    }));

    return id;
  },

  close: (id, result) => {
    const state = get();
    if (state.dialogs.length === 0) return;

    const target = id
      ? state.dialogs.find((d) => d.id === id)
      : state.dialogs[state.dialogs.length - 1];

    if (!target) return;

    // Remove from state before invoking callbacks to prevent re-entrant close() loops
    set((s) => ({
      dialogs: s.dialogs.filter((d) => d.id !== target.id),
    }));

    try {
      target.resolve?.(result);
      target.onClose?.(result);
    } catch {
      // Safe guard against errors in onClose callbacks
    }
  },

  closeAll: () => {
    const { dialogs } = get();
    set({ dialogs: [] });
    for (const d of dialogs) {
      try {
        d.resolve?.(null);
        d.onClose?.(null);
      } catch {
        // Safe guard
      }
    }
  },

  update: (id, updates) => {
    set((state) => ({
      dialogs: state.dialogs.map((d) => (d.id === id ? { ...d, ...updates } : d)),
    }));
  },
}));
