# Research: how desktop apps run a stable and a development version side by side

_Created: 2026-12-26 · Used by: [nightly-app](../ideas/nightly-app.md)_

**Question:** how do other apps let their team use the app every day while they change it?

**Answer:** each version is a separate app: its own name, app ID, and data folder. The version that runs from source gets these by itself, and nobody has to remember a setting. We read the source code of four apps on 2026-12-26.

| App | Versions | How they are kept apart |
|---|---|---|
| [Zed](https://github.com/zed-industries/zed/blob/main/crates/release_channel/src/lib.rs) | Zed, Zed Preview, Zed Nightly, Zed Dev | A channel, set at build time, gives the display name and the app ID (`dev.zed.Zed-Nightly`). The [single-instance check](https://github.com/zed-industries/zed/blob/main/crates/zed/src/zed/mac_only_instance.rs) uses another port per channel. Dev never looks for updates. |
| [VS Code](https://github.com/microsoft/vscode/blob/main/product.json) | VS Code, Insiders, Code - OSS (from source) | `product.json` holds the name, app ID, data folder, and lock name. [From source](https://github.com/microsoft/vscode/blob/main/src/vs/platform/environment/node/userDataPath.ts), the data folder is always `code-oss-dev`, set by the [start script](https://github.com/microsoft/vscode/blob/main/scripts/code.sh). It also has its own icon. |
| [GitHub Desktop](https://github.com/desktop/desktop/blob/development/app/package-info.ts) | production, beta, development | A development build adds `-dev` to the name and `Dev` to the bundle ID, and has [its own icons](https://github.com/desktop/desktop/blob/development/script/dist-info.ts). |
| [Signal Desktop](https://github.com/signalapp/Signal-Desktop/blob/main/app/user_config.main.ts) | production, beta, development | Development uses its own data folder, and talks to [test servers](https://github.com/signalapp/Signal-Desktop/blob/main/CONTRIBUTING.md) by default. |

## Nightly builds
- Zed builds Nightly from `main` [on a schedule, twice a day](https://github.com/zed-industries/zed/blob/main/.github/workflows/release_nightly.yml). Its [FAQ](https://zed.dev/faq) says that Preview gets a week of testing before Stable.
- VS Code works in [monthly rounds](https://github.com/microsoft/vscode/wiki/Development-Process). In the last week, the team tests, makes a pre-release on the Insiders channel, and publishes it as stable after 24 hours with no changes.

## A database and two versions
Zed has [one SQLite file per channel](https://github.com/zed-industries/zed/blob/main/crates/db/src/db.rs) (`0-stable`, `0-nightly`). When a newer version has already changed the file, the older app doesn't touch it: it uses an empty database in memory and tells the user.

## A warning
Two desktop apps with the same app ID [blocked each other](https://github.com/anthropics/claude-code/issues/32614): the second one closed at once.

## Limits
We read the code and docs, and ran none of these apps. We found little about how the teams use their builds from day to day. The Zed FAQ and the issue about the app ID were read through a search summary.
