# Desktop tests

Keep frontend test files here, outside production `src`. Feature folders mirror
`src` (for example, `tests/desktop/glass.test.ts` tests `src/desktop/glass.ts`).
Place UI and integration tests with the feature they exercise.

- Import production modules with `@/` so imports and mocks resolve consistently.
- Put shared Svelte harnesses and probes in `support/`.
- Put captured API responses and other frontend test data in `fixtures/`.
- Put packaging script tests in `scripts/`.

From the repository root:

```powershell
pnpm test                                         # All frontend tests
pnpm test tests/desktop                           # One feature
pnpm test:release                                 # Packaging tests without compiling
pnpm typecheck                                    # Includes tests and Svelte helpers
```

Native Rust unit tests stay in their modules, with native media fixtures in
`src-tauri/tests/fixtures/`, following Cargo conventions. AutoMix's runtime
analysis self-test and tone generator stay in `src` because the app invokes them.
