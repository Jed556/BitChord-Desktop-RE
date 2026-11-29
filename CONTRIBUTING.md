# Contributing to BitChord Desktop RE

Thanks for helping improve BitChord Desktop RE, a cross-platform desktop client based on [BitChord](https://github.com/kushagrasinghx/BitChord). These guidelines describe work for this desktop fork.

## Proposing a change

Discuss substantial features, architecture changes, or broad UI redesigns in an issue before implementation. Small bug fixes and documentation updates can go directly to a pull request.

## Branch and pull request workflow

- Base Desktop RE changes on the `main` branch of [Jed556/BitChord-Desktop-RE](https://github.com/Jed556/BitChord-Desktop-RE).
- Use a descriptive branch name, such as `fix/audio-output`, `feat/library-filter`, or `docs/setup-guide`.
- Keep each pull request focused. Avoid bundling unrelated upstream syncs, refactors, or formatting changes.
- Explain the problem and the change, and include relevant screenshots for UI updates.
- State the operating system and commands used to validate the change. Call out behavior that was not verified on native hardware.
- Never include API keys, access tokens, signing credentials, or personal user data.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

From the repository root, install:

- Node.js 22 or later.
- pnpm through Corepack (`corepack enable`).
- Rust and Cargo through rustup.

Platform requirements:

- **Windows:** Visual Studio Build Tools with Desktop development with C++ and the Windows SDK.
- **Linux:** WebKit2GTK and the native packages required by Tauri.
- **macOS:** Xcode Command Line Tools and Python 3.

## Build and validation commands

Run these from the repository root:

```sh
pnpm --dir desktopApp install --frozen-lockfile
pnpm dev
pnpm dev:browser
pnpm typecheck
pnpm test
pnpm test:release:scripts
pnpm format:check
```

`pnpm dev` launches the native Tauri app. `pnpm dev:browser` runs the frontend without native Tauri APIs. Choose checks that cover the files you changed and include their results in the pull request.

## Commit messages and versioning

The automatic version bumper reads Conventional Commit subjects:

- `feat: ...` requests a minor version bump.
- `fix: ...`, `perf: ...`, `refactor: ...`, and `ui: ...` request a patch bump.
- Add `!` to a subject or a `BREAKING CHANGE:` footer for a major bump.
- `docs: ...`, `chore: ...`, and `test: ...` do not request a release bump.

Use one clear change type per commit so the version workflow can classify it correctly.

## Code quality

- Follow the existing Svelte 5, TypeScript, Rust, and Tauri patterns in the area you change.
- Keep the UI, state, native integration, and domain logic in their existing layers.
- Add appropriate coverage for behavioral changes and avoid unnecessary dependencies.
- Keep formatting consistent with the repository's Prettier and Rust conventions.

For audio changes, distinguish application telemetry and software-reported formats from behavior verified at the physical output device. Do not claim hardware behavior unless it was tested on that hardware.

## Licensing

BitChord Desktop RE is licensed under the GNU General Public License v3.0 (GPLv3). Contributions and dependencies must be compatible with GPLv3. See [LICENSE](LICENSE).
