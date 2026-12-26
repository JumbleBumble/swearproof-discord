import { Client, GatewayIntentBits } from 'discord.js';
import {
    attachModerator,
    createModerator,
    formatVerdict,
} from 'swearproof-discord';

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ],
});

const moderator = createModerator({
    policy: {
        blockedWords: ['pineapple'],
        dryRun: false,
        actions: { deleteMessages: true },
    },
    onVerdict: (verdict, results) =>
        console.log(formatVerdict(verdict, results)),
});

attachModerator(client, moderator);
await client.login(process.env.DISCORD_TOKEN);
