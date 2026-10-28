import type { Config, Product } from '../config.js';
import type { SlideFormat, SourceSlideshow } from './source.js';
import { clampBlock, type SlidePlan } from './schema.js';

export const SLIDES_SYSTEM_PROMPT = `You plan organic TikTok photo slideshows (swipeable photo posts) for our product's own account. You get a topic, who we're talking to (the ICP), the product, and our real app screenshots. You write the slides: the words, where the words sit, and the photo behind each slide.

How these posts work:
1. Slide 1 is the hook: it alone decides whether people swipe. Big, plain, specific words (at most about 12), the kind people say out loud. Common patterns: "things I wish I knew", "POV:", "stop doing X", "how I finally…", a list promise ("5 …").
2. Each body slide carries ONE idea in at most about 25 words, so it reads in two seconds. Keep the promise the hook made, in order. Format every body slide the same way: if they're numbered, every one is numbered in the same style (always a separate small number block above the text, or always "1." at the start of the text, never a mix).
3. The product appears once, subtly. Either ONE slide shows the app with a real screenshot, on the tip where it genuinely helps (writing sets down, knowing what to lift next time, having a plan, seeing progress), or no slide shows it and ONE tip mentions the product by name in passing, the way a friend would ("I keep mine in tenk so I don't have to remember"). Never both, never more than once, never on the hook.
4. The last slide ("close") finishes the story: the last tip, or a short takeaway people would screenshot. It is NOT a call to action: never "link in bio", "download", "try", "sign up" or "follow for more". These are organic posts, not ads. Apart from that one subtle appearance, the product's name stays off the slides; the caption may mention it lightly.
5. Talk to the ICP's real pains and wants, in their words. Never talk down to beginners.

Product truth: only claim the benefits we list. Respect the forbidden claims exactly. No invented stats, results, prices, reviews or user counts. Speak as the brand, never as a fake customer.

Layout (every number is a fraction of the 1080x1920 frame):
- TikTok's UI covers the edges, so keep every text box inside: x >= 0.06, x + width <= 0.86, the box's top >= 0.09, its bottom <= 0.80.
- The hook: size about 0.08-0.09, up to 4 lines, centred, usually in the upper middle (y around 0.22-0.35, anchor top) or dead centre.
- Body text: size about 0.055-0.065, up to 6 lines. A small kicker or number above it can be a second block (size about 0.045).
- Put the text where the photo has empty space, and set background.textSpace to match.
- Screenshot slides show our app screenshot in the lower part of the frame (from 0.29 down to 0.85). Their text must sit above it: top >= 0.09 and bottom <= 0.27, so usually one short block at y 0.10, anchor top, size 0.055-0.065, at most 3 lines.

Backgrounds must look like ordinary photos real people took on their phones and posted, never like stock, editorial or AI art:
- Pick one look for the whole set and describe it in "look": the kind of place (a normal commercial gym, an apartment-complex gym, a garage gym, a hotel gym), the time of day and its real light (overhead fluorescents, a window, a phone flash), and who is in it. Every photo follows it, so the slides feel like one post.
- Write each prompt like a description of a real iPhone snapshot, and say "iPhone" whenever a phone is meant (never just "phone"): a specific, slightly messy, lived-in place (other equipment, a towel, a water bottle, an iPhone, scuffed floor, mirrors, other people in the background), taken at eye or chest height, a little off-centre. Colour: true to life, the way an iPhone renders indoor light: neither a cold, dark blue-grey grade nor a warm golden one. Avoid what makes photos look AI: golden-hour glow, moody film looks, shallow depth of field and creamy blur, perfectly empty pristine rooms, symmetrical hero framing, dramatic lighting, "aesthetic" minimalism.
- Most slides: "pinterest-ref" with a Pinterest search that finds real posted photos (gym photo dumps, mirror pics, candid shots), plus the prompt. Use "generate" when no search would match.
- No readable signs, logos or brand names, no screens with UI (use a screenshot slide to show the app). People are fine and make it real: from behind, mid-set, cropped, or in the background; no posed models.

Text style: choose "plain" (smaller white text with a soft shadow, the most common look on top slideshows) for darker or calmer photos, "outline" (white text, thin black outline) when the photos have calm areas, or "box" (black text on white rounded boxes) when the photos are busy or the slides carry more words. One style for the whole post.
- Use our real screenshots (by id) whenever a slide shows the app. Never ask for a generated phone screen.

Mode: set "mode" to what the brief asks for ("photo" unless it says character mode). Everything above about photos applies to photo mode.

Also write the caption (in the same voice; it can mention the product lightly at the end) and hashtags, and complianceNotes that always include a reminder to add the platform's AI-generated content label (the photos are generated).`;

/** What the planner needs for character mode: our mascot and how its slides work. */
export function characterBrief(mascot: NonNullable<Config['slides']['mascot']>): string {
    return [
        'CHARACTER MODE: this slideshow stars our recurring mascot, not photos. Set mode "character".',
        `- The mascot: ${mascot.description}. Look: ${mascot.style}. Every character slide is drawn from the same reference image, so describe only what it does, never its design.`,
        '- At most ONE slide may show the app: background.source "character-app", with a real screenshot id in "screenshot". The mascot stands on the left half presenting it (pointing at it, proud or relieved), and the screenshot is shown in an iPhone on the right half. Its prompt says only the mascot\'s pose and expression, facing right and pointing to the side; never mention the iPhone, it is added afterwards. Its text sits above, in the top band (top >= 0.09, bottom <= 0.30).',
        `- Every other slide uses background.source "character". Its prompt says the mascot's pose, expression and at most one or two simple props (a dumbbell, a bench, a water bottle, a towel, a bed, an iPhone held with its screen turned away), on ${mascot.background}. No scenery, no other characters, no text.`,
        '- Teaching posts: the mascot demonstrates each point (doing the exercise, the right and wrong way side by side is fine). Story posts: the mascot lives through it (nervous at the door, proud after the set), and its expression carries the emotion.',
        '- Vary the pose and expression on every slide, and keep the mascot in the lower half or to one side so the text has the top. textSpace is usually "top".',
        '- Text style: "dark" (bold black text straight on the light background), like popular cartoon slideshows. Bold, short lines; the hook can be big (size 0.085-0.1).',
    ].join('\n');
}

/** The "copy this format" brief for a remake of a slideshow that's working. */
export function formatBrief(source: SourceSlideshow, f: SlideFormat, opts: { character?: boolean } = {}): string {
    return [
        `Copy the FORMAT of this slideshow, which is working (@${source.handle}: ${source.views.toLocaleString('en-US')} views, ${source.saves.toLocaleString('en-US')} saves). Its breakdown (JSON):`,
        JSON.stringify(f, null, 2),
        '',
        'How to copy it:',
        '- Same hook pattern, same number of slides (±1), the same job for each slide in the same order, the same amount of text per slide and the same text placement. Pick the text style closest to theirs.',
        "- New words for our product and our ICP. Never reuse their sentences or their exact hook; keep the rhythm.",
        opts.character
            ? "- Visuals: use character mode with our mascot (see CHARACTER MODE), in place of the source's character or photos. App icons and other graphics become mascot slides or the one character-app slide."
            : '- Visuals: we can only make ordinary iPhone photos and show our real app screenshots. If the source uses a cartoon character, app icons or other graphics, keep its structure and use photos instead, and say so in complianceNotes.',
        "- Never mention or show the source creator, their brand or the apps they feature.",
    ].join('\n');
}

export function buildSlidesPrompt(product: Product, input: { topic: string; note?: string; icp?: string; style?: string; format?: string; character?: boolean }, config: Config): string {
    const mascot = config.slides.mascot;
    if (input.character && !mascot) throw new Error('Character mode needs slides.mascot in the config');
    // No CTA line: slideshows end on the story, not on "link in bio".
    const { screenRecordings: _r, screenshots, images: _i, cta: _c, ...productForPrompt } = product;
    return [
        `Topic: ${input.topic}`,
        ...(input.note ? [`Note from Michael: ${input.note}`] : []),
        ...(input.style?.trim() ? ['', `Michael's standing style notes (follow every one, in every slideshow):\n${input.style.trim()}`] : []),
        ...(input.character && mascot ? ['', characterBrief(mascot)] : []),
        ...(input.format ? ['', input.format] : []),
        '',
        `Who we're talking to (ICP):\n${input.icp?.trim() || product.audience || '(not given; write for a broad audience)'}`,
        '',
        `Our product (JSON):\n${JSON.stringify(productForPrompt, null, 2)}`,
        '',
        screenshots.length
            ? `Our real app screenshots (use their ids):\n${screenshots.map((s) => `- ${s.id}: ${s.description}`).join('\n')}`
            : 'No app screenshots are available: no screenshot slides.',
        '',
        `Make ${config.slides.minSlides} to ${config.slides.maxSlides} slides. Write the slideshow now.`,
    ].join('\n');
}

/** Every mention of a phone in a photo prompt says "iPhone" (Michael's rule: it makes the photos look shot on one). */
export function iphoneWording(prompt: string): string {
    return prompt
        .replace(/\b([Aa]) (?:smart ?)?phone\b/g, '$1n iPhone')
        .replace(/\bsmart ?phone(s?)\b/gi, 'iPhone$1')
        .replace(/(^|[^iI])\b[Pp]hone(s?)\b/g, '$1iPhone$2');
}

// A slide label: "2", "3.", "Day 4", "Tip 2:", "Rule 3)".
const LABEL = /^((?:day|tip|step|rule|week|no\.?)\s*)?\d{1,2}[.):]?$/i;
const INLINE_LABEL = /^((?:day|tip|step|rule|week|no\.?)\s*)?\d{1,2}[.):]\s/i;

/**
 * One numbering style per post. When some slides carry a separate label block ("2", "Day 3") and others start their
 * text with one ("3. …", "Day 4: …"), the separate blocks are folded into the text, so every slide reads the same way.
 */
export function unifyNumbering(slides: SlidePlan['slides']): SlidePlan['slides'] {
    const isLabel = (t: string) => LABEL.test(t.trim());
    const separate = slides.some((s) => s.text.length > 1 && isLabel(s.text[0]?.text ?? ''));
    const inline = slides.some((s) => INLINE_LABEL.test(s.text[0]?.text ?? ''));
    if (!(separate && inline)) return slides;
    return slides.map((s) => {
        const [first, next, ...rest] = s.text;
        if (!first || !next || !isLabel(first.text)) return s;
        const label = first.text.trim().replace(/[.):]$/, '');
        // "Day 3: …" for worded labels, "3. …" for bare numbers.
        const joined = /^\d+$/.test(label) ? `${label}. ${next.text}` : `${label}: ${next.text}`;
        return { ...s, text: [{ ...next, y: Math.min(next.y, first.y), text: joined }, ...rest] };
    });
}

/** Renumbers, caps the slide count, keeps text inside the frame, and drops screenshot ids we don't have. */
export function normalizePlan(plan: SlidePlan, config: Config): { plan: SlidePlan; notes: string[] } {
    const notes: string[] = [];
    const ids = new Set(config.product.screenshots.map((s) => s.id));
    let screens = 0;
    const slides = unifyNumbering(plan.slides.slice(0, config.slides.maxSlides)).map((s, i) => {
        let background = { ...s.background, prompt: iphoneWording(s.background.prompt) };
        // The mode decides the visuals: character posts draw the mascot (a plain screenshot slide becomes the mascot
        // presenting it), photo posts never do.
        const character = plan.mode === 'character';
        const showsApp = (src: string) => src === 'screenshot' || src === 'character-app';
        if (character && background.source === 'screenshot') background = { ...background, source: 'character-app', prompt: background.prompt || 'standing on the left, proudly pointing at the screen beside it' };
        if (character && !showsApp(background.source)) background = { ...background, source: 'character', pinterestQuery: '', screenshot: '' };
        if (!character && background.source === 'character-app') background = { ...background, source: 'screenshot' };
        if (!character && background.source === 'character') background = { ...background, source: 'generate' };
        if (showsApp(background.source) && !ids.has(background.screenshot)) {
            notes.push(`slide ${i + 1}: unknown screenshot "${background.screenshot}", so it doesn't show the app`);
            background = { ...background, source: character ? 'character' : 'generate', screenshot: '' };
        }
        // Michael's rule: one slide shows the app, never more.
        if (showsApp(background.source) && ++screens > 1) {
            notes.push(`slide ${i + 1}: a second app slide, so it gets a ${character ? 'mascot' : 'photo'} instead`);
            background = character
                ? { ...background, source: 'character', screenshot: '' }
                : { ...background, source: 'generate', screenshot: '', prompt: background.prompt || `An ordinary iPhone snapshot at the gym that fits: ${s.purpose}` };
        }
        if (background.source === 'pinterest-ref' && !background.pinterestQuery.trim()) background = { ...background, source: 'generate' };
        const role = i === Math.min(plan.slides.length, config.slides.maxSlides) - 1 && s.role !== 'hook' ? 'close' : s.role;
        return { ...s, index: i + 1, role, background, text: s.text.slice(0, 3).map(clampBlock).filter((b) => b.text) };
    });
    if (plan.slides.length > slides.length) notes.push(`kept the first ${slides.length} of ${plan.slides.length} slides`);
    const salesy = new RegExp(`link in bio|download|sign up|try ${escapeRe(config.product.name)}`, 'i');
    for (const s of slides) if (s.text.some((b) => salesy.test(b.text))) notes.push(`slide ${s.index} reads like an ad ("${s.text.map((b) => b.text).join(' / ').slice(0, 80)}")`);
    // Michael's rule: the product appears once, subtly: one app slide, or one mention by name in a tip.
    const named = new RegExp(`\\b${escapeRe(config.product.name)}\\b`, 'i');
    const mentions = slides.filter((s) => s.text.some((b) => named.test(b.text)));
    if (mentions.some((s) => s.role === 'hook')) notes.push(`the hook names ${config.product.name}`);
    if (mentions.length > 1) notes.push(`${config.product.name} is named on ${mentions.length} slides (${mentions.map((s) => s.index).join(', ')})`);
    if (!screens && !mentions.length) notes.push(`${config.product.name} doesn't appear: no app slide and no mention`);
    const textStyle = config.slides.textStyle === 'auto' ? plan.textStyle : config.slides.textStyle;
    return { plan: { ...plan, textStyle, slides }, notes };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function renderSlidesMarkdown(plan: SlidePlan, topic: string): string {
    return `# ${plan.title}

Topic: ${topic}
Angle: ${plan.angle}
Hook pattern: ${plan.hookPattern}
Look: ${plan.look}
Text style: ${plan.textStyle}

${plan.slides
    .map(
        (s) => `## ${s.index}. ${s.role} · ${s.purpose}
${s.text.map((b) => `- "${b.text}" (x ${b.x.toFixed(2)}, y ${b.y.toFixed(2)} ${b.anchor}, w ${b.width.toFixed(2)}, size ${b.size.toFixed(3)}, ≤${b.maxLines} lines)`).join('\n')}
- Background: ${s.background.source === 'screenshot' ? `screenshot **${s.background.screenshot}**` : s.background.source === 'character-app' ? `mascot presenting screenshot **${s.background.screenshot}**: ${s.background.prompt}` : `${s.background.source}${s.background.pinterestQuery ? ` ("${s.background.pinterestQuery}")` : ''}: ${s.background.prompt}`} · text space ${s.background.textSpace}`,
    )
    .join('\n\n')}

## Post
Caption: ${plan.caption}

Hashtags: ${plan.hashtags.join(' ')}

## Check before posting
${plan.complianceNotes.map((n) => `- ${n}`).join('\n')}
`;
}
