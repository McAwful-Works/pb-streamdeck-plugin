# PhantomBot Control (Stream Deck)

Control **PhantomBot** from your Elgato Stream Deck. The plugin talks to your bot over PhantomBot's **authenticated HTTP panel API**. You can **run chat commands** from keys (one command per key); the codebase is structured so more actions can be added later.

> **Not official PhantomBot software.** This project is independent: it is not affiliated with, endorsed by, or supported by the [PhantomBot](https://github.com/PhantomBot/PhantomBot) project. Author: **McAwful**.

**Contents:** [What you get](#what-you-get) · [For Stream Deck users](#for-stream-deck-users) · [For developers](#for-developers) · [Security and privacy](#security-and-privacy) · [Links](#links) · [License](#license)

---

## What you get

- **Per-key command** — Each key stores its own command text. The plugin adds a leading `!` if you omit it (PhantomBot treats `!` as a chat command).
- **Shared bot settings** — Bot URL, panel **webauth** token, and bot Twitch username are saved once as **plugin global settings** (shared by every key).
- **Connection test** — From the property inspector, **Test** checks URL and token before you rely on keys.
- **TLS options** — Optional **Don't verify HTTPS certificates** for self-signed or broken chains, with in-app warnings. Plain `http://` is supported with its own warning (often fine on a trusted local network).
- **Key title** — The label on the device is whatever you set in Stream Deck's **Title** field; it is not copied from the command text.

---

## For Stream Deck users

### What you need

- **Stream Deck** app **7.1** or newer (see `com.mcawful.pbstreamdeck.sdPlugin/manifest.json` → `Software.MinimumVersion`).
- **PhantomBot** reachable over HTTP/HTTPS, with a valid panel **webauth** token (the `webauth` value in PhantomBot's `config/botlogin.txt`).

### Get the plugin (Marketplace)

**Recommended:** install **PhantomBot Control** from the **Elgato Marketplace** (the same catalog the Stream Deck app uses).

1. Open the **Stream Deck** app and go to the **Stream Deck Store** (or **Marketplace** / plugin store, depending on your app version).
2. Search for **PhantomBot Control** and choose **Install**.

You can also browse plugins on the [Elgato Marketplace](https://marketplace.elgato.com/stream-deck/plugins) in a web browser; after you install from there, Stream Deck picks up the plugin like any other store install.

Updates appear through the store like other Marketplace plugins.

### Install locally (optional)

Use this path if you prefer a file from GitHub, need a specific build, or are testing a change that is not on the store yet.

**Packaged file** (for example a `.streamDeckPlugin` from [Releases](https://github.com/mcawful/pb-streamdeck-plugin/releases)):

1. Quit Stream Deck if the installer suggests it.
2. Double-click the `.streamDeckPlugin` file so Stream Deck registers it.
3. Restart Stream Deck if the plugin does not show up.

**From this repository (advanced):** build the bundle first ([Build from source](#build-from-source)), then register `com.mcawful.pbstreamdeck.sdPlugin` with Stream Deck (for example **`streamdeck link`** from [@elgato/cli](https://www.npmjs.com/package/@elgato/cli), or by copying the folder into Stream Deck's plugins directory for your OS).

After a **local** install or manual upgrade, restart Stream Deck or run:

```bash
streamdeck restart com.mcawful.pbstreamdeck
```

### First-time setup (bot connection)

You usually configure the bot **once** for the whole plugin. Change it only if your URL, token, or bot username changes.

1. Add the **Run Command** action from the **PhantomBot Control** category.
2. Select the key and open the **property inspector** (right-hand panel in Stream Deck).
3. Expand **Bot connection configuration**.
4. Set:
    - **Bot URL** — Address of PhantomBot's web server, starting with `http://` or `https://`. PhantomBot uses HTTPS on port 25000 by default, so for a bot on the same computer this is usually `https://127.0.0.1:25000`.
    - **Bot webauth token** — Sent as the `webauth` header (panel token).
    - **Bot Twitch username** — Sent as the `user` header (who PhantomBot treats as sending the command for permission checks).
5. Click **Test**. You should see a success message if URL and token are correct.
6. If the test says **HTTPS certificate not trusted**, the bot is probably using PhantomBot's default self-signed certificate. You may enable **Don't verify HTTPS certificates** after reading the warning. Prefer fixing the certificate when you can.
7. If you use **`http://`**, read the in-app warning: traffic is not encrypted; that is often acceptable on a **trusted local network** only.

### Command field

Under **Command**, enter the chat command **with or without** `!` (for example `commercial 30` or `!commercial 30`). Set the key **Title** in Stream Deck to whatever you want shown on the hardware.

### Troubleshooting (users)

- **Alert on key press** — Often missing global settings (URL, token, username), a bot URL without `http://` or `https://`, an empty command, a URL that does not lead to PhantomBot, or PhantomBot returned an error or refused the command (for example it does not exist, is on cooldown, or the user lacks permission). An alert also appears if PhantomBot does not reply within 10 seconds; the command may still have run, so check before pressing again. If the bot's address redirects somewhere else, enter the final address instead: the plugin only follows a redirect from `http://` to `https://` on the same host, so that your token is not sent to another one. Check Stream Deck **plugin logs** if needed (Stream Deck → plugin / diagnostics depending on version).
- **OK on key press, but nothing happens** — OK means PhantomBot accepted the command, not that it did what you wanted. PhantomBot 3.24.9.0 and older do not report whether a command ran, so the key shows OK even if the command does not exist. With PhantomBot 3.25.0.0 and newer, the key shows an alert instead. Check PhantomBot's log to see what happened.
- **Commands with emoji or other special characters show an alert** — These need PhantomBot 3.17.1.0 or newer.
- **Test fails or times out** — Firewall, wrong URL, or PhantomBot not running. Confirm the URL opens from a browser on the same machine when appropriate.
- **HTTPS certificate not trusted** — The plugin does not accept the bot's certificate, even if your browser does; try the verify option only if you understand the risk. Switching to `http://` helps only if PhantomBot runs with `usehttps=false`, because it otherwise redirects back to HTTPS.

---

## For developers

### Repository layout

```
com.mcawful.pbstreamdeck.sdPlugin/   # Shipped plugin bundle (manifest, locale, UI, icons, Rollup output)
  manifest.json                      # Plugin metadata, actions, Stream Deck / Node version requirements
  en.json                              # English strings (store / UI)
  bin/plugin.js                        # Produced by `npm run build` (do not edit by hand)
  ui/phantomControl.html               # Property inspector (HTML + inline script)
  ui/sdpi-components.js                # Third-party UI library, kept as published
  imgs/plugin/                         # Marketplace, category, and action imagery
src/                                   # TypeScript source (compiled into bin/plugin.js)
  plugin.ts                            # Entry: register actions; inspector → plugin (e.g. connection test)
  actions/runCommand.ts                # Run Command action: keyDown → PhantomBot HTTP
  settings.ts                          # Global vs per-action settings types
  lib/phantomBot.ts                    # Undici: PUT /dbquery; GET /authcheck connection test
  lib/commandResult.ts                 # Outcome PhantomBot reports for a command
  lib/chatCommandMessage.ts            # Adds the leading `!` to a command
  lib/connectionProblems.ts            # Wording for unusable URLs and failed requests
  lib/toBool.ts                        # Boolean coercion for persisted settings
  lib/streamDeckConnection.ts          # sendToPropertyInspector with explicit action context
scripts/checkVersions.mjs              # Version check used by CI
```

### Build from source

Use **Node.js 24**, the version that CI and the manifest (`Nodejs.Version`) use.

```bash
npm install
npm run build
```

Output: `com.mcawful.pbstreamdeck.sdPlugin/bin/plugin.js`.

During development:

```bash
npm run watch
```

This rebuilds on change and runs `streamdeck restart com.mcawful.pbstreamdeck` when the Rollup watch cycle ends. The Elgato CLI comes with `npm install`; to run `streamdeck` commands directly, use `npx streamdeck …` or install the CLI globally.

### Scripts

| Command                    | Purpose                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run build`            | Production Rollup bundle into `com.mcawful.pbstreamdeck.sdPlugin/bin/`                    |
| `npm run watch`            | Watch mode + restart plugin (see note above)                                              |
| `npm run typecheck`        | `tsc --noEmit`                                                                            |
| `npm run format`           | `prettier --write .` (respects `.prettierignore`)                                         |
| `npm run format:check`     | `prettier --check .` — useful in CI                                                       |
| `npm test`                 | Unit tests                                                                                |
| `npm run test:integration` | Tests against local HTTP and HTTPS servers                                                |
| `npm run check:versions`   | Checks that `package.json`, `package-lock.json`, and `manifest.json` agree on the version |
| `npm run validate`         | `streamdeck validate com.mcawful.pbstreamdeck.sdPlugin`                                   |
| `npm run pack`             | `npm run build` then `streamdeck pack …` → `com.mcawful.pbstreamdeck.streamDeckPlugin`    |

Elgato CLI: [validate](https://docs.elgato.com/streamdeck/cli/commands/validate), [pack](https://docs.elgato.com/streamdeck/cli/commands/pack).

### Release process

Releases are cut by CI, not by hand. Two workflows drive it:

| Workflow                | Trigger                                          | Does                                                            |
| ----------------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| `pr-release-branch.yml` | PR targeting `release` or `main`                 | Checks versions, types, formatting, tests, and packs            |
| `release.yml`           | `release` → `main` PR merged, or manual dispatch | Repeats the checks, packs, tags, and publishes a GitHub Release |

**1. Land the work.** Branch from `release` (`hotfix/…`, `feature/…`) and open a PR **into `release`**. Tests run there.

**2. Bump the version** on `release`, in its own commit — all three stay in step:

```bash
npm version <x.y.z> --no-git-tag-version
```

That updates **`package.json`** (semver) and **`package-lock.json`**. Edit **`manifest.json` → `Version`** by hand to the four-part form (`<x.y.z>.0`). CI fails when the three do not match.

**3. Cut the release.** Open a PR from `release` **into `main`**. Merging it runs `release.yml`, which repeats the checks, runs `npm run pack`, and publishes a GitHub Release tagged `v{version from package.json}` with the `.streamDeckPlugin` attached.

**4. Reconcile.** Whenever something merges directly into `main`, merge `main` back into `release` so `release` stays a superset of `main`.

#### The tag guard

`release.yml` will not publish a version whose tag already exists. It logs a notice and skips the build and publish steps, so re-merging `release` without a version bump is a harmless no-op rather than an overwrite of a published release.

To republish deliberately — say, to replace a broken asset — run the workflow manually from the Actions tab with **`force`** enabled. That path overwrites the existing release, so it is opt-in only and never reachable from a merge.

#### Changes that should not cut a release

`release.yml` only fires when the merged PR's head branch is `release` (or `release/**`). Tooling and docs changes can therefore be landed straight onto `main` from a branch named anything else (`chore/…`), which skips the workflow entirely. Merge `main` back into `release` afterward, as in step 4.

### How it talks to PhantomBot (technical)

On **key press**, the plugin sends an authenticated **`PUT`** to `{baseUrl}/dbquery` with headers `user`, `message`, `webauth`, and `result: true`. The `message` header is normalized so chat commands start with `!`. Headers cannot hold characters outside Latin-1, such as emoji, so those commands send `user` and `message` in a JSON body instead (PhantomBot 3.17.1.0 and newer). The request times out after 10 seconds.

The `result` header asks PhantomBot for the outcome of the command, which it returns as JSON such as `{"status":"cooldown","command":"hello","retryAfter":5}` ([PhantomBot#3861](https://github.com/PhantomBot/PhantomBot/pull/3861), PhantomBot 3.25.0.0 and newer). The key shows OK for `ran`, `alias_dispatched`, and `pending`, and an alert for any other status, with the reason in the plugin log. `ran` means the command passed PhantomBot's checks, not that it did what was intended. Older bots ignore the header and reply `event posted`, so the key shows OK once the request is accepted. Any other reply is not from PhantomBot, so the key shows an alert.

The **connection test** first sends an authenticated **`GET`** to `{baseUrl}/authcheck`. PhantomBot 3.24.6.0 and newer answer **200** with the body `PBok` when the token is valid, or **401** when it is not.

On any other answer, the plugin falls back to authenticated **`GET`** `{baseUrl}/dbquery?table=modules&tableExists` and requires **200** with a JSON reply naming the `modules` table, so a server that is not PhantomBot does not pass. **This fallback is deprecated:** it is kept for PhantomBot older than 3.24.6.0 and will be removed in a future release. Timeouts and errors are surfaced in the property inspector. The test asks for the bot username when it is empty, but does not check that it is right, or whether the bot is connected to Twitch chat.

**Redirects** are followed only from `http://` to `https://` on the same hostname, which is how PhantomBot answers `http://` requests when it uses HTTPS. The first request, token included, still travels unencrypted, so prefer an `https://` URL. Any other redirect counts as a failure, because following it could send the webauth token to another host.

HTTP is implemented with [Undici](https://github.com/nodejs/undici). Optional `rejectUnauthorized: false` is applied only when the user enables **Don't verify HTTPS certificates**.

For PhantomBot server behavior, refer to upstream source (for example `HTTPAuthenticatedHandler` and related HTTP handlers in the PhantomBot repo).

### Property inspector

The UI uses [sdpi-components](https://sdpi-components.dev/) v3.0.2, shipped as `ui/sdpi-components.js` so that the page that holds the token never runs a remote script. To update it, replace that file and the version in `ui/sdpi-components.LICENSE.txt`. Global settings and per-key settings are read/written through the Stream Deck client APIs in that script.

### Node.js debugging (manifest)

Released builds use **`Nodejs.Debug`: `disabled`** in `manifest.json` (better for end users). For local debugging you may temporarily set it to **`enabled`** so you can attach a debugger to the plugin process; revert before shipping a release build.

### Stack

- [Elgato `@elgato/streamdeck`](https://www.npmjs.com/package/@elgato/streamdeck) SDK (TypeScript)
- [Rollup](https://rollupjs.org/) for bundling
- [Undici](https://github.com/nodejs/undici) for HTTP

---

## Security and privacy

- **Webauth and URL** are stored in Stream Deck **global plugin settings** (like other plugins). Treat the machine account and Stream Deck backups accordingly.
- **`http://`** sends tokens and commands in **cleartext** on the network segment between Stream Deck's host and PhantomBot.
- **Disable certificate verification** for HTTPS weakens TLS and is intended only for controlled environments; the UI explains the tradeoff.

---

## Links

- **This repo:** [github.com/mcawful/pb-streamdeck-plugin](https://github.com/mcawful/pb-streamdeck-plugin) — [Issues](https://github.com/mcawful/pb-streamdeck-plugin/issues)
- **Install from Marketplace:** [marketplace.elgato.com/stream-deck/plugins](https://marketplace.elgato.com/stream-deck/plugins) (search for **PhantomBot Control**)
- **PhantomBot (upstream):** [github.com/PhantomBot/PhantomBot](https://github.com/PhantomBot/PhantomBot)

---

## License

[MIT](LICENSE) — Copyright (c) 2026 McAwful
