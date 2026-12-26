import { describe, expect, it } from 'vitest';
import { createTextGuard } from '../src/guard.js';
import { checkInteraction, inlineCode } from '../src/helpers.js';
import { cleanDiscordText } from '../src/text.js';

const guard = createTextGuard({ blockedWords: ['badword'] });

describe('text guard', () => {
    it('catches custom emoji and masked link splitting', () => {
        expect(guard.check('bad<:xx:123456789012345678>word').actionable).toBe(
            true,
        );
        expect(guard.check('[b](https://a.co)adword').actionable).toBe(true);
        expect(guard.check('hello there').actionable).toBe(false);
    });

    it('maps cleaned offsets back to the original', () => {
        const cleaned = cleanDiscordText('[ab](https://a.co)cd');
        expect(cleaned.text).toBe('abcd');
        expect(cleaned.toOriginal({ start: 0, end: 4 })).toEqual({
            start: 1,
            end: 20,
        });
    });

    it('censors with escaped asterisks', () => {
        expect(guard.censor('a badword b')).toBe(`a ${'\\*'.repeat(7)} b`);
        expect(guard.censor('a badword b', '[x]')).toBe('a [x] b');
    });

    it('splits oversized lists instead of crashing', () => {
        const words = Array.from({ length: 1500 }, (_, i) => `term${i}x`);
        const big = createTextGuard({ blockedWords: words });
        expect(big.check('term0x').actionable).toBe(true);
        expect(big.check('term1499x').actionable).toBe(true);
    });

    it('warns about an invalid entry and keeps the rest', () => {
        const warnings: string[] = [];
        const partial = createTextGuard(
            { blockedWords: ['', 'badword'] },
            (w) => warnings.push(w),
        );
        expect(warnings).toHaveLength(1);
        expect(partial.check('badword').actionable).toBe(true);
    });

    it('applies the incomplete policy to unscannable input', () => {
        const long = 'a'.repeat(20_000);
        expect(guard.check(long).flagged).toBe(true);
        const strict = createTextGuard({ onIncomplete: 'block' });
        expect(strict.check(long).actionable).toBe(true);
    });

    it('checks nested command options', () => {
        const input = (value: string) => ({
            options: { data: [{ options: [{ value }] }] },
        });
        expect(checkInteraction(guard, input('badword'))).toBe(false);
        expect(checkInteraction(guard, input('fine'))).toBe(true);
    });

    it('keeps inline code intact', () => {
        expect(inlineCode('a`b')).toBe('`aˋb`');
    });
});
