# Configuration

## Policy options

A policy accepts the [swearproof detector options](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md) (`blockedWords`, `rawBlockedPatterns`, `allowedWords`, `rules`, `detection`, `steganography`, `budget`, `privacy`, `cache`, `numericMatches`, `evasion`) plus:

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

Keyword `rules` also accept `numericMatches`, `threshold` and `strict`. Split-message checks only report actionable matches, so a number split across messages needs `'enforce'`. To restore the 1.x decisions:

```ts
policy: {
    blockedWords: ['example'],
    numericMatches: 'enforce',
    evasion: { enabled: false },
}
```

See [evasion scoring](https://github.com/JumbleBumble/swearproof/blob/main/docs/configuration.md#evasion-scoring) for signals and weights.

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

Pending reviews last 24 hours, up to 500, and are lost on restart. `attachModerator` handles the clicks. Without it, call `moderator.handleReview(interaction)`.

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

Creates or updates one Discord AutoMod rule with your plain words and edge wildcards. `result.skipped` lists what Discord cannot express. If nothing is left to sync, the existing rule is disabled. It needs Manage Server, and nothing runs unless you call it. Messages Discord blocks never reach the bot, so they get no log card or strike. Discord's matching differs from swearproof's, so test your list. If you use `categoryIds` exemptions, confirm in Discord that the rule shows them.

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
