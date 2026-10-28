---
name: verify-tenk-video
description: "Verify a rendered tenk video before anyone sees or posts it: deterministic ffmpeg checks plus a Claude vision review against the original's format and the shot plan. Use after every draft or final render, when asked 'is this video good?', or before suggesting a video for posting."
---

# Verify a tenk video

A render that finished is not a video that works. This skill proves, from the actual file, that a recreated video matches the format it copied, shows the real app, does what its plan says, and has no broken cuts. The criteria and what passes or fails for each are in [criteria/](criteria/README.md).

Method adapted from pstack's `create-verification-skill`:
- Check the real artifact, not the render's own success report.
- Script what can be scripted.
- Keep evidence after cleanup.
- Never weaken a criterion to make a video pass.

## Doctor (run first)

```bash
npm run wvr -- qa -r <runId> --mode draft --no-vision
```

This is free, about 10 seconds. It returns `blocked` (exit 3) when the video, its shot list or the original's breakdown is missing or unreadable. Fix that first; there's nothing to grade. Placeholder cards from failed shots show up here as a `placeholders` fail. Don't pay for a vision review on a video that already fails here.

## Drive

```bash
npm run wvr -- qa -r <runId> --mode draft
```

- **Cost:** about $0.05–0.10 (Claude via OpenRouter, about 9 frames).
- **What it does:** the deterministic checks plus the vision review.
- **Exit code:** 0 for pass, 2 for fail, 3 for blocked.
- **Defaults:** it checks `videos/<id>/render/<mode>/final.mp4` against `videos/<id>/shotlist.json` and the original's `breakdown.json`.

To check another file, like an earlier version or a hand edit, add `--video <path> --label <name>`. Add `--shotlist <path>` when that version was made from a different plan. Overlay and trim checks are skipped for an outside file, because they need the render's own clips and overlay images.

## Outcomes

- **pass:** no criterion failed. Warnings are listed but don't block.
- **fail:** at least one criterion failed. `qa.md` lists **the shots to regenerate**, with the reason and a fix hint for the shot prompt. Re-render only those shots: `wvr fix -r <run> --mode draft` rewrites just those shots in `shotlist.json` from the report (and backs up the old one), then `wvr render` again. Unchanged shots are reused for free.
- **blocked:** the video couldn't be checked. Say exactly why.

Report the outcome as one line first, e.g. "❌ QA failed: shot 2 mood (screaming, plan says calm), text over face in shots 1–2", then the details.

## Evidence

Everything is written to `videos/<id>/qa/<label>/` and kept, even when cleanup removes scratch files:
- `qa.md`: the human report.
- `qa.json`: machine-readable, for Hermes and scripts.
- `contact-shot-NN.jpg`: one per shot, the frames the reviewer saw.
- `frames/`: the frames themselves.

Point to `qa.md` and the contact sheets when reporting.

## Rules

- **Don't edit the video or the plan while verifying.** Fixes are a separate step, after the report.
- **A fail is a fail.** Don't re-run the vision review hoping for a different answer. If you think the reviewer is wrong, open the contact sheet, look, and say so with what you saw.
- **App products with no real screen recordings will fail "app shown".** That's correct: it's a known gap, not a reason to relax the criterion.
- **When a criterion turns out wrong or missing for real videos,** fix its file in `criteria/` (and the check in `src/qa/`), then re-prove on the known-good and known-bad videos.

## Proven on

tv-test01 (`runs/20261023-220704-tenk`), the first tenk draft:
- **v1:** text over the presenter's face, and shot 2 screaming when the plan said calm. **Must fail** text-over-face and mood.
- **v2:** text in the top band, shot 2 calm. **Must pass** everything except app-shown, since there are no real recordings.

Re-run both after changing any check.
