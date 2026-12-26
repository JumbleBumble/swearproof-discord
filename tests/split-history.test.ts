import { describe, expect, it } from 'vitest';
import { createModerator } from '../src/moderator.js';
import type { Policy } from '../src/types.js';
import { message } from './fakes.js';

const policy: Policy = {
    blockedWords: ['badword'],
    rules: [{ id: 'watch', mode: 'keyword', term: 'bad', action: 'review' }],
    splitMessages: { enabled: true },
    actions: { deleteMessages: true },
};

async function send(parts: string[]) {
    const moderator = createModerator({ policy });
    const fakes = parts.map((text, i) => message(String(i), text));
    const verdicts = [];
    for (const fake of fakes) {
        const verdict = await moderator.inspectMessage(fake.value);
        await moderator.enforce(verdict);
        verdicts.push(verdict);
    }
    return { verdicts, deleted: fakes.map((f) => f.state.deleted) };
}

describe('flagged fragments and split history', () => {
    it('completes a word that starts with a flagged fragment', async () => {
        const { verdicts, deleted } = await send(['bad', 'word']);
        expect(verdicts[0]).toMatchObject({ flagged: true });
        expect(deleted).toEqual([true, true]);
    });

    it('keeps earlier fragments when a later one is flagged', async () => {
        const { deleted } = await send(['xx', 'bad', 'word']);
        expect(deleted).toEqual([false, true, true]);
    });

    it('still reports a flagged fragment that completes nothing', async () => {
        const { verdicts, deleted } = await send(['ok', 'bad']);
        expect(verdicts[1]).toMatchObject({
            actionable: false,
            flagged: true,
        });
        expect(deleted).toEqual([false, false]);
    });

    it('still ends the run on a flagged message with spaces', async () => {
        const { deleted } = await send(['bad', 'so bad', 'word']);
        expect(deleted).toEqual([false, false, false]);
    });
});
