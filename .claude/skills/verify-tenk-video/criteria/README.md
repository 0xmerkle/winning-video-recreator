# Criteria

One file per criterion: what it checks, how, and what passes or fails. `qa.md` groups its checks by these names.

| Criterion | Checks | How |
|---|---|---|
| [format](format.md) | format-match | vision |
| [app](app.md) | app-shown | vision |
| [plan](plan.md) | plan-fidelity, mood | vision |
| [presenter](presenter.md) | presenter-consistency | vision |
| [text](text.md) | text-safe-area, text-over-face | script + vision |
| [artifacts](artifacts.md) | ai-artifacts | vision |
| [cutoffs](cutoffs.md) | duration, aspect, placeholders, black-frames, frozen-frames, audio, audio-cutoff | script |

A video passes when no check fails. Warnings are reported but don't block.
