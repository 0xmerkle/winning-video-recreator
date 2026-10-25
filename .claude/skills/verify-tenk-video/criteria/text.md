# text: is the burned-in text readable and out of the way?

**What:**
- **text-safe-area** (script): every overlay sits inside TikTok's safe area: below the top 4%, above 78% (the caption and buttons), and clear of the right-side buttons (beyond 88% across).
- **text-over-face** (vision): the text doesn't cover the presenter's face, and it's readable.

**How:** the script measures each overlay image's visible area. The vision review looks at frames with the text burned in.

**Pass:** text in the top band (the tenk config sets `render.overlayPosition: "top"`), clear of the face.

**Fail:** text across a face or chest, as in tv-test01 v1, where it was mid-frame. Also text off the edges or under the platform's buttons.

**Gotchas:** text-safe-area needs the render's own overlay images, so it's skipped for an outside `--video` file.
