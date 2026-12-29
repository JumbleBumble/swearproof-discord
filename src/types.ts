import type {
    ConfidenceLevel,
    ContextAssessment,
    DetectionDisposition,
    DetectionMethodId,
    EvasionAssessment,
    SourceSpan,
    SwearproofOptions,
} from 'swearproof';

export interface Named {
    readonly name?: string | null;
}
export interface Values<T> {
    values(): Iterable<T>;
}
export interface RoleRank {
    comparePositionTo(role: any): number;
}
export interface RoleHolder {
    readonly roles: {
        readonly cache: { has(id: string): boolean };
        readonly highest?: RoleRank;
    };
}
export interface DiscordEmbed {
    readonly title?: string | null;
    readonly description?: string | null;
    readonly author?: { readonly name?: string } | null;
    readonly footer?: { readonly text?: string } | null;
    readonly fields?: readonly { name: string; value: string }[];
}
export interface DiscordWebhook {
    readonly name: string;
    readonly token?: string | null;
    readonly owner?: { readonly id: string } | null;
    send(payload: any): Promise<unknown>;
}
export interface WebhookHost {
    fetchWebhooks?(): Promise<Values<DiscordWebhook>>;
    createWebhook?(options: { name: string }): Promise<DiscordWebhook>;
}
export interface PermissionHolder {
    has(permission: bigint): boolean;
}
export interface DiscordClientRef {
    readonly user: { readonly id: string } | null;
    readonly channels?: {
        fetch(id: string): Promise<unknown>;
    };
}
export interface DiscordChannel extends WebhookHost {
    readonly id: string;
    readonly parentId?: string | null;
    readonly parent?:
        ({ readonly parentId?: string | null } & WebhookHost) | null;
    isDMBased(): boolean;
    isThread?(): boolean;
    send?(payload: any): Promise<unknown>;
    permissionsFor?(member: any): PermissionHolder | null;
}
export interface DiscordMember extends RoleHolder {
    readonly id: string;
    readonly displayName: string;
    readonly nickname: string | null;
    readonly manageable: boolean;
    readonly moderatable: boolean;
    readonly communicationDisabledUntilTimestamp: number | null;
    readonly guild: { readonly id: string; readonly ownerId: string };
    readonly user: {
        readonly bot: boolean;
        readonly username: string;
        readonly globalName: string | null;
    };
    readonly client?: DiscordClientRef;
    displayAvatarURL?(): string;
    send?(payload: any): Promise<unknown>;
    setNickname(nick: string | null, reason?: string): Promise<unknown>;
    timeout(ms: number | null, reason?: string): Promise<unknown>;
}
export interface DiscordMessage {
    readonly id: string;
    readonly content: string;
    readonly system: boolean;
    readonly createdTimestamp: number;
    readonly guildId: string | null;
    readonly webhookId: string | null;
    readonly deletable: boolean;
    readonly author: {
        readonly id: string;
        readonly bot: boolean;
        send?(payload: any): Promise<unknown>;
    };
    readonly client: DiscordClientRef;
    readonly member: DiscordMember | null;
    readonly channel: DiscordChannel;
    readonly attachments: Values<{
        readonly name: string;
        readonly description: string | null;
    }>;
    readonly embeds: readonly DiscordEmbed[];
    readonly stickers: Values<Named>;
    readonly poll: {
        readonly question: { readonly text?: string | null };
        readonly answers: Values<{ readonly text: string | null }>;
    } | null;
    readonly messageSnapshots?: Values<{
        readonly content?: string | null;
        readonly embeds?: readonly DiscordEmbed[];
    }>;
    delete(): Promise<unknown>;
}
export interface DiscordReaction {
    readonly partial?: boolean;
    fetch?(): Promise<unknown>;
    readonly emoji: {
        readonly id: string | null;
        readonly name: string | null;
    };
    readonly message: any;
    remove(): Promise<unknown>;
}
export interface ReactedMessage {
    readonly id: string;
    readonly partial?: boolean;
    fetch?(): Promise<unknown>;
    readonly guildId: string | null;
    readonly channel: DiscordChannel;
    readonly client: DiscordClientRef;
    readonly guild?: {
        readonly members: {
            readonly cache: { get(id: string): DiscordMember | undefined };
        };
    } | null;
    readonly reactions: { readonly cache: Values<DiscordReaction> };
}
export interface DiscordThread {
    readonly id: string;
    readonly name: string;
    readonly guildId: string;
    readonly parentId: string | null;
    readonly ownerId: string | null;
    readonly manageable: boolean;
    readonly client?: DiscordClientRef;
    permissionsFor?(member: any): PermissionHolder | null;
    readonly parent: {
        readonly type: number;
        readonly parentId?: string | null;
    } | null;
    setName(name: string, reason?: string): Promise<unknown>;
}

/** Extra message surfaces to scan. */
export interface SurfaceOptions {
    readonly attachmentNames?: boolean;
    readonly attachmentDescriptions?: boolean;
    readonly polls?: boolean;
    readonly customEmojiNames?: boolean;
    readonly stickerNames?: boolean;
    readonly embeds?: boolean;
    readonly forwardedMessages?: boolean;
}

/** What to do when a scan could not be completed. */
export type IncompletePolicy = 'allow' | 'review' | 'block';

/** A fixed replacement, or one built from each blocked stretch of text. */
export type Mask = string | ((blocked: string) => string);

/** Swearproof detector options plus guard settings. */
export interface GuardOptions extends SwearproofOptions {
    /** How censor() and reposts hide blocked text. Default: asterisks. */
    readonly mask?: Mask;
    /** Default 'review': report it, take no action. */
    readonly onIncomplete?: IncompletePolicy;
}

/** Moderation settings for one server. */
export interface Policy extends GuardOptions {
    /** Extra places to scan. Message content is always scanned. All default off. */
    readonly surfaces?: SurfaceOptions;
    readonly splitMessages?: {
        readonly enabled?: boolean;
        /** 2-60, default 10. */
        readonly windowSeconds?: number;
        /** 2-16, default 6. */
        readonly maxMessages?: number;
    };
    readonly exempt?: {
        readonly roleIds?: readonly string[];
        readonly channelIds?: readonly string[];
        readonly categoryIds?: readonly string[];
    };
    /** Words spelled with letter reactions. `anyRun` also matches inside them. */
    readonly reactionSpelling?: boolean | { readonly anyRun?: boolean };
    /** Post a card for actionable and flagged verdicts. */
    readonly log?: {
        readonly channelId: string;
        /** Include the offending text on the card. Default true. */
        readonly includeContent?: boolean;
        /** Buttons on flagged (not actionable) verdicts. Default true. */
        readonly reviewButtons?: boolean;
    };
    readonly scanBots?: boolean;
    readonly scanWebhooks?: boolean;
    /** Report what would happen without doing it. */
    readonly dryRun?: boolean;
    /** Nothing destructive happens unless listed here. */
    readonly actions?: {
        readonly deleteMessages?: boolean;
        /** Up to 28 days. */
        readonly timeoutMs?: number;
        readonly nickname?: {
            /** 'restore' puts the previous nickname back, else acts as 'reset'. */
            readonly action: 'restore' | 'reset' | 'replace';
            readonly replacement?: string;
        };
        /** Replacement name for prohibited thread and forum post titles. */
        readonly renameThreads?: string;
        /** Put a clean previous title back. Falls back to renameThreads. */
        readonly restoreThreadNames?: boolean;
        /** Strikes with escalating results. Use instead of timeoutMs. */
        readonly escalation?: EscalationOptions;
        /** Masked webhook repost. Needs deleteMessages and Manage Webhooks. */
        readonly repostCensored?: boolean;
        /** Remove letter reactions that spell a blocked word. */
        readonly removeReactions?: boolean;
    };
}

export interface EscalationStep {
    /** Applies from this many active strikes until a higher step matches. */
    readonly strikes: number;
    readonly warn?: boolean;
    readonly timeoutMs?: number;
}
/** Strikes with warn and timeout steps. */
export interface EscalationOptions {
    readonly steps: readonly EscalationStep[];
    /** How long a strike counts. Default 7 days. */
    readonly expiresAfterMs?: number;
    /** 'dm' (default) or a message in the channel. */
    readonly warnVia?: 'dm' | 'channel';
    /** '{strikes}' is replaced with the active strike count. */
    readonly warnMessage?: string;
}

/** One match and where it was found. */
export interface Finding {
    readonly surface: string;
    /** The whole words in the source text that the match touched. */
    readonly matched?: readonly string[];
    readonly word: string;
    readonly ruleId?: string;
    readonly category?: string;
    readonly confidence: ConfidenceLevel;
    readonly disposition: DetectionDisposition;
    readonly methodIds: readonly DetectionMethodId[];
    /** UTF-16 offsets into the original surface text. */
    readonly sourceSpans: readonly SourceSpan[];
    readonly decodedContent?: string;
    /** Set when evasion scoring examined this match. */
    readonly evasion?: EvasionAssessment;
    /** Set for rules with a context requirement. */
    readonly context?: ContextAssessment;
}

/** The result of a scan. */
export interface TextVerdict {
    /** Policy says this text should be acted on. */
    readonly actionable: boolean;
    /** Worth a human look, but not actionable. */
    readonly flagged: boolean;
    readonly incomplete: boolean;
    readonly findings: readonly Finding[];
}

interface BaseVerdict extends TextVerdict {
    readonly guildId: string;
    readonly policy: Policy;
}
/** Result for a new or edited message. */
export interface MessageVerdict extends BaseVerdict {
    readonly kind: 'message';
    readonly message: DiscordMessage;
    /** The messages at fault. Can differ from `message` for split findings. */
    readonly targets: readonly DiscordMessage[];
}
/** Result for a display name. */
export interface MemberVerdict extends BaseVerdict {
    readonly kind: 'member';
    readonly member: DiscordMember;
    readonly name: string;
    /** Set when the nickname before this change is known. */
    readonly previous?: PreviousMember;
}
export interface PreviousMember {
    readonly nickname: string | null;
}
/** Result for a thread or forum post title. */
export interface ThreadVerdict extends BaseVerdict {
    readonly kind: 'thread';
    readonly thread: DiscordThread;
    readonly previousName?: string;
}
/** Result for letter reactions. */
export interface ReactionVerdict extends BaseVerdict {
    readonly kind: 'reaction';
    readonly message: ReactedMessage;
    /** The letters in the order the reactions appear. */
    readonly spelled: string;
    /** The reactions that form the blocked word. */
    readonly reactions: readonly DiscordReaction[];
}
export type Verdict =
    MessageVerdict | MemberVerdict | ThreadVerdict | ReactionVerdict;

export type ActionType =
    | 'delete'
    | 'timeout'
    | 'nickname'
    | 'thread-name'
    | 'strike'
    | 'warn'
    | 'repost'
    | 'reaction';
/** The outcome of one attempted action. */
export interface ActionResult {
    readonly type: ActionType;
    readonly targetId: string;
    /** 'planned' is used for dry runs. */
    readonly status: 'done' | 'failed' | 'skipped' | 'planned';
    readonly reason?: string;
    /** Active strikes, on 'strike' results. */
    readonly strikes?: number;
    /** When a completed timeout ends, as epoch milliseconds. */
    readonly until?: number;
}
