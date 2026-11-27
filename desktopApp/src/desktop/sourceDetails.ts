import { downloadsAllowed, sourceVerificationIssue, type Source } from './sources';

export const jioSaavnWarning = 'May match the wrong version of a song. Enable at your own risk.';

export function sourceDetails(source: Source): string {
  if (source.kind === 'jiosaavn') return jioSaavnWarning;
  const issue = sourceVerificationIssue(source);
  if (issue) return issue;
  const manifest = source.manifest;
  const identity = [
    manifest?.name || source.name,
    manifest?.version ? `v${manifest.version.replace(/^v/i, '')}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  // These are source capabilities, matching Android; the stream itself is verified separately.
  return [
    identity,
    source.kind === 'modules' ? `${source.modules?.length ?? 0} modules` : null,
    'FLAC',
    'Lossless',
    'Hi-Res',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function sourceDownloadDetail(source: Source): string {
  return downloadsAllowed(source) ? 'Downloads allowed' : 'Streaming only';
}
