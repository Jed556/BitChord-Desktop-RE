import { createStore as create } from 'zustand/vanilla';
import { Channel } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { desktop, invoke, nativeJson } from '@/desktop/api';
import { version as fallbackVersion } from '../../../package.json';
import type {
  GitAsset,
  GitRelease,
  PreparedUpdate,
  UpdateCheckResult,
  UpdateProgress,
  UpdateResume,
} from './types';
import { selectLatestRelease, stripTagPrefix } from './versionUtils';

const RELEASES_API = 'https://api.github.com/repos/Jed556/BitChord-Desktop-RE/releases';
const RELEASES_PAGE = 'https://github.com/Jed556/BitChord-Desktop-RE/releases';

interface RawGitHubAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
  content_type?: string;
}

interface RawGitHubRelease {
  id: number;
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  assets?: RawGitHubAsset[];
}

export interface UpdateStoreState {
  checking: boolean;
  updateAvailable: boolean;
  latestRelease: GitRelease | null;
  latestVersion: string;
  currentVersion: string;
  dialogOpen: boolean;
  preparing: boolean;
  downloading: boolean;
  applying: boolean;
  downloaded: boolean;
  progress: UpdateProgress;
  error: string | null;
  statusMessage: string | null;
  resume: UpdateResume | null;
}

let initialized = false;
let preparedTag: string | null = null;
let preparedPackage: PreparedUpdate | null = null;

export const useUpdates = create<UpdateStoreState>()(() => ({
  checking: false,
  updateAvailable: false,
  latestRelease: null,
  latestVersion: fallbackVersion,
  currentVersion: fallbackVersion,
  dialogOpen: false,
  preparing: false,
  downloading: false,
  applying: false,
  downloaded: false,
  progress: { phase: 'preparing', progress: 0 },
  error: null,
  statusMessage: null,
  resume: null,
}));

function hasTauriRuntime(): boolean {
  return desktop && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function mapGitHubReleases(rawList: RawGitHubRelease[]): GitRelease[] {
  return rawList
    .filter((r) => !r.draft)
    .map((r) => {
      const assets: GitAsset[] = Array.isArray(r.assets)
        ? r.assets.map((a) => ({
            name: a.name || '',
            downloadUrl: a.browser_download_url || '',
            size: a.size || 0,
            contentType: a.content_type,
          }))
        : [];
      const tag = r.tag_name || '0.0.0';
      return {
        id: r.id,
        tagName: tag,
        version: stripTagPrefix(tag),
        name: r.name || tag,
        body: r.body || '',
        htmlUrl: r.html_url || RELEASES_PAGE,
        draft: Boolean(r.draft),
        prerelease: Boolean(r.prerelease),
        publishedAt: r.published_at || '',
        assets,
      };
    });
}

export async function initUpdates(): Promise<void> {
  if (initialized || !hasTauriRuntime()) return;
  initialized = true;

  try {
    const version = await getVersion();
    if (version) {
      useUpdates.setState({ currentVersion: stripTagPrefix(version) });
    }
  } catch {
    // Keep package.json fallback version.
  }

  try {
    const resume = await invoke<UpdateResume | null>('desktop_update_resume');
    if (resume) {
      useUpdates.setState({ resume });
      await invoke('desktop_update_complete').catch(() => {});
    }
  } catch {
    // Ignore resume errors on startup.
  }

  void checkForUpdates(false);
}

export async function checkForUpdates(manual = false): Promise<UpdateCheckResult> {
  const state = useUpdates.getState();
  if (!hasTauriRuntime()) {
    return { updateAvailable: false, currentVersion: state.currentVersion };
  }
  if (state.checking || state.preparing || state.applying) {
    return {
      updateAvailable: state.updateAvailable,
      currentVersion: state.currentVersion,
      latestVersion: state.latestVersion,
      latestRelease: state.latestRelease ?? undefined,
    };
  }

  useUpdates.setState({ checking: true, error: null, statusMessage: null });

  try {
    const rawList = await nativeJson<RawGitHubRelease[]>(RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `BitChord-Desktop/${state.currentVersion}`,
      },
    });
    if (!Array.isArray(rawList)) {
      throw new Error('Invalid release format returned by GitHub API');
    }

    const releases = mapGitHubReleases(rawList);
    const { updateAvailable, latestRelease } = selectLatestRelease(releases, state.currentVersion);

    if (latestRelease) {
      const downloaded =
        preparedTag === latestRelease.tagName && Boolean(preparedPackage?.downloaded);
      useUpdates.setState({
        updateAvailable,
        latestRelease,
        latestVersion: latestRelease.version,
        downloaded,
        dialogOpen: updateAvailable ? true : state.dialogOpen,
        statusMessage: !updateAvailable && manual ? 'You are on the latest version.' : null,
      });
      return {
        updateAvailable,
        currentVersion: state.currentVersion,
        latestVersion: latestRelease.version,
        latestRelease,
      };
    }

    useUpdates.setState({
      updateAvailable: false,
      statusMessage: manual ? 'You are on the latest version.' : null,
    });
    return { updateAvailable: false, currentVersion: state.currentVersion };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    useUpdates.setState({ error: message });
    if (manual) {
      useUpdates.setState({ dialogOpen: true });
    }
    return {
      updateAvailable: useUpdates.getState().updateAvailable,
      currentVersion: state.currentVersion,
      error: message,
    };
  } finally {
    useUpdates.setState({ checking: false });
  }
}

export async function downloadAndInstallUpdate(): Promise<void> {
  const state = useUpdates.getState();
  if (!hasTauriRuntime() || !state.latestRelease || state.preparing || state.applying) return;

  const tagName = state.latestRelease.tagName;
  useUpdates.setState({
    preparing: true,
    applying: true,
    error: null,
    progress: { phase: 'preparing', progress: 4 },
  });

  try {
    let prepared = preparedTag === tagName ? preparedPackage : null;
    if (!prepared) {
      prepared = await invoke<PreparedUpdate>('desktop_update_prepare', { tagName });
      preparedTag = tagName;
      preparedPackage = prepared;
      useUpdates.setState({ downloaded: prepared.downloaded });
    }

    const onProgress = new Channel<UpdateProgress>();
    onProgress.onmessage = (progress) => {
      useUpdates.setState({ progress });
    };

    if (!prepared.downloaded) {
      useUpdates.setState({ downloading: true });
      try {
        await invoke('desktop_update_download', { onProgress });
        prepared.downloaded = true;
        useUpdates.setState({ downloaded: true });
      } finally {
        useUpdates.setState({ downloading: false });
      }
    }

    await invoke('desktop_update_install', { onProgress });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    useUpdates.setState({ error: message, applying: false });
  } finally {
    useUpdates.setState({ preparing: false });
  }
}

export function openUpdateDialog(): void {
  useUpdates.setState({ dialogOpen: true });
}

export function closeUpdateDialog(): void {
  useUpdates.setState({ dialogOpen: false });
}

export async function openReleasePage(): Promise<void> {
  const url = useUpdates.getState().latestRelease?.htmlUrl || RELEASES_PAGE;
  await invoke('desktop_open_url', { url });
}
