# BitChord Desktop

The desktop app uses Svelte 5 with Tauri and native Rust/C++ services and playback engines.

Run commands from the repository root or from this directory:

```powershell
pnpm install --frozen-lockfile
pnpm dev             # Native desktop app (Tauri dev, opens desktop app window)
pnpm dev:browser     # Browser preview with mock extension (no native window)
pnpm dev:frontend    # Vite frontend dev server only (http://localhost:5173)
pnpm typecheck
pnpm test
pnpm build           # Native desktop package build (bundles installer)
pnpm build:frontend  # Vite web assets build
```

The browser preview needs a compatible companion extension for live browsing. Native accounts, local files, output routing, and native streaming require Tauri. Browser fixture verification does not validate those services.

AutoMix's Beat This! and open-unmix vocal models are served and bundled from
`../web/app/public/models` by Vite. They ship with the app and require no model
download at runtime. After model packaging changes, increment the analysis
version so previously cached results are measured again.

## Releases

Install Node.js 22 or newer, the repository's pnpm version (`corepack enable`),
and Rust (`rustup` + `cargo`). On Windows, install Visual Studio Build Tools
with **Desktop development with C++** and a Windows SDK. On Linux, install the
WebKit2GTK and desktop build dependencies listed in
[the release guide](../docs/releases.md). On macOS, install Xcode Command Line
Tools. Run from the repository root:

```sh
pnpm release
```

This cross-platform release script ensures the host Rust target is installed,
validates matching versions across `desktopApp/package.json`,
`desktopApp/src-tauri/tauri.conf.json`, `desktopApp/src-tauri/Cargo.toml`, and
`desktopApp/src-tauri/Cargo.lock`, builds the native app and bundles in release
mode with `--locked`, and stages artifacts under `dist/release-assets/`:

- Windows x64: `BitChord_v<version>_windows-x64-setup.exe` (NSIS installer) and
  `BitChord_v<version>_windows-x64-portable.zip` (`BitChord.exe` with static
  MSVC CRT, `portable.txt`, and `LICENSE.txt`).
- Linux x64: `BitChord_v<version>_linux-x64.AppImage` and
  `BitChord_v<version>_linux-x64.deb`.
- macOS: `BitChord_v<version>_macos-arm64.dmg` / `BitChord_v<version>_macos-x64.dmg`
  and `.app.tar.gz` updater archives.

The portable Windows build requires an existing
[Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/),
shares `%LOCALAPPDATA%\Jed556\BitChord` with the installed app, and skips the
in-app updater (update using the release ZIP instead). Local builds without
`TAURI_SIGNING_PRIVATE_KEY` and `BITCHORD_UPDATER_PUBLIC_KEY` emit a warning
and skip updater signatures (`RELEASE_UNSIGNED=true`).

```sh
pnpm release --skip-install                         # Dependencies already installed
pnpm release --target x86_64-unknown-linux-gnu      # Target another supported triple
pnpm test:release                                   # Packaging and release script tests
```

The **BitChord Desktop RE release** GitHub Actions workflow builds and publishes
signed Windows x64, Linux x64, and macOS (arm64 + x64) packages to
[GitHub Releases](https://github.com/Jed556/BitChord-Desktop-RE/releases). It
supports build-only validation, `-beta` prereleases, and `git-cliff` release
notes. The per-commit version bumper keeps desktop versions synchronized. See
[the release guide](../docs/releases.md) for commands, updater signing keys, and
CI configuration.

Sources follow the Android v1.9 order: your add-ons/module indexes, optional
JioSaavn, then YouTube Music. JioSaavn is disabled by default; enabling it requires
accepting its recording-mismatch warning. It uses JioSaavn's own catalogue API
and native media-URL decoding, serving lossy AAC up to 320 kbps. Lossless sources
keep priority, and source rows show their manifest version and download policy.
Rebuild/restart Tauri after updating to register the new JioSaavn native command.

## v1.9.1 integration

The upstream reference sources are pinned to release `v1.9.1`, commit `7f45c768`.
Appearance adds optional Default, Simple and Legacy player themes, plain-white
player chrome, lighter glass, and edge-to-edge album/playlist covers. Existing
appearance choices migrate without enabling the new options.

Add-ons with multiple declared qualities now expose their own picker. Its saved
choice applies to Lossless requests; lower quality tiers retain their limits.
Add-ons requiring official Android hardware verification are shown as unavailable
on desktop; other sources remain usable. Automatic source matches require shared
artist credits and known lengths within 30 seconds, reject obviously short files,
and verify decoded duration before playing a substitute.

Prefer music-only version resolves both the current and upcoming queue entries
before mixing, preserves explicit video choices and saved files, and pauses this
behavior during Listen Together. A lookup has 15 seconds before original-audio
fallback. The current song menu includes an Automix overview with planned/live
cue regions and measured energy, tempo and duration when available.

See `docs/upstream-v1.9.1-integration.md` for validation and remaining parity limits,
and `docs/release-notes/1.9.1.md` for release notes.

Svelte conventions: store names such as `usePlayer` refer to vanilla Zustand
stores. Use `readableStore` from `src/lib/reactivity.svelte.ts` for reactive
subscriptions and `getState()` for imperative actions. Reusable hooks accept
values or getters; pass getters for changing props and state. Read query
properties and derived hooks' `.current` values directly to retain reactivity.
Create lifecycle hooks during component initialization so their effects can
release listeners and ignore stale asynchronous results on cleanup.

Settings → Appearance includes a live material preview. Liquid Glass applies the
v1.9-style tint, directional rim and refractive edges to floating player controls,
menus and dialogs; navigation and side panels use the matching glass material.
Turning it off restores frosted surfaces. Reduce dynamic blur takes priority and
uses opaque surfaces without backdrop filters or refraction. Reduce animation
keeps the glass highlights still and simplifies transitions. System reduced
motion, reduced transparency and increased contrast preferences are respected.
Window material and Transparency continue to control the native window separately.

The shared renderer lives in `src/desktop/glass.ts` and `glass.css`. Lens maps are
bounded to 384 pixels on their longest side and rebuilt only on surface resize;
they are released when glass is disabled or the surface closes. Only backgrounds
are filtered, preserving sharp text. Views without SVG backdrop-filter support
retain the tint and rim with a standard blur fallback.

Desktop data lives in the OS local data directory under `Jed556/BitChord`:
`%LOCALAPPDATA%\Jed556\BitChord` on Windows,
`~/Library/Application Support/Jed556/BitChord` on macOS, and
`$XDG_DATA_HOME/Jed556/BitChord` on Linux (normally `~/.local/share`).
Settings, media library, downloads, audio/image/artwork caches, and the Windows
WebView2 profile share this root. Other platforms retain their native webview
store behavior.

Before opening a webview, the first launch copies legacy data from
`Jed556/BitChord Desktop`, `in.bitchord.standalone`, or the older `BitChord`
directory when centralized
settings are absent. Existing destination files take priority, and stored library
paths inside the old root are updated. External music paths stay unchanged.
`desktop-state.json` is upgraded to `settings.json`. Legacy configuration backups
are rewritten with the same encrypted credential records after a successful
migration; they remain recoverable by this build, and older builds cannot read
their protected tokens. Other legacy files remain as a backup.
A failed copy stops startup and retries
on the next launch; close other BitChord instances if their browser profile is
locked. Allow enough free space for a second copy of the legacy data.
`--smoke-test` uses `smoke-test/` within the new root and migrates only legacy
smoke-test data.
