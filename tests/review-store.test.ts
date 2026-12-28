import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachModerator } from '../src/attach.js';
import { createModerator, type ModeratorOptions } from '../src/moderator.js';
import type { Policy } from '../src/types.js';
import { member, message } from './fakes.js';
import { MemoryReviewStore } from './memory-review-store.js';

const flagged: Policy = {
    blockedWords: ['badword'],
    budget: { maximumMatches: 1 },
    log: { channelId: 'log' },
};
const TEXT = 'badword badword';
/** Flags with findings, unlike the over-budget scan above. */
const matching: Policy = {
    rules: [
        { id: 'maybe', mode: 'keyword', term: 'badword', action: 'review' },
    ],
    log: { channelId: 'log' },
};
const MODERATE_MEMBERS = 1n << 40n;

/** One server, as discord.js would show it before and after a restart. */
function discord() {
    const cards: any[] = [];
    const messages = new Map<string, any>();
    const members = new Map<string, any>();
    const channels = new Map<string, any>();
    const state = { sendFails: false };
    const missing = (code: number) =>
        Object.assign(new Error('Unknown'), { code });
    const client = {
        user: { id: 'bot' },
        channels: {
            fetch: async (id: string) => {
                const channel = channels.get(id);
                if (!channel) throw missing(10003);
                return channel;
            },
        },
    };
    channels.set('log', {
        guildId: 'g1',
        send: async (card: any) => {
            if (state.sendFails) throw new Error('no access');
            cards.push(card);
        },
    });
    const channel = {
        id: 'c1',
        guildId: 'g1',
        isDMBased: () => false,
        messages: {
            fetch: async (id: string) => {
                const found = messages.get(id);
                if (!found) throw missing(10008);
                return found;
            },
        },
    };
    channels.set('c1', channel);
    const guild = {
        members: {
            fetch: async (id: string) => {
                const found = members.get(id);
                if (!found) throw missing(10007);
                return found;
            },
        },
    };

    const post = (
        id: string,
        content = TEXT,
        extra: Record<string, unknown> = {},
    ) => {
        const fake = message(id, content, { client, channel, ...extra });
        messages.set(id, fake.value);
        return fake;
    };

    function click(
        customId: string,
        overrides: Record<string, unknown> = {},
        permitted = true,
    ) {
        const replies: any[] = [];
        const edits: any[] = [];
        let deferred = false;
        const value = {
            customId,
            guildId: 'g1',
            user: { id: 'mod' },
            member: { roles: { highest: { comparePositionTo: () => 1 } } },
            memberPermissions: { has: () => permitted },
            message: null,
            client,
            guild,
            isButton: () => true,
            reply: async (p: any) => replies.push(p),
            deferUpdate: async () => {
                if (deferred) throw new Error('already acknowledged');
                deferred = true;
            },
            followUp: async (p: any) => replies.push(p),
            editReply: async (p: any) => edits.push(p),
            ...overrides,
        };
        return { value, replies, edits, deferred: () => deferred };
    }

    return { cards, messages, members, channels, client, state, post, click };
}

const buttonId = (card: any, action = 'remove'): string =>
    card.components[0].components
        .map((c: any) => c.custom_id as string | undefined)
        .find((id: string | undefined) => id?.includes(`:${action}:`));

function start(
    store: MemoryReviewStore | undefined,
    options: Partial<ModeratorOptions> = {},
    policy: Policy = flagged,
) {
    const warnings: string[] = [];
    const moderator = createModerator({
        policy,
        onWarning: (w) => warnings.push(w),
        ...(store && { reviewStore: store }),
        ...options,
    });
    const scan = async (fake: ReturnType<typeof message>) =>
        moderator.enforce(await moderator.inspectMessage(fake.value));
    return { moderator, warnings, scan };
}

/** Flag one message, then hand back a fresh moderator over the same store. */
async function restarted(
    policy: Policy = flagged,
    options: Partial<ModeratorOptions> = {},
    content = TEXT,
) {
    const world = discord();
    const store = new MemoryReviewStore();
    const before = start(store, options, policy);
    const fake = world.post('1', content);
    await before.scan(fake);
    const after = start(store, options, policy);
    await after.moderator.ready();
    return { world, store, fake, ...after };
}

afterEach(() => vi.useRealTimers());

describe('without a store', () => {
    it('keeps reviews in memory only, as before', async () => {
        const world = discord();
        const first = start(undefined);
        const fake = world.post('1');
        await first.scan(fake);
        await expect(first.moderator.ready()).resolves.toBeUndefined();
        await expect(first.moderator.flushReviews()).resolves.toBe(0);

        const second = start(undefined);
        const lost = world.click(buttonId(world.cards[0]));
        await second.moderator.handleReview(lost.value);
        expect(lost.replies[0].content).toContain('expired');
        expect(lost.deferred()).toBe(false);

        const click = world.click(buttonId(world.cards[0]));
        await first.moderator.handleReview(click.value);
        expect(fake.state.deleted).toBe(true);
    });
});

describe('persisting reviews', () => {
    it('saves a new review as JSON with IDs only', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        await start(store).scan(world.post('1'));
        const [item] = store.all();
        expect(item).toMatchObject({
            version: 1,
            status: 'pending',
            verdict: {
                kind: 'message',
                guildId: 'g1',
                channelId: 'c1',
                messageId: '1',
                authorId: 'u1',
                targetIds: ['1'],
                contentStored: true,
                flagged: true,
            },
        });
        expect(item!.expiresAt - item!.createdAt).toBe(86_400_000);
        expect(buttonId(world.cards[0])).toBe(`spd:review:remove:${item!.id}`);
        expect(buttonId(world.cards[0]).length).toBeLessThanOrEqual(100);
        expect(item!.verdict).not.toHaveProperty('message');
        expect(item!.verdict).not.toHaveProperty('policy');
    });

    it('loads pending reviews once, when the client is attached', async () => {
        const store = new MemoryReviewStore();
        const { moderator } = start(store);
        const client = { on: () => {}, off: () => {}, guilds: { cache: [] } };
        attachModerator(client as never, moderator);
        await moderator.ready();
        await moderator.ready();
        expect(store.calls).toEqual(['loadPending']);
    });

    it('resolves a loaded review without reading it again', async () => {
        const { world, store, moderator } = await restarted();
        await moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        expect(store.calls).not.toContain('get');
    });

    it('records who resolved it and how', async () => {
        const { world, store, fake, moderator } = await restarted();
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(fake.state.deleted).toBe(true);
        expect(store.all()[0]).toMatchObject({
            status: 'resolved',
            resolution: { action: 'remove', moderatorId: 'mod' },
        });
        expect(store.all()[0]!.resolution!.outcome).toContain('delete: done');
        expect(click.edits[0].content).toContain('delete: done');
    });

    it('does not bring back a resolved review', async () => {
        const { world, store, moderator } = await restarted();
        await moderator.handleReview(
            world.click(buttonId(world.cards[0], 'ignore')).value,
        );
        const later = start(store);
        await later.moderator.ready();
        const click = world.click(buttonId(world.cards[0]));
        await later.moderator.handleReview(click.value);
        expect(click.replies[0].content).toContain('expired');
        expect(world.messages.get('1')).toBeDefined();
        expect(click.edits).toEqual([]);
    });

    it('still checks permission and server after a restart', async () => {
        const { world, store, fake, moderator } = await restarted();
        const id = buttonId(world.cards[0]);
        const denied = world.click(id, {}, false);
        const elsewhere = world.click(id, { guildId: 'g2' });
        await moderator.handleReview(denied.value);
        await moderator.handleReview(elsewhere.value);
        expect(denied.replies[0].content).toContain('permission');
        expect(elsewhere.replies[0].content).toContain('permission');
        expect(fake.state.deleted).toBe(false);
        expect(store.all()[0]!.status).toBe('pending');
    });

    it('finds a review that was not loaded', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        const other = start(store);
        await other.moderator.ready();
        const fake = world.post('1');
        await start(store).scan(fake);
        await other.moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        expect(fake.state.deleted).toBe(true);
    });

    it('expires old reviews and removes them', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { world, store, fake } = await restarted();
        vi.setSystemTime(Date.now() + 86_400_001);
        const { moderator } = start(store);
        await moderator.ready();
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(click.replies[0].content).toContain('expired');
        expect(fake.state.deleted).toBe(false);
        expect(store.rows.size).toBe(0);
    });

    it('asks the store to purge, and loads even if that fails', async () => {
        const store = new MemoryReviewStore();
        const purge = vi.fn(async () => {
            throw new Error('no');
        });
        Object.assign(store, { deleteExpired: purge });
        const onStoreError = vi.fn();
        await start(store, { onStoreError }).moderator.ready();
        expect(purge).toHaveBeenCalledTimes(1);
        expect(onStoreError.mock.calls[0]![1]).toEqual({ operation: 'expire' });
        expect(store.calls).toContain('loadPending');
    });

    it('leaves a record from another format alone', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        await start(store).scan(world.post('1'));
        store.put({ ...store.all()[0]!, version: 2 });
        const { moderator } = start(store);
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(click.replies[0].content).toContain('unsupported');
        expect(store.all()[0]).toMatchObject({ version: 2, status: 'pending' });
    });
});

describe('rebuilding after a restart', () => {
    it('applies timeouts, fetching a member the message lacks', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        const policy: Policy = {
            ...flagged,
            actions: { timeoutMs: 60_000 },
        };
        const author = member({
            roles: { cache: new Set<string>(), highest: {} },
        });
        await start(store, {}, policy).scan(
            world.post('1', TEXT, { member: author.value }),
        );
        world.members.set('u1', author.value);
        world.post('1', TEXT, { member: null });
        const { moderator } = start(store, {}, policy);

        const unable = world.click(buttonId(world.cards[0]), {
            memberPermissions: {
                has: (p: bigint) => p !== MODERATE_MEMBERS,
            },
        });
        await moderator.handleReview(unable.value);
        expect(unable.replies[0].content).toContain('Moderate Members');

        await moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        expect(author.calls).toEqual([['timeout', 60_000]]);
    });

    it('does not skip a timeout when the member cannot be fetched', async () => {
        const { world, store, moderator } = await restarted();
        world.members.get = () => {
            throw new Error('Discord is down');
        };
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(click.replies[0].content).toContain('try again');
        expect(store.all()[0]!.status).toBe('pending');
    });

    it('resets a name', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        const who = member({
            displayName: TEXT,
            nickname: TEXT,
            client: world.client,
            roles: { cache: new Set<string>(), highest: {} },
        });
        const before = start(store);
        await before.moderator.enforce(
            await before.moderator.inspectMember(who.value),
        );
        expect(store.all()[0]!.verdict).toMatchObject({
            kind: 'member',
            userId: 'u1',
            name: TEXT,
        });
        world.members.set('u1', who.value);
        await start(store).moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        expect(who.calls).toEqual([['nick', null]]);
    });

    it('restores a thread title', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        const names: string[] = [];
        const thread = {
            id: 't1',
            name: TEXT,
            guildId: 'g1',
            parentId: 'c1',
            ownerId: 'u1',
            manageable: true,
            parent: null,
            client: world.client,
            setName: async (name: string) => names.push(name),
        };
        world.channels.set('t1', thread);
        const policy: Policy = {
            ...flagged,
            actions: { restoreThreadNames: true },
        };
        const before = start(store, {}, policy);
        await before.moderator.enforce(
            await before.moderator.inspectThread(thread, 'old title'),
        );
        await start(store, {}, policy).moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        expect(names).toEqual(['old title']);
    });

    it.each([true, false])(
        'removes letter reactions (content stored: %s)',
        async (includeContent) => {
            const world = discord();
            const store = new MemoryReviewStore();
            const removed: string[] = [];
            const cache = new Map<string, any>();
            const source = world.post('1', '', {
                reactions: { cache },
            }).value;
            const letters = [...'BAD'].map((c) =>
                String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65),
            );
            for (const name of letters) {
                cache.set(name, {
                    emoji: { id: null, name },
                    message: source,
                    remove: async () => void removed.push(name),
                });
            }
            const policy: Policy = {
                rules: [
                    {
                        id: 'maybe',
                        mode: 'keyword',
                        term: 'bad',
                        action: 'review',
                    },
                ],
                reactionSpelling: true,
                log: { channelId: 'log', includeContent },
            };
            const before = start(store, {}, policy);
            await before.moderator.enforce(
                await before.moderator.inspectReaction(
                    cache.values().next().value!,
                ),
            );
            expect('reactionNames' in store.all()[0]!.verdict).toBe(
                includeContent,
            );
            await start(store, {}, policy).moderator.handleReview(
                world.click(buttonId(world.cards[0])).value,
            );
            expect(removed).toEqual(letters);
        },
    );

    it('closes a review whose message is gone', async () => {
        const { world, store, moderator } = await restarted();
        world.messages.clear();
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(click.edits[0].content).toContain('No longer exists');
        expect(store.all()[0]!.status).toBe('resolved');
    });

    it('can be ignored after its channel is deleted', async () => {
        const { world, store, moderator } = await restarted();
        world.channels.delete('c1');
        await moderator.handleReview(
            world.click(buttonId(world.cards[0], 'ignore')).value,
        );
        expect(store.all()[0]!.status).toBe('resolved');
    });

    it('removes every message of a split word', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        const policy: Policy = {
            rules: [
                {
                    id: 'maybe',
                    mode: 'keyword',
                    term: 'bad',
                    action: 'review',
                },
            ],
            log: { channelId: 'log' },
        };
        const before = start(store, {}, policy);
        const first = world.post('1');
        const second = world.post('2', 'x');
        const verdict = await before.moderator.inspectMessage(first.value);
        await before.moderator.enforce({
            ...(verdict as any),
            actionable: false,
            flagged: true,
            findings: [
                {
                    surface: 'split messages: bad',
                    word: 'bad',
                    matched: ['bad'],
                    confidence: 'high',
                    disposition: 'review',
                    methodIds: [],
                    sourceSpans: [],
                },
            ],
            targets: [first.value, second.value],
        });
        await start(store, {}, policy).moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        expect([first.state.deleted, second.state.deleted]).toEqual([
            true,
            true,
        ]);
    });
});

describe('content privacy', () => {
    const private_: [string, Policy][] = [
        [
            'includeContent: false',
            { ...matching, log: { channelId: 'log', includeContent: false } },
        ],
        [
            'privacy.retainInput: false',
            { ...matching, privacy: { retainInput: false } },
        ],
    ];

    it('stores matched words by default', async () => {
        const { store } = await restarted(matching, {}, 'bbaaddword secretive');
        const [finding] = store.all()[0]!.verdict.findings;
        expect(finding!.matched).toEqual(['bbaaddword']);
        expect([...store.rows.values()][0]).not.toContain('secretive');
    });

    it.each(private_)('stores no user text with %s', async (_, policy) => {
        const { store } = await restarted(policy, {}, 'bbaaddword secretive');
        const row = [...store.rows.values()][0]!;
        expect(row).not.toContain('bbaaddword');
        expect(store.all()[0]!.verdict.findings).not.toHaveLength(0);
        expect(row).not.toContain('secretive');
        expect(row).not.toContain('"matched"');
        expect(store.all()[0]!.verdict.contentStored).toBe(false);
    });

    it('allows stored words after a restart', async () => {
        const onAllowWord = vi.fn();
        const { world, moderator } = await restarted(matching, { onAllowWord });
        await moderator.handleReview(
            world.click(buttonId(world.cards[0], 'allow')).value,
        );
        expect(onAllowWord).toHaveBeenCalledWith('g1', ['badword']);
    });

    it('refuses Allow when the words were not stored', async () => {
        const onAllowWord = vi.fn();
        const [, policy] = private_[0]!;
        const { world, store, moderator } = await restarted(policy, {
            onAllowWord,
        });
        const click = world.click(buttonId(world.cards[0], 'allow'));
        await moderator.handleReview(click.value);
        expect(click.replies[0].content).toContain('without message text');
        expect(onAllowWord).not.toHaveBeenCalled();
        expect(store.all()[0]!.status).toBe('pending');
    });

    it('keeps allowed words out of the stored outcome', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        const [, policy] = private_[0]!;
        const { moderator, scan } = start(
            store,
            { onAllowWord: () => {} },
            policy,
        );
        await scan(world.post('1', 'bbaaddword'));
        const click = world.click(buttonId(world.cards[0], 'allow'));
        await moderator.handleReview(click.value);
        expect(click.edits[0].content).toContain('bbaaddword');
        expect(store.all()[0]!.resolution!.outcome).toBe('Allowed');
        expect([...store.rows.values()][0]).not.toContain('bbaaddword');
    });
});

describe('duplicates and concurrent clicks', () => {
    it('keeps one record and one card for a redelivered event', async () => {
        const { world, store, fake, scan } = await restarted();
        await scan(fake);
        expect(store.rows.size).toBe(1);
        expect(world.cards).toHaveLength(1);
    });

    it('reviews edited content separately', async () => {
        const { world, store, scan } = await restarted();
        await scan(world.post('1', `${TEXT} edited`));
        expect(store.rows.size).toBe(2);
    });

    it.each([
        ['ignore', 1],
        ['remove', 2],
    ])('after %s, a repeat posts %i card(s)', async (action, cards) => {
        const world = discord();
        const store = new MemoryReviewStore();
        const who = member({
            displayName: TEXT,
            client: world.client,
            roles: { cache: new Set<string>(), highest: {} },
        });
        world.members.set('u1', who.value);
        const report = async () => {
            const { moderator } = start(store);
            await moderator.enforce(await moderator.inspectMember(who.value));
        };
        await report();
        await start(store).moderator.handleReview(
            world.click(buttonId(world.cards[0], action)).value,
        );
        await report();
        expect(world.cards).toHaveLength(cards);
        expect(store.rows.size).toBe(1);
    });

    it.each([
        ['the same moderator', false],
        ['two bot processes', true],
    ])('acts once for simultaneous clicks by %s', async (_, separate) => {
        const onVerdict = vi.fn();
        const { world, store, fake, moderator } = await restarted(flagged, {
            onVerdict,
        });
        const other = separate
            ? start(store, { onVerdict }).moderator
            : moderator;
        await other.ready();
        onVerdict.mockClear();
        const id = buttonId(world.cards[0]);
        const clicks = [world.click(id), world.click(id)];
        await Promise.all([
            moderator.handleReview(clicks[0]!.value),
            other.handleReview(clicks[1]!.value),
        ]);
        expect(fake.state.deleted).toBe(true);
        expect(onVerdict).toHaveBeenCalledTimes(1);
        expect(clicks.flatMap((c) => c.edits)).toHaveLength(1);
        expect(clicks.flatMap((c) => c.replies)).toHaveLength(1);
    });

    it('lets only one of Ignore and Remove win', async () => {
        const { world, store, moderator } = await restarted();
        const remove = world.click(buttonId(world.cards[0]));
        const ignore = world.click(buttonId(world.cards[0], 'ignore'));
        await Promise.all([
            moderator.handleReview(remove.value),
            moderator.handleReview(ignore.value),
        ]);
        expect([...remove.edits, ...ignore.edits]).toHaveLength(1);
        expect(store.calls.filter((c) => c === 'update')).toHaveLength(1);
    });

    it('acts once when one interaction is delivered twice', async () => {
        const onVerdict = vi.fn();
        const { world, moderator } = await restarted(flagged, { onVerdict });
        const click = world.click(buttonId(world.cards[0]));
        const results = await Promise.allSettled([
            moderator.handleReview(click.value),
            moderator.handleReview(click.value),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([
            'fulfilled',
            'rejected',
        ]);
        expect(click.edits).toHaveLength(1);
    });

    it('does not rerun an interrupted resolution', async () => {
        const { world, store, fake } = await restarted();
        store.put({ ...store.all()[0]!, status: 'resolving' });
        const { moderator } = start(store);
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(click.replies[0].content).toContain('interrupted');
        expect(fake.state.deleted).toBe(false);
    });
});

describe('storage failures', () => {
    it('reports a failed load and retries it', async () => {
        const store = new MemoryReviewStore();
        store.down.add('loadPending');
        const onStoreError = vi.fn();
        const { moderator } = start(store, { onStoreError });
        await expect(moderator.ready()).rejects.toThrow('loadPending down');
        expect(onStoreError.mock.calls[0]![1]).toEqual({ operation: 'load' });
        store.down.clear();
        await expect(moderator.ready()).resolves.toBeUndefined();
    });

    it('warns when there is no handler', async () => {
        const store = new MemoryReviewStore();
        store.down.add('loadPending');
        const { moderator, warnings } = start(store);
        await expect(moderator.ready()).rejects.toThrow();
        expect(warnings).toEqual([
            'Review storage load failed: loadPending down',
        ]);
    });

    it.each([
        [
            'throws',
            () => {
                throw new Error('x');
            },
        ],
        [
            'rejects',
            async () => {
                throw new Error('x');
            },
        ],
    ])('survives an error handler that %s', async (_, onStoreError) => {
        const store = new MemoryReviewStore();
        store.down.add('loadPending');
        const { moderator, warnings } = start(store, { onStoreError });
        await expect(moderator.ready()).rejects.toThrow('loadPending down');
        await new Promise((resolve) => setImmediate(resolve));
        expect(warnings).toHaveLength(1);
    });

    it('posts the card without buttons when the save fails', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        store.down.add('create');
        const onStoreError = vi.fn();
        const onVerdict = vi.fn();
        await start(store, { onStoreError, onVerdict }).scan(world.post('1'));
        expect(onStoreError.mock.calls[0]![1]).toMatchObject({
            operation: 'create',
        });
        expect(JSON.stringify(world.cards[0])).not.toContain('custom_id');
        expect(JSON.stringify(world.cards[0])).toContain('Could not be saved');
        expect(onVerdict).toHaveBeenCalledTimes(1);
        expect(store.rows.size).toBe(0);
    });

    it('drops the record if the card cannot be posted', async () => {
        const world = discord();
        const store = new MemoryReviewStore();
        world.state.sendFails = true;
        await start(store).scan(world.post('1'));
        expect(store.rows.size).toBe(0);
    });

    it.each(['get', 'claim'] as const)(
        'changes nothing when %s fails',
        async (operation) => {
            const world = discord();
            const store = new MemoryReviewStore();
            const fake = world.post('1');
            await start(store).scan(fake);
            store.down.add(operation);
            if (operation === 'get') store.down.add('loadPending');
            const onStoreError = vi.fn();
            const { moderator } = start(store, { onStoreError });
            const first = world.click(buttonId(world.cards[0]));
            await moderator.handleReview(first.value);
            expect(first.replies[0].content).toContain('try again');
            expect(first.edits).toEqual([]);
            expect(fake.state.deleted).toBe(false);
            expect(onStoreError).toHaveBeenCalled();

            store.down.clear();
            await moderator.handleReview(
                world.click(buttonId(world.cards[0])).value,
            );
            expect(fake.state.deleted).toBe(true);
        },
    );

    it('keeps an unsaved outcome, never repeats it, and retries', async () => {
        const onStoreError = vi.fn();
        const { world, store, fake, moderator } = await restarted(flagged, {
            onStoreError,
        });
        store.down.add('update');
        const click = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(click.value);
        expect(fake.state.deleted).toBe(true);
        expect(click.edits[0].content).toContain('not saved to storage');
        expect(onStoreError.mock.calls[0]![1]).toMatchObject({
            operation: 'update',
        });
        expect(store.all()[0]!.status).toBe('resolving');
        await expect(moderator.flushReviews()).resolves.toBe(1);

        const again = world.click(buttonId(world.cards[0]));
        await moderator.handleReview(again.value);
        expect(again.edits).toEqual([]);

        store.down.clear();
        await expect(moderator.flushReviews()).resolves.toBe(0);
        expect(store.all()[0]).toMatchObject({
            status: 'resolved',
            resolution: { action: 'remove' },
        });
    });

    it('never writes an old outcome over a newer review', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { world, store, fake, moderator, scan } = await restarted();
        store.down.add('update');
        await moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        store.down.clear();
        vi.setSystemTime(Date.now() + 86_400_001);
        store.rows.clear();
        await scan(fake);
        await expect(moderator.flushReviews()).resolves.toBe(0);
        expect(store.all()[0]!.status).toBe('pending');
    });

    it('makes flushReviews wait for a review in progress', async () => {
        const { world, store, moderator } = await restarted();
        const done = moderator.handleReview(
            world.click(buttonId(world.cards[0])).value,
        );
        await moderator.flushReviews();
        expect(store.all()[0]!.status).toBe('resolved');
        await done;
    });
});
