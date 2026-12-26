// Compile-time only: real discord.js objects must satisfy the structural types.
import type {
    AnyThreadChannel,
    ButtonInteraction,
    GuildMember,
    Message,
    MessageReaction,
} from 'discord.js';
import type { ReviewInteraction } from '../src/review.js';
import type {
    DiscordMember,
    DiscordMessage,
    DiscordReaction,
    DiscordThread,
} from '../src/types.js';

export const compat = (
    message: Message,
    member: GuildMember,
    thread: AnyThreadChannel,
    reaction: MessageReaction,
    button: ButtonInteraction,
): [
    DiscordMessage,
    DiscordMember,
    DiscordThread,
    DiscordReaction,
    ReviewInteraction,
] => [message, member, thread, reaction, button];
