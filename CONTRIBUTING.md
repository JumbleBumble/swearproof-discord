# Contributing

Use Node.js 24 for development. The packaged runtime targets Node.js 18 and later.

```sh
npm run ci:local
```

This installs the locked dependencies from scratch and runs the checks on your machine. For a repeat run, use `npm run check`. No hosted CI is required.

Use `npm run test:watch` while working, and `npm run examples:check` to compile and run the offline examples.

Keep tests neutral and deterministic, using fake Discord objects instead of a live server. Add regression coverage for behavior changes. See [SECURITY.md](SECURITY.md) for private vulnerability reports.

See the [maintainer guide](docs/maintainers/README.md) for release checks. None of them publish anything.
