import { Client, GatewayIntentBits } from 'discord.js';
import { attachModerator, createModerator } from 'swearproof-discord';
import type { Policy } from 'swearproof-discord';

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ],
});

let policy: Policy = {
    blockedWords: ['pineapple'],
    rules: [{ id: 'maybe', term: 'mango', mode: 'keyword', action: 'review' }],
    log: { channelId: process.env.LOG_CHANNEL_ID ?? '' },
    actions: { deleteMessages: true },
};

const moderator = createModerator({
    getPolicy: () => policy,
    onAllowWord: (_guildId, words) => {
        policy = {
            ...policy,
            allowedWords: [...(policy.allowedWords ?? []), ...words],
        };
    },
    formatLog: (card) => {
        card.embeds[0]!.title = `AutoMod: ${card.embeds[0]!.title}`;
        return card;
    },
});

attachModerator(client, moderator);
await client.login(process.env.DISCORD_TOKEN);
