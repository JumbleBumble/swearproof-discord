import { describe, expect, it } from 'vitest';
import { createTextGuard } from '../src/guard.js';
import { checkInteraction } from '../src/helpers.js';
import { buildLogCard } from '../src/log.js';
import { createModerator } from '../src/moderator.js';
import { planRepost } from '../src/repost.js';
import type { MessageVerdict, Policy } from '../src/types.js';
import { message } from './fakes.js';

const words: Policy = { blockedWords: ['ass', 'shit', 'cat'] };
const enforce: Policy = { ...words, numericMatches: 'enforce' };
const noEvasion: Policy = { ...words, evasion: { enabled: false } };
const greek = 's\u0397it';
const cyrillic = '\u0441\u0430\u0442';
const emoji = '<:hello:123456789012345678>';

const input = (value: string) => ({ options: { data: [{ value }] } });

describe('numeric matches', () => {
    it.each([
        [undefined, false, true],
        ['review', false, true],
        ['enforce', true, false],
        ['ignore', false, false],
    ] as const)('applies %s', (numericMatches, actionable, flagged) => {
        const guard = createTextGuard({
            ...words,
            ...(numericMatches && { numericMatches }),
        });
        expect(guard.check('455')).toMatchObject({ actionable, flagged });
    });

    it('follows the policy in censor and interaction checks', () => {
        const review = createTextGuard(words);
        const strict = createTextGuard(enforce);
        expect(review.censor('455', '#')).toBe('455');
        expect(strict.censor('455', '#')).toBe('#');
        expect(checkInteraction(review, input('455'))).toBe(true);
        expect(checkInteraction(strict, input('455'))).toBe(false);
    });

    it.each([
        [words, '455'],
        [enforce, 'Member'],
    ])('follows the policy in repost names', async (policy, name) => {
        const sent = message('1', 'shit', {
            member: { displayName: '455' },
        });
        const guard = createTextGuard(policy);
        const plan = await planRepost(
            {
                ...guard.check('shit'),
                kind: 'message',
                guildId: 'g1',
                policy,
                message: sent.value,
                targets: [sent.value],
            } as MessageVerdict,
            guard,
        );
        expect(plan).toMatchObject({ username: `${name} (filtered)` });
    });

    it.each([
        [words, false],
        [enforce, true],
    ])('handles a number split across messages', async (policy, actionable) => {
        const moderator = createModerator({
            policy: { ...policy, splitMessages: { enabled: true } },
        });
        await moderator.inspectMessage(message('1', '4').value);
        const verdict = await moderator.inspectMessage(
            message('2', '55').value,
        );
        expect(verdict?.actionable).toBe(actionable);
    });
});

describe('evasion scoring', () => {
    it('makes a mixed-script word actionable', () => {
        const [finding] = createTextGuard(words).check(greek).findings;
        expect(finding?.disposition).toBe('actionable');
        expect(finding?.evasion?.signals.map((s) => s.id)).toContain(
            'mixedScript',
        );
    });

    it.each(['bea\u03b7er', '\u0441h\u0456\u03b7\u03ba\u0455'])(
        'keeps the actionable result when a weaker one matches %s',
        (text) => {
            const guard = createTextGuard({
                blockedWords: ['beaner', 'chinks'],
            });
            expect(guard.check(text).actionable).toBe(true);
        },
    );

    it('can be disabled', () => {
        expect(createTextGuard(noEvasion).check(greek)).toMatchObject({
            actionable: false,
            flagged: true,
        });
    });

    it('lists signals on the log card', async () => {
        const moderator = createModerator({ policy: words });
        const verdict = await moderator.inspectMessage(
            message('1', greek).value,
        );
        const where = buildLogCard(verdict!, []).embeds[0]?.fields.find(
            (f) => f.name === 'Where',
        );
        expect(where?.value).toContain('evasion: mixedScript');
    });
});

describe('detector options', () => {
    it.each([
        { numericMatches: 'nope' },
        { evasion: { threshold: 0 } },
    ] as unknown as Policy[])('rejects %j', (invalid) => {
        expect(() => createTextGuard({ ...words, ...invalid })).toThrow();
    });

    it('reaches every detector of a large list', () => {
        const filler = Array.from({ length: 1_024 }, (_, i) => `filler${i}`);
        const blockedWords = [...filler, 'ass', 'shit'];
        const guard = createTextGuard({
            blockedWords,
            numericMatches: 'enforce',
            evasion: { enabled: false },
        });
        expect(guard.check('455').actionable).toBe(true);
        expect(guard.check(greek).actionable).toBe(false);
    });

    it.each([
        [{ strict: true }, '\u0455\u04bb\u0456t', 'shit'],
        [{ threshold: 100 }, greek, 'shit'],
        [{ numericMatches: 'enforce' }, '455', 'ass'],
    ] as const)('passes rule setting %j through', (setting, text, term) => {
        const guard = (extra: object) =>
            createTextGuard({
                evasion: { enabled: !('strict' in setting) },
                rules: [{ id: 'r', term, mode: 'keyword', ...extra }],
            });
        expect(guard(setting).check(text).actionable).not.toBe(
            guard({}).check(text).actionable,
        );
    });
});

describe('scores from raw and visible text', () => {
    const guard = createTextGuard(words);
    it.each([
        `${cyrillic} ${emoji}`,
        `\u043f\u0440\u0438\u0432\u0435\u0442 ${cyrillic} ${emoji}`,
        `${cyrillic} [\u0434\u0430](https://a.co)`,
    ])('lists the visible result once for %s', (text) => {
        const verdict = guard.check(text);
        expect(verdict.findings).toHaveLength(1);
        expect(verdict.actionable).toBe(false);
    });

    it('still blocks a lookalike spelled with letter emoji', () => {
        const verdict = guard.check('\u{1F1F8}\u0397\u{1F1EE}\u{1F1F9}');
        expect(verdict.findings).toHaveLength(1);
        expect(verdict.actionable).toBe(true);
    });
});
