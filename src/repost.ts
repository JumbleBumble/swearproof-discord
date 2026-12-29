import type { TextGuard } from './guard.js';
import type { DiscordWebhook, MessageVerdict, WebhookHost } from './types.js';

const WEBHOOK_NAME = 'swearproof';

/** What will be posted through the webhook. */
export interface RepostMessage {
    readonly content: string;
    readonly username: string;
    readonly avatarURL?: string;
}
/** Details passed to `formatRepost`. */
export interface RepostContext {
    readonly verdict: MessageVerdict;
    /** True when attachments or stickers are being left out. */
    readonly droppedFiles: boolean;
}
/** Change the repost, or return null to skip it. */
export type RepostFormatter = (
    repost: RepostMessage,
    context: RepostContext,
) => RepostMessage | null | Promise<RepostMessage | null>;

export type RepostPlan = { readonly skip: string } | RepostMessage;

const MAX_USERNAME = 80;
const SUPPRESS_EMBEDS = 1 << 2;

/** Decide whether the text of a removed message can be safely reposted. */
export async function planRepost(
    verdict: MessageVerdict,
    guard: TextGuard,
    format?: RepostFormatter,
): Promise<RepostPlan> {
    const { message } = verdict;
    if (message.author.bot || message.webhookId)
        return { skip: 'bot or webhook message' };
    if (
        verdict.targets.length !== 1 ||
        verdict.findings.some((f) => f.surface.startsWith('split messages'))
    ) {
        return { skip: 'split messages' };
    }
    if (verdict.incomplete) return { skip: 'scan incomplete' };
    const blocked = verdict.findings.filter(
        (f) => f.disposition === 'actionable',
    );
    if (!blocked.length) return { skip: 'nothing to mask' };
    if (!message.content.trim()) return { skip: 'no text to repost' };

    const passes = (text: string): boolean => {
        const { actionable, incomplete } = guard.check(text);
        return !actionable && !incomplete;
    };
    const safeName = (name: string): boolean =>
        !!name && !/discord|clyde/iu.test(name) && passes(name);
    const name = message.member?.displayName ?? '';
    const avatarURL = message.member?.displayAvatarURL?.();
    const draft: RepostMessage = {
        content: guard.censor(message.content),
        username: `${safeName(name) ? name.slice(0, 68) : 'Member'} (filtered)`,
        ...(avatarURL && { avatarURL }),
    };
    const droppedFiles =
        [...message.attachments.values()].length > 0 ||
        [...message.stickers.values()].length > 0;
    const final = format
        ? await format(draft, { verdict, droppedFiles })
        : draft;
    if (!final) return { skip: 'declined by formatRepost' };

    if (!final.content || final.content.length > 2_000)
        return { skip: 'empty or too long' };
    if (!passes(final.content)) {
        const { actionable } = guard.check(final.content);
        return { skip: actionable ? 'could not be masked' : 'scan incomplete' };
    }
    if (final.username.length > MAX_USERNAME || !safeName(final.username))
        return { skip: 'username not allowed' };
    return final;
}

export class Reposter {
    private readonly webhooks = new WeakMap<WebhookHost, DiscordWebhook>();

    async send(verdict: MessageVerdict, plan: RepostMessage): Promise<void> {
        const { message } = verdict;
        const { channel } = message;
        const thread = channel.isThread?.() ?? false;
        const host: WebhookHost | null | undefined = thread
            ? channel.parent
            : channel;
        if (!host?.fetchWebhooks || !host.createWebhook) {
            throw new Error('channel does not support webhooks');
        }
        let webhook = this.webhooks.get(host);
        if (!webhook) {
            const me = message.client.user?.id;
            webhook =
                [...(await host.fetchWebhooks()).values()].find(
                    (w) =>
                        w.token &&
                        w.owner?.id === me &&
                        w.name === WEBHOOK_NAME,
                ) ?? (await host.createWebhook({ name: WEBHOOK_NAME }));
            this.webhooks.set(host, webhook);
        }
        try {
            await webhook.send({
                content: plan.content,
                username: plan.username,
                ...(plan.avatarURL && { avatarURL: plan.avatarURL }),
                flags: SUPPRESS_EMBEDS,
                ...(thread && { threadId: channel.id }),
                allowedMentions: { parse: [] },
            });
        } catch (error) {
            this.webhooks.delete(host);
            throw error;
        }
    }
}
