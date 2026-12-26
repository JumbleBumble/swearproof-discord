import { randomUUID } from 'node:crypto';

import { REVIEW_PREFIX, type ReviewAction } from './log.js';
import type {
    DiscordMember,
    PermissionHolder,
    RoleHolder,
    Verdict,
} from './types.js';

const CAPACITY = 500;
const LIFETIME_MS = 24 * 60 * 60 * 1_000;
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

/** May this person resolve this verdict? */
export function canReview(
    verdict: Verdict,
    action: ReviewAction,
    interaction: ReviewInteraction,
): boolean {
    if (action === 'allow') {
        return !!interaction.memberPermissions?.has(MANAGE_GUILD);
    }
    let target: { permissionsFor?(member: any): PermissionHolder | null };
    let needed: bigint;
    if (verdict.kind === 'thread') {
        target = verdict.thread;
        needed = MANAGE_THREADS;
    } else if (verdict.kind === 'member') {
        target = {};
        needed = MANAGE_NICKNAMES;
    } else {
        target = verdict.message.channel;
        needed = MANAGE_MESSAGES;
    }
    const permissions = target.permissionsFor
        ? target.permissionsFor(interaction.member)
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

/** Verdicts waiting for a moderator. Held in memory, so cleared on restart. */
export class ReviewQueue {
    private readonly pending = new Map<
        string,
        { verdict: Verdict; expiresAt: number }
    >();

    add(verdict: Verdict): string {
        const id = randomUUID();
        this.pending.set(id, { verdict, expiresAt: Date.now() + LIFETIME_MS });
        if (this.pending.size > CAPACITY) {
            this.pending.delete(this.pending.keys().next().value!);
        }
        return id;
    }

    get(id: string): Verdict | undefined {
        const entry = this.pending.get(id);
        if (entry && entry.expiresAt <= Date.now()) {
            this.pending.delete(id);
            return undefined;
        }
        return entry?.verdict;
    }

    /** True for exactly one caller, so two clicks cannot both act. */
    claim(id: string): boolean {
        return this.pending.delete(id);
    }
}
