# Upstream v1.9.1 desktop integration

Upstream: [BitChord v1.9.1](https://github.com/kushagrasinghx/BitChord/releases/tag/v1.9.1),
commit `7f45c768a461fd7e68bf4613f71e8a767e643d4c`.
Compared with desktop's upstream base `b690dc14`: 14 commits, 94 changed files.
The release was merged separately on `codex/upstream-v1.9.1-integration`.
The sibling `BitChord` checkout and the existing untracked AutoMix audit were left untouched.

| Change                | Desktop adaptation                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Content preferences   | Retained Home filters and square video thumbnails                                                                                                                        |
| Music-only playback   | Current/next conversion before loading and mixing; 15-second fallback; queue identity and original video retained; explicit video, downloads and parties respected       |
| Player themes         | Default/current mesh, Simple/blurred artwork, Legacy/old mesh; legacy preference migrated                                                                                |
| Disable blend effects | Optional white player chrome and current-song menus, with readable dark menu surfaces                                                                                    |
| Detail cover          | Independent edge-to-edge album/playlist hero option                                                                                                                      |
| Glass performance     | Lighter frost with no refraction; reduced transparency/blur still take precedence                                                                                        |
| Automix overview      | Mobile-style stacked PCM waveforms, cue frames, gain curves, beat grid/bar count, artwork/tempo/key/duration and live playhead; accessible dialog; stale pairs discarded |
| Add-on quality        | Manifest picker, saved choice at Lossless, first valid option fallback, lower-tier limits retained                                                                       |
| Source identity       | Shared artist required when known; known duration within 30 seconds; ranked candidate fallback                                                                           |
| Preview files         | Native four-second Range probe, no response-body consumption, conservative upstream bitrate floors; decoded duration checked before playback                             |
| Add-on verification   | Declared/challenged official Android attestation is unavailable; refusal remembered for source fallback, without token impersonation                                     |
| UI polish             | Upstream earphones glyph, search readability, title/artist loading placeholders                                                                                          |

## Interfaces and compatibility

Preferences add `playerTheme`, `disableBlendEffects`, `glassPerformance` and
`fullBleedDetailArtwork`. New toggles default off. The existing `fullBleedArtwork`
player preference remains independent. Old `legacyMeshGradient` values migrate
to the corresponding theme.

The native `desktop_stream_size` command accepts a web URL and stream headers,
returns a positive byte count or null, and is restricted to the main window.
Unknown length, unsupported ranges, errors and timeouts are not proof of a preview.
Automatic streams carry `expectedDurationSec` through loading; mismatches are
rejected before autoplay and another source can be tried.

## Validation

- Native Rust: 51 tests passed with localhost networking enabled. The sandboxed
  attempt could not reach local fixture servers; the unrestricted rerun passed.
- Typecheck: zero errors; two pre-existing Audio Pipeline accessibility warnings.
- Production frontend build and all six release-script scenarios passed.
- Focused desktop-mode playback, music-only cancellation, counterpart retry,
  decoded-preview fallback, overview accessibility/lifecycle, quality picker,
  verification and preference-migration tests passed.
- Full frontend suite after the mobile-style overview: 84 files, 594 passed and 5 skipped; desktop-only paths also passed their
  focused desktop-mode runs. Music-only cancellation additionally covers a
  manual video override made while the automatic lookup is pending.
- Windows x64 installer, portable executable and ZIP built successfully. All
  five listed checksums were verified, and the executable reports 1.9.1.
- The initial integration's portable executable launched with `--smoke-test`. The required
  sign-in onboarding was first observed, then only the isolated test profile's
  completion flag was seeded to exercise the offline UI without an account.
  Native checks confirmed the three theme choices, Simple selection, local WAV
  import, decoded playback advancing to the end of its 30-second duration,
  expanded player, current-song overview, unavailable transition state and
  Escape dismissal. Playback was muted; this is not an acoustic listening test.
  The original test settings were restored and the generated library entry removed.
- The revised overview passed 33 focused tests after the final timing changes.
  Browser rendering with PCM tone fixtures was inspected at desktop and
  390px widths; it retained its stacked layout without clipping. Tab trapping,
  Escape dismissal and solid/reduced-transparency rendering were checked.
  This visual check does not establish native waveform analysis or remote playback.

## Deliberate limits

This updates the v1.9.1 delta rather than completing older v1.9 AutoMix engine
parity. The adaptive planner still follows its existing v1.8.1 adaptation;
mobile-only handover measurements, incremental refinement and Android USB/AAudio
behavior are not claimed. The overview now follows mobile's stacked three-band
waveforms, transition frames, gain curves, beat grid, bar chip and compact song
headers. Peaks come from decoded PCM in the existing analysis worker (cache
version 11); older cached tracks are analysed again as needed. Missing waveforms
remain explicitly pending or unavailable. Android driver fixes and the seasonal
greeting remain reference-only.

No GitHub release is published by this work. Native listening on real DACs and
live remote add-on/music-video transitions require separate listening validation.
