# Changelog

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
