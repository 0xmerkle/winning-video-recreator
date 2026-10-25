import { describe, expect, it } from 'vitest';

import { fitLines, secondsForLine } from '../src/recreate/lines.js';
import type { PlannedShot } from '../src/recreate/schema.js';

const shot = (over: Partial<PlannedShot>): PlannedShot => ({
    index: 1, sourceShotIndex: 1, beat: 'payoff', durationSeconds: 2.5, framing: '', camera: '', setting: '', subject: 'PRESENTER', action: '',
    visualPrompt: 'He smiles.', onScreenText: '', voiceoverLine: '', delivery: '', transition: '', usesProductImage: false, usesPresenter: true, screenRecording: '', ...over,
});

describe('lines fit their shots', () => {
    it('needs about 2.5 words a second plus a beat, in whole seconds', () => {
        expect(secondsForLine('Shared the link. Friends can open it without the app.')).toBe(5);
        expect(secondsForLine('Logged it in two taps.')).toBe(3);
        expect(secondsForLine('')).toBe(0);
    });
    it('lengthens a shot whose line cannot finish, and leaves others alone', () => {
        const { shots, changed } = fitLines([
            shot({ index: 1, voiceoverLine: 'Shared the link. Friends can open it without the app.' }),
            shot({ index: 2, durationSeconds: 15, voiceoverLine: '' }),
        ]);
        expect(shots[0]?.durationSeconds).toBe(5);
        expect(shots[1]?.durationSeconds).toBe(15);
        expect(changed).toHaveLength(1);
    });
    it('counts a line quoted in the visual prompt', () => {
        const { shots } = fitLines([shot({ visualPrompt: 'He glances at the camera and says quietly: "Logged it in two taps." Calm.' })]);
        expect(shots[0]?.durationSeconds).toBe(3);
    });
    it('never touches screen-recording shots', () => {
        expect(fitLines([shot({ screenRecording: 'log-set', voiceoverLine: 'a b c d e f g h i j' })]).shots[0]?.durationSeconds).toBe(2.5);
    });
});
