# Mobile AutoMix v1.9 comparison

Checked 2026-11-04 against the latest published mobile release,
[BitChord v1.9](https://github.com/kushagrasinghx/BitChord/releases/tag/v1.9),
tag commit `04f64c9f11bd2714d01bbc6da401f146f3d9399f`.
The comparison used the release-tagged Kotlin sources in this repository,
not unreleased upstream changes. The relevant mobile files have no changes
between that tag and this checkout's base commit `b690dc14`.

## What mobile's stats show

`SleeveNerdStats` in `sharedUi/.../ui/player/PlayerControls.kt` shows the
stream format and the controller's detailed AutoMix line. The line is built
by `describeAutomix` in `app/.../playback/CrossfadeController.kt`:

- Before planning: current/next analysis state, BPM, musical key, model or
  DSP grid and confidence; a refining indication when mobile is replacing
  an entry-only estimate with a whole-track result.
- Adaptive transitions: countdown, crossfade/filter/beatmatched style,
  actual seconds or bars, incoming playback-rate multiplier, policy reason,
  and why no loop mix was possible.
- Loop transitions: each side's loop length and clearance source (`lyrics`,
  `mask`, or `lyrics + mask`), outgoing/target BPM, tempo-ramp bars and
  half/double-time folding. Stages include waiting, looping, and letting go.
- Loop refusal: waiting on lyrics/analysis, output/recording restrictions,
  or search rejection counts by quiet, sung in lyrics, sung in the mask,
  and unmeasured candidates. These are decisions about loop candidates,
  not a claim that lyrics separate vocals from audio.
- During a native loop session, measured handover alignment error in ms.

## Changes in this Svelte build

The stats now expose the desktop engine's actual lyric lookup states,
vocal-mask availability/window count, loop rejection reasons and counts,
per-side clearance source, live loop stage, preview countdown/style/reason,
and incoming rate. Vocal inference reports progress per analysis window.
Long AutoMix text wraps instead of truncating the refusal reason. Analysis
rows are hidden while Listen Together suspends AutoMix.

The loop search also adopts v1.9's open-line check: only the first two
seconds of a lyric line without an explicit end are certainly sung. Its
estimated tail must be cleared by a measured vocal mask. Missing mask
coverage rejects that candidate. Success is labelled `lyrics + mask`.

Desktop does not publish native handover error or mobile's incremental
`REFINING` state, so these are not displayed as measurements.

## Is v1.9 an AutoMix overhaul?

Yes. The release adds a native DJ loop renderer, a mix-view popup and
substantial planner/controller/analysis changes. Compare the release-tagged
`LoopMix.kt`, `TransitionPlanner.kt`, `TransitionPolicy.kt`, `TrackAnalyzer.kt`
and `CrossfadeController.kt` with v1.8.1.

This desktop build already had its own DJ loop engine with 4/2/1-bar loop
selection, instrumental checks, a master tempo ramp, bass swap and
half/double-time folding. The mobile loop implementation itself credits
the web engine. Finding these features on mobile therefore does not mean
all of them were missing here.

The default **Mobile / Adaptive** desktop mode remains an adaptation of
v1.8.1. This stats update is not a complete v1.9 audio-engine port. Remaining
differences include:

- Mobile v1.9 allows incoming rates from **0.90× to 1.25×**. Desktop's
  adaptive planner still gates beatmatching around 10% and only speeds up
  the incoming song. DJ Loops uses its separate tempo-ramp engine.
- Mobile v1.9 uses a **0.25** vocal threshold, rescales DSP heuristic masks,
  and keeps unmeasured mask values below that threshold. Desktop's loop
  checks already use 0.25, but its adaptive planner still uses the older
  0.6 threshold and fallback mask representation.
- Mobile's filter choice is based on low-band kick evidence and no longer
  selects echo rides. Desktop's adaptive planner still chooses a variant
  from the track-pair hash, including a guarded echo variant.
- Mobile has revised live-recording recognition, incompatible-pair
  fallbacks, transition filter/gain curves and recording/output safeguards.
- Mobile's native loop handover alignment, mix-view waveforms, incremental
  analysis and device/output integration have no equivalent in this change.

These require planner/renderer changes and listening validation, not just
additional labels in Nerd Stats. No claim of full v1.9 playback parity is
made by this update.
