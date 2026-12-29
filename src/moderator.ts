import { ActionCache } from './action-cache.js';
import { MemoryStrikeStore, type StrikeStore } from './escalation.js';
import { createTextGuard, toVerdict, type TextGuard } from './guard.js';
import { inlineCode } from './helpers.js';
import { buildLogCard, type LogFormatter, type ReviewAction } from './log.js';
import { resolvedCard } from './review-card.js';
import { emojiLetter, letterReactions } from './reactions.js';
import { planRepost, Reposter, type RepostFormatter } from './repost.js';
import {
    canReview,
    outranks,
    parseReviewId,
    reviewPlace,
    ReviewQueue,
    type ReviewInteraction,
} from './review.js';
import { ReviewPersistence } from './review-persistence.js';
import {
    fetchPlace,
    restoreVerdict,
    type ReviewPlace,
} from './review-restore.js';
import {
    eventKey,
    REVIEW_VERSION,
    type ReviewItem,
    type ReviewStore,
    type ReviewStoreErrorContext,
} from './review-store.js';
import { SplitTracker } from './split-tracker.js';
import { cleanDiscordText } from './text.js';
import { getMessageSurfaces } from './surfaces.js';
import type {
    ActionResult,
    DiscordMember,
    DiscordMessage,
    DiscordReaction,
    DiscordThread,
    EscalationOptions,
    Finding,
    MemberVerdict,
    MessageVerdict,
    Policy,
    PreviousMember,
    ReactedMessage,
    ReactionVerdict,
    TextVerdict,
    ThreadVerdict,
    Verdict,
} from './types.js';

/** Settings for a moderator. Give either `policy` or `getPolicy`. */
export interface ModeratorOptions {
    /** One policy for every server. */
    readonly policy?: Policy;
    /** Null skips a server. Detectors are cached per returned object. */
    readonly getPolicy?: (
        guildId: string,
    ) => Policy | null | undefined | Promise<Policy | null | undefined>;
    /** Actionable and flagged verdicts. Repeats are suppressed for a minute. */
    readonly onVerdict?: (
        verdict: Verdict,
        results: readonly ActionResult[],
    ) => void | Promise<void>;
    readonly onWarning?: (message: string) => void;
    /** Where strikes are kept. Defaults to memory. */
    readonly strikeStore?: StrikeStore;
    /** Persist words allowed from a review card. Enables that button. */
    readonly onAllowWord?: (
        guildId: string,
        words: readonly string[],
    ) => void | Promise<void>;
    /** Restyle or replace the log card. Return null to post nothing. */
    readonly formatLog?: LogFormatter;
    /** Change the censored repost. Return null to skip it. */
    readonly formatRepost?: RepostFormatter;
    /** Keep pending reviews across restarts. Defaults to memory only. */
    readonly reviewStore?: ReviewStore;
    /** Review storage failures. Without it they go to `onWarning`. */
    readonly onStoreError?: (
        error: unknown,
        context: ReviewStoreErrorContext,
    ) => void | Promise<void>;
}

type Actions = NonNullable<Policy['actions']>;

/** What a review button needs to know about what it resolves. */
interface Subject {
    readonly kind: Verdict['kind'];
    readonly guildId: string;
    readonly findings: readonly Finding[];
    readonly place: ReviewPlace;
    /** Absent when there is nothing left on Discord to remove. */
    readonly verdict?: Verdict;
}

const liveSubject = (verdict: Verdict): Subject => ({
    kind: verdict.kind,
    guildId: verdict.guildId,
    findings: verdict.findings,
    place: reviewPlace(verdict),
    verdict,
});

const matchedWords = (findings: readonly Finding[]) => [
    ...new Set(findings.flatMap((f) => f.matched ?? [])),
];

const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1_000;
const STRIKE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1_000;
const REPORT_WINDOW_MS = 60_000;
const MODERATE_MEMBERS = 1n << 40n;
const MAX_REACTIONS = 20;
const SPELLING_CACHE = 200;
const WARNING =
    "Your message broke this server's rules. Active strikes: {strikes}.";
const PERMANENT_CODES = new Set<unknown>([10003, 10008, 50001, 50013]);
const EXPIRED = 'This review has expired or was already handled.';
const NOT_PERMITTED = 'You do not have permission to do that.';
const STORE_DOWN =
    'Could not reach review storage. Nothing was changed, so try again.';

function stepFor(escalation: EscalationOptions, count: number) {
    return escalation.steps
        .filter((s) => s.strikes <= count)
        .sort((a, b) => b.strikes - a.strikes)[0];
}

function errorCode(error: unknown): unknown {
    return typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined;
}

/** Why a stored review cannot be acted on, if it cannot. */
function unavailable(item: ReviewItem | null): string | undefined {
    if (!item || item.expiresAt <= Date.now() || item.status === 'resolved') {
        return EXPIRED;
    }
    if (item.version !== REVIEW_VERSION) {
        return 'This review was saved in an unsupported format.';
    }
    if (item.status === 'resolving') {
        return 'This review is being handled, or handling was interrupted. Check it manually.';
    }
    return undefined;
}

function hasRole(member: DiscordMember | null, policy: Policy): boolean {
    return !!policy.exempt?.roleIds?.some((id) => member?.roles.cache.has(id));
}

function exemptChannel(
    policy: Policy,
    ids: readonly (string | null | undefined)[],
): boolean {
    const exempt = [
        ...(policy.exempt?.channelIds ?? []),
        ...(policy.exempt?.categoryIds ?? []),
    ];
    return ids.some((id) => !!id && exempt.includes(id));
}

function combine(verdicts: readonly TextVerdict[]): TextVerdict {
    const actionable = verdicts.some((v) => v.actionable);
    return {
        actionable,
        flagged: !actionable && verdicts.some((v) => v.flagged),
        incomplete: verdicts.some((v) => v.incomplete),
        findings: verdicts.flatMap((v) => v.findings),
    };
}

function bounded(value: number | undefined, fallback: number, max: number) {
    return Number.isInteger(value)
        ? Math.min(max, Math.max(2, value!))
        : fallback;
}

/** Inspects Discord content and applies opted-in actions. */
export class Moderator {
    private readonly guards = new WeakMap<Policy, TextGuard>();
    private readonly cache = new ActionCache();
    private readonly splits = new SplitTracker<DiscordMessage>();

    private readonly reposter = new Reposter();
    private readonly reviews = new ReviewQueue();
    private readonly persistence: ReviewPersistence | undefined;
    private readonly reported = new Map<string, number>();
    private readonly spellings = new WeakMap<
        TextGuard,
        Map<string, TextVerdict>
    >();
    private readonly strikes: StrikeStore;

    constructor(private readonly options: ModeratorOptions) {
        this.strikes = options.strikeStore ?? new MemoryStrikeStore();
        if (options.reviewStore) {
            this.persistence = new ReviewPersistence(
                options.reviewStore,
                this.reviews,
                (error, context) => this.storeFailed(error, context),
            );
        }
        if (!options.policy === !options.getPolicy) {
            throw new TypeError('Provide exactly one of policy or getPolicy');
        }
        if (options.policy) this.guard(options.policy);
    }

    private warn(message: string): void {
        (this.options.onWarning ?? console.warn)(message);
    }

    private storeFailed(
        error: unknown,
        context: ReviewStoreErrorContext,
    ): void {
        const reason = error instanceof Error ? error.message : 'unknown error';
        const warn = () =>
            this.warn(`Review storage ${context.operation} failed: ${reason}`);
        const { onStoreError } = this.options;
        if (!onStoreError) return warn();
        try {
            void Promise.resolve(onStoreError(error, context)).catch(warn);
        } catch {
            warn();
        }
    }

    /** Load stored reviews. Rejects on failure and retries on the next call. */
    ready(): Promise<void> {
        return this.persistence?.ready() ?? Promise.resolve();
    }

    /** Wait for review writes. Returns the number still unsaved. */
    flushReviews(): Promise<number> {
        return this.persistence?.flush() ?? Promise.resolve(0);
    }

    private validate(policy: Policy): void {
        const escalation = policy.actions?.escalation;
        if (escalation) {
            if (policy.actions?.timeoutMs !== undefined) {
                throw new TypeError('Use either timeoutMs or escalation');
            }
            for (const step of escalation.steps) {
                const { strikes, timeoutMs } = step;
                if (!Number.isInteger(strikes) || strikes < 1) {
                    throw new RangeError('strikes must be a positive integer');
                }
                if (
                    timeoutMs !== undefined &&
                    !(timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS)
                ) {
                    throw new RangeError('timeoutMs must be 1ms to 28 days');
                }
            }
        }
        for (const id of policy.exempt?.roleIds ?? []) {
            if (!/^\d{17,20}$/u.test(id)) {
                this.warn(`exempt.roleIds: "${id}" is not a role ID`);
            }
        }
    }

    private guard(policy: Policy): TextGuard {
        let guard = this.guards.get(policy);
        if (!guard) {
            const timeout = policy.actions?.timeoutMs;
            if (
                timeout !== undefined &&
                !(timeout > 0 && timeout <= MAX_TIMEOUT_MS)
            ) {
                throw new RangeError('timeoutMs must be 1ms to 28 days');
            }
            this.validate(policy);
            guard = createTextGuard(policy, (m) => this.warn(m));
            this.guards.set(policy, guard);
        }
        return guard;
    }

    private async policyFor(guildId: string): Promise<Policy | null> {
        return (
            this.options.policy ??
            (await this.options.getPolicy!(guildId)) ??
            null
        );
    }

    /** Scan a new or edited message. Takes no action. */
    async inspectMessage(
        message: DiscordMessage,
        source: 'created' | 'edited' = 'created',
    ): Promise<MessageVerdict | null> {
        const { guildId, channel } = message;
        if (
            !guildId ||
            message.system ||
            channel.isDMBased() ||
            message.author.id === message.client.user?.id
        ) {
            return null;
        }
        const policy = await this.policyFor(guildId);
        if (!policy) return null;

        const group = `${guildId}\0${channel.id}\0${message.author.id}`;
        const forget = (): void => {
            if (source === 'created') this.splits.clear(group);
            else this.splits.remove(message.id);
        };
        if (
            (message.author.bot && !policy.scanBots) ||
            (message.webhookId && !policy.scanWebhooks) ||
            hasRole(message.member, policy) ||
            (!!policy.exempt?.roleIds?.length &&
                !message.member &&
                !message.webhookId) ||
            exemptChannel(policy, [
                channel.id,
                channel.parentId,
                channel.parent?.parentId,
            ])
        ) {
            forget();
            return null;
        }

        const guard = this.guard(policy);
        const verdict = combine(
            getMessageSurfaces(message, policy.surfaces).map((s) =>
                guard.check(s.content, s.surface),
            ),
        );
        const base = {
            kind: 'message' as const,
            guildId,
            policy,
            message,
            targets: [message],
        };
        if (verdict.actionable) {
            forget();
            return { ...base, ...verdict };
        }

        const split = policy.splitMessages;
        const text = cleanDiscordText(message.content).text;
        if (split?.enabled && !text) {
            if (source === 'edited') this.splits.remove(message.id);
            return { ...base, ...verdict };
        }
        if (
            !split?.enabled ||
            message.author.bot ||
            message.webhookId ||
            !SplitTracker.isFragment(text)
        ) {
            forget();
            return { ...base, ...verdict };
        }
        const entries = this.splits.add(
            group,
            {
                id: message.id,
                text,
                time: message.createdTimestamp,
                ref: message,
            },
            bounded(split.windowSeconds, 10, 60) * 1_000,
            bounded(split.maxMessages, 6, 16),
        );
        let incomplete = verdict.incomplete;
        for (const run of this.splits.windows(entries)) {
            const scan = guard.checkFragments(run);
            incomplete ||= scan.incomplete;
            if (!scan.matches.length) continue;
            const ids = new Set(scan.matches.flatMap((m) => m.fragmentIds!));
            const content = run.map((e) => e.text).join('');
            const findings: Finding[] = scan.matches.map((m) => ({
                surface: `split messages: ${content}`,
                word: m.word,
                ...(m.ruleId && { ruleId: m.ruleId }),
                ...(m.category && { category: m.category }),
                confidence: m.confidence,
                disposition: m.disposition,
                methodIds: m.methodIds,
                sourceSpans: m.sourceSpans,
                ...(m.evasion && { evasion: m.evasion }),
                ...(m.context && { context: m.context }),
            }));
            const targets = run.filter((e) => ids.has(e.id)).map((e) => e.ref);
            for (const id of ids) this.splits.remove(id);
            return {
                ...base,
                targets,
                actionable: true,
                flagged: false,
                incomplete,
                findings: [...verdict.findings, ...findings],
            };
        }
        const unmatched = toVerdict(
            verdict.findings,
            incomplete,
            policy.onIncomplete,
        );
        if (unmatched.actionable) this.splits.remove(message.id);
        return { ...base, ...unmatched };
    }

    /** Scan a member's visible name. Takes no action. */
    async inspectMember(
        member: DiscordMember,
        previous?: PreviousMember,
    ): Promise<MemberVerdict | null> {
        if (member.user.bot) return null;
        const policy = await this.policyFor(member.guild.id);
        if (!policy || hasRole(member, policy)) return null;
        const name = member.displayName;
        return {
            kind: 'member',
            guildId: member.guild.id,
            policy,
            member,
            name,
            ...(previous && { previous }),
            ...this.guard(policy).check(name, 'display name'),
        };
    }

    /** Scan a thread or forum post title. Takes no action. */
    async inspectThread(
        thread: DiscordThread,
        previousName?: string,
    ): Promise<ThreadVerdict | null> {
        const policy = await this.policyFor(thread.guildId);
        if (
            !policy ||
            exemptChannel(policy, [
                thread.id,
                thread.parentId,
                thread.parent?.parentId,
            ])
        ) {
            return null;
        }
        const forum = [15, 16].includes(thread.parent?.type ?? -1);
        return {
            kind: 'thread',
            guildId: thread.guildId,
            policy,
            thread,
            ...(previousName !== undefined && { previousName }),
            ...this.guard(policy).check(
                thread.name,
                forum ? 'forum post title' : 'thread name',
            ),
        };
    }

    /** Scan the letter reactions on a message. Takes no action. */
    async inspectReaction(
        reaction: DiscordReaction,
        user?: { readonly id: string; readonly bot?: boolean | null },
    ): Promise<ReactionVerdict | null> {
        const source = reaction.message as ReactedMessage;
        const guildId = source.guildId;
        if (user?.bot || !guildId || source.channel?.isDMBased()) return null;
        const { id: emojiId, name } = reaction.emoji;
        if (emojiId || !emojiLetter(name)) return null;
        const policy = await this.policyFor(guildId);
        if (!policy?.reactionSpelling) return null;
        const message = (
            source.partial ? await source.fetch!() : source
        ) as ReactedMessage;
        const { channel } = message;
        if (
            (user &&
                hasRole(
                    message.guild?.members.cache.get(user.id) ?? null,
                    policy,
                )) ||
            exemptChannel(policy, [
                channel.id,
                channel.parentId,
                channel.parent?.parentId,
            ])
        ) {
            return null;
        }
        const letters = letterReactions(message.reactions.cache.values()).slice(
            0,
            MAX_REACTIONS,
        );
        if (letters.length < 2) return null;
        const spelled = letters.map((l) => l.letter).join('');
        const anyRun =
            typeof policy.reactionSpelling === 'object' &&
            !!policy.reactionSpelling.anyRun;
        const guard = this.guard(policy);
        const result = anyRun
            ? await this.checkRuns(guard, spelled)
            : guard.check(spelled, 'reactions');
        const everyLetter =
            result.incomplete &&
            (policy.onIncomplete === 'block' ||
                (result.flagged && !result.findings.length));
        const reactions = letters
            .filter(
                (_, i) =>
                    everyLetter ||
                    result.findings.some((f) =>
                        f.sourceSpans.some((s) => i >= s.start && i < s.end),
                    ),
            )
            .map((l) => l.reaction);
        return {
            kind: 'reaction',
            guildId,
            policy,
            message,
            spelled,
            reactions,
            ...result,
        };
    }

    /** Check every run of letters, yielding so long scans do not block. */
    private async checkRuns(
        guard: TextGuard,
        spelled: string,
    ): Promise<TextVerdict> {
        let cache = this.spellings.get(guard);
        if (!cache) this.spellings.set(guard, (cache = new Map()));
        const hit = cache.get(spelled);
        if (hit) return hit;

        const verdicts: TextVerdict[] = [guard.check(spelled, 'reactions')];
        for (let start = 0; start < spelled.length - 1; start++) {
            for (let end = start + 2; end <= spelled.length; end++) {
                if (end - start === spelled.length) continue;
                const found = guard.check(
                    spelled.slice(start, end),
                    'reactions',
                );
                verdicts.push({
                    ...found,
                    findings: found.findings.map((f) => ({
                        ...f,
                        sourceSpans: f.sourceSpans.map((s) => ({
                            start: s.start + start,
                            end: s.end + start,
                        })),
                    })),
                });
                if (verdicts.length % 8 === 0) {
                    await new Promise((resolve) => setImmediate(resolve));
                }
            }
        }
        const all = combine(verdicts);
        const unique = new Map(
            all.findings.map((f) => [
                `${f.word}\0${JSON.stringify(f.sourceSpans)}`,
                f,
            ]),
        );
        const result = { ...all, findings: [...unique.values()] };
        cache.set(spelled, result);
        if (cache.size > SPELLING_CACHE) {
            cache.delete(cache.keys().next().value!);
        }
        return result;
    }

    /** Carry out the policy's opted-in actions, then log and report. */
    async enforce(verdict: Verdict | null): Promise<ActionResult[]> {
        if (!verdict || (!verdict.actionable && !verdict.flagged)) return [];
        const results = verdict.actionable
            ? await this.act(verdict, verdict.policy.actions ?? {})
            : [];
        if (this.shouldReport(verdict, results)) {
            await this.sendLog(verdict, results);
            await this.options.onVerdict?.(verdict, results);
        }
        return results;
    }

    private async act(
        verdict: Verdict,
        actions: Actions,
        allowTimeout = true,
    ): Promise<ActionResult[]> {
        const results: ActionResult[] = [];
        if (verdict.kind === 'message') {
            await this.enforceMessage(verdict, actions, results, allowTimeout);
        } else if (verdict.kind === 'member') {
            await this.enforceName(verdict, actions, results);
        } else if (verdict.kind === 'thread') {
            await this.enforceThread(verdict, actions, results);
        } else {
            await this.enforceReaction(verdict, actions, results);
        }
        return results;
    }

    private shouldReport(
        verdict: Verdict,
        results: readonly ActionResult[],
    ): boolean {
        const key = eventKey(verdict);
        const now = Date.now();
        const recent = (this.reported.get(key) ?? 0) > now;
        if (recent && !results.some((r) => r.status === 'done')) return false;
        this.reported.delete(key);
        this.reported.set(key, now + REPORT_WINDOW_MS);
        if (this.reported.size > 1_000) {
            this.reported.delete(this.reported.keys().next().value!);
        }
        return true;
    }

    /** Logging failures are warnings: they never undo or block moderation. */
    private async sendLog(
        verdict: Verdict,
        results: readonly ActionResult[],
    ): Promise<void> {
        const settings = verdict.policy.log;
        if (!settings?.channelId) return;
        const client =
            verdict.kind === 'member'
                ? verdict.member.client
                : verdict.kind === 'thread'
                  ? verdict.thread.client
                  : verdict.message.client;
        let storedId: string | undefined;
        try {
            const channel = (await client?.channels?.fetch(
                settings.channelId,
            )) as {
                guildId?: string;
                send?: (payload: any) => Promise<unknown>;
            } | null;
            if (!channel?.send || channel.guildId !== verdict.guildId) {
                this.warn('Log channel is missing or in another server');
                return;
            }
            let reviewId: string | undefined;
            let notSaved = false;
            if (verdict.flagged && settings.reviewButtons !== false) {
                if (!this.persistence) {
                    reviewId = this.reviews.add(verdict);
                } else {
                    const added = await this.persistence.track(
                        this.persistence.add(verdict),
                    );
                    if (added.status === 'duplicate') return;
                    if (added.status === 'created') {
                        reviewId = storedId = added.id;
                    } else notSaved = true;
                }
            }
            const draft = buildLogCard(verdict, results, {
                ...(settings.includeContent !== undefined && {
                    includeContent: settings.includeContent,
                }),
                ...(reviewId && { reviewId }),
                canAllow:
                    !!this.options.onAllowWord &&
                    verdict.findings.some((f) => f.matched?.length),
            });
            if (notSaved) {
                draft.embeds[0]!.fields.push({
                    name: 'Review',
                    value: 'Could not be saved, so there are no review buttons. Handle this manually.',
                });
            }
            let card: object | null = draft;
            if (this.options.formatLog) {
                card = await this.options.formatLog(draft, {
                    verdict,
                    results,
                    buttons: draft.components,
                });
            }
            if (!card) return;
            await channel.send({ allowedMentions: { parse: [] }, ...card });
        } catch (error) {
            if (storedId) await this.persistence!.discard(storedId);
            this.warn(
                `Could not write the log: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
        }
    }

    /** Handle a review button. False if the interaction is not one. */
    async handleReview(interaction: object): Promise<boolean> {
        const input = interaction as ReviewInteraction;
        if (!input.isButton?.() || !input.customId) return false;
        const parsed = parseReviewId(input.customId);
        if (!parsed) return false;
        const { action, id } = parsed;
        if (this.persistence) {
            return this.persistence.track(
                this.handleStoredReview(this.persistence, input, action, id),
            );
        }
        const refuse = async (content: string) => {
            await input.reply({ content, flags: 64 });
            return true;
        };
        const verdict = this.reviews.get(id);
        if (!verdict) return refuse(EXPIRED);
        const subject = liveSubject(verdict);
        const allowed = await this.authorise(subject, action, input);
        if (typeof allowed === 'string') return refuse(allowed);
        if (!this.reviews.claim(id)) return true;
        await input.deferUpdate();
        const outcome = await this.perform(
            subject,
            action,
            allowed.allowTimeout,
        );
        await input.editReply(
            resolvedCard(input.message, `${outcome} · <@${input.user.id}>`),
        );
        return true;
    }

    /** Resolve a review through the store. Acknowledges the button first. */
    private async handleStoredReview(
        persistence: ReviewPersistence,
        input: ReviewInteraction,
        action: ReviewAction,
        id: string,
    ): Promise<boolean> {
        await input.deferUpdate();
        const refuse = async (content: string) => {
            await input.followUp!({ content, flags: 64 });
            return true;
        };
        await persistence.ready().catch(() => {});

        const live = this.reviews.get(id);
        let item = this.reviews.record(id);
        if (!item) {
            let found: ReviewItem | null;
            try {
                found = await persistence.get(id);
            } catch {
                return refuse(STORE_DOWN);
            }
            const problem = unavailable(found);
            if (problem) {
                if (found && found.expiresAt <= Date.now()) {
                    await persistence.discard(id);
                }
                return refuse(problem);
            }
            item = found!;
        }
        if (input.guildId !== item.verdict.guildId) {
            return refuse(NOT_PERMITTED);
        }

        let subject: Subject;
        let allowTimeout: boolean;
        try {
            subject = live
                ? liveSubject(live)
                : await this.restoreSubject(item, action, input);
            const allowed = await this.authorise(subject, action, input);
            if (typeof allowed === 'string') return refuse(allowed);
            allowTimeout = allowed.allowTimeout;
        } catch (error) {
            this.warn(
                `Could not load a review: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
            return refuse(
                'Could not load this review. Nothing was changed, so try again.',
            );
        }
        if (action === 'allow' && !matchedWords(subject.findings).length) {
            return refuse(
                'This review was saved without message text. Add the word to your allowed words yourself.',
            );
        }

        try {
            if (!(await persistence.claim(id))) {
                const current = await persistence.get(id);
                if (current?.status !== 'pending') this.reviews.claim(id);
                return refuse(unavailable(current) ?? EXPIRED);
            }
        } catch {
            return refuse(STORE_DOWN);
        }
        const outcome = await this.perform(subject, action, allowTimeout);
        const saved = await persistence.resolve(item, {
            action,
            moderatorId: input.user.id,
            resolvedAt: Date.now(),
            outcome:
                action === 'allow' && !item.verdict.contentStored
                    ? 'Allowed'
                    : outcome,
        });
        const note = saved ? '' : ' · not saved to storage';
        await input.editReply(
            resolvedCard(
                input.message,
                `${outcome}${note} · <@${input.user.id}>`,
            ),
        );
        return true;
    }

    /** Fetch what a stored review refers to. Only Remove needs all of it. */
    private async restoreSubject(
        item: ReviewItem,
        action: ReviewAction,
        input: ReviewInteraction,
    ): Promise<Subject> {
        const stored = item.verdict;
        const { kind, guildId, findings } = stored;
        const place = await fetchPlace(stored, input);
        const subject = { kind, guildId, findings, place: place ?? {} };
        if (action !== 'remove' || !place) return subject;
        const policy = await this.policyFor(guildId);
        if (!policy) throw new Error('This server has no policy');
        this.guard(policy);
        const verdict = await restoreVerdict(
            stored,
            policy,
            place,
            input,
            async (first) =>
                (await this.inspectReaction(first))?.reactions ?? [],
        );
        return verdict ? { ...subject, verdict } : subject;
    }

    /** A refusal to show, or what this moderator may do. */
    private async authorise(
        subject: Subject,
        action: ReviewAction,
        input: ReviewInteraction,
    ): Promise<string | { allowTimeout: boolean }> {
        const { kind, guildId, place, verdict } = subject;
        if (
            input.guildId !== guildId ||
            !canReview(kind, place, action, input)
        ) {
            return NOT_PERMITTED;
        }
        if (action === 'allow' && !this.options.onAllowWord) {
            return 'Allowing words is not set up.';
        }
        const target =
            verdict?.kind === 'member'
                ? verdict.member
                : verdict?.kind === 'message'
                  ? verdict.message.member
                  : null;
        const ranked = !!target && outranks(target, input);
        const permitted = !!input.memberPermissions?.has(MODERATE_MEMBERS);
        const allowTimeout = ranked && permitted;
        if (action === 'remove' && verdict) {
            if (verdict.kind === 'member' && !ranked) {
                return 'Your highest role must be above theirs.';
            }
            if (!allowTimeout && (await this.wouldTimeout(verdict))) {
                return permitted
                    ? 'Removing this would also time out the member, so your highest role must be above theirs.'
                    : 'Removing this would also time out the member, which needs Moderate Members.';
            }
        }
        return { allowTimeout };
    }

    /** Carry out a claimed review and describe what happened. */
    private async perform(
        subject: Subject,
        action: ReviewAction,
        allowTimeout: boolean,
    ): Promise<string> {
        try {
            if (action === 'allow') {
                const words = matchedWords(subject.findings);
                await this.options.onAllowWord!(subject.guildId, words);
                return `Allowed ${words.map(inlineCode).join(', ')}`;
            }
            if (action === 'ignore') return 'Ignored';
            const { verdict } = subject;
            if (!verdict) return 'No longer exists';
            const configured = verdict.policy.actions ?? {};
            const confirmed = {
                ...verdict,
                actionable: true,
                flagged: false,
            };
            const results = await this.act(
                confirmed,
                {
                    ...configured,
                    deleteMessages: true,
                    removeReactions: true,
                    nickname: configured.nickname ?? { action: 'reset' },
                    renameThreads:
                        configured.renameThreads ?? 'Moderated Thread',
                },
                allowTimeout,
            );
            await this.options.onVerdict?.(confirmed, results);
            return results.length
                ? results.map((r) => `${r.type}: ${r.status}`).join(', ')
                : 'Nothing could be changed';
        } catch (error) {
            this.warn(
                `Review failed: ${error instanceof Error ? error.message : 'unknown error'}`,
            );
            return 'Failed, please handle this manually';
        }
    }

    private async wouldTimeout(verdict: Verdict): Promise<boolean> {
        if (verdict.kind !== 'message') return false;
        const { message, policy } = verdict;
        if (!message.member || message.author.bot || message.webhookId) {
            return false;
        }
        if (policy.actions?.timeoutMs) return true;
        const escalation = policy.actions?.escalation;
        if (!escalation?.steps.some((s) => s.timeoutMs)) return false;
        try {
            const key = `${verdict.guildId}:${message.author.id}`;
            const next = (await this.strikes.count(key)) + 1;
            return !!stepFor(escalation, next)?.timeoutMs;
        } catch {
            return true;
        }
    }

    /** Forget a member's strikes. */
    async clearStrikes(guildId: string, userId: string): Promise<void> {
        await this.strikes.clear(`${guildId}:${userId}`);
    }

    /** Drop a deleted message from split-message history. */
    forgetMessage(messageId: string): void {
        this.splits.remove(messageId);
    }

    /** Whether user text is safe for the bot to put back. */
    private passes(policy: Policy, text: string): boolean {
        const { actionable, incomplete } = this.guard(policy).check(text);
        return !actionable && !incomplete;
    }

    private async enforceThread(
        verdict: ThreadVerdict,
        actions: Actions,
        results: ActionResult[],
    ): Promise<void> {
        const { policy, thread, previousName } = verdict;
        let name: string;
        if (
            actions.restoreThreadNames &&
            previousName &&
            this.passes(policy, previousName)
        ) {
            name = previousName;
        } else if (
            actions.renameThreads &&
            this.isClean(policy, actions.renameThreads)
        ) {
            name = actions.renameThreads;
        } else return;
        await this.run(
            policy,
            results,
            'thread-name',
            thread.id,
            thread.manageable,
            () => thread.setName(name, 'Prohibited title'),
        );
    }

    private isClean(policy: Policy, text: string): boolean {
        const clean = !this.guard(policy).check(text).actionable;
        if (!clean)
            this.warn('A configured replacement name is itself blocked');
        return clean;
    }

    private async run(
        policy: Policy,
        results: ActionResult[],
        type: ActionResult['type'],
        targetId: string,
        allowed: boolean,
        action: () => Promise<unknown>,
        until?: number,
    ): Promise<boolean> {
        const add = (status: ActionResult['status'], reason?: string) =>
            results.push({
                type,
                targetId,
                status,
                ...(reason && { reason }),
                ...(until && status === 'done' && { until }),
            });
        if (!allowed) {
            add('skipped', 'missing permission or role too high');
            return false;
        }
        if (policy.dryRun) {
            add('planned');
            return true;
        }
        const key = `${type}\0${targetId}`;
        if (!this.cache.begin(key)) {
            add('skipped', 'already handled or retry pending');
            return false;
        }
        try {
            await action();
            if (['delete', 'timeout', 'warn', 'repost'].includes(type)) {
                this.cache.finish(key, 'done');
            } else this.cache.release(key);
            add('done');
            return true;
        } catch (error) {
            this.cache.finish(
                key,
                PERMANENT_CODES.has(errorCode(error)) ? 'permanent' : 'failed',
            );
            add('failed', error instanceof Error ? error.message : 'unknown');
            return false;
        }
    }

    private async enforceMessage(
        verdict: MessageVerdict,
        actions: Actions,
        results: ActionResult[],
        allowTimeout: boolean,
    ): Promise<void> {
        const { policy, message } = verdict;
        let removed = false;
        if (actions.deleteMessages) {
            const outcomes = await Promise.all(
                verdict.targets.map((target) =>
                    this.run(
                        policy,
                        results,
                        'delete',
                        target.id,
                        target.deletable,
                        () => target.delete(),
                    ),
                ),
            );
            removed = outcomes.some(Boolean);
        }
        if (actions.deleteMessages && !removed) return;
        if (actions.repostCensored && removed) {
            await this.attempt(results, 'repost', message.id, () =>
                this.repost(verdict, results),
            );
        }
        if (!message.member || message.author.bot || message.webhookId) return;
        const { escalation, timeoutMs } = actions;
        if (escalation) {
            await this.attempt(results, 'strike', message.author.id, () =>
                this.escalate(verdict, escalation, results, allowTimeout),
            );
        } else if (timeoutMs) {
            await this.timeout(verdict, timeoutMs, results, allowTimeout);
        }
    }

    /** A failing strike store or formatter must not stop the report. */
    private async attempt(
        results: ActionResult[],
        type: ActionResult['type'],
        targetId: string,
        task: () => Promise<void>,
    ): Promise<void> {
        try {
            await task();
        } catch (error) {
            const reason = error instanceof Error ? error.message : 'unknown';
            this.warn(`Could not ${type}: ${reason}`);
            results.push({ type, targetId, status: 'failed', reason });
        }
    }

    private async timeout(
        verdict: MessageVerdict,
        ms: number,
        results: ActionResult[],
        allowTimeout: boolean,
    ): Promise<void> {
        const { policy, message } = verdict;
        const member = message.member!;
        const until = Date.now() + ms;
        if ((member.communicationDisabledUntilTimestamp ?? 0) > until) return;
        if (!allowTimeout) {
            results.push({
                type: 'timeout',
                targetId: member.id,
                status: 'skipped',
                reason: 'moderator cannot time out this member',
            });
            return;
        }
        await this.run(
            policy,
            results,
            'timeout',
            `${member.id}:${message.id}`,
            member.moderatable,
            () => member.timeout(ms, 'Prohibited content'),
            until,
        );
    }

    private async escalate(
        verdict: MessageVerdict,
        escalation: EscalationOptions,
        results: ActionResult[],
        allowTimeout: boolean,
    ): Promise<void> {
        const { policy, message } = verdict;
        const key = `${verdict.guildId}:${message.author.id}`;
        let count: number;
        if (policy.dryRun) {
            count = (await this.strikes.count(key)) + 1;
        } else {
            const lifetime = escalation.expiresAfterMs ?? STRIKE_LIFETIME_MS;
            const strike = await this.strikes.add(
                key,
                message.id,
                Date.now() + lifetime,
            );
            if (!strike.added) return;
            count = strike.count;
        }
        results.push({
            type: 'strike',
            targetId: message.author.id,
            status: policy.dryRun ? 'planned' : 'done',
            strikes: count,
        });
        const step = stepFor(escalation, count);
        if (step?.timeoutMs) {
            await this.timeout(verdict, step.timeoutMs, results, allowTimeout);
        }
        if (step?.warn)
            await this.sendWarning(verdict, escalation, count, results);
    }

    private async sendWarning(
        verdict: MessageVerdict,
        escalation: EscalationOptions,
        count: number,
        results: ActionResult[],
    ): Promise<void> {
        const { policy, message } = verdict;
        const text = (escalation.warnMessage ?? WARNING).replaceAll(
            '{strikes}',
            String(count),
        );
        const inChannel = escalation.warnVia === 'channel';
        const send = inChannel ? message.channel.send : message.author.send;
        await this.run(policy, results, 'warn', message.id, !!send, () =>
            send!.call(inChannel ? message.channel : message.author, {
                content: inChannel ? `<@${message.author.id}> ${text}` : text,
                allowedMentions: { users: [message.author.id] },
            }),
        );
    }

    private async repost(
        verdict: MessageVerdict,
        results: ActionResult[],
    ): Promise<void> {
        const { policy, message } = verdict;
        const plan = await planRepost(
            verdict,
            this.guard(policy),
            this.options.formatRepost,
        );
        if ('skip' in plan) {
            results.push({
                type: 'repost',
                targetId: message.id,
                status: 'skipped',
                reason: plan.skip,
            });
            return;
        }
        await this.run(policy, results, 'repost', message.id, true, () =>
            this.reposter.send(verdict, plan),
        );
    }

    private async enforceReaction(
        verdict: ReactionVerdict,
        actions: Actions,
        results: ActionResult[],
    ): Promise<void> {
        if (!actions.removeReactions) return;
        for (const reaction of verdict.reactions) {
            await this.run(
                verdict.policy,
                results,
                'reaction',
                `${verdict.message.id}:${reaction.emoji.name}`,
                true,
                () => reaction.remove(),
            );
        }
    }

    private async enforceName(
        verdict: MemberVerdict,
        actions: Actions,
        results: ActionResult[],
    ): Promise<void> {
        const { policy, member } = verdict;
        const settings = actions.nickname;
        if (!settings) return;
        const fallback = member.user.globalName ?? member.user.username;
        const fallbackPasses = this.passes(policy, fallback);
        let next: string | null | undefined;
        const before = verdict.previous?.nickname;
        if (settings.action === 'restore' && before !== undefined) {
            if (before === null ? fallbackPasses : this.passes(policy, before))
                next = before;
        }
        if (next === undefined) {
            if (
                settings.action !== 'replace' &&
                member.nickname &&
                fallbackPasses
            ) {
                next = null;
            } else {
                next = settings.replacement ?? 'Moderated Nickname';
                if ([...next].length > 32 || !this.isClean(policy, next))
                    return;
            }
        }
        if (next === member.nickname) return;
        await this.run(
            policy,
            results,
            'nickname',
            `${member.guild.id}:${member.id}`,
            member.manageable && member.guild.ownerId !== member.id,
            () => member.setNickname(next, 'Prohibited display name'),
        );
    }
}

/** Create a moderator. Throws on an invalid static policy. */
export function createModerator(options: ModeratorOptions): Moderator {
    return new Moderator(options);
}
