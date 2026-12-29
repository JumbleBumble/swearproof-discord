# Changelog

## 3.0.0 — swearproof 0.5

- Requires swearproof 0.5, with faster scans.
- Added the `masking` and `inflections` policy options, and support for `inflections` and `context` on rules. See [the configuration guide](docs/configuration.md#directed-context).
- Findings include `context` for rules that require it, and log cards and `formatVerdict` show it.
- With `inflections`, `syncNativeAutoMod` also copies the plural and past forms.
- Split-message checks act on a term that another message makes directed. Only the message holding the term is deleted.
- Uppercase letter and digit codes such as `A55` now follow `numericMatches`, which sends them to review by default.
- `\*` and `<@!id>` mentions are now read as users see them.
- Split-message findings are never reposted, even when only one message is removed.

## 2.1.0 — Saved reviews

- Added a optional `reviewStore` option, so pending reviews survive a restart. See [the configuration guide](docs/configuration.md#keeping-reviews-across-restarts).
- Added `onStoreError`, `Moderator.ready()`, `Moderator.flushReviews()`, `REVIEW_VERSION` and the review storage types.
- Behaviour without a `reviewStore` is unchanged.

## 2.0.1 — Lookalike fix

- Fixed a review-only result replacing an actionable one for the same word, which let some lookalike spellings through with only a review.

## 2.0.0 — swearproof 0.3

- Requires swearproof 0.3, with much faster scans of large word lists.
- Added the `numericMatches` and `evasion` policy options, and support for `numericMatches`, `threshold` and `strict` on rules.
- Findings include `evasion`, and log cards list its signals.
- Number-only matches such as `455` are now sent to review by default instead of being actionable. A number split across messages is not reported.
- Some lookalike matches that were only sent to review are now actionable.
- When custom emoji, masked links or letter emoji change a match's score, the text as users see it decides.
- To restore 1.x decisions: `numericMatches: 'enforce'` and `evasion: { enabled: false }`.

## 1.0.1 — Moderation fixes

- Fixed flagged messages clearing split-message history, which let a split word through when one of its pieces was flagged.
- Fixed split-message scans that could not finish ignoring `onIncomplete`. By default they are now flagged for review, and `'block'` makes them actionable.
- Censored reposts and restored names are no longer used when their scan could not finish.
- `checkInteraction` now returns `false` for input that could not be fully scanned, including under `onIncomplete: 'allow'`.
- Reaction spelling can now remove letters when an unfinished scan is blocked or sent to review.

## 1.0.0 — Initial release

- Message, edit, display name, thread and reaction moderation for discord.js 14.
- Split-message detection and cleanup of custom emoji, masked links and letter emoji.
- Per-server policies, exemptions and dry runs.
- Opt-in deletion, timeouts, strikes, renaming, name restoring and censored reposts.
- Log cards with review buttons that check permissions and role order.
- Text guard for bot input and sync to Discord's native AutoMod.
- ESM package with TypeScript declarations and Node.js 18+ compatibility.
