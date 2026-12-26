import { Swearproof } from 'swearproof';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTextGuard, type TextGuard } from '../src/guard.js';
import { checkInteraction } from '../src/helpers.js';
import { createModerator } from '../src/moderator.js';
import { planRepost } from '../src/repost.js';
import type {
    DiscordReaction,
    IncompletePolicy,
    MessageVerdict,
    Policy,
} from '../src/types.js';
import { member, message } from './fakes.js';

const words: Policy = { blockedWords: ['badword'] };
const tooLong = 'a'.repeat(20_000);

/** Report split-message scans as unfinished, with no matches. */
function unfinishedSplits(): void {
    vi.spyOn(Swearproof.prototype, 'analyzeFragmentsDetailed').mockReturnValue({
        complete: false,
    } as ReturnType<Swearproof['analyzeFragmentsDetailed']>);
}

/** Report single-string scans containing `marker` as unfinished. */
function unfinishedText(marker: string): void {
    const real = Swearproof.prototype.analyzeDetailed;
    vi.spyOn(Swearproof.prototype, 'analyzeDetailed').mockImplementation(
        function (this: Swearproof, ...args) {
            const detailed = real.apply(this, args);
            return String(args[0]).includes(marker)
                ? { ...detailed, complete: false }
                : detailed;
        },
    );
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('unfinished split-message scans', () => {
    async function send(onIncomplete?: IncompletePolicy) {
        unfinishedSplits();
        const moderator = createModerator({
            policy: {
                ...words,
                ...(onIncomplete && { onIncomplete }),
                splitMessages: { enabled: true },
                actions: { deleteMessages: true },
            },
        });
        const first = message('1', 'one');
        const second = message('2', 'two');
        await moderator.enforce(await moderator.inspectMessage(first.value));
        const verdict = await moderator.inspectMessage(second.value);
        await moderator.enforce(verdict);
        return { verdict, first, second };
    }

    it('flags for review by default', async () => {
        const { verdict, second } = await send();
        expect(verdict).toMatchObject({
            actionable: false,
            flagged: true,
            incomplete: true,
        });
        expect(second.state.deleted).toBe(false);
    });

    it('acts on the newest message only when blocking', async () => {
        const { verdict, first, second } = await send('block');
        expect(verdict).toMatchObject({ actionable: true, flagged: false });
        expect(first.state.deleted).toBe(false);
        expect(second.state.deleted).toBe(true);
    });

    it('flags a real budget abort that only the joined text causes', async () => {
        const moderator = createModerator({
            policy: {
                blockedWords: ['*abc*', '*bcd*'],
                budget: { maximumMatches: 1 },
                splitMessages: { enabled: true },
            },
        });
        const verdicts = [];
        for (const [id, text] of ['ab', 'cd'].entries()) {
            const fake = message(String(id), text);
            verdicts.push(await moderator.inspectMessage(fake.value));
        }
        expect(verdicts.at(-1)).toMatchObject({
            flagged: true,
            incomplete: true,
        });
    });

    it('takes no action when allowing', async () => {
        const { verdict, second } = await send('allow');
        expect(verdict).toMatchObject({
            actionable: false,
            flagged: false,
            incomplete: true,
        });
        expect(second.state.deleted).toBe(false);
    });
});

describe('text the bot would post', () => {
    const real = createTextGuard(words);
    const guard: TextGuard = {
        ...real,
        check: (text, surface) =>
            text.includes('unfinished')
                ? {
                      actionable: false,
                      flagged: true,
                      incomplete: true,
                      findings: [],
                  }
                : real.check(text, surface),
    };

    async function plan(field: 'content' | 'username') {
        const found = createTextGuard(words).check('a badword');
        const fake = message('1', 'a badword');
        const verdict = {
            ...found,
            kind: 'message',
            guildId: 'g1',
            policy: words,
            message: fake.value,
            targets: [fake.value],
        } as MessageVerdict;
        return planRepost(verdict, guard, (draft) => ({
            ...draft,
            [field]: 'unfinished',
        }));
    }

    it('skips a repost whose content was not fully scanned', async () => {
        expect(await plan('content')).toEqual({ skip: 'scan incomplete' });
    });

    it('skips a repost whose username was not fully scanned', async () => {
        expect(await plan('username')).toEqual({
            skip: 'username not allowed',
        });
    });

    it.each(['allow', 'review', 'block'] as const)(
        'rejects unscanned interaction input under %s',
        (onIncomplete) => {
            const strict = createTextGuard({ ...words, onIncomplete });
            const input = { options: { data: [{ value: tooLong }] } };
            expect(checkInteraction(strict, input)).toBe(false);
        },
    );

    it('does not restore a nickname it could not scan', async () => {
        unfinishedText('unsure');
        const moderator = createModerator({
            policy: { ...words, actions: { nickname: { action: 'restore' } } },
        });
        const who = member({ displayName: 'badword', nickname: 'badword' });
        await moderator.enforce(
            await moderator.inspectMember(who.value, { nickname: 'unsure' }),
        );
        expect(who.calls).toEqual([['nick', null]]);
    });
});

describe('unfinished reaction scans', () => {
    async function react(onIncomplete: IncompletePolicy) {
        unfinishedText('ab');
        const removed: string[] = [];
        const cache = new Map<string, DiscordReaction>();
        const source = {
            id: 'm1',
            guildId: 'g1',
            channel: { id: 'c1', isDMBased: () => false },
            client: { user: { id: 'bot' } },
            reactions: { cache },
        };
        for (const name of ['🇦', '🇧']) {
            cache.set(name, {
                emoji: { id: null, name },
                message: source,
                remove: async () => void removed.push(name),
            });
        }
        const moderator = createModerator({
            policy: {
                ...words,
                onIncomplete,
                reactionSpelling: true,
                actions: { removeReactions: true },
            },
        });
        const verdict = await moderator.inspectReaction(
            [...cache.values()][0]!,
        );
        await moderator.enforce(verdict);
        return { verdict, removed };
    }

    it('removes every letter when blocking', async () => {
        expect((await react('block')).removed).toEqual(['🇦', '🇧']);
    });

    it('keeps the letters for a moderator under review', async () => {
        const { verdict, removed } = await react('review');
        expect(verdict?.reactions).toHaveLength(2);
        expect(removed).toEqual([]);
    });

    it('leaves reactions alone when allowing', async () => {
        const { verdict, removed } = await react('allow');
        expect(verdict?.reactions).toEqual([]);
        expect(removed).toEqual([]);
    });
});
