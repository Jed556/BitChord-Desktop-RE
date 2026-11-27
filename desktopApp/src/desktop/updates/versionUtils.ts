import type { GitRelease } from './types';

export function stripTagPrefix(value: string): string {
  return String(value ?? '')
    .trim()
    .replace(/^desktop-v/i, '')
    .replace(/^v/i, '');
}

interface ParsedSemver {
  core: [number, number, number];
  pre: string[];
}

function parseSemver(input: string): ParsedSemver {
  const clean = stripTagPrefix(input);
  const dash = clean.indexOf('-');
  const coreStr = dash === -1 ? clean : clean.slice(0, dash);
  const parts = coreStr.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pre = dash === -1 ? [] : clean.slice(dash + 1).split('.').filter(Boolean);
  return {
    core: [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0],
    pre,
  };
}

export function compareVersions(a: string, b: string): number {
  const va = parseSemver(a);
  const vb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    const ac = va.core[i] ?? 0;
    const bc = vb.core[i] ?? 0;
    if (ac !== bc) return ac > bc ? 1 : -1;
  }
  if (!va.pre.length && !vb.pre.length) return 0;
  if (!va.pre.length) return 1;
  if (!vb.pre.length) return -1;
  const len = Math.max(va.pre.length, vb.pre.length);
  for (let i = 0; i < len; i++) {
    const ap = va.pre[i];
    const bp = vb.pre[i];
    if (ap === undefined) return -1;
    if (bp === undefined) return 1;
    const na = /^\d+$/.test(ap);
    const nb = /^\d+$/.test(bp);
    if (na && nb) {
      const diff = Number(ap) - Number(bp);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (ap !== bp) {
      return ap > bp ? 1 : -1;
    }
  }
  return 0;
}

export function selectLatestRelease(
  releases: GitRelease[],
  currentVersion: string,
): { updateAvailable: boolean; latestRelease: GitRelease | null } {
  const includePrerelease = stripTagPrefix(currentVersion).includes('-');
  const candidates = releases
    .filter((release) => !release.draft && (includePrerelease || !release.prerelease))
    .sort((a, b) => compareVersions(b.version, a.version));
  const top = candidates[0] ?? null;
  if (!top) return { updateAvailable: false, latestRelease: null };
  return {
    updateAvailable: compareVersions(top.version, currentVersion) > 0,
    latestRelease: top,
  };
}

export function parseChangelog(body?: string | null): string[] {
  if (!body) return [];
  const cleaned = body.replace(/^<!--\s*release-prepared:[^>]*-->\s*/i, '');
  const sections = cleaned.split(/\n---\s*\n/);
  const changesBlock = sections[0] ?? cleaned;
  return changesBlock
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- ') || line.startsWith('* ') || line.startsWith('### '));
}
