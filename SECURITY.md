# Security Policy

## Supported versions

Security fixes target the latest stable BitChord Desktop RE release. Beta and development builds are supported on a best-effort basis. Download the latest release from the [GitHub Releases page](https://github.com/Jed556/BitChord-Desktop-RE/releases).

## Reporting a vulnerability

**Please do not report security issues in public issues, discussions, or pull requests.**

Use [GitHub's private vulnerability reporting form](https://github.com/Jed556/BitChord-Desktop-RE/security/advisories/new). If the form is unavailable, contact the repository owner using the contact details on the [Jed556 GitHub profile](https://github.com/Jed556). Please include:

- The affected Desktop RE version and operating system.
- The affected component and the security impact.
- Steps to reproduce or a proof of concept.
- Relevant logs with account details, tokens, and other personal data removed.

We will review reports and coordinate a fix and disclosure timeline with the reporter.

## Scope

In scope:

- Official BitChord Desktop RE applications and release artifacts published by this repository.
- Desktop sign-in and session handling, local library and download storage, auto-updates, and Tauri/Rust integrations.
- Desktop build, packaging, and release workflows in this repository.

Out of scope:

- The upstream [BitChord project](https://github.com/kushagrasinghx/BitChord), its services, and builds it publishes.
- Vulnerabilities in third-party services or platforms that BitChord Desktop RE connects to; report those to the relevant provider.
- Builds distributed by forks, mirrors, or other parties.
- Issues requiring physical access to an unlocked device or a compromised operating system.
- Denial-of-service reports against third-party services.

## Safe testing

Test only systems and data you own or have permission to use. Do not access or modify other users' data, disrupt services, or publicly disclose a report before giving maintainers reasonable time to respond.
