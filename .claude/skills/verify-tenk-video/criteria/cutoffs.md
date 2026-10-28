# cutoffs: is the edit technically clean?

All checked by script (ffmpeg); free and repeatable.

| Check | Fails when |
|---|---|
| duration | the video differs from the plan by more than 0.5s or 5% |
| aspect | it isn't 9:16 |
| placeholders | any shot is a placeholder card (failed or skipped shot) |
| black-frames | black frames anywhere but the last 0.3s |
| frozen-frames | the picture is still for 2s or more (a warning from 1s); screen-recording shots are exempt |
| audio | no audio, or silence through a shot with a spoken line |
| audio-cutoff | **With Whisper** (`WVR_WHISPER_PYTHON` points at a Python with faster-whisper; the Mac Mini's jobs set it): a planned line isn't heard in full inside the kept part of its clip is a fail; a line ending less than 0.15s before the cut is a warning. **Without Whisper:** loudness, so a fail is sound above -30 dB at a trim point on a shot with a line, and a warning is loud at the clip's very end, which can also be gym noise |

| unplanned-voice (plan) | (with Whisper) words or sounds voiced in a speaking shot that aren't in its line, e.g. a scream before a calm line, as in tv-test01 shot 3. A warning |

**Gotchas:**
- audio-cutoff and placeholders need the render manifest, so they're skipped for an outside `--video` file.
- Grunts and music running into a cut give a warning, not a fail. Listen when it warns.
- **History:** clips used to be cut mid-line because models round durations up (Wan: 2.5s planned, 3.0s generated) and the stitcher trimmed back to the plan.
  - Render now keeps a clip until its sound stops, up to 1.5s past the plan (`soundSafeSeconds`).
  - Recreate lengthens a speaking shot so its line fits at about 2.5 words per second (`fitLines`, writer rule 11).
- **Loudness can't tell speech from generated gym noise.** Prefer the transcript check.
