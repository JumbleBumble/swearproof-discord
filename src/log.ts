import { inlineCode } from './helpers.js';
import type { ActionResult, Verdict } from './types.js';

export type ReviewAction = 'remove' | 'ignore' | 'allow';
export const REVIEW_PREFIX = 'spd:review:';

export function escapeMarkdown(value: string): string {
    return value
        .replace(/([\\`*_{}[\]()#+\-.!|>~<])/gu, '\\$1')
        .replace(/@|:\/\//gu, '$&\u200B');
}

function clip(value: string, max: number): string {
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const jump = (guild: string, channel: string, message: string) =>
    `https://discord.com/channels/${guild}/${channel}/${message}`;

function subject(verdict: Verdict) {
    if (verdict.kind === 'message') {
        const { message } = verdict;
        return {
            user: message.author.id,
            text: message.content,
            avatar: message.member?.displayAvatarURL?.(),
            url: jump(verdict.guildId, message.channel.id, message.id),
        };
    }
    if (verdict.kind === 'member') {
        return {
            user: verdict.member.id,
            text: verdict.name,
            avatar: verdict.member.displayAvatarURL?.(),
        };
    }
    if (verdict.kind === 'thread') {
        return {
            user: verdict.thread.ownerId,
            text: verdict.thread.name,
            url: `https://discord.com/channels/${verdict.guildId}/${verdict.thread.id}`,
        };
    }
    const { message } = verdict;
    return {
        user: null,
        text: verdict.spelled,
        url: jump(verdict.guildId, message.channel.id, message.id),
    };
}

/** Options for `buildLogCard`. */
export interface CardOptions {
    readonly includeContent?: boolean;
    /** Adds review buttons carrying this ID. */
    readonly reviewId?: string;
    readonly canAllow?: boolean;
}

export type LogCard = ReturnType<typeof buildLogCard>;
/** Details passed to `formatLog`. */
export interface LogContext {
    readonly verdict: Verdict;
    readonly results: readonly ActionResult[];
    /** Review and Jump rows, for reuse in custom cards. */
    readonly buttons: LogCard['components'];
}
/** Return the message to post, or null to post nothing. */
export type LogFormatter = (
    card: LogCard,
    context: LogContext,
) => object | null | Promise<object | null>;

/** A channel message payload describing a verdict. Mentions never ping. */
export function buildLogCard(
    verdict: Verdict,
    results: readonly ActionResult[],
    options: CardOptions = {},
) {
    const { user, text, avatar, url } = subject(verdict);
    const fields: { name: string; value: string }[] = [];
    const add = (name: string, value: string, max = 1_000): void => {
        if (value) fields.push({ name, value: clip(value, max) });
    };
    add('User', user ? `<@${user}> (${user})` : '');
    if (options.includeContent !== false) {
        add('Original content', escapeMarkdown(text));
    }
    add(
        'Detected',
        [...new Set(verdict.findings.map((f) => inlineCode(f.word)))].join(
            ', ',
        ),
        500,
    );
    add(
        'Where',
        verdict.findings
            .map(
                (f) =>
                    `**${f.surface.split(':')[0]}** · ${f.confidence} · ${f.methodIds.join(', ')}` +
                    (f.evasion?.signals.length
                        ? ` · evasion: ${f.evasion.signals.map((s) => s.id).join(', ')}`
                        : '') +
                    (f.context
                        ? ` · context: ${f.context.verdict} (${f.context.cue})`
                        : '') +
                    (f.decodedContent && options.includeContent !== false
                        ? ` · decoded: ${escapeMarkdown(f.decodedContent)}`
                        : ''),
            )
            .join('\n'),
    );
    add(
        'Actions',
        results
            .map(
                (r) =>
                    `${r.type}: ${r.status}` +
                    (r.strikes ? ` (${r.strikes} active)` : '') +
                    (r.until
                        ? ` until <t:${Math.floor(r.until / 1_000)}:f>`
                        : '') +
                    (r.reason ? ` (${clip(r.reason, 100)})` : ''),
            )
            .join('\n'),
        700,
    );
    if (
        verdict.kind === 'message' &&
        (verdict.targets.length > 1 ||
            verdict.targets.some((m) => m.id !== verdict.message.id))
    ) {
        add(
            'Contributing messages',
            verdict.targets
                .map(
                    (m) =>
                        `[Jump](${jump(verdict.guildId, m.channel.id, m.id)})` +
                        (options.includeContent !== false
                            ? ` ${inlineCode(m.content)}`
                            : ''),
                )
                .join('\n'),
        );
    }

    const button = (action: ReviewAction, label: string, style: number) => ({
        type: 2,
        style,
        label,
        custom_id: `${REVIEW_PREFIX}${action}:${options.reviewId}`,
    });
    const buttons = [
        ...(options.reviewId
            ? [
                  button('remove', 'Remove', 4),
                  button('ignore', 'Ignore', 2),
                  ...(options.canAllow
                      ? [button('allow', 'Allow this word', 3)]
                      : []),
              ]
            : []),
        ...(url ? [{ type: 2, style: 5, label: 'Jump', url }] : []),
    ];
    const title = verdict.actionable ? 'Blocked content' : 'Needs review';
    return {
        embeds: [
            {
                title: `${title} (${verdict.kind})${verdict.incomplete ? ' · scan incomplete' : ''}`,
                color: verdict.actionable ? 0xed4245 : 0xfee75c,
                fields,
                ...(avatar && { thumbnail: { url: avatar } }),
                timestamp: new Date().toISOString(),
            },
        ],
        components: buttons.length ? [{ type: 1, components: buttons }] : [],
        allowedMentions: { parse: [] },
    };
}
