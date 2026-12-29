import type { TextGuard } from './guard.js';
import type { ActionResult, TextVerdict } from './types.js';

interface OptionNode {
    readonly value?: unknown;
    readonly options?: readonly OptionNode[];
}
export interface DiscordInput {
    /** Slash command interactions. */
    readonly options?: { readonly data?: readonly OptionNode[] };
    /** Modal submit interactions. */
    readonly fields?: {
        readonly fields: { values(): Iterable<{ readonly value?: unknown }> };
    };
}

/** Every user-typed string on a command or modal interaction. */
export function getInteractionText(interaction: object): string[] {
    const { options, fields } = interaction as DiscordInput;
    const found: string[] = [];
    const walk = (nodes: readonly OptionNode[]): void => {
        for (const node of nodes) {
            if (typeof node.value === 'string') found.push(node.value);
            walk(node.options ?? []);
        }
    };
    walk(options?.data ?? []);
    for (const field of fields?.fields.values() ?? []) {
        if (typeof field.value === 'string') found.push(field.value);
    }
    return found;
}

/**
 * Check input before your bot repeats it. False for actionable text, and for
 * text that could not be fully scanned, whatever `onIncomplete` says.
 */
export function checkInteraction(
    guard: TextGuard,
    interaction: object,
): boolean {
    return getInteractionText(interaction).every((text) => {
        const { actionable, incomplete } = guard.check(text);
        return !actionable && !incomplete;
    });
}

/** Discord has no escaping inside inline code, so swap the backticks. */
export function inlineCode(value: string): string {
    return `\`${value.replaceAll('`', 'ˋ').replaceAll('\n', ' ') || ' '}\``;
}

/** A readable summary for log channels and dry runs. */
export function formatVerdict(
    verdict: TextVerdict,
    results: readonly ActionResult[] = [],
): string {
    const status = verdict.actionable
        ? 'Actionable'
        : verdict.flagged
          ? 'Flagged for review'
          : 'Clean';
    return [
        `${status}${verdict.incomplete ? ' (scan incomplete)' : ''}`,
        ...verdict.findings.map(
            (f) =>
                `- ${inlineCode(f.word)} in ${f.surface.split(':')[0]} (${f.confidence}, ${f.methodIds.join(', ')}${f.context ? `, ${f.context.verdict}` : ''})`,
        ),
        ...results.map(
            (r) =>
                `- ${r.type}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`,
        ),
    ]
        .join('\n')
        .slice(0, 1_900);
}

const UNITS = { s: 1, m: 60, h: 3_600, d: 86_400 } as const;

/** '2m', '7d' or plain seconds to milliseconds. null and 0 are undefined. */
export function parseDuration(
    value: number | string | null | undefined,
): number | undefined {
    if (value === null || value === undefined) return undefined;
    const match = /^(\d+)\s*([smhd])?$/iu.exec(String(value).trim());
    if (!match) throw new RangeError(`Invalid duration: ${value}`);
    const unit = (match[2]?.toLowerCase() ?? 's') as keyof typeof UNITS;
    return Number(match[1]) * UNITS[unit] * 1_000 || undefined;
}
