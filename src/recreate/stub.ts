import type { Breakdown } from '../analyzers/schema.js';
import type { Product } from '../config.js';
import type { PlannedShot, ShotList } from './schema.js';

/**
 * Deterministic template writer used when no OPENROUTER_API_KEY is set. Mirrors the original's shot
 * timing and composition and fills product details into fixed templates. Good enough to exercise
 * render; not good enough to post.
 */
export function stubShotList(breakdown: Breakdown, product: Product, maxShots: number, recordings: { id: string }[] = []): ShotList {
    const src = breakdown.shots.length ? breakdown.shots : [{ index: 1, startSeconds: 0, endSeconds: breakdown.durationSeconds, framing: 'medium', cameraAngle: 'eye level', cameraMovement: 'handheld', setting: 'home', subject: 'presenter', action: '', onScreenText: '', textStyle: '', transitionIn: 'opens cold', lighting: 'natural' }];
    // Merge adjacent shots down to maxShots, preserving total duration.
    const groups: (typeof src)[] = [];
    const per = Math.ceil(src.length / maxShots);
    for (let i = 0; i < src.length; i += per) groups.push(src.slice(i, i + per));
    const benefits = product.keyBenefits.length ? product.keyBenefits : [product.description];
    const presenter = 'PRESENTER: friendly 25-30 year old, casual oversized sweatshirt, natural makeup, messy bun, expressive face, filming selfie-style on a phone';
    const shots: PlannedShot[] = groups.map((g, i) => {
        const first = g[0] as (typeof src)[number];
        const last = g.at(-1) as (typeof src)[number];
        const isHook = i === 0;
        const isLast = i === groups.length - 1;
        const benefit = benefits[(i - 1 + benefits.length) % benefits.length] ?? product.description;
        const usesProductImage = !isHook && i % 2 === 0;
        const line = isHook
            ? `Okay, nobody told me ${product.name} could do this.`
            : isLast
              ? product.cta || `Go try ${product.name}.`
              : `${benefit}.`;
        return {
            index: i + 1,
            sourceShotIndex: first.index,
            beat: isHook ? 'hook' : isLast ? 'CTA' : 'demo',
            durationSeconds: Number(Math.max(1, last.endSeconds - first.startSeconds).toFixed(2)),
            framing: first.framing,
            camera: `${first.cameraAngle}; ${first.cameraMovement}`,
            setting: first.setting.includes('stub') ? 'bright apartment living room' : first.setting,
            subject: usesProductImage ? 'PRODUCT' : 'PRESENTER',
            action: usesProductImage ? `${product.name} shown up close in use` : isHook ? 'reacts to camera with surprise' : 'talks to camera, gesturing',
            visualPrompt: usesProductImage
                ? `Vertical 9:16 UGC phone video, ${first.framing} of ${product.name} (${product.description}) being used, ${first.cameraMovement} camera, natural daylight, realistic, shot on iPhone`
                : `Vertical 9:16 UGC selfie video, ${first.framing}, ${presenter}, ${isHook ? 'surprised expression, leaning into the lens' : 'talking enthusiastically to the camera'}, ${first.cameraMovement} camera, bright apartment, natural light, shot on iPhone`,
            onScreenText: isHook ? `POV: you just found ${product.name}` : isLast ? product.cta || '' : '',
            voiceoverLine: line,
            delivery: '',
            transition: first.transitionIn,
            usesProductImage,
            usesPresenter: !usesProductImage,
            // Product shots of an app show the real app, cycling through the recordings.
            screenRecording: usesProductImage && recordings.length ? (recordings[Math.floor(i / 2) % recordings.length] as { id: string }).id : '',
        };
    });
    return {
        title: `${product.name} x ${breakdown.format}`,
        concept: `Template recreation (stub writer) of a ${breakdown.durationSeconds.toFixed(0)}s ${breakdown.format} format for ${product.name}.`,
        hook: { spokenLine: shots[0]?.voiceoverLine ?? '', onScreenText: shots[0]?.onScreenText ?? '', pattern: breakdown.hook.pattern },
        presenter: { description: presenter, voice: 'upbeat, conversational, fast' },
        textStyle: breakdown.shots.find((s) => s.textStyle)?.textStyle || 'white bold sans-serif with black outline, upper third',
        script: shots.map((s) => s.voiceoverLine).filter(Boolean).join(' '),
        shots,
        caption: `${product.name}: ${product.description}`.slice(0, 150),
        hashtags: [product.niche, product.name].filter(Boolean).map((t) => `#${t.replace(/\s+/g, '').toLowerCase()}`),
        cta: product.cta,
        complianceNotes: ['Stub writer output: set OPENROUTER_API_KEY for a real adaptation.', 'Add the platform AI-generated content label when posting.'],
    };
}
