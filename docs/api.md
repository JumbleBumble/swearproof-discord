# API reference

Import named exports from `swearproof-discord`. The package has no global moderator or word list.

## Moderator

`createModerator(options: ModeratorOptions)` returns a `Moderator`.

| Option         | Meaning                                                    |
| -------------- | ---------------------------------------------------------- |
| `policy`       | One [policy](configuration.md) for every server            |
| `getPolicy`    | `(guildId) => Policy \| null`, instead of `policy`         |
| `onVerdict`    | `(verdict, results)` for actionable and flagged verdicts   |
| `onWarning`    | Non-fatal problems; defaults to `console.warn`             |
| `strikeStore`  | A `StrikeStore`; defaults to memory                        |
| `onAllowWord`  | `(guildId, words)`; enables the **Allow this word** button |
| `formatLog`    | Change or replace the log card; `null` posts nothing       |
| `formatRepost` | Change a censored repost; `null` skips it                  |
| `reviewStore`  | A `ReviewStore`; defaults to memory                        |
| `onStoreError` | `(error, { operation, reviewId? })` for review storage     |

| Method                             | Return and semantics                               |
| ---------------------------------- | -------------------------------------------------- |
| `inspectMessage(message, source?)` | Verdict or `null`; source is `created` or `edited` |
| `inspectMember(member, previous?)` | Verdict or `null` for the display name             |
| `inspectThread(thread, previous?)` | Verdict or `null` for the title                    |
| `inspectReaction(reaction, user?)` | Verdict or `null` for letter reactions             |
| `enforce(verdict)`                 | Apply opted-in actions; returns `ActionResult[]`   |
| `handleReview(interaction)`        | Handle a review button; `false` if not one         |
| `forgetMessage(messageId)`         | Drop a message from split history                  |
| `clearStrikes(guildId, userId)`    | Reset a member's strikes                           |
| `ready()`                          | Load stored reviews; rejects if that fails         |
| `flushReviews()`                   | Finish review writes; returns the unsaved count    |

Inspect methods take no action.

`attachModerator(client, moderator, onError?)` subscribes to the client events and returns a function that detaches them.

## Verdicts

| Field        | Meaning                                              |
| ------------ | ---------------------------------------------------- |
| `kind`       | `message`, `member`, `thread` or `reaction`          |
| `actionable` | Actions may apply                                    |
| `flagged`    | Worth a human look; no actions apply                 |
| `incomplete` | The scan could not finish                            |
| `findings`   | Matched term, surface, confidence, methods and spans |

A finding examined by evasion scoring also has `evasion`, with a `score` and `signals`. A finding from a rule with [`context`](configuration.md#directed-context) has `context`, with a `verdict` and `cue`.

Message verdicts include `targets`, the messages at fault. A split match can have several, or one that is not the latest `message`.

## Action results

Each result has `type`, `targetId` and `status`: `done`, `failed`, `skipped` or `planned`. It may include `reason`, `strikes` or `until`.

Types are `delete`, `timeout`, `nickname`, `thread-name`, `strike`, `warn`, `repost` and `reaction`.

## Text guard

`createTextGuard(options, warn?)` needs no Discord client.

| Method                      | Return                               |
| --------------------------- | ------------------------------------ |
| `check(text, surface?)`     | `TextVerdict`                        |
| `censor(text, mask?)`       | Text with actionable matches masked  |
| `checkFragments(fragments)` | Actionable matches needing fragments |

## Other exports

| Export                                      | Purpose                                |
| ------------------------------------------- | -------------------------------------- |
| `checkInteraction(guard, interaction)`      | `true` if all values pass a full scan  |
| `getInteractionText(interaction)`           | The strings that would be checked      |
| `syncNativeAutoMod(guild, policy, options)` | Maintain a native AutoMod rule         |
| `formatVerdict(verdict, results?)`          | Readable summary                       |
| `buildLogCard(verdict, results, options)`   | The default log card payload           |
| `parseDuration(value)`                      | `'2m'` or `90` seconds to milliseconds |
| `inlineCode(value)`                         | Safe Discord inline code               |
| `cleanDiscordText(text)`                    | Cleaned text with offset mapping       |
| `getMessageSurfaces(message, options)`      | Every scannable string on a message    |
| `emojiLetter(name)`                         | The letter a reaction emoji stands for |
| `SplitTracker`, `MemoryStrikeStore`         | Building blocks                        |

`REVIEW_VERSION` is the format of stored reviews.

Public TypeScript types are exported from the package root, including `ReviewStore`, `ReviewItem`, `StoredVerdict`, `ReviewResolution`, `ReviewStatus`, `ReviewAction`, `ReviewStoreOperation` and `ReviewStoreErrorContext`. See [keeping reviews across restarts](configuration.md#keeping-reviews-across-restarts).
