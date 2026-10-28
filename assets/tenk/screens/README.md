# tenk screen recordings

Real footage of the app. Shots that show the app use these clips instead of generated video, because video models can't draw a believable app screen. `config/tenk.json` lists each clip's id, file and what happens in it. The script writer picks the clip that fits each beat.

The `.mp4` and `.mov` files here are gitignored, so they stay on this machine. Copy them to the Mac Mini separately.

## What to record

One clip per row, 5–10 seconds each. Save it as `<id>.mp4` in this folder.

| id | Record |
|---|---|
| `log-set` | In a workout: tap weight and reps, tick a set, let the rest timer start |
| `finish-workout` | Tap Finish and land on Workout done |
| `today-pick` | Today's recommended workout card with its reason, then scroll to Last 7 days |
| `season` | Seasons tab → new season → pick Cut or Strength and the weeks |
| `travel-snap` | Travel mode: snap a machine, say "3 sets of 12 at 120", confirm on Check it |
| `share-page` | Share link on a finished workout, then the public page opening |
| `friends-board` | Friends tab: the weekly board, then cheer a workout |
| `onboarding-plan` | A few setup questions, then the plan appearing |

A missing file is fine: the run logs a warning, and those beats are generated instead.

## How to record

- **Use demo data that looks real:** a few weeks of workouts, believable weights, a friend or two on the board.
- **Before recording:** turn on Do Not Disturb, set battery and signal to look normal, and use light mode.
- **Record:** use iPhone screen recording (Control Center), then trim the start and end in Photos. Alternatively, set `startSeconds` in the config to skip the first seconds.
- **Keep the action mid-screen:** iPhone recordings are taller than 9:16, so the pipeline crops about 9% off the top and bottom. The status bar and the home indicator will mostly disappear.
- **Move slowly:** pause about half a second on each screen, since a cut may land anywhere.
- **Leave the sound in:** it's muted in the final video anyway.
