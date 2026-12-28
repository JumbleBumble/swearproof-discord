import { emojiLetter } from './reactions.js';
import type { ReviewInteraction } from './review.js';
import type { StoredVerdict } from './review-store.js';
import type {
    DiscordMember,
    DiscordMessage,
    DiscordReaction,
    DiscordThread,
    PermissionHolder,
    Policy,
    ReactedMessage,
    Verdict,
} from './types.js';

/** Unknown channel, member, message or user. */
const GONE = new Set<unknown>([10003, 10007, 10008, 10013]);

/** Where a moderator's permission is checked. */
export interface ReviewPlace {
    permissionsFor?(member: any): PermissionHolder | null;
}

/** Null when Discord says it no longer exists. Other failures are thrown. */
async function lookup<T>(task: () => Promise<unknown>): Promise<T | null> {
    try {
        return ((await task()) as T | null) ?? null;
    } catch (error) {
        if (GONE.has((error as { code?: unknown } | null)?.code)) return null;
        throw error;
    }
}

export async function fetchPlace(
    stored: StoredVerdict,
    interaction: ReviewInteraction,
): Promise<ReviewPlace | null> {
    if (stored.kind === 'member') return {};
    const channels = interaction.client?.channels;
    if (!channels) throw new Error('The interaction has no client');
    const id = stored.kind === 'thread' ? stored.threadId : stored.channelId;
    const channel = await lookup<ReviewPlace & { guildId?: string }>(() =>
        channels.fetch(id),
    );
    if (channel && channel.guildId !== stored.guildId) {
        throw new Error('The stored channel is in another server');
    }
    return channel;
}

function fetchMember(
    interaction: ReviewInteraction,
    userId: string,
): Promise<DiscordMember | null> {
    const members = interaction.guild?.members;
    if (!members) throw new Error('The interaction has no server');
    return lookup<DiscordMember>(() => members.fetch(userId));
}

/** Rebuild a verdict from stored IDs. Null when nothing is left. */
export async function restoreVerdict(
    stored: StoredVerdict,
    policy: Policy,
    place: ReviewPlace,
    interaction: ReviewInteraction,
    findReactions: (
        first: DiscordReaction,
    ) => Promise<readonly DiscordReaction[]>,
): Promise<Verdict | null> {
    const { guildId, actionable, flagged, incomplete, findings } = stored;
    const base = {
        guildId,
        policy,
        actionable,
        flagged,
        incomplete,
        findings,
    };

    if (stored.kind === 'thread') {
        const thread = place as DiscordThread;
        const { previousName } = stored;
        return {
            ...base,
            kind: 'thread',
            thread,
            ...(previousName !== undefined && { previousName }),
        };
    }
    if (stored.kind === 'member') {
        const member = await fetchMember(interaction, stored.userId);
        if (!member) return null;
        const { previous, name = member.displayName } = stored;
        return {
            ...base,
            kind: 'member',
            member,
            name,
            ...(previous && { previous }),
        };
    }

    const { messages } = place as unknown as {
        messages: { fetch(id: string): Promise<unknown> };
    };
    const fetchMessage = <T>(id: string) => lookup<T>(() => messages.fetch(id));

    if (stored.kind === 'reaction') {
        const message = await fetchMessage<ReactedMessage>(stored.messageId);
        if (!message) return null;
        const present = [...message.reactions.cache.values()];
        const names = stored.reactionNames;
        const first = present.find(
            (r) => !r.emoji.id && emojiLetter(r.emoji.name),
        );
        const reactions = names
            ? present.filter((r) => names.includes(r.emoji.name ?? ''))
            : first
              ? await findReactions(first)
              : [];
        if (!reactions.length) return null;
        return {
            ...base,
            kind: 'reaction',
            message,
            spelled: stored.spelled ?? '',
            reactions,
        };
    }

    const targets = (
        await Promise.all(
            stored.targetIds.map((id) => fetchMessage<DiscordMessage>(id)),
        )
    ).filter((m) => m !== null);
    let message = targets.find((m) => m.id === stored.messageId) ?? targets[0];
    if (!message) return null;
    if (!message.webhookId && !message.author.bot) {
        const member = await fetchMember(interaction, stored.authorId);
        if (member && !message.member) {
            message = Object.create(message, {
                member: { value: member },
            }) as DiscordMessage;
        }
    }
    return { ...base, kind: 'message', message, targets };
}
