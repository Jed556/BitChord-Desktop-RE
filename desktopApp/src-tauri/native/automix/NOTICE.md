# Automix structural DSP

Copied from BitChord Android v1.8.1, commit
`7d956f211b8a46a87184fd3ff87432b51a111dfa`, `native/analyzer/`:

- `audio_analysis.cpp`, `audio_analysis.h`, `tempo_analysis.cpp`: unchanged.
- `bridge.cpp`: C ABI adaptation of `app/src/main/cpp/jni/analysis_jni.cpp`.
  Input validation and worker scheduling are in the Rust command wrapper.

Copyright (C) 2026 SFG545 (Orchard), Copyright (C) 2026 Kushagra Singh
(BitChord adaptation). AGPL-3.0-or-later; original notices are preserved.
See `LICENSE` and the source headers. No Android/JNI runtime is required.
