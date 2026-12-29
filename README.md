[![npm version](https://img.shields.io/npm/v/swearproof-discord)](https://www.npmjs.com/package/swearproof-discord)
[![npm downloads](https://img.shields.io/npm/dm/swearproof-discord)](https://www.npmjs.com/package/swearproof-discord)
[![License](https://img.shields.io/npm/l/swearproof-discord)](LICENSE)
[![Node.js](https://img.shields.io/node/v/swearproof-discord)](https://nodejs.org/)

# swearproof-discord: Discord profanity filter and auto-moderation for discord.js

`swearproof-discord` is a TypeScript moderation library for Discord bots built with discord.js v14. Add a bad word filter that is harder to bypass, using your own word list and [swearproof](https://github.com/JumbleBumble/swearproof)'s Unicode-aware detection. It checks messages, nicknames, threads, polls, embeds and reactions, and applies only the actions you turn on.

## What it catches

With `example` on your block list, these are detected:

| Evasion                  | Input                                       |
| ------------------------ | ------------------------------------------- |
| Fancy Unicode characters | `ｅｘａｍｐｌｅ`                            |
| Separators               | `e.x.a.m.p.l.e`                             |
| Leetspeak                | `ex4mple`                                   |
| Repeated letters         | `exaaaample`                                |
| Spoiler tags             | `\|\|ex\|\|ample`                           |
| Custom emoji in a word   | `exam<:dot:123456789012345678>ple`          |
| Masked links             | `[ex](https://example.org)ample`            |
| Letter emoji             | `🇪🇽🇦🇲🇵🇱🇪`                                   |
| Split messages           | `exam` then `ple` (with `splitMessages` on) |
| Plural and past forms    | `examples` (with `inflections` on)          |
| Masked letters           | `ex**ple`, for review (with `masking` on)   |

Detection is heuristic, so no filter catches everything.

## Features

- **Message filtering:** new and edited messages, embeds, polls, forwards, filenames and stickers.
- **Directed context:** act on a word only when it looks [aimed at someone](docs/configuration.md#directed-context).
- **Name filtering:** nicknames, display names, thread names and forum post titles.
- **Reaction filtering:** words spelled with letter emoji reactions.
- **Moderation actions:** delete, timeout, warnings and strikes, rename, restore names or censored repost.
- **Moderator tools:** log channel cards and review buttons that respect permissions and role order.
- **Bot safety:** check slash command and modal input before your bot repeats it.
- **Server settings:** per-server policies, role and channel exemptions, and dry runs.
- **Discord AutoMod sync:** copy plain words into Discord's native filter.

No word list is included. Nothing is deleted, timed out or renamed unless you turn it on.

## Installation

```sh
npm install swearproof-discord swearproof discord.js
```

The package uses ESM and includes TypeScript declarations. It needs Node.js 18 or newer, discord.js 14.22 or newer and swearproof 0.5. See [compatibility](docs/compatibility.md).

## Quick start: add a word filter to your Discord bot

```ts
import { Client, GatewayIntentBits } from 'discord.js';
import { attachModerator, createModerator } from 'swearproof-discord';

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
        blockedWords: ['example'],
        splitMessages: { enabled: true },
        actions: { deleteMessages: true },
    },
});

attachModerator(client, moderator);
await client.login(process.env.DISCORD_TOKEN);
```

Enable the **Message Content** and **Server Members** intents in the Discord Developer Portal. Add `dryRun: true` to see what would happen first.

## Censor text and check bot input

```ts
import { createTextGuard } from 'swearproof-discord';

const guard = createTextGuard({ blockedWords: ['example'] });

guard.check('an example').actionable; // true
guard.censor('an example', '[removed]'); // 'an [removed]'
```

Censoring does not stop mentions. Set `allowedMentions` when repeating user text.

## Bot permissions and intents

The bot only needs what your settings use.

| Feature                           | Permission or intent                     |
| --------------------------------- | ---------------------------------------- |
| Delete messages, remove reactions | Manage Messages                          |
| Timeouts and strike timeouts      | Moderate Members                         |
| Nicknames                         | Manage Nicknames                         |
| Thread and post titles            | Manage Threads                           |
| Censored reposts                  | Manage Webhooks                          |
| Log channel                       | View Channel, Send Messages, Embed Links |
| Native AutoMod sync               | Manage Server                            |
| Reaction spelling                 | `GuildMessageReactions` intent           |

The bot cannot rename or time out the server owner, or members ranked at or above it.

## FAQ

### How is this different from Discord AutoMod?

Discord AutoMod blocks messages before they are posted and needs no bot. `swearproof-discord` acts after posting, and adds checks for split messages, emoji spelling and names, plus your own actions and review flow. You can use both: `syncNativeAutoMod` copies your plain words into AutoMod.

### Does it include a swear word list?

No. You supply the words and allowed exceptions, so the rules match your server and language.

### Can I use it without TypeScript?

Yes. It is a standard ESM package that works from JavaScript. TypeScript declarations are included.

## Documentation

- [Configuration](docs/configuration.md): every policy option and default.
- [API](docs/api.md): exports, verdicts and results.
- [Compatibility](docs/compatibility.md): versions, intents, partials and sharding.

## Examples

Offline examples run with `npm run examples:check`.

| Example                                      | Use case                             |
| -------------------------------------------- | ------------------------------------ |
| [Guard](examples/guard.ts)                   | Check and censor text                |
| [Interaction input](examples/interaction.ts) | Check slash command and modal values |
| [Discord text](examples/discord-text.ts)     | Emoji and masked link cleanup        |
| [Strike store](examples/strike-store.ts)     | Persistent strike storage            |

Bot examples need `DISCORD_TOKEN` in a `.env` file. From a source checkout, run `npm run build`, then `npx tsx --env-file=.env examples/bots/basic.ts`.

| Example                                                 | Use case                             |
| ------------------------------------------------------- | ------------------------------------ |
| [Basic](examples/bots/basic.ts)                         | Delete blocked messages              |
| [Full](examples/bots/full.ts)                           | Most features together               |
| [Per server](examples/bots/per-server.ts)               | A policy for each server             |
| [Review and log](examples/bots/review-log.ts)           | Log channel and review buttons       |
| [Saved reviews](examples/bots/postgres-review-store.ts) | Reviews kept in PostgreSQL           |
| [Slash command](examples/bots/slash-command.ts)         | Guard text before the bot repeats it |

## Performance and privacy

The package makes no requests beyond the Discord actions you enable. Log cards include the offending text unless `log.includeContent` is `false`. Split-message history, retry protection, pending reviews and default strikes are held in memory. Pass a [`strikeStore`](docs/configuration.md#strikes) to keep strikes across restarts, and a [`reviewStore`](docs/configuration.md#keeping-reviews-across-restarts) to keep pending reviews.

## Limitations

Detection is heuristic. It can miss or misjudge text, so test your rules with dry runs first. Images, audio and profile bios are not scanned. Flag emoji placed side by side are read as their letters. This is a moderation aid, not a security guarantee.

The package is new, so check the [changelog](CHANGELOG.md) before upgrading.

## Contributing and license

In the source repository, see `CONTRIBUTING.md` for development and tests and `SECURITY.md` for private vulnerability reporting.

MIT. See [LICENSE](LICENSE).
