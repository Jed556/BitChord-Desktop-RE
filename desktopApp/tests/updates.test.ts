import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  parseChangelog,
  selectLatestRelease,
  stripTagPrefix,
} from '@/desktop/updates/versionUtils';
import type { GitRelease } from '@/desktop/updates/types';

function makeRelease(
  tagName: string,
  { prerelease = false, draft = false }: { prerelease?: boolean; draft?: boolean } = {},
): GitRelease {
  return {
    id: 1,
    tagName,
    version: stripTagPrefix(tagName),
    name: `BitChord Desktop RE ${tagName}`,
    body: `<!-- release-prepared: ${tagName} -->\n\n### ✨ What's New\n\n- Added feature\n\n---\n\n### 📥 Downloads & Installation`,
    htmlUrl: `https://github.com/Jed556/BitChord-Desktop-RE/releases/tag/${tagName}`,
    draft,
    prerelease,
    publishedAt: '2026-11-27T00:00:00Z',
    assets: [],
  };
}

describe('desktop updater version selection', () => {
  it('strips desktop-v and v prefixes', () => {
    expect(stripTagPrefix('desktop-v1.9.1')).toBe('1.9.1');
    expect(stripTagPrefix('desktop-v1.9.2-beta')).toBe('1.9.2-beta');
    expect(stripTagPrefix('v1.9.1')).toBe('1.9.1');
  });

  it('compares stable and prerelease versions according to semver', () => {
    expect(compareVersions('1.10.0', '1.9.1')).toBe(1);
    expect(compareVersions('1.9.1', '1.9.1')).toBe(0);
    expect(compareVersions('1.9.2-beta', '1.9.1')).toBe(1);
    expect(compareVersions('1.9.2', '1.9.2-beta')).toBe(1);
    expect(compareVersions('1.9.2-beta.10', '1.9.2-beta.2')).toBe(1);
  });

  it('offers prereleases only when the current version is a prerelease', () => {
    const releases = [
      makeRelease('desktop-v1.9.1'),
      makeRelease('desktop-v1.9.2-beta', { prerelease: true }),
      makeRelease('desktop-v1.9.3', { draft: true }),
    ];

    expect(selectLatestRelease(releases, '1.9.1')).toEqual({
      updateAvailable: false,
      latestRelease: makeRelease('desktop-v1.9.1'),
    });

    const betaResult = selectLatestRelease(releases, '1.9.1-beta');
    expect(betaResult.updateAvailable).toBe(true);
    expect(betaResult.latestRelease?.tagName).toBe('desktop-v1.9.2-beta');
  });

  it('parses release notes without the prepared marker or downloads footer', () => {
    const lines = parseChangelog(makeRelease('desktop-v1.9.2').body);
    expect(lines).toEqual(["### ✨ What's New", '- Added feature']);
  });
});
