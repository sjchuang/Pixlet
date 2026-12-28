# Contributing

Issues and pull requests are welcome in Chinese or English.

- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. It is short.
- Before opening a pull request, run `npm run build`, `npm test` and `npm run test:e2e`.
- Write comments and documentation in English. `README.zh-TW.md` is the one translation; keep it in step with `README.md`.
- Every visible string needs both languages: `t('中文', 'English')`.
- Keep Pixlet light. A new dependency needs a reason in the pull request, and `node scripts/notices.mjs` afterwards.
- Contributions are accepted under the project's licence, GPL-3.0-or-later.

## Releasing

Stable versions are always x.y.0. Any other patch number is a beta: 0.1.1, 0.1.2 and so on lead up to 0.2.0. The CI workflow marks betas as pre-releases, the one-line installer takes the newest version of either kind, the app offers them only with Beta Updates on, and on PyPI they are called 0.1.1b0, which pip installs only with `--pre`. The notes of a stable version should cover everything since the last stable one.

1. Set the version with `npm version --no-git-tag-version 0.1.1`, set the same in `src-tauri/Cargo.toml` and `Cargo.lock`, run `node scripts/notices.mjs`, and date its section in `CHANGELOG.md`.
2. Push to `main`. **A new version number there is the release:** once the CI workflow has built and tested everything, Windows included, it tags the commit, publishes the GitHub release with that changelog section and starts the PyPI upload. A version that already has a tag is not published again.

Two things are needed once, before the first release:

- The repository must be public. Until then, neither the one-line installer nor the downloads work for other people.
- On PyPI, under *Your projects → Publishing*, add a pending publisher with project `pixlet`, owner `sjchuang`, repository `Pixlet`, workflow `pypi.yml` and environment `pypi`.
