# Runtime compatibility

## Versions

The package ships ESM with TypeScript declarations. It targets Node.js 18 or newer, discord.js `^14.22.1` and swearproof `^0.3.0`, both as peer dependencies. Use a maintained Node.js release in production.

CommonJS applications can load it with `await import('swearproof-discord')`.

## Intents

| Intent                  | Needed for                |
| ----------------------- | ------------------------- |
| `Guilds`                | Everything                |
| `GuildMessages`         | Messages                  |
| `MessageContent`        | Message text (privileged) |
| `GuildMembers`          | Names (privileged)        |
| `GuildMessageReactions` | Reaction spelling         |

## Partials

Add `Partials.Message`, `Partials.Channel` and `Partials.Reaction` to see edits and reactions on messages sent before the bot started.

## Events and caching

Restoring names, global name changes and split detection depend on what the bot has seen or cached. Changes made while it is offline are not replayed.

## Sharding

Split history, pending reviews and retry protection are per process. A server stays on one shard, so they work per shard. Supply a shared `strikeStore` if strikes must survive restarts or resharding, and a [`reviewStore`](configuration.md#keeping-reviews-across-restarts) for pending reviews.
