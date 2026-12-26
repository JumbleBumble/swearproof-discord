import { Client, GatewayIntentBits, MessageFlags } from 'discord.js';
import { checkInteraction, createTextGuard } from 'swearproof-discord';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const guard = createTextGuard({ blockedWords: ['pineapple'] });

// Expects a registered /say command with a string option named "text"
client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== 'say') return;
    if (!checkInteraction(guard, interaction)) {
        await interaction.reply({
            content: 'That text is not allowed.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    await interaction.reply({
        content: interaction.options.getString('text', true),
        allowedMentions: { parse: [] },
    });
});

await client.login(process.env.DISCORD_TOKEN);
