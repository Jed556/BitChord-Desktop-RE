# Renderer memory management

AutoMix keeps its analysis runtime in a dedicated worker. Reading shared sample-rate
constants does not load ONNX Runtime in the UI thread. The worker is terminated
immediately after its analysis queue drains and recreated when another uncached
track needs analysis. Between queued tracks, an unused worker is also retired
after 10 seconds even if the next download, decode, or persistence is still pending.
Starting inference cancels that timer. Disabling AutoMix aborts pending analysis and downloads,
terminates its worker, and clears its compressed-audio cache. Completed analysis
remains available for restarting AutoMix.

On Windows, supported sources decode incrementally at 44.1 kHz through Media
Foundation. Other formats use the existing Web Audio decoder. Only mono PCM and
the stereo vocal windows survive preparation. The two lower analysis rates use a symmetric low-pass
filter before decimation, preserving beat timing and rejecting aliasing. Work
yields between batches for UI responsiveness and cancellation. Music playback
and its output audio are not resampled by this analysis path.

The in-memory retention budgets are:

| Cache                                         | Limit                                     |
| --------------------------------------------- | ----------------------------------------- |
| Compressed AutoMix audio                      | Six tracks and 32 MiB of resolved audio   |
| Completed analysis/status history             | 64 entries, excluding active/pending work |
| Artwork proxy URLs, colors, and mesh palettes | 256 entries in each cache                 |

These are retention limits, not a cap on total process memory. In-flight requests
and values still used by a transition can outlive cache eviction. Oversized audio
is usable by its caller but is not retained. Evicting analysis does not delete its
IndexedDB copy. Simultaneous color/palette requests share one image measurement;
failed requests can retry.

Shaka retains 60 seconds behind the playhead instead of 300. Its 120-second
forward buffering goal is unchanged. Seeking further back can require fetching
segments again. Animated artwork pauses when the document is hidden, retaining
its source, ready frame, and loop position. The mesh releases its rendering
resources while hidden and does not resize the backing canvas on every frame.
Visibility changes do not pause the music transport.

## Verification

Regression tests cover cancellation/restart races, idle worker retirement while
completed tracks are repeatedly requested, byte-budget eviction, persisted
analysis restoration, stereo/mono window handling, filtering and timestamp
alignment, artwork request deduplication/retry, and hiding/restoring artwork.
Player tests cover disabling AutoMix without interrupting the current audio or
source handoff.

A real Chromium check compared the new path with the previous independent
`decodeAudioData` calls using a 61.3-second stereo WAV containing 440 Hz, 880 Hz,
and 12 kHz tones. Mono PCM matched exactly; RMS differences for the lower-rate
signals were below 0.00002. The check also confirmed that cached source bytes
survive decoding and all worker inputs transfer successfully.

Actual WebView2 working-set savings and native listening still require a
packaged-app check: play multiple tracks with AutoMix, disable/re-enable it,
switch sources, seek over a minute backward, and minimize/restore the window.
Compare the BitChord renderer separately from Spotify and shared WebView2
processes, allowing idle cleanup to run. No fixed RAM reduction is promised by
the synthetic checks.

## Follow-up optimization pass

- **Spotify session WebView lifecycle**: `spotify-service` opens only to capture or refresh credentials and closes when capture finishes, including failures. Canvas, searches, and library requests use the captured credentials through native HTTP with the helper closed. Cached reads do not open the Spotify page or extend a timer. Concurrent reads share one capture; a separately reported client token gets up to one second to arrive after the bearer. Expired credentials trigger another capture, while HTTP 401 or an explicit GraphQL authentication rejection gets one credential refresh and retry. Query-hash recovery remains independent of authentication. Only the hidden helper closes; the shared profile cookies and user-opened sign-in windows remain available.
- **Spotify capture recovery**: The Spotify origin has explicit permission to call only `desktop_provider_token`; the main local player has its own native command permissions. A missing remote permission previously rejected every token report and made passive requests repeatedly launch the web player. The hook now handles bootstrap data, token responses, and authenticated fetch/XHR headers, retaining reports until the native bridge is ready. Concurrent failures share their result, and passive retries wait 60 seconds after a failed capture. A new explicit refresh can retry immediately. Canvas search stops when authentication fails.
- **Native media registry bounds**: `Backend::media` uses an LRU-bounded registry (`2048` entries) across media URLs, artwork URLs, and local files instead of growing unboundedly or failing once full.
- **Pagination AST hygiene**: Home feed and playlist track continuations extract only primitive continuation tokens/request payloads instead of closing over raw `youtubei.js` `HomeFeed` and `Playlist` AST trees in TanStack Query closures.
- **AutoMix & ONNX memory**:
  - `models.ts` disposes input and output `ort.Tensor` allocations after each inference call in `trackBeats`, `vocalCurve`, and `debugBeatLogits` (and releases the temporary benchmark session).
  - `prepareAudio.ts` + `resample.ts` decimate only the head and tail 59-second beat windows instead of allocating and resampling a full-track 22.05 kHz buffer.
  - `LoopDeck.unload()` invokes `dropBuffers()` on transition completion and cancellation (including preloaded pre-blend loop decks), `AutoDJ` decodes outgoing/incoming buffers sequentially rather than concurrently, and `analyzer.ts` shortens the worker idle timeout to 10 seconds.
- **QuickJS module worker idle eviction**: `modules.ts` caps active pools at 6 with at most 2 workers per pool and terminates idle QuickJS workers after 45 seconds.
- **Renderer compositor, artwork, and session caches**:
  - `TopPickArtCanvas.svelte` renders at `1x` canvas scale and caps animation to 24 FPS; `useScrubber.ts` suspends `requestAnimationFrame` while `document.hidden` is true.
  - `Lcd.svelte`, `TopPicksShelf.svelte`, and `DesktopNowPlaying.svelte` avoid decoding `1200px` artwork for small thumbnails, blurred backdrops, and shelf cards.
  - `lyrics/repository.ts` and `spotify/api.ts` bound their in-memory maps via `LruCache` (64 and 256 entries).

## Analysis and loop buffer lifetimes

The analysis worker consumes its transferred PCM windows as each stage completes.
The full mono track is released before beat/vocal inference; finished beat and
vocal windows no longer remain reachable through the original message. Essentia's
full-track key vector is allocated only after rhythm-window analysis finishes and
is deleted immediately after key extraction, including failure paths. The sample
rates, model inputs, grids, waveform, and vocal timestamps are unchanged.

Loop preparation now retains only the outgoing 65-second tail and incoming
85-second head. Each full decode is scoped to a helper and can be collected before
the next song is decoded. The loop planner keeps original track durations and
integer sample offsets, so loudness measurements and selected loops match the
full-buffer path. Once planning finishes, the owned PCM arrays transfer directly
to the stretch worklet. Cancellation invalidates pending deck loads so they cannot
reload discarded regions.

For example, two four-minute stereo songs at 48 kHz previously retained about
176 MiB of full decoded PCM; the two retained regions total about 55 MiB. This
compares source PCM only, not peak or total process memory: one complete decode,
model inference, media buffers, and browser overhead still need memory temporarily.
Worker termination releases its runtime without waiting for renderer garbage
collection, but Windows may update the process working set later.

## Incremental Windows analysis decoding

The native Source Reader decodes blocks on a background thread. It streams mono
PCM in 32,768-frame packets and retains only the first two and last three vocal
windows in stereo. Overlapping opening/closing regions share their native
storage. Each channel then crosses IPC as an independent binary buffer, without
JSON float arrays or another channel copy. At most two packets can wait for the
frontend. A single native decode runs at a time; cancellation releases the reader,
its retained regions, and pending packets before the next preparation proceeds.

The main window forwards each native packet into a temporary preparation worker
using buffer transfer. It requests the next packet only after the worker consumes
the previous one. The worker assembles mono data in a resizable buffer where
supported and performs the existing beat-window and structural filtering. It
transfers the finished analysis buffers back, then terminates before preparation
returns. Cancellation, decode errors, transfer failures, and a 120-second timeout
also terminate the worker and release the native decoder.

This keeps assembly capacity, discarded packets, and filtering temporaries out of
the main window's long-lived JavaScript heap. The full mono signal is still
required for the current key, waveform, and structural analysis. Supported inputs
never create a full-track stereo `AudioBuffer`.
This removes that temporary allocation (about 81 MiB for four minutes at 44.1 kHz)
while retaining the existing model inputs and lower-rate filtering.

Native decoding is enabled for verified mono/stereo PCM WAV, FLAC, and WebM/Opus
layouts, including unknown-size live WebM clusters. Container sample counts,
Opus pre-skip, timestamp rounding, and trailing discard padding determine trim
boundaries. The actual Windows decoder output must agree within one resampled
frame. Unverified layouts, including AAC/MP3/Ogg and multichannel inputs, use the
previous Web Audio path. Media Foundation entry points load on demand, so missing
system media components also allow that fallback. Playback decoding is unchanged.
No FFmpeg executable or library is bundled.

Chromium parity checks covered 31.3-second signals at 32/44.1/48 kHz and
130.013-second stereo WAV and Opus tracks with all five vocal windows. The long
44.1 kHz float WAV matched exactly. Both Opus cases matched Chromium's frame
count after delay/padding correction, and every fixture had zero measured integer
sample lag. Resampled WAV/FLAC lengths differed by at most one frame. Windows and
Chromium codecs/resamplers do not produce universally bit-identical PCM: mono RMS
differences were below 0.0046 and vocal-channel RMS differences below 0.0094 on
these synthetic signals, which include a 17 kHz tone. These checks establish
timing, channel handling, and region extraction; they do not measure whole-app
AutoMix peak memory or replace a native listening check.

An optimized native fixture run decoded and extracted all five windows from the
130-second WAV in 226 ms and the Opus rendition in 840 ms. This diagnostic also
writes the resulting PCM to disk; it excludes IPC, lower-rate frontend filtering,
structural analysis, and model inference. The production frontend and release
builds passed, as did 84 ordinary native tests. The preparation-worker follow-up
passed 39 focused frontend tests covering transfer ownership, read backpressure,
unchanged filtering, fallback, and cleanup on success, cancellation, errors, and
timeout. The production preparation worker is a separate 4.2 kB bundle and does
not load the inference runtime.

A real Chromium worker check replayed the native PCM from the 130.013-second,
44.1 kHz stereo WAV through the production preparation code. All 5,733,573 mono
samples, both beat windows, structural PCM, and all five stereo vocal windows
matched the Web Audio path exactly, with unchanged duration and window offsets.
All 186 native packet buffers detached from the main page, only one native read
was in flight, cached source bytes stayed attached, and no preparation worker
remained when the call returned. This isolates buffer ownership and worker
lifetime; it does not measure whole-app WebView2 memory after repeated AutoMix
analysis. Windows can still retain committed memory or update the working set
later even after temporary JavaScript objects and workers are released.

Full-workspace typechecking still reports 14 existing errors in unrelated test
fixtures, with none reported in the new preparation files.

The optional native fixture diagnostic is
`cargo test --offline dump_native_codec_fixtures -- --ignored --nocapture`, with
`BITCHORD_DECODE_FIXTURES` pointing to a directory of generated audio. Ordinary
regression tests cover exact mono/window extraction across arbitrary block
boundaries, bounded stereo retention, native bridge headers, packet ordering,
transfer offsets, fallback, cancellation, and malformed container metadata.

The Windows implementation follows the
[Media Foundation Source Reader](https://learn.microsoft.com/en-us/windows/win32/medfound/processing-media-data-with-the-source-reader)
pattern, corresponding to mobile's `MediaExtractor`/`MediaCodec` block decoding.

Regression checks cover sample-exact region copies, unchanged loop plans at
multiple tempos, transfer detachment, cancellation during loading, stage cleanup
on success/error, immediate worker retirement, idle retirement during slow
downloads, and protection of an active inference from that idle timer.

## Native Spotify session check

Run `BitChord.exe --spotify-session-check <absolute-output-json-path>` to check
the existing profile without loading the player or starting another audio session.
It opens a hidden shared-profile view, captures credentials, requests the user
profile through native HTTP, and checks that the Spotify helper closes. The JSON
contains status, timing, and counters; it excludes tokens, cookies, and user names.
Exit code zero means capture, the profile request, and helper closure succeeded.

A live Windows release check on November 19, 2026 captured credentials from a
token response in one attempt, completed the native profile request, and closed
the helper in about 3.1 seconds. Before the permission fix, the same profile timed out
with `desktop_provider_token not allowed`. This verifies the session lifecycle;
it does not establish a fixed reduction in the shared WebView2 process working set.
