import assert from 'node:assert/strict';
import type { StrikeStore } from 'swearproof-discord';

// Back these maps with your database
const users = new Map<string, Map<string, number>>();
const active = (key: string) =>
    [...(users.get(key)?.values() ?? [])].filter((end) => end > Date.now())
        .length;

const store: StrikeStore = {
    async add(key, offenceId, expiresAt) {
        const strikes = users.get(key) ?? new Map<string, number>();
        const added = !strikes.has(offenceId);
        if (added) users.set(key, strikes.set(offenceId, expiresAt));
        return { added, count: active(key) };
    },
    async count(key) {
        return active(key);
    },
    async clear(key) {
        users.delete(key);
    },
};

const later = Date.now() + 60_000;
assert.deepEqual(await store.add('guild:user', '1', later), {
    added: true,
    count: 1,
});
assert.equal((await store.add('guild:user', '1', later)).added, false);
console.log('Strike store checked.');
