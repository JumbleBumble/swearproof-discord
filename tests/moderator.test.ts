import { describe, expect, it } from 'vitest';
import { ActionCache } from '../src/action-cache.js';
import { createModerator } from '../src/moderator.js';
import type { Policy } from '../src/types.js';
import { member, message } from './fakes.js';

const base: Policy = { blockedWords: ['badword'] };
const enforce: Policy = {
    ...base,
    actions: { deleteMessages: true, timeoutMs: 60_000 },
};

async function handle(policy: Policy, fake: ReturnType<typeof message>) {
    const moderator = createModerator({ policy });
    return moderator.enforce(await moderator.inspectMessage(fake.value));
}

describe('moderator', () => {
    it('does nothing destructive by default', async () => {
        const fake = message('1', 'badword');
        expect(await handle(base, fake)).toEqual([]);
        expect(fake.state.deleted).toBe(false);
    });

    it('deletes and times out when opted in', async () => {
        const fake = message('1', 'badword');
        const results = await handle(enforce, fake);
        expect(fake.state.deleted).toBe(true);
        expect(results.map((r) => r.status)).toEqual(['done', 'done']);
    });

    it('only plans actions in a dry run', async () => {
        const fake = message('1', 'badword');
        const results = await handle({ ...enforce, dryRun: true }, fake);
        expect(fake.state.deleted).toBe(false);
        expect(results.map((r) => r.status)).toEqual(['planned', 'planned']);
    });

    it('removes a word split across messages', async () => {
        const moderator = createModerator({
            policy: { ...enforce, splitMessages: { enabled: true } },
        });
        const first = message('1', 'bad');
        const second = message('2', 'word');
        await moderator.enforce(await moderator.inspectMessage(first.value));
        await moderator.enforce(await moderator.inspectMessage(second.value));
        expect(first.state.deleted).toBe(true);
        expect(second.state.deleted).toBe(true);
    });

    it('honours channel and category exemptions', async () => {
        const moderator = createModerator({
            policy: { ...base, exempt: { categoryIds: ['cat'] } },
        });
        const fake = message('1', 'badword', {
            channel: {
                id: 't',
                parentId: 'c',
                parent: { parentId: 'cat' },
                isDMBased: () => false,
            },
        });
        expect(await moderator.inspectMessage(fake.value)).toBeNull();
    });

    it('uses a separate policy per server', async () => {
        const moderator = createModerator({
            getPolicy: (id) => (id === 'g1' ? base : null),
        });
        const other = message('1', 'badword', { guildId: 'g2' });
        expect(await moderator.inspectMessage(other.value)).toBeNull();
    });

    it('replaces a prohibited display name', async () => {
        const moderator = createModerator({
            policy: { ...base, actions: { nickname: { action: 'reset' } } },
        });
        const fake = member({ displayName: 'badword' });
        await moderator.enforce(await moderator.inspectMember(fake.value));
        expect(fake.calls).toEqual([['nick', 'Moderated Nickname']]);
    });
});

describe('restoring names', () => {
    const policy: Policy = {
        ...base,
        actions: {
            nickname: { action: 'restore' },
            restoreThreadNames: true,
            renameThreads: 'Moderated Thread',
        },
    };

    async function rename(before: string | null) {
        const moderator = createModerator({ policy });
        const fake = member({ displayName: 'badword', nickname: 'badword' });
        await moderator.enforce(
            await moderator.inspectMember(fake.value, { nickname: before }),
        );
        return fake.calls;
    }

    it('restores a clean previous nickname', async () => {
        expect(await rename('old name')).toEqual([['nick', 'old name']]);
    });

    it('does not restore a blocked previous nickname', async () => {
        expect(await rename('badword')).toEqual([['nick', null]]);
    });

    it('restores a clean previous thread title, else replaces it', async () => {
        const names: string[] = [];
        const thread = {
            id: 't1',
            name: 'badword',
            guildId: 'g1',
            parentId: 'c1',
            ownerId: 'u1',
            manageable: true,
            parent: null,
            setName: async (name: string) => names.push(name),
        };
        const moderator = createModerator({ policy });
        for (const before of ['old title', 'badword']) {
            await moderator.enforce(
                await moderator.inspectThread(thread, before),
            );
        }
        expect(names).toEqual(['old title', 'Moderated Thread']);
    });
});

describe('action cache', () => {
    it('keeps accepting work when full', () => {
        const cache = new ActionCache(2);
        expect([cache.begin('a'), cache.begin('b'), cache.begin('c')]).toEqual([
            true,
            true,
            true,
        ]);
    });

    it('does not repeat a completed action', () => {
        const cache = new ActionCache();
        cache.begin('a');
        cache.finish('a', 'done');
        expect(cache.begin('a')).toBe(false);
    });
});
