import type { SourceSpan } from 'swearproof';

/** Cleaned text with offsets back to the original. */
export interface CleanedText {
    readonly text: string;
    /** Convert a span in `text` back to the original string. */
    toOriginal(span: SourceSpan): SourceSpan;
}

const DISCORD_SYNTAX =
    /<a?:\w{2,32}:\d{17,20}>|(?<=<@)!(?=\d{17,20}>)|\\(?=\*)|\[([^\]\n]{1,256})\]\(<?https?:\/\/[^\s)]{1,2000}>?\)|(?<=[\u{1F1E6}-\u{1F1FF}])[\u200B-\u200D\u2060\uFEFF]+(?=[\u{1F1E6}-\u{1F1FF}])|([\u{1F1E6}-\u{1F1FF}])/gu;

const REGIONAL_A = 0x1f1e6;

/** Read custom emoji, masked links, letter emoji and `\*` as users see them. */
export function cleanDiscordText(original: string): CleanedText {
    let text = '';
    const starts: number[] = [];
    const ends: number[] = [];
    let cursor = 0;
    const keep = (from: number, to: number): void => {
        for (let i = from; i < to; i++) {
            starts.push(i);
            ends.push(i + 1);
        }
        text += original.slice(from, to);
    };
    for (const match of original.matchAll(DISCORD_SYNTAX)) {
        keep(cursor, match.index);
        cursor = match.index + match[0].length;
        if (match[1] !== undefined) {
            keep(match.index + 1, match.index + 1 + match[1].length);
        } else if (match[2] !== undefined) {
            text += String.fromCharCode(
                0x61 + match[2].codePointAt(0)! - REGIONAL_A,
            );
            starts.push(match.index);
            ends.push(cursor);
        }
    }
    keep(cursor, original.length);
    return {
        text,
        toOriginal: ({ start, end }) => {
            const from = starts[start] ?? original.length;
            return {
                start: from,
                end: end > start ? (ends[end - 1] ?? original.length) : from,
            };
        },
    };
}
