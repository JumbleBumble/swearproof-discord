import { Client, GatewayIntentBits } from 'discord.js';
import { attachModerator, createModerator } from 'swearproof-discord';
import type { Policy, ReviewItem, ReviewStore } from 'swearproof-discord';

/** The part of a `pg` Pool that is used, so `pg` stays your dependency. */
export interface Queryable {
    query(
        text: string,
        values?: unknown[],
    ): Promise<{ rows: any[]; rowCount: number | null }>;
}

// Use json: jsonb rejects NUL characters
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS swearproof_reviews (
    id text PRIMARY KEY,
    status text NOT NULL,
    expires_at bigint NOT NULL,
    item json NOT NULL
)`;

/** The status column is authoritative: `claim` changes only that. */
const read = (row: { item: ReviewItem; status: ReviewItem['status'] }) => ({
    ...row.item,
    status: row.status,
});

export function postgresReviewStore(db: Queryable): ReviewStore {
    return {
        async loadPending({ now, limit }) {
            const { rows } = await db.query(
                `SELECT item, status FROM swearproof_reviews
                 WHERE status = 'pending' AND expires_at > $1
                 ORDER BY expires_at DESC LIMIT $2`,
                [now, limit],
            );
            return rows.map(read);
        },
        async create(item) {
            const { rowCount } = await db.query(
                `INSERT INTO swearproof_reviews (id, status, expires_at, item)
                 VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
                [item.id, item.status, item.expiresAt, JSON.stringify(item)],
            );
            return rowCount === 1;
        },
        async get(id) {
            const { rows } = await db.query(
                'SELECT item, status FROM swearproof_reviews WHERE id = $1',
                [id],
            );
            return rows[0] ? read(rows[0]) : null;
        },
        async claim(id, now) {
            const { rowCount } = await db.query(
                `UPDATE swearproof_reviews SET status = 'resolving'
                 WHERE id = $1 AND status = 'pending' AND expires_at > $2`,
                [id, now],
            );
            return rowCount === 1;
        },
        async update(item) {
            const { rowCount } = await db.query(
                `UPDATE swearproof_reviews
                 SET status = $2, expires_at = $3, item = $4 WHERE id = $1`,
                [item.id, item.status, item.expiresAt, JSON.stringify(item)],
            );
            if (rowCount !== 1) throw new Error(`No review ${item.id}`);
        },
        async delete(id) {
            await db.query('DELETE FROM swearproof_reviews WHERE id = $1', [
                id,
            ]);
        },
        async deleteExpired(now) {
            await db.query(
                'DELETE FROM swearproof_reviews WHERE expires_at <= $1',
                [now],
            );
        },
    };
}

/** Returns a shutdown function to call before closing the pool. */
export async function startBot(db: Queryable, token: string, policy: Policy) {
    await db.query(SCHEMA);
    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMembers,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
        ],
    });
    const moderator = createModerator({
        policy,
        reviewStore: postgresReviewStore(db),
        onStoreError: (error, { operation, reviewId }) =>
            console.error('Review storage', operation, reviewId, error),
    });
    const detach = attachModerator(client, moderator);
    await client.login(token);

    return async () => {
        detach();
        const unsaved = await moderator.flushReviews();
        if (unsaved) console.error(`${unsaved} review outcomes were not saved`);
        await client.destroy();
    };
}
