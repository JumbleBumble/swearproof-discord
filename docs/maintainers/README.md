# Local release checks

Use Node.js 24 and run commands from the repository root. No GitHub Actions are needed.

## Development

- `npm run ci:local` installs locked dependencies from scratch, then runs `npm run check`.
- `npm run check` runs types, lint, formatting, tests, examples and the package smoke test.

## Before a release

Check the version in `package.json` and `package-lock.json`, and the changelog. Commit everything, then run:

```sh
npm run release:check
```

This validates metadata, does a clean install and audit, runs every check and leaves the tested tarball in `.release/`. Nothing is published.

Try the tarball in a test bot before publishing.

## Manual publication

```sh
git status --short
npm whoami
npm publish --dry-run ./.release/swearproof-discord-1.0.0.tgz
npm publish ./.release/swearproof-discord-1.0.0.tgz
```

Then test a fresh install and tag the commit `v1.0.0`.
