# Writing the remake

You write `script.md` from the breakdown and the product brief, then turn it into the exact prompts in `prompts.md`. These rules come from many test renders. Follow them closely.

## Recreation rules

1. **Copy the format closely:** the same hook pattern, beat order and pacing (shot count and lengths within about 20%), the same framing, camera angle and movement, the same kind of setting, the same on-screen text style and placement, and the same look.
2. **New words for the product.** Match the structure, rhythm, tone, slang and sentence length. Never copy the original lines word for word.
3. **New AI people.** Never describe, name or imitate the original creator's face, voice or identity.
4. **Nothing from the original is reused:** no footage, no audio, no music. Describe music only as a style, never a named track.
5. **Product truth.** Claim only the benefits in the brief. Respect `forbiddenClaims`. Describe the product only as the brief's description says.
6. **Swap what can't be generated well** (real mascots, celebrities, real store locations) for something that does the same job, and note it.
7. **Actions, not emotions.** Write what people physically do ("leans back and laughs once"). Never write: exaggerated, dramatic, big smile, beaming, bubbly, giggly, cracks up, bursts into laughter, mischievous, playful, excited. At most one plain reaction per shot, and only if the original has one.
8. **Copy the physical camera:** the lens, who holds the phone, the height, and how fast and steady it moves. Never write smooth, slow, cinematic or tripod unless the original was filmed that way.
9. **Gaze:** people look at each other, the action or the product, unless the original has them talking into the lens.
10. **One set,** written once: a real room with specific clutter. Add the original's real-footage cues (blown-out window, auto exposure, motion blur, people cut off by the frame edge).
11. **Cast:** one entry per person, ordinary-looking. When the original only shows someone's hands, mark them hands only and never mention a face, head or gaze for them.
12. **Shots of 10 seconds or less.** Split longer shots at natural turns. A split inside one original shot is "continuous", not a cut, so a single-take original still plays as one take.
13. **First frame, then motion.** Each shot has a first frame (one frozen moment: where the phone is, who is where, hands, product placement, opening a beat into a movement) and timed beats for what changes, with one camera move and one to three actions.
14. **Pin camera moves.** When the camera swings to someone else, write where the move lands. Prefer a cut to a pan longer than about 90 degrees. The camera never leaves the room.
15. **The person filming** gets the tag "friend filming". They're never in frame; only their hand reaches in, and their lines come from behind the phone.

## script.md

```markdown
# <title>

Concept: <one line>
Hook: <spoken line> / <on-screen text> / <pattern>
Voice: <one plain line, for example "a woman in her late 20s, relaxed, a little dry">

## Cast
- <Name>, tag "<visual tag a model can match, for example woman in gray sweatshirt>", hands only: yes/no
  Look: <face, hair, clothes, or hands, nails, sleeves>
  Demeanor: <how they act, in plain physical terms>

## Set
<one real room with specific clutter and light>

## Shots
1. 0-3.5s (continuous) · in frame: <names> · speaker: <name or none> · product shown: yes/no
   Camera: <lens, who holds it, height, movement>
   First frame: <the frozen moment>
   Beats: 0-1.5s: <action>. 1.5-3.5s: <action>.
   Line: "<spoken line, or none>"
   On-screen text: "<text, or none>"

## Caption and hashtags
<post caption> #tag #tag

## Notes
- Needs TikTok's AI-generated content label.
- <anything swapped and why>
```

Read it back against the breakdown: same structure, new words, allowed claims only, the call to action present.

## prompts.md

Write every prompt you'll send, in order, so the user can read them before anything is spent.

**People still, one per person.** Model `seedream-5-lite`.

> Candid smartphone photo of one ordinary person, a {tag}: {look}. Plain, slightly messy home background with no drinks, cans, packaging, logos or branded products anywhere. Relaxed neutral expression, mouth closed, looking slightly away from the camera, mid-moment rather than posing. Natural window light, natural skin texture with pores and small imperfections, no retouching, no studio lighting. Vertical photo, upper body in frame.

For a hands-only person:

> Candid smartphone photo of one ordinary person's hands only: {look}. Close-up of both hands and wrists resting on a table, sleeves at the edge of the frame. No face, head or body in frame. No drinks, cans, packaging, logos or branded products anywhere. Natural window light, natural skin texture, no retouching. Vertical photo.

One plain, neutral photo per person. A posed group photo makes every shot a lineup of people grinning at the lens.

**Set still.** Model `nano-banana-2.1`.

> Candid smartphone photo of an empty room, nobody in it: {set} Leave out every product, package, bottle, can and logo, even where the description mentions them; keep the rest of the clutter. Vertical 9:16, phone-camera quality, natural window light, a little noise, no retouching.

**Opening frame.** Model `nano-banana-2.1`, with `image_urls` in this order: the set still, each person's still (up to four), the packshot. Number the images in the prompt to match:

> A single frame grabbed from a vertical 9:16 phone video, not a posed photo. {shot 1 first frame}. Image 1 is the room: keep its layout, light and clutter. Image 2 is {the tag}: keep the same face, hair and clothes. (Hands only: "Image 2 is the hands of {the tag}: keep the same hands, nails, skin and sleeves. Only the hands and wrists are in frame; no face, head or body.") Image 3 is the product. Place it where the frame above puts it; if it doesn't say, put it in the foreground close to the camera. Clearly in focus, label facing the camera so the logo and illustration are readable. Reproduce it exactly; ignore the hands, text and background of that photo. Its label reads, spelled exactly: "{line 1}", "{line 2}". {Ordinary people mid-moment with relaxed expressions, not looking at the lens. / Only hands in frame, no face, head or body.} Phone-camera quality: slight noise, auto exposure, natural skin, no retouching. No text or captions.

When there are several people, add: "Widen the framing just enough that every person below is visible in this frame, even if some are partly cut off at the edges." The product only stays in the video reliably when it's in this first frame.

**The take.** One prompt for the whole video, in this order:

1. "One continuous, unedited {N}-second vertical 9:16 phone video, a single take with no cuts." (If the original has cuts: "A {N}-second vertical 9:16 phone video with a few hard cuts where marked, posted as-is to TikTok.")
2. The first shot's camera in one sentence.
3. "People (match the reference photos): the {tag}, {demeanor}; ..." For hands-only people add "only their hands and sleeves are ever in frame, never their face".
4. "Product: the {name} exactly like the product reference photo ({the packaging sentence from the brief}), where the timeline puts it, label toward the camera, visible in most of the video. Its label reads, spelled exactly: "...", "..."."
5. "Timeline:" then one line per shot with times on the take's timeline: "{start}-{end}s: {beats}." Add "Hard cut." before a cut. After each action, add who speaks: "The {tag} says{ into the phone / to the others}: "{line}"". People are named by their visual tag, never by name.
6. If anyone speaks: "Every line is said exactly as written, in order, repeats included; nothing added, nothing skipped, with natural lip sync."
7. Sound. No speech: "Sound: only what the phone mic hears: room tone and the small sounds of the action. Nobody speaks. No music, no narrator." One speaker: "Sound: only what the phone mic hears: one person talking at normal volume, room tone. One natural, ordinary voice for the whole video; {voice}. No music, no narrator, no announcer voice, no sound effects." Several people: "...people talking at normal volume, short real laughs, room tone. Each person keeps one natural, ordinary voice for the whole video; {voice}. Lines come quickly, with small overlaps. No music, no narrator, no announcer voice, no sound effects."
8. Look: "Look: raw phone footage, never stabilized: small wobble and framing corrections, an autofocus hunt or two, auto exposure (a blown-out window only if the room has one), slight noise, motion blur and rolling shutter on fast moves, no color grading, nothing cinematic. {Only hands are in frame: no face, head or body ever comes into view. / Ordinary people with relaxed, unposed expressions; nobody mugs for the camera.} The camera never leaves this room. Keep every face, outfit and the product exactly as in the reference photos. Objects only move when someone moves them: nothing appears, vanishes or multiplies, and the product keeps its real size next to everything else. No on-screen text, captions or watermarks."

No style notes inside the timeline. The look is stated once, at the end.

**Length.** Seedance 2.5 renders 4 to 30 seconds in one take, and Wan 3.0 renders 2 to 30. Round to whole seconds. A video up to 25% over 30 seconds gets tightened into one take. A longer one is split at a shot boundary into two takes; the second starts from the first take's last frame.

## captions.md

The on-screen text with its timing, for example `0.0-3.5s: POV: people keep calling you slime`. Many ffmpeg builds can't draw text, and TikTok's own text tool looks native anyway, so by default the user adds these in TikTok's editor. If `ffmpeg -hide_banner -filters | grep drawtext` shows the filter, you may burn them in.
