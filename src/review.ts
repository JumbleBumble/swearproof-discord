import { randomUUID } from 'node:crypto';

import { REVIEW_PREFIX, type ReviewAction } from './log.js';
import type { ReviewPlace } from './review-restore.js';
import { REVIEW_LIFETIME_MS, type ReviewItem } from './review-store.js';
import type {
    DiscordClientRef,
    DiscordMember,
    PermissionHolder,
    RoleHolder,
    Verdict,
} from './types.js';

const CAPACITY = 500;
const MANAGE_GUILD = 1n << 5n;
const MANAGE_MESSAGES = 1n << 13n;
const MANAGE_NICKNAMES = 1n << 27n;
const MANAGE_THREADS = 1n << 34n;

/** The parts of a button interaction that review handling uses. */
export interface ReviewInteraction {
    readonly customId?: string;
    readonly guildId: string | null;
    readonly user: { readonly id: string };
    readonly member: unknown;
    readonly memberPermissions?: PermissionHolder | null;
    /** The card the button is on. */
    readonly message?: {
        readonly components?: readonly unknown[];
        readonly flags?: { has(bit: number): boolean } | null;
    } | null;
    isButton(): boolean;
    reply(payload: any): Promise<unknown>;
    deferUpdate(): Promise<unknown>;
    editReply(payload: any): Promise<unknown>;
    /** Used with a `reviewStore`. discord.js interactions have all three. */
    followUp?(payload: any): Promise<unknown>;
    readonly client?: DiscordClientRef;
    readonly guild?: {
        readonly members: { fetch(userId: string): Promise<unknown> };
    } | null;
}

export function parseReviewId(
    customId: string,
): { action: ReviewAction; id: string } | null {
    if (!customId.startsWith(REVIEW_PREFIX)) return null;
    const [action, id] = customId.slice(REVIEW_PREFIX.length).split(':');
    if (action !== 'remove' && action !== 'ignore' && action !== 'allow') {
        return null;
    }
    return id ? { action, id } : null;
}

/** Where permission to act on this verdict is checked. */
export function reviewPlace(verdict: Verdict): ReviewPlace {
    if (verdict.kind === 'thread') return verdict.thread;
    if (verdict.kind === 'member') return {};
    return verdict.message.channel;
}

/** May this person resolve a review of this kind? */
export function canReview(
    kind: Verdict['kind'],
    place: ReviewPlace,
    action: ReviewAction,
    interaction: ReviewInteraction,
): boolean {
    if (action === 'allow') {
        return !!interaction.memberPermissions?.has(MANAGE_GUILD);
    }
    const needed =
        kind === 'thread'
            ? MANAGE_THREADS
            : kind === 'member'
              ? MANAGE_NICKNAMES
              : MANAGE_MESSAGES;
    const permissions = place.permissionsFor
        ? place.permissionsFor(interaction.member)
        : interaction.memberPermissions;
    return !!permissions?.has(needed);
}

/** Discord's role order: only the owner or a higher role may act on a member. */
export function outranks(
    target: DiscordMember,
    interaction: ReviewInteraction,
): boolean {
    const { ownerId } = target.guild;
    if (interaction.user.id === ownerId) return true;
    if (target.id === ownerId) return false;
    const mine = (interaction.member as Partial<RoleHolder> | null)?.roles
        ?.highest;
    const theirs = target.roles.highest;
    return !!mine && !!theirs && mine.comparePositionTo(theirs) > 0;
}

interface Entry {
    /** Absent for reviews loaded from a store. */
    readonly verdict?: Verdict;
    /** Present only with a store. */
    readonly record?: ReviewItem;
    readonly expiresAt: number;
}

/** Pending reviews in memory. A cache when a `reviewStore` is set. */
export class ReviewQueue {
    readonly capacity = CAPACITY;
    private readonly pending = new Map<string, Entry>();

    add(verdict: Verdict, record?: ReviewItem): string {
        const id = record?.id ?? randomUUID();
        this.set(id, {
            verdict,
            ...(record && { record }),
            expiresAt: record?.expiresAt ?? Date.now() + REVIEW_LIFETIME_MS,
        });
        return id;
    }

    /** Cache a stored review without replacing a live one. */
    remember(record: ReviewItem): void {
        if (this.pending.has(record.id)) return;
        this.set(record.id, { record, expiresAt: record.expiresAt });
    }

    private set(id: string, entry: Entry): void {
        this.pending.delete(id);
        this.pending.set(id, entry);
        if (this.pending.size > CAPACITY) {
            this.pending.delete(this.pending.keys().next().value!);
        }
    }

    private entry(id: string): Entry | undefined {
        const entry = this.pending.get(id);
        if (entry && entry.expiresAt <= Date.now()) {
            this.pending.delete(id);
            return undefined;
        }
        return entry;
    }

    get(id: string): Verdict | undefined {
        return this.entry(id)?.verdict;
    }

    record(id: string): ReviewItem | undefined {
        return this.entry(id)?.record;
    }

    /** True for exactly one caller, so two clicks cannot both act. */
    claim(id: string): boolean {
        return this.pending.delete(id);
    }
}
