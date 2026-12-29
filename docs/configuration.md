# Configuration

## Policy options

A policy accepts the [swearproof detector options](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md) (`blockedWords`, `rawBlockedPatterns`, `allowedWords`, `rules`, `detection`, `steganography`, `budget`, `privacy`, `cache`, `numericMatches`, `evasion`, `masking`, `inflections`) plus:

| Option                     | Default    | Meaning                                                                                                                                             |
| -------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `surfaces`                 | all off    | `attachmentNames`, `attachmentDescriptions`, `polls`, `customEmojiNames`, `stickerNames`, `embeds`, `forwardedMessages`. Content is always scanned. |
| `splitMessages`            | off        | `enabled`, `windowSeconds` (2-60, default 10), `maxMessages` (2-16, default 6). Covers messages of up to 12 characters with no spaces.              |
| `exempt`                   | none       | `roleIds`, `channelIds`, `categoryIds`. Threads inherit from their parent.                                                                          |
| `scanBots`, `scanWebhooks` | `false`    | Include those authors.                                                                                                                              |
| `onIncomplete`             | `'review'` | `'allow'`, `'review'` or `'block'` when a scan could not finish, including split-message scans.                                                     |
| `dryRun`                   | `false`    | Report actions as `planned` without doing them.                                                                                                     |
| `actions.deleteMessages`   | `false`    | Delete actionable messages.                                                                                                                         |
| `actions.timeoutMs`        | none       | Time out the author, up to 28 days.                                                                                                                 |
| `actions.nickname`         | none       | `{ action: 'restore' \| 'reset' \| 'replace', replacement? }`.                                                                                      |
| `actions.renameThreads`    | none       | Replacement thread or post title.                                                                                                                   |

The rest of the policy is covered below: `reactionSpelling`, `log`, `mask`, `actions.escalation`, `actions.repostCensored`, `actions.removeReactions` and `actions.restoreThreadNames`.

## Numbers and lookalikes

| Option           | Default         | Meaning                                                                                           |
| ---------------- | --------------- | ------------------------------------------------------------------------------------------------- |
| `numericMatches` | `'review'`      | Matches written only in digits and symbols, such as `455`: `'ignore'`, `'review'` or `'enforce'`. |
| `evasion`        | on, threshold 3 | `{ enabled, threshold, weights }`. Makes uncertain lookalike matches actionable.                  |

A code made of one uppercase letter and digits, such as `A55`, is treated as numeric.

Keyword `rules` also accept `numericMatches`, `threshold` and `strict`. Split-message checks only report actionable matches, so a number split across messages needs `'enforce'`. To restore the 1.x decisions:

```ts
policy: {
    blockedWords: ['example'],
    numericMatches: 'enforce',
    evasion: { enabled: false },
}
```

See [evasion scoring](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md#evasion-scoring) for signals and weights.

## Inflections and masked words

| Option        | Default | Meaning                                                                          |
| ------------- | ------- | -------------------------------------------------------------------------------- |
| `inflections` | `false` | Also match the `s`, `es` and `ed` forms of `blockedWords`.                       |
| `masking`     | `false` | Send words with letters hidden by `*`, `#` or `@`, such as `ex**ple`, to review. |

Masked words are never actionable or censored, and are not checked across split messages. Add a `log` channel to review them. **Allow this word** gives you the masked spelling.

The `inflections` option does not apply to `rules`, which take their own `inflections: true`. See [inflections](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md#inflections) and [masked words](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md#masked-words) for what each one matches.

## Directed context

A rule with `context` is actionable only when its term looks aimed at someone.

```ts
policy: {
    rules: [
        {
            id: 'insult',
            term: 'example',
            mode: 'keyword',
            inflections: true,
            context: { require: 'directed', otherwise: 'ignore' },
        },
    ],
    log: { channelId: '123' },
    actions: { deleteMessages: true },
}
```

| Input                           | Result                             |
| ------------------------------- | ---------------------------------- |
| `you are an example`            | Actionable                         |
| `<@123456789012345678> example` | Actionable                         |
| `what an example`               | Review                             |
| `the word example is offensive` | Review, or nothing with `'ignore'` |
| `i am such an example`          | Nothing                            |

Keep the term out of `blockedWords`, which would act on it regardless of context. Cues are heuristics for English, so names, thread titles and reactions rarely count as directed. Replies are not treated as directed at their recipient.

With `splitMessages`, a cue in another short message can make a term directed, and only the message holding the term is deleted. Findings carry `context.verdict` and `context.cue`. See [directed context](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md#directed-context) for custom cues.

## Large lists

Block lists beyond swearproof's per-detector limits are split across several detectors automatically. Invalid entries are skipped with a warning. `allowedWords` cannot be split and throws if too large. `rules` keep swearproof's limit.

## Per-server policies

Pass `getPolicy(guildId)` instead of `policy`. Return `null` to skip a server. Cache your policy objects and return a new object when settings change; do not mutate the old one.

## Restoring names

`nickname.action: 'restore'` and `actions.restoreThreadNames` put back the previous name if it can be fully scanned and passes the rules. The previous name is only known for changes made while the bot is running and the member or thread is cached. Otherwise nicknames behave as `'reset'`, and threads use `renameThreads` if set.

## Log channel

```ts
log: { channelId: '123', includeContent: true, reviewButtons: true }
```

Posts a card for every actionable or flagged verdict. The channel must be in the same server. The bot needs View Channel, Send Messages and Embed Links there. Set `includeContent: false` to keep the offending text off the card.

## Review buttons

Flagged (uncertain) verdicts get **Remove** and **Ignore** buttons. The clicker needs Manage Messages, Manage Nicknames or Manage Threads, depending on what was flagged. **Remove** applies your actions, including strikes, and removes the content even if that action is not otherwise enabled. Removing a nickname also needs a higher role than the member. If removal would time out the member, the clicker needs Moderate Members and a higher role. The server owner passes both role checks. `dryRun` still applies.

**Allow this word** appears when you pass `onAllowWord` to `createModerator`, and needs Manage Server. You receive the whole words that matched. Save them to `allowedWords` and return a new policy object from `getPolicy`. Check the words first: allowing one that equals a blocked term unblocks it.

Pending reviews last 24 hours. By default they are held in memory, up to 500, and lost on restart; see [keeping reviews across restarts](#keeping-reviews-across-restarts). `attachModerator` handles the clicks. Without it, call `moderator.handleReview(interaction)`.

## Keeping reviews across restarts

Pass a `reviewStore` to `createModerator`. The package has no database dependency: you implement the storage.

```ts
const moderator = createModerator({
    policy,
    reviewStore,
    onStoreError: (error, { operation, reviewId }) =>
        log.error({ error, operation, reviewId }),
});
const detach = attachModerator(client, moderator);
```

A complete PostgreSQL implementation is in [postgres-review-store.ts](../examples/bots/postgres-review-store.ts). Without a `reviewStore`, reviews behave as described above.

### The interface

| Method                        | Contract                                                                 |
| ----------------------------- | ------------------------------------------------------------------------ |
| `loadPending({ now, limit })` | Items with status `pending` and `expiresAt > now`, at most `limit` (500) |
| `create(item)`                | Insert and resolve `true`. If the ID exists, change nothing: `false`     |
| `get(id)`                     | The item in any status, or `null`                                        |
| `claim(id, now)`              | Atomically move an unexpired `pending` item to `resolving`               |
| `update(item)`                | Replace the item with that ID. Reject if nothing was saved               |
| `delete(id)`                  | Remove the item                                                          |
| `deleteExpired(now)`          | Optional. Remove items with `expiresAt <= now`; called on load           |

`claim` must be a single conditional write, such as `UPDATE ... WHERE id = $1 AND status = 'pending'`, resolving `true` only if a row changed. A read followed by a write lets two moderators act at once. `get` and `loadPending` must return the status that `claim` set.

Set a timeout in your implementation. The package does not add one, so a call that never settles leaves that review waiting.

### Stored format

A `ReviewItem` is plain JSON. It holds no discord.js objects, policy or message body.

| Field                    | Meaning                                                         |
| ------------------------ | --------------------------------------------------------------- |
| `version`                | Format version, currently `1` (`REVIEW_VERSION`)                |
| `id`                     | 32 hex characters, derived from the offence                     |
| `status`                 | `pending`, `resolving` or `resolved`                            |
| `createdAt`, `expiresAt` | Epoch milliseconds                                              |
| `verdict`                | `kind`, `guildId`, scan flags, `findings`, `contentStored`, IDs |
| `resolution`             | When resolved: `action`, `moderatorId`, `resolvedAt`, `outcome` |

The IDs in `verdict` depend on `kind`:

| `kind`     | Fields                                                             |
| ---------- | ------------------------------------------------------------------ |
| `message`  | `channelId`, `messageId`, `authorId`, `targetIds`                  |
| `member`   | `userId`, and `name`, `previous` if content is stored              |
| `thread`   | `threadId`, `ownerId`, and `name`, `previousName` if stored        |
| `reaction` | `channelId`, `messageId`, and `spelled`, `reactionNames` if stored |

Store the whole item and return it unchanged. Items with a `version` this release does not know are not acted on or modified before they expire.

### Content and privacy

Findings include the matched words, and split-message findings include the joined text. If the policy has `log.includeContent: false` or `privacy.retainInput: false`, no user text is stored: `matched`, `decodedContent`, names and reaction letters are left out. The configured term in `findings[].word` is still stored.

For reviews rebuilt after a restart, this means **Allow this word** asks the moderator to add the word themselves, names are reset instead of restored, and reactions are scanned again. The review ID is a hash that covers the offending text, so someone with database access could test a guess against it.

### Resolving after a restart

The channel, message and member are fetched again from the stored IDs, and your current policy is applied. **Remove** acts on the content as it is now, which may have been edited since the card was posted. If it no longer exists, the review is closed as **No longer exists**. If Discord cannot be reached, nothing changes and the moderator can try again.

Resolved items are kept until they expire, so they are not loaded again and repeated events are recognised. While an item is pending, or for 24 hours after **Ignore**, the same content from the same target posts no second card. `onVerdict` still runs.

### Storage errors

Failures go to `onStoreError`, or to `onWarning` if you give none. `operation` is `load`, `create`, `get`, `claim`, `update`, `delete` or `expire`. Moderation actions do not depend on review storage.

| Failure             | What happens                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| Load                | `ready()` rejects and the next call retries. Reviews are still read one at a time |
| Create              | The card is posted without review buttons and says so                             |
| Read or claim       | The moderator is told to try again. Nothing changes                               |
| Update after acting | The card shows `not saved to storage`. The outcome is held in memory and retried  |

An unsaved outcome is retried when another review is created, and by `flushReviews()`, until the review expires; after that it is dropped. Its item stays `resolving`, so the action is not repeated. The same applies if the process stops during a resolution: the item stays `resolving` until it expires and needs a manual check.

### Start and shutdown

`attachModerator` starts loading. Without it, call `await moderator.ready()`, which rejects if the load fails. Review clicks wait for the load.

Before closing your database:

```ts
detach();
const unsaved = await moderator.flushReviews();
await pool.end();
```

`flushReviews` waits for review writes and button handling in progress, and returns the number of outcomes still unsaved. Those are lost when the process exits.

## Strikes

```ts
actions: {
    escalation: {
        expiresAfterMs: 7 * 24 * 60 * 60 * 1_000,
        warnVia: 'dm', // or 'channel'
        warnMessage: 'Please keep it clean. Strikes: {strikes}',
        steps: [{ strikes: 1, warn: true }, { strikes: 3, timeoutMs: 600_000 }],
    },
}
```

The highest step reached applies. Use this or `timeoutMs`, not both. One message counts once. Name and reaction offences give no strikes. `moderator.clearStrikes(guildId, userId)` resets a member.

Strikes are kept in memory by default. To keep them across restarts, pass a `strikeStore` implementing `add`, `count` and `clear`. `add` must ignore an offence ID it has already recorded.

## Censored repost

`repostCensored: true` (with `deleteMessages`) reposts a masked copy through a webhook, named after the author with "(filtered)". It needs Manage Webhooks. Mentions never ping. The reply link is lost. Only the text is reposted: attachments and stickers are dropped. Messages with no text, split messages and incomplete scans are not reposted. Link previews are always suppressed.

## Reaction spelling

`reactionSpelling: true` reads letter and number emoji reactions in order as one word, and checks again when a reaction is removed. `{ anyRun: true }` also checks every run inside it, which catches padded words but also innocent ones, such as `ham` in `sham`. `removeReactions: true` removes the ones that spell a blocked word, which needs Manage Messages. Enable the `GuildMessageReactions` intent, plus the `Message`, `Channel` and `Reaction` partials for older messages.

## Native AutoMod sync

```ts
const result = await syncNativeAutoMod(guild, policy);
```

Creates or updates one Discord AutoMod rule with your plain words and edge wildcards, plus their [extra forms](#inflections-and-masked-words) when `inflections` is on. `masking` and `rules` are not copied. `result.skipped` lists what Discord cannot express. If nothing is left to sync, the existing rule is disabled. It needs Manage Server, and nothing runs unless you call it. Messages Discord blocks never reach the bot, so they get no log card or strike. Discord's matching differs from swearproof's, so test your list. If you use `categoryIds` exemptions, confirm in Discord that the rule shows them.

## Customising

### Censor mask

```ts
policy: { blockedWords: ['example'], mask: '[removed]' }
// or build it from the blocked text
policy: { blockedWords: ['example'], mask: (text) => '#'.repeat(text.length) }
```

Used by reposts and `guard.censor`. A repost whose result is still blocked (such as a spoiler around the original word) is not sent.

### Log card

`formatLog` receives the default card. Change it, or return any discord.js message payload, or `null` to post nothing.

```ts
createModerator({
    policy,
    // Restyle the default embed.
    formatLog: (card) => {
        card.embeds[0]!.color = 0xff69b4;
        card.embeds[0]!.title = 'AutoMod';
        return card;
    },
});
```

For Components V2, build your own payload from `verdict` and `results`, and add `buttons` to keep the review and Jump buttons:

```ts
formatLog: (_card, { verdict, results, buttons }) => ({
    flags: MessageFlags.IsComponentsV2,
    components: [
        new TextDisplayBuilder().setContent(formatVerdict(verdict, results)),
        ...buttons,
    ],
}),
```

Mentions do not ping unless your payload sets `allowedMentions`. Escape user text that you add yourself.

### Repost

```ts
formatRepost: (repost, { droppedFiles }) => ({
    ...repost,
    content: droppedFiles
        ? `${repost.content}\n-# attachment removed`
        : repost.content,
}),
```

You can change `content`, `username` and `avatarURL`, or return `null` to skip. The result is scanned again, and is not posted if it is blocked or the scan could not finish.

### Warnings

Set `escalation.warnMessage`. `{strikes}` is replaced with the active count.
