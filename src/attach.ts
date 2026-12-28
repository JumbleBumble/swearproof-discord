import type { Moderator } from './moderator.js';
import type {
    DiscordMember,
    DiscordMessage,
    DiscordReaction,
    DiscordThread,
    PreviousMember,
} from './types.js';

/** The parts of a discord.js client that are used. */
export interface DiscordClient {
    on(event: string, listener: (...args: any[]) => void): unknown;
    off(event: string, listener: (...args: any[]) => void): unknown;
    readonly options?: { readonly intents?: { has(bit: number): boolean } };
    readonly guilds: {
        readonly cache: {
            values(): Iterable<{
                readonly members: {
                    readonly cache: {
                        get(id: string): DiscordMember | undefined;
                    };
                };
            }>;
        };
    };
}

type Partial_<T> = T & {
    readonly partial?: boolean;
    fetch?: () => Promise<T>;
};

/** Wire a moderator to client events. Returns a function that detaches it. */
export function attachModerator(
    discordClient: object,
    moderator: Moderator,
    onError: (error: unknown) => void = console.error,
): () => void {
    const client = discordClient as DiscordClient;
    const intents = client.options?.intents;
    if (intents && !intents.has(1 << 15)) {
        console.warn('swearproof-discord: MessageContent intent is missing');
    }
    if (intents && !intents.has(1 << 1)) {
        console.warn('swearproof-discord: GuildMembers intent is missing');
    }

    const listeners: [string, (...args: any[]) => void][] = [];
    const listen = <A extends unknown[]>(
        event: string,
        handler: (...args: A) => unknown,
    ): void => {
        const listener = (...args: any[]): void => {
            void (async () => handler(...(args as A)))().catch(onError);
        };
        listeners.push([event, listener]);
        client.on(event, listener);
    };
    const message = async (
        input: Partial_<DiscordMessage>,
        source: 'created' | 'edited',
    ) => {
        const full = input.partial ? await input.fetch!() : input;
        await moderator.enforce(await moderator.inspectMessage(full, source));
    };
    const member = async (input: DiscordMember, previous?: PreviousMember) =>
        moderator.enforce(await moderator.inspectMember(input, previous));
    const thread = async (input: DiscordThread, previousName?: string) =>
        moderator.enforce(await moderator.inspectThread(input, previousName));

    listen('messageCreate', (m: DiscordMessage) => message(m, 'created'));
    listen('messageUpdate', (_: unknown, m: DiscordMessage) =>
        message(m, 'edited'),
    );
    const reaction = async (
        input: DiscordReaction,
        user?: { id: string; bot?: boolean },
    ) => moderator.enforce(await moderator.inspectReaction(input, user));
    listen('messageReactionAdd', reaction);
    listen('messageReactionRemove', (r: DiscordReaction) => reaction(r));
    listen('messageReactionRemoveEmoji', (r: DiscordReaction) => reaction(r));
    listen('interactionCreate', (i: object) => moderator.handleReview(i));
    listen('messageDelete', (m: { id: string }) =>
        moderator.forgetMessage(m.id),
    );
    listen('messageDeleteBulk', (all: { keys(): Iterable<string> }) => {
        for (const id of all.keys()) moderator.forgetMessage(id);
    });
    listen('guildMemberAdd', (m: DiscordMember) => member(m));
    listen('guildMemberAvailable', (m: DiscordMember) => member(m));
    listen(
        'guildMemberUpdate',
        (old: Partial_<PreviousMember>, m: DiscordMember) =>
            member(m, old.partial ? undefined : { nickname: old.nickname }),
    );
    listen('userUpdate', async (_: unknown, user: { id: string }) => {
        for (const guild of client.guilds.cache.values()) {
            const found = guild.members.cache.get(user.id);
            if (found) await member(found);
        }
    });
    listen('threadCreate', (t: DiscordThread) => thread(t));
    listen(
        'threadUpdate',
        async (old: { name: string }, next: DiscordThread) => {
            if (old.name !== next.name) await thread(next, old.name);
        },
    );

    void moderator.ready().catch(() => {});

    return () => {
        for (const [event, listener] of listeners) client.off(event, listener);
    };
}
