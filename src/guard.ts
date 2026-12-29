import { Swearproof, SWEARPROOF_LIMITS } from 'swearproof';
import type {
    SourceSpan,
    SwearproofMatch,
    SwearproofOptions,
    TextFragment,
} from 'swearproof';

import { cleanDiscordText, type CleanedText } from './text.js';
import type {
    Finding,
    GuardOptions,
    IncompletePolicy,
    Mask,
    TextVerdict,
} from './types.js';

export type WarningHandler = (message: string) => void;

/** Text checks without any Discord actions. */
export interface TextGuard {
    /** Scan one string. */
    check(text: string, surface?: string): TextVerdict;
    /** Mask actionable matches. Defaults to escaped asterisks. */
    censor(text: string, mask?: Mask): string;
    /** Actionable findings that need two or more fragments. */
    checkFragments(fragments: readonly TextFragment[]): {
        readonly incomplete: boolean;
        readonly matches: readonly SwearproofMatch[];
    };
}

type ListKey = 'blockedWords' | 'rawBlockedPatterns';

/** Drop invalid entries (with a warning) and split the rest into legal lists. */
function chunk(
    list: readonly string[] | undefined,
    key: ListKey | 'allowedWords',
    warn: WarningHandler,
): string[][] {
    const chunks: string[][] = [];
    let current: string[] = [];
    let size = 0;
    (list ?? []).forEach((entry, index) => {
        const [issue] = Swearproof.validateOptions({ [key]: [entry] });
        if (issue) {
            warn(`${key}[${index}] skipped: ${issue.message}`);
            return;
        }
        if (
            current.length === SWEARPROOF_LIMITS.entriesPerList ||
            size + entry.length > SWEARPROOF_LIMITS.listCodeUnits
        ) {
            chunks.push(current);
            current = [];
            size = 0;
        }
        current.push(entry);
        size += entry.length;
    });
    if (current.length) chunks.push(current);
    return chunks;
}

function buildDetectors(
    options: GuardOptions,
    warn: WarningHandler,
): Swearproof[] {
    const {
        blockedWords,
        rawBlockedPatterns,
        allowedWords,
        rules,
        budget,
        detection,
        privacy,
        steganography,
        cache,
        numericMatches,
        evasion,
        masking,
        inflections,
    } = options;
    const words = chunk(blockedWords, 'blockedWords', warn);
    const raw = chunk(rawBlockedPatterns, 'rawBlockedPatterns', warn);
    const allowed = chunk(allowedWords, 'allowedWords', warn);
    if (allowed.length > 1) {
        throw new RangeError('allowedWords exceeds swearproof list limits');
    }
    const shared: SwearproofOptions = {
        allowedWords: allowed[0] ?? [],
        ...(budget && { budget }),
        ...(detection && { detection }),
        ...(privacy && { privacy }),
        ...(steganography && { steganography }),
        ...(cache && { cache }),
        ...(numericMatches !== undefined && { numericMatches }),
        ...(evasion !== undefined && { evasion }),
        ...(masking !== undefined && { masking }),
        ...(inflections !== undefined && { inflections }),
    };
    const count = Math.max(1, words.length, raw.length);
    return Array.from(
        { length: count },
        (_, i) =>
            new Swearproof({
                ...shared,
                blockedWords: words[i] ?? [],
                rawBlockedPatterns: raw[i] ?? [],
                ...(i === 0 && rules && { rules }),
            }),
    );
}

/** The whole whitespace-delimited words that the spans fall in. */
function tokensAt(text: string, spans: readonly SourceSpan[]): string[] {
    const tokens = [...text.matchAll(/\S+/gu)];
    return tokens
        .filter((t) =>
            spans.some(
                (s) => s.start < t.index + t[0].length && s.end > t.index,
            ),
        )
        .map((t) =>
            t[0]
                .replace(/\\(?=\*)/gu, '')
                .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''),
        )
        .filter(Boolean);
}

/** Drop context findings that no longer apply to the text as users see it. */
function dropDismissed(
    findings: Map<string, Finding>,
    seen: ReadonlyMap<string, Finding>,
    cleaned: CleanedText,
): void {
    const shown = new Set(
        Array.from(
            { length: cleaned.text.length },
            (_, i) => cleaned.toOriginal({ start: i, end: i + 1 }).start,
        ),
    );
    for (const [key, finding] of findings) {
        if (
            finding.context &&
            !seen.has(key) &&
            finding.sourceSpans.every((s) => shown.has(s.start))
        ) {
            findings.delete(key);
        }
    }
}

/** Apply the `onIncomplete` policy to the outcome of one or more scans. */
export function toVerdict(
    findings: readonly Finding[],
    incomplete: boolean,
    onIncomplete: IncompletePolicy = 'review',
): TextVerdict {
    const actionable =
        findings.some((f) => f.disposition === 'actionable') ||
        (incomplete && onIncomplete === 'block');
    const flagged =
        !actionable &&
        (findings.length > 0 || (incomplete && onIncomplete === 'review'));
    return { actionable, flagged, incomplete, findings };
}

/** Compile a guard. Large block lists are split automatically. */
export function createTextGuard(
    options: GuardOptions,
    warn: WarningHandler = () => {},
): TextGuard {
    const detectors = buildDetectors(options, warn);
    const onIncomplete = options.onIncomplete ?? 'review';

    const check = (original: string, surface = 'text'): TextVerdict => {
        const findings = new Map<string, Finding>();
        let incomplete = false;
        const scan = (text: string, map: (span: SourceSpan) => SourceSpan) => {
            let complete = true;
            const found = new Map<string, Finding>();
            for (const detector of detectors) {
                let detailed;
                try {
                    detailed = detector.analyzeDetailed(text);
                } catch (error) {
                    if (!(error instanceof RangeError)) throw error;
                    complete = false;
                    continue;
                }
                if (!detailed.complete) complete = false;
                for (const match of detailed.result?.matches ?? []) {
                    const sourceSpans = match.sourceSpans.map(map);
                    const key = [
                        match.word,
                        match.ruleId,
                        ...sourceSpans.map((s) => `${s.start}-${s.end}`),
                    ].join('\0');
                    if (found.get(key)?.disposition === 'actionable') continue;
                    found.set(key, {
                        surface,
                        matched: tokensAt(original, sourceSpans),
                        word: match.word,
                        ...(match.ruleId && { ruleId: match.ruleId }),
                        ...(match.category && { category: match.category }),
                        confidence: match.confidence,
                        disposition: match.disposition,
                        methodIds: match.methodIds,
                        sourceSpans,
                        ...(match.evasion && { evasion: match.evasion }),
                        ...(match.context && { context: match.context }),
                        ...(match.decodedContent !== undefined && {
                            decodedContent: match.decodedContent,
                        }),
                    });
                }
            }
            for (const [key, finding] of found) findings.set(key, finding);
            incomplete ||= !complete;
            return { found, complete };
        };

        scan(original, (span) => span);
        const cleaned = cleanDiscordText(original);
        if (cleaned.text !== original) {
            const { found, complete } = scan(cleaned.text, cleaned.toOriginal);
            if (complete) dropDismissed(findings, found, cleaned);
        }

        return toVerdict([...findings.values()], incomplete, onIncomplete);
    };

    return {
        check,
        censor(text, override) {
            const custom = override ?? options.mask;
            const graphemes = new Intl.Segmenter();
            const hide = (blocked: string): string =>
                typeof custom === 'function'
                    ? custom(blocked)
                    : (custom ??
                      '\\*'.repeat([...graphemes.segment(blocked)].length));
            const verdict = check(text);
            if (verdict.incomplete && onIncomplete === 'block') {
                return hide(text);
            }
            const spans = verdict.findings
                .filter((f) => f.disposition === 'actionable')
                .flatMap((f) => f.sourceSpans)
                .sort((a, b) => a.start - b.start);
            const merged: { start: number; end: number }[] = [];
            for (const { start, end } of spans) {
                const last = merged.at(-1);
                if (last && start <= last.end)
                    last.end = Math.max(last.end, end);
                else merged.push({ start, end });
            }
            let out = text;
            for (const { start, end } of merged.reverse()) {
                out =
                    out.slice(0, start) +
                    hide(text.slice(start, end)) +
                    out.slice(end);
            }
            return out;
        },
        checkFragments(fragments) {
            const matches: SwearproofMatch[] = [];
            let incomplete = false;
            for (const detector of detectors) {
                const detailed = detector.analyzeFragmentsDetailed(fragments);
                if (!detailed.complete) incomplete = true;
                matches.push(
                    ...(detailed.result?.matches ?? []).filter(
                        (m) =>
                            m.disposition === 'actionable' &&
                            ((m.fragmentIds?.length ?? 0) > 1 ||
                                m.context?.verdict === 'directed'),
                    ),
                );
            }
            return { incomplete, matches };
        },
    };
}
