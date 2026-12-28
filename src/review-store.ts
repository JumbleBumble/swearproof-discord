import { createHash } from 'node:crypto';

import type { ReviewAction } from './log.js';
import type { Finding, PreviousMember, TextVerdict, Verdict } from './types.js';

/** Format of the records this version writes. */
export const REVIEW_VERSION = 1;
export const REVIEW_LIFETIME_MS = 24 * 60 * 60 * 1_000;

export type ReviewStatus = 'pending' | 'resolving' | 'resolved';

interface StoredBase extends TextVerdict {
    readonly guildId: string;
    /** False when the policy forbids keeping user text. */
    readonly contentStored: boolean;
}

/** A verdict as plain JSON: Discord objects are replaced by their IDs. */
export type StoredVerdict = StoredBase &
    (
        | {
              readonly kind: 'message';
              readonly channelId: string;
              readonly messageId: string;
              readonly authorId: string;
              /** More than one for split-message findings. */
              readonly targetIds: readonly string[];
          }
        | {
              readonly kind: 'member';
              readonly userId: string;
              readonly name?: string;
              readonly previous?: PreviousMember;
          }
        | {
              readonly kind: 'thread';
              readonly threadId: string;
              readonly ownerId: string | null;
              readonly name?: string;
              readonly previousName?: string;
          }
        | {
              readonly kind: 'reaction';
              readonly channelId: string;
              readonly messageId: string;
              readonly spelled?: string;
              readonly reactionNames?: readonly string[];
          }
    );

export interface ReviewResolution {
    readonly action: ReviewAction;
    readonly moderatorId: string;
    readonly resolvedAt: number;
    readonly outcome: string;
}

/** One persisted review. Times are epoch milliseconds. */
export interface ReviewItem {
    readonly version: number;
    readonly id: string;
    readonly status: ReviewStatus;
    readonly createdAt: number;
    readonly expiresAt: number;
    readonly verdict: StoredVerdict;
    /** Set once `status` is 'resolved'. */
    readonly resolution?: ReviewResolution;
}

/** Durable storage for pending reviews, implemented by your application. */
export interface ReviewStore {
    /** Unexpired items whose status is 'pending', at most `limit`. */
    loadPending(query: {
        readonly now: number;
        readonly limit: number;
    }): Promise<readonly ReviewItem[]>;
    /** Insert. Resolve false, changing nothing, if the ID already exists. */
    create(item: ReviewItem): Promise<boolean>;
    /** The item in any status, or null. */
    get(id: string): Promise<ReviewItem | null>;
    /** Atomically move 'pending' to 'resolving'. True for one caller only. */
    claim(id: string, now: number): Promise<boolean>;
    /** Replace the stored item with the same ID. Reject if it was not saved. */
    update(item: ReviewItem): Promise<void>;
    delete(id: string): Promise<void>;
    /** Purge items with `expiresAt <= now`. Called when reviews are loaded. */
    deleteExpired?(now: number): Promise<void>;
}

export type ReviewStoreOperation =
    'load' | 'create' | 'get' | 'claim' | 'update' | 'delete' | 'expire';

export interface ReviewStoreErrorContext {
    readonly operation: ReviewStoreOperation;
    readonly reviewId?: string;
}

/** Identifies one offence, so a redelivered event is recognised. */
export function eventKey(verdict: Verdict): string {
    const subject =
        verdict.kind === 'member'
            ? `${verdict.member.id}\0${verdict.name}`
            : verdict.kind === 'thread'
              ? `${verdict.thread.id}\0${verdict.thread.name}`
              : verdict.kind === 'message'
                ? `${verdict.message.id}\0${verdict.message.content}`
                : `${verdict.message.id}\0${verdict.spelled}`;
    const found = verdict.findings.map((f) => `${f.surface}:${f.word}`).join();
    return `${verdict.kind}\0${verdict.guildId}\0${subject}\0${found}`;
}

/** Short enough for a button's custom ID. */
function reviewId(verdict: Verdict): string {
    return createHash('sha256')
        .update(eventKey(verdict))
        .digest('hex')
        .slice(0, 32);
}

function storedVerdict(verdict: Verdict): StoredVerdict {
    const { policy, guildId, actionable, flagged, incomplete } = verdict;
    const contentStored =
        policy.log?.includeContent !== false &&
        policy.privacy?.retainInput !== false;
    const findings = verdict.findings.map((finding) => {
        if (contentStored) return finding;
        const safe: { -readonly [K in keyof Finding]: Finding[K] } = {
            ...finding,
        };
        delete safe.matched;
        delete safe.decodedContent;
        return { ...safe, surface: safe.surface.split(':')[0]! };
    });
    const base = {
        guildId,
        actionable,
        flagged,
        incomplete,
        findings,
        contentStored,
    };

    if (verdict.kind === 'message') {
        const { message, targets } = verdict;
        return {
            ...base,
            kind: 'message',
            channelId: message.channel.id,
            messageId: message.id,
            authorId: message.author.id,
            targetIds: targets.map((t) => t.id),
        };
    }
    if (verdict.kind === 'member') {
        const { member, name, previous } = verdict;
        return {
            ...base,
            kind: 'member',
            userId: member.id,
            ...(contentStored && { name }),
            ...(contentStored &&
                previous && { previous: { nickname: previous.nickname } }),
        };
    }
    if (verdict.kind === 'thread') {
        const { thread, previousName } = verdict;
        return {
            ...base,
            kind: 'thread',
            threadId: thread.id,
            ownerId: thread.ownerId,
            ...(contentStored && { name: thread.name }),
            ...(contentStored &&
                previousName !== undefined && { previousName }),
        };
    }
    const { message, spelled, reactions } = verdict;
    return {
        ...base,
        kind: 'reaction',
        channelId: message.channel.id,
        messageId: message.id,
        ...(contentStored && {
            spelled,
            reactionNames: reactions.flatMap((r) => r.emoji.name ?? []),
        }),
    };
}

export function toReviewItem(verdict: Verdict, now = Date.now()): ReviewItem {
    return {
        version: REVIEW_VERSION,
        id: reviewId(verdict),
        status: 'pending',
        createdAt: now,
        expiresAt: now + REVIEW_LIFETIME_MS,
        verdict: storedVerdict(verdict),
    };
}
