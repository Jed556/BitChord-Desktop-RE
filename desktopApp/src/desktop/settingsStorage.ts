import { desktop, readStore, writeStore } from './api';

const KEYS = new Set([
  'bitchord:theme',
  'bitchord:lyrics',
  'bitchord:spotify',
  'bitchord:apple',
  'bitchord:discord',
  'bitchord:desktop-discord',
  'bitchord:video-quality',
  'bitchord:automix',
  'bitchord:automix-performance',
  'bitchord:pinned-playlists',
]);
type Entry = { format: 'json' | 'text'; value: unknown };
type Snapshot = Record<string, Entry>;
let saving = Promise.resolve();

function snapshot(): Snapshot {
  const values: Snapshot = {};
  for (const key of KEYS) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    try {
      values[key] = { format: 'json', value: JSON.parse(raw) };
    } catch {
      values[key] = { format: 'text', value: raw };
    }
  }
  return values;
}

/** Run before importing stores, so their initial state comes from settings.json. */
export async function initializeSettingsStorage() {
  if (!desktop) return () => {};
  const saved = await readStore<Snapshot>('renderer');
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const key of KEYS) {
      const entry = saved[key];
      if (!entry) localStorage.removeItem(key);
      else if (entry.format === 'text' && typeof entry.value === 'string')
        localStorage.setItem(key, entry.value);
      else if (entry.format === 'json') localStorage.setItem(key, JSON.stringify(entry.value));
    }
  } else {
    await writeStore('renderer', snapshot());
  }

  const storagePrototype = Object.getPrototypeOf(localStorage) as Storage;
  const originalSet = storagePrototype.setItem;
  const originalRemove = storagePrototype.removeItem;
  const originalClear = storagePrototype.clear;
  let queued = false;
  let lastSnapshot = JSON.stringify(snapshot());
  const persist = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const values = snapshot();
      const serialized = JSON.stringify(values);
      if (serialized === lastSnapshot) return;
      lastSnapshot = serialized;
      saving = saving.catch(() => {}).then(() => writeStore('renderer', values));
      void saving.catch((error) => {
        lastSnapshot = '';
        console.error('Could not save desktop settings:', error);
      });
    });
  };
  storagePrototype.setItem = function (key, value) {
    originalSet.call(this, key, value);
    if (KEYS.has(key)) persist();
  };
  storagePrototype.removeItem = function (key) {
    originalRemove.call(this, key);
    if (KEYS.has(key)) persist();
  };
  storagePrototype.clear = function () {
    originalClear.call(this);
    persist();
  };
  return () => {
    storagePrototype.setItem = originalSet;
    storagePrototype.removeItem = originalRemove;
    storagePrototype.clear = originalClear;
  };
}
