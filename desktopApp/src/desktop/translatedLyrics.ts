import { observe, read, type Value } from '@/lib/reactivity.svelte';
import { useQuery } from '@/lib/query';
import { ttmlTime } from '@/lyrics/parse';
import { createStore as create } from 'zustand/vanilla';
import { nativeJson } from './api';
import { LANGUAGES, effectiveLanguage } from './i18n';
import { preferences, useDesktopPreferences } from './preferences';

export function canonicalLanguage(tag: string): string {
  const lower = tag.toLowerCase().replace(/_/g, '-');
  if (lower === 'iw') return 'he';
  if (lower === 'in') return 'id';
  if (lower === 'ji') return 'yi';
  if (lower === 'zh-cn' || lower === 'zh-hans') return 'zh-Hans';
  if (lower === 'zh-tw' || lower === 'zh-hant' || lower === 'zh-hk') return 'zh-Hant';
  return lower.split('-')[0] || lower;
}

export function isSameLanguage(first: string, second: string): boolean {
  if (!first || !second) return false;
  return canonicalLanguage(first) === canonicalLanguage(second);
}

export function languageDisplayName(code: string): string {
  const canonical = canonicalLanguage(code);
  const found = LANGUAGES.find((l) => canonicalLanguage(l.value) === canonical);
  if (found && found.label !== 'System') return found.label;
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'language' });
    return dn.of(canonical) || code;
  } catch {
    return code;
  }
}

export function hasNonLatinLetters(texts: string[]): boolean {
  for (const text of texts) {
    if (
      /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\p{scx=Cyrillic}\p{scx=Deva}\p{scx=Arab}\p{scx=Hebr}\p{scx=Thai}\p{scx=Greek}]/u.test(
        text,
      )
    ) {
      return true;
    }
  }
  return false;
}

export type LyricsTranslationFetchResult =
  | { type: 'same-language'; language: string; targetLanguage: string }
  | { type: 'translated'; translations: string[]; sourceLanguage: string; targetLanguage: string }
  | { type: 'error' };

export type LyricsRomanizationFetchResult =
  | { type: 'already-romanized' }
  | { type: 'romanized'; romanizations: string[] }
  | { type: 'error' };

const REQUEST_TIMEOUT_MS = 8000;

async function fetchWithTimeout<T>(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Translation request timed out')), timeoutMs);
  });
  try {
    return await Promise.race([nativeJson<T>(url), timeoutPromise]);
  } finally {
    clearTimeout(timer!);
  }
}

export async function fetchLyricsTranslation(
  lines: string[],
  targetLanguage: string,
): Promise<LyricsTranslationFetchResult> {
  if (!lines.length) return { type: 'error' };

  const slots: { index: number; text: string }[] = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      slots.push({ index, text: trimmed });
    }
  });

  if (!slots.length) return { type: 'same-language', language: '', targetLanguage };

  const target = targetLanguage === 'zh-Hant' ? 'zh-TW' : targetLanguage;
  const translations: string[] = new Array(lines.length).fill('');
  let detectedSource = '';

  for (let at = 0; at < slots.length;) {
    const batch: { index: number; text: string }[] = [];
    let size = 0;
    let encodedSize = 0;
    while (at < slots.length) {
      const slot = slots[at]!;
      const nextSize = size + slot.text.length + 1;
      const nextEncoded = encodedSize + encodeURIComponent(slot.text).length + 3;
      if (batch.length > 0 && (nextSize > 2000 || nextEncoded > 1800)) break;
      batch.push(slot);
      size = nextSize;
      encodedSize = nextEncoded;
      at++;
    }

    const payload = batch.map((s) => s.text).join('\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(payload)}`;

    try {
      const response = await fetchWithTimeout<unknown[]>(url);
      if (!Array.isArray(response) || !Array.isArray(response[0])) {
        return { type: 'error' };
      }

      if (!detectedSource && typeof response[2] === 'string') {
        detectedSource = response[2];
      }

      const segments = response[0] as unknown[][];
      const combined = segments.map((seg) => String(seg[0] ?? '')).join('');
      const parts = combined.split('\n');

      if (parts.length === batch.length) {
        batch.forEach((slot, i) => {
          translations[slot.index] = parts[i]?.trim() ?? '';
        });
      } else {
        const CHUNK_SIZE = 6;
        for (let i = 0; i < batch.length; i += CHUNK_SIZE) {
          const chunk = batch.slice(i, i + CHUNK_SIZE);
          await Promise.all(
            chunk.map(async (slot) => {
              try {
                const singleUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(slot.text)}`;
                const singleRes = await fetchWithTimeout<unknown[]>(singleUrl, 5000);
                if (Array.isArray(singleRes) && Array.isArray(singleRes[0])) {
                  const segs = singleRes[0] as unknown[][];
                  translations[slot.index] = segs
                    .map((s) => String(s[0] ?? ''))
                    .join('')
                    .trim();
                  if (!detectedSource && typeof singleRes[2] === 'string') {
                    detectedSource = singleRes[2];
                  }
                }
              } catch {
                translations[slot.index] = slot.text;
              }
            }),
          );
        }
      }
    } catch {
      return { type: 'error' };
    }
  }

  if (detectedSource && isSameLanguage(detectedSource, target)) {
    return { type: 'same-language', language: detectedSource, targetLanguage };
  }

  return { type: 'translated', translations, sourceLanguage: detectedSource, targetLanguage };
}

export async function fetchLyricsRomanization(
  lines: string[],
): Promise<LyricsRomanizationFetchResult> {
  if (!lines.length) return { type: 'error' };

  if (!hasNonLatinLetters(lines)) {
    return { type: 'already-romanized' };
  }

  const slots: { index: number; text: string }[] = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      slots.push({ index, text: trimmed });
    }
  });

  if (!slots.length) return { type: 'already-romanized' };

  const romanizations: string[] = new Array(lines.length).fill('');

  for (let at = 0; at < slots.length;) {
    const batch: { index: number; text: string }[] = [];
    let size = 0;
    let encodedSize = 0;
    while (at < slots.length) {
      const slot = slots[at]!;
      const nextSize = size + slot.text.length + 1;
      const nextEncoded = encodedSize + encodeURIComponent(slot.text).length + 3;
      if (batch.length > 0 && (nextSize > 2000 || nextEncoded > 1800)) break;
      batch.push(slot);
      size = nextSize;
      encodedSize = nextEncoded;
      at++;
    }

    const payload = batch.map((s) => s.text).join('\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=rm&q=${encodeURIComponent(payload)}`;

    try {
      const response = await fetchWithTimeout<unknown[]>(url);
      if (!Array.isArray(response) || !Array.isArray(response[0])) {
        return { type: 'error' };
      }

      const segments = response[0] as unknown[][];
      const romanizedBody = segments
        .map((seg) => {
          const val = seg[3] ?? seg[2];
          return typeof val === 'string' && val.trim() ? val : String(seg[0] ?? '');
        })
        .join('');
      const parts = romanizedBody.split('\n');

      if (parts.length === batch.length) {
        batch.forEach((slot, i) => {
          romanizations[slot.index] = parts[i]?.trim() ?? '';
        });
      } else {
        const CHUNK_SIZE = 6;
        for (let i = 0; i < batch.length; i += CHUNK_SIZE) {
          const chunk = batch.slice(i, i + CHUNK_SIZE);
          await Promise.all(
            chunk.map(async (slot) => {
              try {
                const singleUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=rm&q=${encodeURIComponent(slot.text)}`;
                const singleRes = await fetchWithTimeout<unknown[]>(singleUrl, 5000);
                if (Array.isArray(singleRes) && Array.isArray(singleRes[0])) {
                  const segs = singleRes[0] as unknown[][];
                  romanizations[slot.index] = segs
                    .map((s) => {
                      const val = s[3] ?? s[2];
                      return typeof val === 'string' && val.trim() ? val : String(s[0] ?? '');
                    })
                    .join('')
                    .trim();
                }
              } catch {
                romanizations[slot.index] = slot.text;
              }
            }),
          );
        }
      }
    } catch {
      return { type: 'error' };
    }
  }

  return { type: 'romanized', romanizations };
}

const MAX_LYRICS_CACHE_ENTRIES = 32;
const translationCache = new Map<string, LyricsTranslationFetchResult>();
const romanizationCache = new Map<string, LyricsRomanizationFetchResult>();
const translationSourceLines = new Map<string, string[]>();
const romanizationSourceLines = new Map<string, string[]>();
let activeTranslationSeq = 0;
let activeRomanizationSeq = 0;

function setBounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_LYRICS_CACHE_ENTRIES) {
    map.delete(map.keys().next().value!);
  }
}

export function clearTranslatedLyricsCache(): void {
  translationCache.clear();
  romanizationCache.clear();
  translationSourceLines.clear();
  romanizationSourceLines.clear();
}

export function clearTranslationCachesForTesting() {
  clearTranslatedLyricsCache();
  activeTranslationSeq = 0;
  activeRomanizationSeq = 0;
}

function paragraphKey(p: Element): string {
  return (
    p.getAttribute('itunes:key') ||
    p.getAttributeNS('http://music.apple.com/lyric-ttml-internal', 'key') ||
    p.getAttributeNS('http://lrc.red/lyric-ttml-internal', 'key') ||
    p.getAttribute('xml:id') ||
    ''
  );
}

function paragraphBeginMs(p: Element): number | null {
  const own = ttmlTime(p.getAttribute('begin'));
  if (own !== null) return own;
  for (const span of Array.from(p.getElementsByTagName('span'))) {
    const t = ttmlTime(span.getAttribute('begin'));
    if (t !== null) return t;
  }
  return null;
}

/**
 * Extracts embedded TTML `<translation>` lines when its `xml:lang` matches
 * `targetLanguage`, aligned to `lines` (which may include blank gap entries).
 */
export function extractTtmlTranslation(
  ttml: string,
  lines: string[],
  targetLanguage: string,
): string[] | null {
  if (!ttml || !lines.length) return null;
  try {
    const doc = new DOMParser().parseFromString(ttml, 'text/xml');
    if (doc.getElementsByTagName('parsererror').length) return null;

    const matchingNode = Array.from(doc.getElementsByTagName('translation')).find((node) => {
      const lang = node.getAttribute('xml:lang') || node.getAttribute('lang') || '';
      return Boolean(lang && isSameLanguage(lang, targetLanguage));
    });
    if (!matchingNode) return null;

    const textMap = new Map<string, string>();
    for (const textNode of Array.from(matchingNode.getElementsByTagName('text'))) {
      const key = textNode.getAttribute('for')?.trim();
      const val = textNode.textContent?.trim();
      if (key && val) textMap.set(key, val);
    }
    if (!textMap.size) return null;

    const sungParagraphs: { beginMs: number; key: string }[] = [];
    for (const p of Array.from(doc.getElementsByTagName('p'))) {
      const beginMs = paragraphBeginMs(p);
      const text = p.textContent?.trim() ?? '';
      if (beginMs === null || !text) continue;
      sungParagraphs.push({ beginMs, key: paragraphKey(p) });
    }
    sungParagraphs.sort((a, b) => a.beginMs - b.beginMs);

    const sungLineIndices: number[] = [];
    lines.forEach((line, idx) => {
      if (line.trim()) sungLineIndices.push(idx);
    });

    const out = new Array<string>(lines.length).fill('');
    let matched = 0;

    if (sungParagraphs.length === lines.length) {
      sungParagraphs.forEach((p, idx) => {
        const translated = p.key ? textMap.get(p.key) : undefined;
        if (translated) {
          out[idx] = translated;
          matched++;
        }
      });
    } else if (sungParagraphs.length === sungLineIndices.length) {
      sungParagraphs.forEach((p, idx) => {
        const translated = p.key ? textMap.get(p.key) : undefined;
        if (translated) {
          out[sungLineIndices[idx]!] = translated;
          matched++;
        }
      });
    } else {
      return null;
    }

    return matched > 0 ? out : null;
  } catch {
    return null;
  }
}

function alignAlternatesToElementLines(
  values: string[],
  sourceLines: string[] | null,
  elementLinesCount: number,
): string[] {
  if (values.length === elementLinesCount || !sourceLines || sourceLines.length !== values.length) {
    return values;
  }
  const sungValues = values.filter((_, idx) => Boolean(sourceLines[idx]?.trim()));
  return sungValues.length === elementLinesCount ? sungValues : values;
}
// Keep the renderer's lyrics array and line objects intact when adding
// alternates. Changing only showTranslation/showRomanization lets am-lyrics
// capture the old layout and anchor the current line during its reflow.
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export type LyricsDisplayMode = 'original' | 'translated' | 'romanized';

export interface LyricsTranslationStore {
  mode: LyricsDisplayMode;
  translationEnabled: boolean;
  romanizationEnabled: boolean;
  isTranslating: boolean;
  isRomanizing: boolean;
  statusText: string | null;
  toastMessage: string | null;
  currentTrackId: string | null;
  translations: string[] | null;
  romanizations: string[] | null;
  translationSourceLines: string[] | null;
  romanizationSourceLines: string[] | null;
  setTrack: (trackId: string | null) => void;
  applyToElement: (element: HTMLElement | null) => void;
  ensureTranslation: (
    element: HTMLElement | null,
    lines: string[],
    trackId?: string,
    ttml?: string,
  ) => Promise<void>;
  ensureRomanization: (
    element: HTMLElement | null,
    lines: string[],
    trackId?: string,
  ) => Promise<void>;
  toggleTranslation: (
    element: HTMLElement | null,
    lines: string[],
    trackId?: string,
    ttml?: string,
  ) => Promise<void>;
  toggleRomanization: (
    element: HTMLElement | null,
    lines: string[],
    trackId?: string,
  ) => Promise<void>;
  clearToast: () => void;
}

function showLyricsToast(message: string) {
  if (useLyricsTranslationStore.getState().statusText === message) return;
  useLyricsTranslationStore.setState({ statusText: message, toastMessage: message });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => useLyricsTranslationStore.setState({ toastMessage: null }), 2600);
}

export const useLyricsTranslationStore = create<LyricsTranslationStore>()((set, get) => ({
  mode: 'original',
  translationEnabled: false,
  romanizationEnabled: false,
  isTranslating: false,
  isRomanizing: false,
  statusText: null,
  toastMessage: null,
  currentTrackId: null,
  translations: null,
  romanizations: null,
  translationSourceLines: null,
  romanizationSourceLines: null,

  setTrack: (trackId) => {
    if (get().currentTrackId !== trackId) {
      activeTranslationSeq++;
      activeRomanizationSeq++;
      if (toastTimer) clearTimeout(toastTimer);
      const { translationEnabled, romanizationEnabled, mode } = get();
      const activeMode: LyricsDisplayMode =
        translationEnabled && mode === 'translated'
          ? 'translated'
          : romanizationEnabled && mode === 'romanized'
            ? 'romanized'
            : translationEnabled
              ? 'translated'
              : romanizationEnabled
                ? 'romanized'
                : 'original';

      set({
        currentTrackId: trackId,
        mode: activeMode,
        statusText: null,
        toastMessage: null,
        isTranslating: false,
        isRomanizing: false,
        translations: null,
        romanizations: null,
        translationSourceLines: null,
        romanizationSourceLines: null,
      });
    }
  },

  clearToast: () => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: null });
  },

  applyToElement: (element) => {
    if (!element) return;
    const store = get();
    const showTranslation = Boolean(store.translationEnabled && store.translations);
    const showRomanization = Boolean(store.romanizationEnabled && store.romanizations);
    const elLyrics = (element as any).lyrics;
    if (Array.isArray(elLyrics)) {
      if (store.translations) {
        const aligned = alignAlternatesToElementLines(
          store.translations,
          store.translationSourceLines,
          elLyrics.length,
        );
        elLyrics.forEach((l: any, idx: number) => {
          l.translation = aligned[idx] !== undefined ? aligned[idx] : undefined;
        });
      } else {
        // Clear any TTML-embedded translation so an unavailable or mismatched
        // translation never leaks into the lyrics view.
        elLyrics.forEach((l: any) => {
          if ('translation' in l) l.translation = undefined;
        });
      }
      if (store.romanizations) {
        const aligned = alignAlternatesToElementLines(
          store.romanizations,
          store.romanizationSourceLines,
          elLyrics.length,
        );
        elLyrics.forEach((l: any, idx: number) => {
          l.romanizedText = aligned[idx] !== undefined ? aligned[idx] : undefined;
        });
      } else {
        elLyrics.forEach((l: any) => {
          if ('romanizedText' in l) l.romanizedText = undefined;
        });
      }
    }
    (element as any).noAutoAlternates = true;
    (element as any).showTranslation = showTranslation;
    (element as any).showRomanization = showRomanization;
    const transBtn = element.shadowRoot?.querySelector<HTMLButtonElement>(
      '[aria-label="Toggle translation"]',
    );
    transBtn?.setAttribute('aria-pressed', store.translationEnabled ? 'true' : 'false');
    const romBtn = element.shadowRoot?.querySelector<HTMLButtonElement>(
      '[aria-label="Toggle romanization"]',
    );
    romBtn?.setAttribute('aria-pressed', store.romanizationEnabled ? 'true' : 'false');
    (element as any).requestUpdate?.();
  },

  ensureTranslation: async (element, rawLines, trackId, ttml) => {
    const store = get();
    if (!store.translationEnabled) return;
    const currentId = trackId || store.currentTrackId;
    if (!currentId) return;

    if (store.currentTrackId !== currentId) {
      get().setTrack(currentId);
    }

    if (get().translations && get().currentTrackId === currentId) {
      if (element) get().applyToElement(element);
      return;
    }

    const targetLang =
      preferences().translationLanguage || effectiveLanguage(preferences().language) || 'en';
    const targetLangName = languageDisplayName(targetLang);
    const cacheKey = `${currentId}_${targetLang}`;
    const cached = translationCache.get(cacheKey);

    if (cached?.type === 'translated') {
      set({
        translations: cached.translations,
        translationSourceLines: translationSourceLines.get(cacheKey) ?? null,
        statusText: `Lyrics translated to ${targetLangName}`,
        isTranslating: false,
      });
      if (element) get().applyToElement(element);
      return;
    }

    if (cached?.type === 'same-language' || cached?.type === 'error') {
      if (get().isTranslating) {
        set({ isTranslating: false });
      }
      return;
    }

    if (get().isTranslating) return;

    const linesToUse =
      rawLines && rawLines.length > 0
        ? rawLines
        : Array.isArray((element as any)?.lyrics) && (element as any).lyrics.length > 0
          ? (element as any).lyrics.map((l: any) =>
              Array.isArray(l.text) ? l.text.map((s: any) => s.text).join('') : String(l.text ?? ''),
            )
          : [];

    if (!linesToUse || linesToUse.length === 0) {
      if (get().isTranslating) set({ isTranslating: false });
      return;
    }

    const seq = ++activeTranslationSeq;
    set({ isTranslating: true, statusText: `Translating lyrics to ${targetLangName}...` });

    try {
      let result = await fetchLyricsTranslation(linesToUse, targetLang);
      if (
        seq !== activeTranslationSeq ||
        get().currentTrackId !== currentId ||
        !get().translationEnabled
      ) {
        return;
      }

      if (result.type === 'error' && ttml) {
        const embedded = extractTtmlTranslation(ttml, linesToUse, targetLang);
        if (embedded) {
          result = {
            type: 'translated',
            translations: embedded,
            sourceLanguage: '',
            targetLanguage: targetLang,
          };
        }
      }

      if (result.type === 'translated') {
        setBounded(translationCache, cacheKey, result);
        setBounded(translationSourceLines, cacheKey, linesToUse);
        set({
          isTranslating: false,
          translations: result.translations,
          translationSourceLines: linesToUse,
          statusText:
            get().translationEnabled && get().mode === 'translated'
              ? `Lyrics translated to ${targetLangName}`
              : get().statusText,
        });
        if (element) get().applyToElement(element);
      } else if (result.type === 'same-language') {
        setBounded(translationCache, cacheKey, result);
        set({
          isTranslating: false,
          statusText: null,
        });
      } else {
        setBounded(translationCache, cacheKey, { type: 'error' });
        set({
          isTranslating: false,
          statusText: null,
        });
      }
    } catch {
      setBounded(translationCache, cacheKey, { type: 'error' });
    } finally {
      if (seq === activeTranslationSeq) {
        set({
          isTranslating: false,
          statusText: get().statusText?.startsWith('Translating') ? null : get().statusText,
        });
      }
    }
  },

  ensureRomanization: async (element, rawLines, trackId) => {
    const store = get();
    if (!store.romanizationEnabled) return;
    const currentId = trackId || store.currentTrackId;
    if (!currentId) return;

    if (store.currentTrackId !== currentId) {
      get().setTrack(currentId);
    }

    if (get().romanizations && get().currentTrackId === currentId) {
      if (element) get().applyToElement(element);
      return;
    }

    const linesToUse =
      rawLines && rawLines.length > 0
        ? rawLines
        : Array.isArray((element as any)?.lyrics) && (element as any).lyrics.length > 0
          ? (element as any).lyrics.map((l: any) =>
              Array.isArray(l.text) ? l.text.map((s: any) => s.text).join('') : String(l.text ?? ''),
            )
          : [];

    if (!linesToUse || linesToUse.length === 0) {
      if (get().isRomanizing) set({ isRomanizing: false });
      return;
    }

    if (!hasNonLatinLetters(linesToUse)) {
      if (get().isRomanizing) set({ isRomanizing: false });
      return;
    }

    const cacheKey = `${currentId}_romanize`;
    const cached = romanizationCache.get(cacheKey);

    if (cached?.type === 'romanized') {
      set({
        romanizations: cached.romanizations,
        romanizationSourceLines: romanizationSourceLines.get(cacheKey) ?? null,
        statusText: 'Lyrics romanized',
        isRomanizing: false,
      });
      if (element) get().applyToElement(element);
      return;
    }

    if (cached?.type === 'already-romanized' || cached?.type === 'error') {
      if (get().isRomanizing) {
        set({ isRomanizing: false });
      }
      return;
    }

    if (get().isRomanizing) return;

    const seq = ++activeRomanizationSeq;
    set({ isRomanizing: true, statusText: 'Romanizing lyrics...' });

    try {
      const result = await fetchLyricsRomanization(linesToUse);
      if (
        seq !== activeRomanizationSeq ||
        get().currentTrackId !== currentId ||
        !get().romanizationEnabled
      ) {
        return;
      }

      if (result.type === 'romanized') {
        setBounded(romanizationCache, cacheKey, result);
        setBounded(romanizationSourceLines, cacheKey, linesToUse);
        set({
          isRomanizing: false,
          romanizations: result.romanizations,
          romanizationSourceLines: linesToUse,
          statusText:
            get().romanizationEnabled && get().mode === 'romanized'
              ? 'Lyrics romanized'
              : get().statusText,
        });
        if (element) get().applyToElement(element);
      } else if (result.type === 'already-romanized') {
        setBounded(romanizationCache, cacheKey, result);
        set({
          isRomanizing: false,
          statusText: null,
        });
      } else {
        setBounded(romanizationCache, cacheKey, { type: 'error' });
        set({
          isRomanizing: false,
          statusText: null,
        });
      }
    } catch {
      setBounded(romanizationCache, cacheKey, { type: 'error' });
    } finally {
      if (seq === activeRomanizationSeq) {
        set({
          isRomanizing: false,
          statusText: get().statusText?.startsWith('Romanizing') ? null : get().statusText,
        });
      }
    }
  },

  toggleTranslation: async (element, rawLines, trackId, ttml) => {
    const store = get();
    const enabled = !store.translationEnabled;
    const mode = enabled ? 'translated' : store.romanizationEnabled ? 'romanized' : 'original';

    if (!enabled) {
      activeTranslationSeq++;
    }

    set({
      translationEnabled: enabled,
      mode,
      isTranslating: enabled ? store.isTranslating : false,
      statusText: mode === 'romanized' ? 'Lyrics romanized' : null,
    });
    get().applyToElement(element);
    if (enabled) {
      const targetLang =
        preferences().translationLanguage || effectiveLanguage(preferences().language) || 'en';
      const cacheKey = `${trackId || store.currentTrackId || 'current'}_${targetLang}`;
      const cached = translationCache.get(cacheKey);
      if (cached?.type === 'error') {
        translationCache.delete(cacheKey);
      }
      await get().ensureTranslation(element, rawLines, trackId, ttml);
      const current = get();
      if (
        current.translationEnabled &&
        current.mode === 'translated' &&
        !current.isTranslating &&
        current.currentTrackId === store.currentTrackId &&
        !current.translations &&
        rawLines.length > 0
      ) {
        const cachedResult = translationCache.get(
          `${trackId || current.currentTrackId || 'current'}_${targetLang}`,
        );
        const message =
          cachedResult?.type === 'same-language'
            ? `Lyrics are already in ${languageDisplayName(targetLang)}`
            : 'Lyrics translation unavailable';
        set({
          translationEnabled: false,
          mode: current.romanizationEnabled ? 'romanized' : 'original',
        });
        get().applyToElement(element);
        showLyricsToast(message);
      }
    }
  },

  toggleRomanization: async (element, rawLines, trackId) => {
    const store = get();
    const enabled = !store.romanizationEnabled;
    const mode = enabled ? 'romanized' : store.translationEnabled ? 'translated' : 'original';
    const targetLang =
      preferences().translationLanguage || effectiveLanguage(preferences().language) || 'en';

    if (!enabled) {
      activeRomanizationSeq++;
    }

    set({
      romanizationEnabled: enabled,
      mode,
      isRomanizing: enabled ? store.isRomanizing : false,
      statusText:
        mode === 'translated' ? `Lyrics translated to ${languageDisplayName(targetLang)}` : null,
    });
    get().applyToElement(element);
    if (enabled) {
      const cacheKey = `${trackId || store.currentTrackId || 'current'}_romanize`;
      const cached = romanizationCache.get(cacheKey);
      if (cached?.type === 'error') {
        romanizationCache.delete(cacheKey);
      }
      await get().ensureRomanization(element, rawLines, trackId);
      const current = get();
      if (
        current.romanizationEnabled &&
        current.mode === 'romanized' &&
        !current.isRomanizing &&
        current.currentTrackId === store.currentTrackId &&
        !current.romanizations &&
        rawLines.length > 0
      ) {
        const cachedResult = romanizationCache.get(
          `${trackId || current.currentTrackId || 'current'}_romanize`,
        );
        const message =
          !hasNonLatinLetters(rawLines) || cachedResult?.type === 'already-romanized'
            ? 'Lyrics are already romanized'
            : 'Lyrics romanization unavailable';
        set({
          romanizationEnabled: false,
          mode: current.translationEnabled ? 'translated' : 'original',
        });
        get().applyToElement(element);
        showLyricsToast(message);
      }
    }
  },
}));

export async function translateTtml(ttml: string, language: string) {
  const document = new DOMParser().parseFromString(ttml, 'application/xml');
  if (document.querySelector('parsererror')) return ttml;
  const lines = Array.from(document.getElementsByTagName('p')).filter((p) => p.textContent?.trim());
  if (!lines.length) return ttml;
  const translated: string[] = [];
  for (let at = 0; at < lines.length;) {
    const batch: Element[] = [];
    let size = 0;
    while (at < lines.length && (size < 2200 || !batch.length)) {
      const line = lines[at++]!;
      batch.push(line);
      size += (line.textContent?.length ?? 0) + 1;
    }
    const texts = batch.map((line) => line.textContent?.trim() ?? '');
    const target = language === 'zh-Hant' ? 'zh-TW' : language;
    const response = await nativeJson<unknown[]>(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(texts.join('\n'))}`,
    );
    const segments = Array.isArray(response[0]) ? (response[0] as unknown[][]) : [];
    const combined = segments.map((segment) => String(segment[0] ?? '')).join('');
    const parts = combined.split('\n');
    if (parts.length !== texts.length) return ttml;
    translated.push(...parts);
  }
  document.documentElement.setAttribute('xmlns:itunes', 'http://lrc.red/lyric-ttml-internal');
  for (const node of Array.from(document.getElementsByTagName('translation'))) node.remove();
  let head = document.getElementsByTagName('head')[0];
  if (!head) {
    head = document.createElement('head');
    document.documentElement.prepend(head);
  }
  const translation = document.createElement('translation');
  translation.setAttribute('xml:lang', language);
  lines.forEach((line, index) => {
    const key = `desktop-line-${index}`;
    line.setAttribute('itunes:key', key);
    const text = document.createElement('text');
    text.setAttribute('for', key);
    text.textContent = translated[index] ?? '';
    translation.append(text);
  });
  head.append(translation);
  return new XMLSerializer().serializeToString(document);
}

export function useTranslatedLyrics(input: Value<string | undefined>) {
  const prefs = observe(useDesktopPreferences);
  const query = useQuery(() => ({
    queryKey: [
      'desktop',
      'translated-lyrics',
      read(input),
      prefs.current.values.translationLanguage,
    ],
    enabled: !!read(input) && !!prefs.current.values.translationLanguage,
    queryFn: () => translateTtml(read(input)!, prefs.current.values.translationLanguage),
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  }));
  return {
    get ttml() {
      return prefs.current.values.translationLanguage ? (query.data ?? read(input)) : read(input);
    },
    get translated() {
      return !!prefs.current.values.translationLanguage && !!query.data;
    },
  };
}
