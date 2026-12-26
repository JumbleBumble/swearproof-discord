import type { DiscordEmbed, DiscordMessage, SurfaceOptions } from './types.js';

/** One scannable string and where it came from. */
export interface Surface {
    readonly surface: string;
    readonly content: string;
}

/** Every enabled piece of text on a message. */
export function getMessageSurfaces(
    message: DiscordMessage,
    options: SurfaceOptions = {},
): Surface[] {
    const surfaces: Surface[] = [];
    const add = (content: string | null | undefined, surface: string): void => {
        if (content) surfaces.push({ surface, content });
    };
    const embeds = (list: readonly DiscordEmbed[], prefix = ''): void => {
        for (const embed of list) {
            add(embed.title, `${prefix}embed title`);
            add(embed.description, `${prefix}embed description`);
            add(embed.author?.name, `${prefix}embed author`);
            add(embed.footer?.text, `${prefix}embed footer`);
            for (const field of embed.fields ?? []) {
                add(field.name, `${prefix}embed field name`);
                add(field.value, `${prefix}embed field value`);
            }
        }
    };

    add(message.content, 'message content');
    for (const attachment of message.attachments.values()) {
        if (options.attachmentNames)
            add(attachment.name, 'attachment filename');
        if (options.attachmentDescriptions)
            add(attachment.description, 'attachment description');
    }
    if (options.polls && message.poll) {
        add(message.poll.question.text, 'poll question');
        for (const answer of message.poll.answers.values())
            add(answer.text, 'poll answer');
    }
    if (options.customEmojiNames) {
        for (const match of message.content.matchAll(/<a?:(\w+):\d+>/g))
            add(match[1], 'custom emoji name');
    }
    if (options.stickerNames) {
        for (const sticker of message.stickers.values())
            add(sticker.name, 'sticker name');
    }
    if (options.embeds) embeds(message.embeds);
    if (options.forwardedMessages) {
        for (const snapshot of message.messageSnapshots?.values() ?? []) {
            add(snapshot.content, 'forwarded message');
            if (options.embeds) embeds(snapshot.embeds ?? [], 'forwarded ');
        }
    }
    return surfaces;
}
