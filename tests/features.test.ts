import { describe, expect, it, vi } from 'vitest';
import { syncNativeAutoMod } from '../src/automod-sync.js';
import { createTextGuard } from '../src/guard.js';
import { parseDuration } from '../src/helpers.js';
import { createModerator } from '../src/moderator.js';
import type { DiscordReaction, Policy } from '../src/types.js';
import { member, message } from './fakes.js';

const words: Policy = { blockedWords: ['badword'] };
const ri = (word: string, gap = '') =>
    [...word]
        .map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 97))
        .join(gap);

/** A log channel that records what was posted. */
function logChannel(guildId = 'g1') {
    const sent: any[] = [];
    const channel = { guildId, send: async (p: unknown) => sent.push(p) };
    const client = {
        user: { id: 'bot' },
        channels: { fetch: async () => channel },
    };
    return { sent, client };
}

function button(customId: string, permitted = true, guildId = 'g1') {
    const replies: any[] = [];
    return {
        replies,
        value: {
            customId,
            guildId,
            user: { id: 'mod' },
            member: {},
            memberPermissions: { has: () => permitted },
            isButton: () => true,
            reply: async (p: unknown) => replies.push(p),
            deferUpdate: async () => {},
            editReply: async (p: unknown) => replies.push(p),
        },
    };
}

describe('regional indicators', () => {
    const guard = createTextGuard(words);
    it.each(['', ' ', '\u200B', '\u200C', '\u2060'])(
        'catches letters separated by %j',
        (gap) => {
            expect(guard.check(ri('badword', gap)).actionable).toBe(true);
        },
    );

    it('censors the original emoji without splitting a code point', () => {
        expect(guard.censor(`a ${ri('badword')} b`, '#')).toBe('a # b');
    });

    it('records the whole source word', () => {
        const found = createTextGuard({ blockedWords: ['*bad*'] }).check(
            'a xbadx.',
        );
        expect(found.findings[0]?.matched).toEqual(['xbadx']);
    });
});

describe('escalation', () => {
    const policy: Policy = {
        ...words,
        actions: {
            deleteMessages: true,
            escalation: {
                steps: [
                    { strikes: 1, warn: true },
                    { strikes: 2, timeoutMs: 60_000 },
                ],
            },
        },
    };

    function offence(id: string, who = member(), dms: unknown[] = []) {
        return message(id, 'badword', {
            member: who.value,
            author: {
                id: 'u1',
                bot: false,
                send: async (p: unknown) => dms.push(p),
            },
        });
    }

    it('warns first, then times out, and counts a message once', async () => {
        const moderator = createModerator({ policy });
        const who = member();
        const dms: any[] = [];
        const run = async (id: string) =>
            moderator.enforce(
                await moderator.inspectMessage(offence(id, who, dms).value),
            );
        const first = await run('1');
        expect(first.map((r) => r.type)).toEqual(['delete', 'strike', 'warn']);
        expect(dms[0].content).toContain('Active strikes: 1');
        expect((await run('1')).map((r) => r.type)).not.toContain('strike');
        const second = await run('2');
        expect(second.find((r) => r.type === 'strike')?.strikes).toBe(2);
        expect(second.find((r) => r.type === 'timeout')?.until).toBeDefined();
        expect(who.calls).toEqual([['timeout', 60_000]]);
    });

    it('records nothing in a dry run', async () => {
        const moderator = createModerator({
            policy: { ...policy, dryRun: true },
        });
        for (const id of ['1', '2']) {
            const results = await moderator.enforce(
                await moderator.inspectMessage(offence(id).value),
            );
            expect(results.find((r) => r.type === 'strike')?.strikes).toBe(1);
        }
    });

    it('forgets cleared strikes', async () => {
        const moderator = createModerator({ policy });
        const run = async (id: string) =>
            (
                await moderator.enforce(
                    await moderator.inspectMessage(offence(id).value),
                )
            ).find((r) => r.type === 'strike')?.strikes;
        expect(await run('1')).toBe(1);
        await moderator.clearStrikes('g1', 'u1');
        expect(await run('2')).toBe(1);
    });

    it('expires strikes', async () => {
        vi.useFakeTimers();
        const moderator = createModerator({
            policy: {
                ...words,
                actions: {
                    escalation: { steps: [], expiresAfterMs: 1_000 },
                },
            },
        });
        const run = async (id: string) =>
            (
                await moderator.enforce(
                    await moderator.inspectMessage(offence(id).value),
                )
            )[0]?.strikes;
        expect(await run('1')).toBe(1);
        vi.advanceTimersByTime(2_000);
        expect(await run('2')).toBe(1);
        vi.useRealTimers();
    });

    it('rejects a flat timeout alongside escalation', () => {
        expect(() =>
            createModerator({
                policy: {
                    ...words,
                    actions: { timeoutMs: 1_000, escalation: { steps: [] } },
                },
            }),
        ).toThrow(TypeError);
    });
});

describe('censored repost', () => {
    const policy: Policy = {
        ...words,
        actions: { deleteMessages: true, repostCensored: true },
    };
    function setup(extra: Record<string, unknown> = {}) {
        const sent: any[] = [];
        const created: string[] = [];
        const channel = {
            id: 'c1',
            isDMBased: () => false,
            fetchWebhooks: async () => new Map(),
            createWebhook: async ({ name }: { name: string }) => {
                created.push(name);
                return { name, send: async (p: unknown) => sent.push(p) };
            },
        };
        const fake = message(
            '1',
            (extra.content as string | undefined) ?? 'you badword @everyone',
            { channel, ...extra },
        );
        return { fake, sent, created };
    }
    const run = async (fake: ReturnType<typeof message>, p = policy) => {
        const moderator = createModerator({ policy: p });
        return moderator.enforce(await moderator.inspectMessage(fake.value));
    };

    it('reposts a masked copy that cannot ping', async () => {
        const { fake, sent, created } = setup();
        await run(fake);
        expect(sent[0].content).toBe('you \\*\\*\\*\\*\\*\\*\\* @everyone');
        expect(sent[0].allowedMentions).toEqual({ parse: [] });
        expect(sent[0].username).toBe('friendly (filtered)');
        expect(created[0]).not.toMatch(/discord|clyde/i);
    });

    it('does not repeat a blocked display name', async () => {
        const { fake, sent } = setup({
            member: member({ displayName: 'badword' }).value,
        });
        await run(fake);
        expect(sent[0].username).toBe('Member (filtered)');
    });

    it('skips a message with no text', async () => {
        const { fake, sent } = setup({
            content: '',
            attachments: new Map([
                ['a', { name: 'badword', description: null }],
            ]),
        });
        const results = await run(fake, {
            ...policy,
            surfaces: { attachmentNames: true },
        });
        expect(sent).toEqual([]);
        expect(results.at(-1)?.reason).toBe('no text to repost');
    });

    it('does nothing in a dry run', async () => {
        const { fake, sent } = setup();
        await run(fake, { ...policy, dryRun: true });
        expect(sent).toEqual([]);
    });
});

describe('reaction spelling', () => {
    const policy: Policy = {
        ...words,
        reactionSpelling: true,
        actions: { removeReactions: true },
    };
    function react(letters: string[]) {
        const removed: string[] = [];
        const reactions = new Map<string, DiscordReaction>();
        const source: any = {
            id: 'm1',
            guildId: 'g1',
            channel: { id: 'c1', isDMBased: () => false },
            client: { user: { id: 'bot' } },
            reactions: { cache: reactions },
        };
        for (const name of letters) {
            reactions.set(name, {
                emoji: { id: null, name },
                message: source,
                remove: async () => void removed.push(name),
            });
        }
        return { removed, reaction: [...reactions.values()].at(-1)! };
    }

    it('removes only the reactions that spell the word', async () => {
        const moderator = createModerator({
            policy: { ...policy, blockedWords: ['*bad*'] },
        });
        const { reaction, removed } = react([
            '👍',
            ri('x'),
            '🅱️',
            '🅰️',
            ri('d'),
        ]);
        const verdict = await moderator.inspectReaction(reaction, { id: 'u1' });
        expect(verdict?.spelled).toBe('xbad');
        await moderator.enforce(verdict);
        expect(removed).not.toContain('👍');
        expect(removed).toEqual(expect.arrayContaining(['🅱️', '🅰️', ri('d')]));
    });

    it('is off unless enabled', async () => {
        const moderator = createModerator({ policy: words });
        const { reaction } = react([...ri('bad')]);
        expect(
            await moderator.inspectReaction(reaction, { id: 'u1' }),
        ).toBeNull();
    });
});

describe('log card and review queue', () => {
    const flagged: Policy = {
        blockedWords: ['badword'],
        // Two matches exceed the budget, so the scan is flagged for review.
        budget: { maximumMatches: 1 },
        log: { channelId: 'log' },
    };

    async function review(permitted: boolean, guildId = 'g1') {
        const { sent, client } = logChannel();
        const onVerdict = vi.fn();
        const moderator = createModerator({ policy: flagged, onVerdict });
        const fake = message('1', 'badword badword', { client });
        const verdict = await moderator.inspectMessage(fake.value);
        await moderator.enforce(verdict);
        const id = sent[0].components[0].components[0].custom_id as string;
        const click = button(id, permitted, guildId);
        await moderator.handleReview(click.value);
        return { fake, click, moderator, id, sent };
    }

    it('removes on a permitted click, once', async () => {
        const { fake, moderator, id } = await review(true);
        expect(fake.state.deleted).toBe(true);
        const again = button(id);
        await moderator.handleReview(again.value);
        expect(again.replies[0].content).toContain('expired');
    });

    it('refuses without permission or from another server', async () => {
        expect((await review(false)).fake.state.deleted).toBe(false);
        expect((await review(true, 'g2')).fake.state.deleted).toBe(false);
    });

    it('never reposts a manually removed message unmasked', async () => {
        const { sent, client } = logChannel();
        const moderator = createModerator({
            policy: {
                ...flagged,
                actions: { deleteMessages: true, repostCensored: true },
            },
        });
        const fake = message('1', 'badword badword', { client });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        const click = button(sent[0].components[0].components[0].custom_id);
        await moderator.handleReview(click.value);
        expect(fake.state.deleted).toBe(true);
        expect(click.replies[0].content).toContain('repost: skipped');
    });

    it('ignores unrelated buttons', async () => {
        const moderator = createModerator({ policy: words });
        expect(await moderator.handleReview(button('other').value)).toBe(false);
    });

    it('posts no ping and no review buttons for actionable content', async () => {
        const { sent, client } = logChannel();
        const moderator = createModerator({
            policy: { ...words, log: { channelId: 'log' } },
        });
        const fake = message('1', 'badword @everyone', { client });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        expect(sent[0].allowedMentions).toEqual({ parse: [] });
        expect(JSON.stringify(sent[0])).not.toContain('@everyone');
        expect(JSON.stringify(sent[0])).not.toContain('custom_id');
    });

    it('will not log into another server', async () => {
        const { sent, client } = logChannel('other');
        const moderator = createModerator({
            policy: { ...words, log: { channelId: 'log' } },
            onWarning: () => {},
        });
        const fake = message('1', 'badword', { client });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        expect(sent).toEqual([]);
    });

    it('reports a repeated name once', async () => {
        const onVerdict = vi.fn();
        const moderator = createModerator({ policy: words, onVerdict });
        const who = member({ displayName: 'badword' }).value;
        for (let i = 0; i < 3; i++) {
            await moderator.enforce(await moderator.inspectMember(who));
        }
        expect(onVerdict).toHaveBeenCalledTimes(1);
    });
});

describe('native AutoMod sync', () => {
    function guild() {
        const created: any[] = [];
        return {
            created,
            value: {
                client: { user: { id: 'bot' } },
                autoModerationRules: {
                    fetch: async () => new Map(),
                    create: async (r: unknown) => created.push(r),
                },
            },
        };
    }

    it('sends only terms Discord can express', async () => {
        const fake = guild();
        const result = await syncNativeAutoMod(fake.value, {
            blockedWords: ['one', '*two words*', 'a.b', 'x*y'],
        });
        expect(result.keywords).toEqual(['one', '*two words*']);
        expect(result.skipped).toEqual(['a.b', 'x*y']);
        expect(fake.created[0].triggerType).toBe(1);
    });

    it('respects dry runs and refuses to drop allowed words', async () => {
        const fake = guild();
        const planned = await syncNativeAutoMod(fake.value, {
            ...words,
            dryRun: true,
        });
        expect(planned.status).toBe('planned');
        expect(fake.created).toEqual([]);
        await expect(
            syncNativeAutoMod(fake.value, {
                ...words,
                allowedWords: Array.from({ length: 101 }, (_, i) => `w${i}`),
            }),
        ).rejects.toThrow(RangeError);
    });
});

describe('parseDuration', () => {
    it('reads bot-style values', () => {
        expect(parseDuration('2m')).toBe(120_000);
        expect(parseDuration(90)).toBe(90_000);
        expect(parseDuration(0)).toBeUndefined();
        expect(() => parseDuration('soon')).toThrow(RangeError);
    });
});

describe('split messages', () => {
    const policy: Policy = {
        blockedWords: ['pin'],
        splitMessages: { enabled: true },
        actions: { deleteMessages: true },
    };
    async function send(parts: [string, number][]) {
        const moderator = createModerator({ policy });
        const fakes = parts.map(([text, time], i) =>
            message(String(i), text, { createdTimestamp: time }),
        );
        for (const fake of fakes) {
            await moderator.enforce(await moderator.inspectMessage(fake.value));
        }
        return fakes.map((f) => f.state.deleted);
    }

    it('works when the local clock is far from message timestamps', async () => {
        const then = Date.now() - 60_000;
        expect(
            await send([
                ['p', then],
                ['i', then + 1_000],
                ['n', then + 2_000],
            ]),
        ).toEqual([true, true, true]);
    });

    it('still expires old fragments', async () => {
        expect(
            await send([
                ['pi', 1_000],
                ['n', 20_000],
            ]),
        ).toEqual([false, false]);
    });

    it('decodes letter emoji and ignores stickers in between', async () => {
        const now = Date.now();
        expect(
            await send([
                [ri('p'), now],
                ['', now],
                [ri('i'), now],
                [ri('n'), now],
            ]),
        ).toEqual([true, false, true, true]);
    });
});

describe('reaction runs and digits', () => {
    const five = '5\uFE0F\u20E3';
    async function spell(names: string[]) {
        const removed: string[] = [];
        const cache = new Map<string, DiscordReaction>();
        const source: any = {
            id: 'm1',
            guildId: 'g1',
            channel: { id: 'c1', isDMBased: () => false },
            client: { user: { id: 'bot' } },
            reactions: { cache },
        };
        for (const name of names) {
            cache.set(name, {
                emoji: { id: null, name },
                message: source,
                remove: async () => void removed.push(name),
            });
        }
        const moderator = createModerator({
            policy: {
                blockedWords: ['pins'],
                reactionSpelling: { anyRun: true },
                actions: { removeReactions: true },
            },
        });
        await moderator.enforce(
            await moderator.inspectReaction([...cache.values()].at(-1)!, {
                id: 'u1',
            }),
        );
        return removed;
    }

    it('matches inside longer runs when asked', async () => {
        const [a, p, i, n] = [...ri('apin')];
        expect(await spell([a!, p!, i!, n!, five])).toEqual([p, i, n, five]);
    });

    it('reads number emoji', async () => {
        const letters = [...ri('pin')];
        expect(await spell([...letters, five])).toHaveLength(4);
    });
});

describe('customisation', () => {
    const policy: Policy = {
        ...words,
        mask: (blocked) => '#'.repeat(blocked.length),
        log: { channelId: 'log' },
        actions: { deleteMessages: true, repostCensored: true },
    };
    function setup(content: string, extra: Record<string, unknown> = {}) {
        const sent: any[] = [];
        const { sent: cards, client } = logChannel();
        const fake = message('1', content, {
            client,
            channel: {
                id: 'c1',
                isDMBased: () => false,
                fetchWebhooks: async () => new Map(),
                createWebhook: async () => ({
                    name: 'swearproof',
                    send: async (p: unknown) => sent.push(p),
                }),
            },
            ...extra,
        });
        return { fake, sent, cards };
    }
    const file = (name: string) =>
        new Map([['a', { name, description: null }]]);

    it('reposts the text of a message with a file', async () => {
        const { fake, sent } = setup('a badword', {
            attachments: file('cat.png'),
        });
        const moderator = createModerator({ policy });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        expect(sent[0].content).toBe('a #######');
        expect(sent[0]).not.toHaveProperty('files');
    });

    it('keeps clean text when only the filename is blocked', async () => {
        const { fake, sent } = setup('look at this', {
            attachments: file('badword.png'),
        });
        const moderator = createModerator({
            policy: { ...policy, surfaces: { attachmentNames: true } },
        });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        expect(sent[0].content).toBe('look at this');
    });

    it('applies formatRepost but blocks unsafe results', async () => {
        for (const [add, posted] of [
            ['-# edited', 1],
            ['badword', 0],
        ] as const) {
            const { fake, sent } = setup('a badword');
            const moderator = createModerator({
                policy,
                formatRepost: (r) => ({
                    ...r,
                    content: `${r.content}\n${add}`,
                }),
            });
            await moderator.enforce(await moderator.inspectMessage(fake.value));
            expect(sent).toHaveLength(posted);
        }
    });

    it('posts a custom card and never lets it ping', async () => {
        const { fake, cards } = setup('badword');
        const moderator = createModerator({
            policy,
            formatLog: () => ({ content: 'custom @everyone' }),
        });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        expect(cards[0]).toEqual({
            content: 'custom @everyone',
            allowedMentions: { parse: [] },
        });
    });

    it('keeps a Components V2 card when a review is resolved', async () => {
        const { fake, cards } = setup('badword badword');
        const moderator = createModerator({
            policy: { ...policy, budget: { maximumMatches: 1 } },
            formatLog: (_, { buttons }) => ({
                flags: 32_768,
                components: [{ type: 10, content: 'mine' }, ...buttons],
            }),
        });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        const card = cards[0];
        const click = button(card.components[1].components[1].custom_id);
        await moderator.handleReview({
            ...click.value,
            message: {
                components: card.components,
                flags: { has: () => true },
            },
        });
        const edit = click.replies[0];
        expect(edit).not.toHaveProperty('content');
        expect(JSON.stringify(edit)).toContain('mine');
        expect(JSON.stringify(edit)).not.toContain('custom_id');
    });
});

describe('audit regressions', () => {
    const timed: Policy = {
        blockedWords: ['badword'],
        budget: { maximumMatches: 1 },
        log: { channelId: 'log' },
        actions: { deleteMessages: true, timeoutMs: 60_000 },
    };

    async function remove(policy: Policy, held: bigint, rank = 1) {
        const { sent, client } = logChannel();
        const moderator = createModerator({ policy });
        const author = member({
            roles: { cache: new Set<string>(), highest: {} },
        });
        const fake = message('1', 'badword badword', {
            client,
            member: author.value,
        });
        await moderator.enforce(await moderator.inspectMessage(fake.value));
        const click = button(sent[0].components[0].components[0].custom_id);
        click.value.member = {
            roles: { highest: { comparePositionTo: () => rank } },
        };
        click.value.memberPermissions = {
            has: (p?: bigint) => p !== 1n << 40n || held === p,
        };
        await moderator.handleReview(click.value);
        return { fake, author };
    }

    it('needs Moderate Members when Remove would time out', async () => {
        const denied = await remove(timed, 0n);
        expect(denied.fake.state.deleted).toBe(false);
        expect(denied.author.calls).toEqual([]);
        const allowed = await remove(timed, 1n << 40n);
        expect(allowed.author.calls).toEqual([['timeout', 60_000]]);
    });

    it('will not time out a member ranked at or above the clicker', async () => {
        const refused = await remove(timed, 1n << 40n, 0);
        expect(refused.fake.state.deleted).toBe(false);
        expect(refused.author.calls).toEqual([]);
    });

    it('does not need it for delete-only removal', async () => {
        const policy = { ...timed, actions: { deleteMessages: true } };
        expect((await remove(policy, 0n)).fake.state.deleted).toBe(true);
    });

    it('still reports when the strike store fails', async () => {
        const onVerdict = vi.fn();
        const down = async (): Promise<never> => {
            throw new Error('db down');
        };
        const moderator = createModerator({
            policy: {
                ...words,
                actions: { deleteMessages: true, escalation: { steps: [] } },
            },
            strikeStore: { add: down, count: down, clear: down },
            onWarning: () => {},
            onVerdict,
        });
        const fake = message('1', 'badword');
        const results = await moderator.enforce(
            await moderator.inspectMessage(fake.value),
        );
        expect(results.map((r) => r.status)).toEqual(['done', 'failed']);
        expect(onVerdict).toHaveBeenCalledTimes(1);
    });

    it('disables the AutoMod rule when the list is emptied', async () => {
        const edits: unknown[] = [];
        const rule = {
            name: 'swearproof filter',
            creatorId: 'bot',
            edit: async (options: unknown) => edits.push(options),
        };
        const guild = {
            client: { user: { id: 'bot' } },
            autoModerationRules: {
                fetch: async () => new Map([['r', rule]]),
                create: async () => {},
            },
        };
        const result = await syncNativeAutoMod(guild, { blockedWords: [] });
        expect(result.status).toBe('disabled');
        expect(edits).toEqual([{ enabled: false }]);
    });

    it('matches whole reaction words and rechecks after removal', async () => {
        const moderator = createModerator({
            policy: { blockedWords: ['ham'], reactionSpelling: true },
        });
        const cache = new Map<string, DiscordReaction>();
        const source: any = {
            id: 'm9',
            guildId: 'g1',
            channel: { id: 'c1', isDMBased: () => false },
            client: { user: { id: 'bot' } },
            reactions: { cache },
        };
        for (const name of [...ri('sham')]) {
            cache.set(name, {
                emoji: { id: null, name },
                message: source,
                remove: async () => {},
            });
        }
        const [first] = cache.values();
        const before = await moderator.inspectReaction(first!, { id: 'u1' });
        expect(before?.actionable).toBe(false);
        cache.delete(first!.emoji.name!);
        const after = await moderator.inspectReaction(first!);
        expect(after?.actionable).toBe(true);
    });
});
