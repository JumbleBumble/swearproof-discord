import type { DiscordMember, DiscordMessage } from '../src/types.js';

export function member(overrides: Record<string, unknown> = {}) {
    const calls: [string, unknown][] = [];
    const value = {
        id: 'u1',
        displayName: 'friendly',
        nickname: null,
        manageable: true,
        moderatable: true,
        communicationDisabledUntilTimestamp: null,
        guild: { id: 'g1', ownerId: 'owner' },
        user: { bot: false, username: 'friendly', globalName: null },
        roles: { cache: new Set<string>() },
        setNickname: async (n: string | null) => calls.push(['nick', n]),
        timeout: async (ms: number) => calls.push(['timeout', ms]),
        ...overrides,
    } as unknown as DiscordMember;
    return { value, calls };
}

export function message(
    id: string,
    content: string,
    overrides: Record<string, unknown> = {},
) {
    const state = { deleted: false };
    const value = {
        id,
        content,
        system: false,
        createdTimestamp: Date.now(),
        guildId: 'g1',
        webhookId: null,
        deletable: true,
        author: { id: 'u1', bot: false },
        client: { user: { id: 'bot' } },
        member: member().value,
        channel: { id: 'c1', isDMBased: () => false },
        attachments: new Map(),
        embeds: [],
        stickers: new Map(),
        poll: null,
        delete: async () => {
            state.deleted = true;
        },
        ...overrides,
    } as unknown as DiscordMessage;
    return { value, state };
}
