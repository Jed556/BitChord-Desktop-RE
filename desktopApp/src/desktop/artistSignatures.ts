import { observe, read, type Value } from '@/lib/reactivity.svelte';
import { useQuery } from '@/lib/query';
import { nativeJson } from './api';
import { useDesktopPreferences } from './preferences';
interface Signature {
  url: string;
  aspect: number;
  score: number;
  area: number;
}
export function parseSignatures(document: unknown): Signature | null {
  if (!document || typeof document !== 'object') return null;
  const body = document as { signatures?: Record<string, unknown>[]; matches?: unknown };
  if (!Array.isArray(body.signatures)) return null;
  const candidates: Signature[] = [];
  for (const row of body.signatures) {
    const asset =
      row.asset && typeof row.asset === 'object' ? (row.asset as Record<string, unknown>) : {};
    const url =
      typeof row.asset === 'string'
        ? row.asset
        : String(asset.url || row.url || row.original_url || '');
    if (!/^https?:\/\//.test(url)) continue;
    const width = Number(asset.width ?? row.width) || 1,
      height = Number(asset.height ?? row.height) || 1,
      format = String(
        asset.format ?? row.format ?? url.split('?')[0]?.split('.').pop() ?? '',
      ).toLowerCase();
    const license =
      row.license && typeof row.license === 'object'
        ? (row.license as { status?: string }).status
        : '';
    const score =
      (license === 'known' ? 200 : license === 'requires_review' ? 100 : 0) +
      (format === 'svg' ? 20 : format === 'png' ? 10 : 0) +
      (row.verification === 'verified' ? 4 : 0) +
      (width / height > 2 ? 1 : 0);
    candidates.push({ url, aspect: width / height, score, area: width * height });
  }
  return candidates.sort((a, b) => b.score - a.score || b.area - a.area)[0] ?? null;
}
export function useArtistSignature(input: Value<string | undefined>) {
  const prefs = observe(useDesktopPreferences);
  return useQuery(() => {
    const enabled = prefs.current.values.signatureApiEnabled,
      base = prefs.current.values.signatureApiUrl.trim().replace(/\/+$/, ''),
      artist = read(input);
    return {
      queryKey: ['desktop', 'artist-signature', base, artist],
      enabled: enabled && !!artist && /^https?:\/\//.test(base),
      queryFn: async () =>
        parseSignatures(
          await nativeJson(`${base}/v1/signatures?artist=${encodeURIComponent(artist!)}`),
        ),
      staleTime: 3600000,
      retry: false,
    };
  });
}
