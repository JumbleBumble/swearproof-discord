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

// Cache policy objects: detectors are compiled once per object
const policies = new Map<string, Policy>([
    [
        process.env.GUILD_ID ?? '',
        {
            blockedWords: ['pineapple'],
            actions: { deleteMessages: true },
        },
    ],
]);

const moderator = createModerator({
    getPolicy: (guildId) => policies.get(guildId) ?? null,
});

attachModerator(client, moderator);
await client.login(process.env.DISCORD_TOKEN);
