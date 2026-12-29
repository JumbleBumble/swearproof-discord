import type { Policy } from './types.js';

const SIMPLE = /^\*?[\p{L}\p{M}\p{N}]+(?: [\p{L}\p{M}\p{N}]+)*\*?$/u;
const DEFAULT_RULE_NAME = 'swearproof filter';

export interface SyncOptions {
    /** The rule this function creates and keeps updated. */
    readonly ruleName?: string;
    /** Defaults to the policy's dryRun. */
    readonly dryRun?: boolean;
}

export interface SyncResult {
    readonly status:
        'created' | 'updated' | 'disabled' | 'planned' | 'nothing-to-sync';
    readonly keywords: readonly string[];
    /** Terms Discord's filter cannot express. swearproof still covers them. */
    readonly skipped: readonly string[];
}

interface Rule {
    readonly name: string;
    readonly creatorId: string;
    edit(options: any): Promise<unknown>;
}
interface SyncGuild {
    readonly client: { readonly user: { readonly id: string } | null };
    readonly autoModerationRules: {
        fetch(): Promise<{ values(): Iterable<Rule> }>;
        create(options: any): Promise<unknown>;
    };
}

/** The extra forms that swearproof's `inflections` option matches. */
function inflectionsOf(word: string): string[] {
    if (!/[a-z]$/iu.test(word)) return [];
    const forms = [`${word}s`, /e$/iu.test(word) ? `${word}d` : `${word}ed`];
    if (/(?:[sxzo]|ch|sh)$/iu.test(word)) forms.push(`${word}es`);
    return forms;
}

/** Copy plain blocked words into a native AutoMod rule. Needs Manage Server. */
export async function syncNativeAutoMod(
    discordGuild: object,
    policy: Policy,
    options: SyncOptions = {},
): Promise<SyncResult> {
    const guild = discordGuild as SyncGuild;
    const blocked = policy.blockedWords ?? [];
    const words = [
        ...new Set([
            ...blocked,
            ...(policy.inflections ? blocked.flatMap(inflectionsOf) : []),
        ]),
    ];
    const fits = (w: string) => w.length <= 60 && SIMPLE.test(w);
    const keywords = words.filter(fits).slice(0, 1_000);
    const synced = new Set(keywords);
    const skipped = words.filter((w) => !synced.has(w));

    const name = options.ruleName ?? DEFAULT_RULE_NAME;
    const dryRun = options.dryRun ?? policy.dryRun;
    const findRule = async () => {
        const me = guild.client.user?.id;
        return [...(await guild.autoModerationRules.fetch()).values()].find(
            (r) => r.name === name && r.creatorId === me,
        );
    };
    if (!keywords.length) {
        const stale = await findRule();
        if (!stale) return { status: 'nothing-to-sync', keywords, skipped };
        if (dryRun) return { status: 'planned', keywords, skipped };
        await stale.edit({ enabled: false });
        return { status: 'disabled', keywords, skipped };
    }

    const allowList = [...(policy.allowedWords ?? [])];
    const roles = [...(policy.exempt?.roleIds ?? [])];
    const channels = [
        ...(policy.exempt?.channelIds ?? []),
        ...(policy.exempt?.categoryIds ?? []),
    ];
    if (allowList.length > 100 || allowList.some((w) => w.length > 60)) {
        throw new RangeError(
            'allowedWords is too large for Discord AutoMod (100 of 60 characters)',
        );
    }
    if (roles.length > 20 || channels.length > 50) {
        throw new RangeError(
            'Discord AutoMod allows 20 exempt roles and 50 exempt channels',
        );
    }
    if (dryRun) {
        return { status: 'planned', keywords, skipped };
    }

    const rule = {
        name,
        eventType: 1,
        triggerMetadata: { keywordFilter: keywords, allowList },
        actions: [{ type: 1 }],
        exemptRoles: roles,
        exemptChannels: channels,
        enabled: true,
    };
    const existing = await findRule();
    if (existing) {
        await existing.edit(rule);
        return { status: 'updated', keywords, skipped };
    }
    await guild.autoModerationRules.create({ ...rule, triggerType: 1 });
    return { status: 'created', keywords, skipped };
}
