import { describe, expect, it } from 'vitest';
import { syncNativeAutoMod } from '../src/automod-sync.js';
import { createTextGuard } from '../src/guard.js';
import { formatVerdict } from '../src/helpers.js';
import { buildLogCard } from '../src/log.js';
import { createModerator } from '../src/moderator.js';
import { toReviewItem } from '../src/review-store.js';
import type { Policy } from '../src/types.js';
import { message } from './fakes.js';

const insult: Policy = {
    rules: [
        {
            id: 'insult',
            term: 'dumbass',
            mode: 'keyword',
            inflections: true,
            context: { require: 'directed', otherwise: 'ignore' },
        },
    ],
};
const split: Policy = {
    ...insult,
    splitMessages: { enabled: true },
    actions: { deleteMessages: true, repostCensored: true },
};

async function send(policy: Policy, parts: string[]) {
    const moderator = createModerator({ policy });
    const fakes = parts.map((text, i) => message(String(i), text));
    const runs = [];
    for (const fake of fakes) {
        const verdict = await moderator.inspectMessage(fake.value);
        runs.push({ verdict, results: await moderator.enforce(verdict) });
    }
    return { runs, deleted: fakes.map((f) => f.state.deleted) };
}

describe('inflections', () => {
    it('matches plural and past forms only when enabled', () => {
        const options = { blockedWords: ['badword'] };
        const guard = createTextGuard({ ...options, inflections: true });
        expect(guard.check('badwords').actionable).toBe(true);
        expect(guard.check('badworded').actionable).toBe(true);
        expect(createTextGuard(options).check('badwords').actionable).toBe(
            false,
        );
    });

    it('copies the extra forms to native AutoMod', async () => {
        const guild = {
            client: { user: { id: 'bot' } },
            autoModerationRules: {
                fetch: async () => new Map(),
                create: async () => {},
            },
        };
        const result = await syncNativeAutoMod(guild, {
            blockedWords: ['kiss', 'ape*'],
            inflections: true,
        });
        expect(result.keywords).toEqual([
            'kiss',
            'ape*',
            'kisss',
            'kissed',
            'kisses',
        ]);
    });
});

describe('masking', () => {
    const policy: Policy = { blockedWords: ['badword'], masking: true };

    it('sends masked words to review without censoring them', () => {
        const guard = createTextGuard(policy);
        for (const text of ['b**word', 'b\\*\\*word']) {
            expect(guard.check(text)).toMatchObject({
                actionable: false,
                flagged: true,
                findings: [{ methodIds: ['masked'] }],
            });
            expect(guard.censor(text)).toBe(text);
        }
    });

    it('lets a moderator allow the masked spelling', () => {
        const [finding] = createTextGuard(policy).check('b\\*\\*word').findings;
        expect(finding?.matched).toEqual(['b**word']);
        const guard = createTextGuard({ ...policy, allowedWords: ['b**word'] });
        expect(guard.check('b**word').findings).toEqual([]);
    });
});

describe('directed context', () => {
    it('acts only on terms aimed at someone', () => {
        const guard = createTextGuard(insult);
        expect(guard.check('you are a dumbass')).toMatchObject({
            actionable: true,
            findings: [{ context: { verdict: 'directed' } }],
        });
        expect(guard.check('what a dumbass').flagged).toBe(true);
        expect(guard.check('i am such a dumbass').findings).toEqual([]);
    });

    it('reads mentions and Discord markup as users see them', () => {
        const guard = createTextGuard(insult);
        for (const text of [
            '<@123456789012345678> dumbass',
            '<@!123456789012345678> dumbass',
        ]) {
            expect(guard.check(text).actionable).toBe(true);
        }
        expect(
            guard.check('i am such a <:hm:123456789012345678> dumbass')
                .findings,
        ).toEqual([]);
    });

    it('shows the context on cards, summaries and stored reviews', async () => {
        const moderator = createModerator({ policy: insult });
        const verdict = (await moderator.inspectMessage(
            message('1', 'what a dumbass').value,
        ))!;
        const card = buildLogCard(verdict, []);
        expect(JSON.stringify(card)).toContain('context: unsure (no-cue)');
        expect(formatVerdict(verdict)).toContain('unsure');
        expect(toReviewItem(verdict).verdict.findings[0]?.context).toEqual({
            verdict: 'unsure',
            cue: 'no-cue',
        });
    });

    it('uses a cue from an earlier message and removes only the term', async () => {
        const { runs, deleted } = await send(split, ['you', 'dumbass']);
        expect(deleted).toEqual([false, true]);
        expect(runs[1]?.results.map((r) => [r.type, r.status])).toEqual([
            ['delete', 'done'],
            ['repost', 'skipped'],
        ]);
    });

    it('links the removed message when the cue arrives later', async () => {
        const { runs, deleted } = await send(split, ['dumbass', 'you']);
        expect(deleted).toEqual([true, false]);
        const card = buildLogCard(runs[1]!.verdict!, runs[1]!.results);
        expect(JSON.stringify(card)).toContain('Contributing messages');
        expect(runs[1]?.results[1]).toMatchObject({
            status: 'skipped',
            reason: 'split messages',
        });
    });
});
