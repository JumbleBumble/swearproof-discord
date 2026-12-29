import { Client, GatewayIntentBits, Partials } from 'discord.js';
import {
    attachModerator,
    createModerator,
    formatVerdict,
    parseDuration,
    syncNativeAutoMod,
} from 'swearproof-discord';
import type { Policy } from 'swearproof-discord';

// Set LOG_CHANNEL_ID and SYNC_GUILD_ID to enable those features
const logChannelId = process.env.LOG_CHANNEL_ID;

const policy: Policy = {
    blockedWords: ['pineapple'],
    inflections: true,
    masking: true,
    rules: [
        {
            id: 'insult',
            term: 'coconut',
            mode: 'keyword',
            inflections: true,
            context: { require: 'directed' },
        },
    ],
    surfaces: {
        embeds: true,
        polls: true,
        forwardedMessages: true,
        attachmentNames: true,
        attachmentDescriptions: true,
        customEmojiNames: true,
        stickerNames: true,
    },
    splitMessages: { enabled: true },
    reactionSpelling: true,
    ...(logChannelId && { log: { channelId: logChannelId } }),
    dryRun: false,
    actions: {
        deleteMessages: true,
        removeReactions: true,
        repostCensored: true,
        nickname: { action: 'restore' },
        restoreThreadNames: true,
        renameThreads: 'Moderated Thread',
        escalation: {
            expiresAfterMs: parseDuration('7d')!,
            steps: [
                { strikes: 1, warn: true },
                { strikes: 3, warn: true, timeoutMs: parseDuration('10m')! },
            ],
        },
    },
};

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

const moderator = createModerator({
    policy,
    onVerdict: (verdict, results) =>
        console.log(formatVerdict(verdict, results)),
});

attachModerator(client, moderator);

client.once('clientReady', async () => {
    const guild = client.guilds.cache.get(process.env.SYNC_GUILD_ID ?? '');
    if (guild) console.log(await syncNativeAutoMod(guild, policy));
});

await client.login(process.env.DISCORD_TOKEN);
