import type { DiscordReaction } from './types.js';

const LOOKALIKES: Record<string, string> = {
    '🅰': 'a',
    '🅱': 'b',
    'Ⓜ': 'm',
    '🅾': 'o',
    '⭕': 'o',
    '🅿': 'p',
    '❌': 'x',
    ℹ: 'i',
};

/** The letter or digit a Unicode reaction emoji stands for, if any. */
export function emojiLetter(name: string | null): string | undefined {
    if (!name) return undefined;
    const bare = name.replaceAll('\uFE0F', '');
    const code = bare.codePointAt(0) ?? 0;
    if (code >= 0x1f1e6 && code <= 0x1f1ff && bare.length === 2) {
        return String.fromCharCode(0x61 + code - 0x1f1e6);
    }
    if (/^\d\u20E3$/u.test(bare)) return bare[0];
    return LOOKALIKES[bare];
}

/** Letter reactions in the order Discord lists them. */
export function letterReactions(reactions: Iterable<DiscordReaction>) {
    const found: { letter: string; reaction: DiscordReaction }[] = [];
    for (const reaction of reactions) {
        if (reaction.emoji.id) continue;
        const letter = emojiLetter(reaction.emoji.name);
        if (letter) found.push({ letter, reaction });
    }
    return found;
}
