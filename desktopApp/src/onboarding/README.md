# Desktop onboarding

`steps.ts` is the ordered step registry. Add a Svelte component accepting `StepProps`, then register its stable ID, heading, description and icon. Progress and navigation derive from the registry; there is no hardcoded last step. Optional steps expose a skip action. A required step must supply `isComplete(context)` and blocks forward navigation and completion until satisfied.

YouTube sign-in uses the existing native account flow and shared auth state. The main app and player shortcuts stay unavailable during setup. A lost session returns unfinished setup to the required account step. Completing setup is saved in the native `onboarding` store and cached locally only after a successful save. Signing out after completion does not restart onboarding.

Integrations and sources embed the existing settings pages, preserving the same services, validation and preferences. Their standalone settings layouts remain available after setup. Report pending operations with `onBusyChange` to prevent navigation while a step is saving.

Run `pnpm test tests/onboarding tests/pages/SourcesPage.test.ts tests/shell/accountControl.test.ts` and `pnpm typecheck` from the repository root.
