<p align="center">
  <img src="assets/sandclave-banner.svg" alt="Sandclave" height="80">
</p>

# Sandclave Studio

Studio is the web and desktop IDE for [Sandclave](https://github.com/sandclave/sandclave) agents. Edit a TypeScript loop, see which tools the agent called and turn a conversation into a regression test.

[Desktop releases](https://github.com/sandclave/studio/releases) · [Setup](docs/getting-started.md) · [Guides](docs/quick-start.md) · [简体中文](docs/zh-Hans/quick-start.md)

![Studio showing a /help command, its TypeScript handler and a passing test](assets/studio-projects.png)

## Quick start

Build Studio and Runtime from current sources to use `sandclave:loops/v2`. The published RC.1 binaries predate this API. If your agent imports the previous loop package, [port its entry file](docs/loops-reference.md#port-an-existing-loop) before upgrading. For those binaries, see the [RC.1 guide](https://github.com/sandclave/studio/blob/v0.1.0-rc.1/README.md#quick-start).

**Desktop** — Open the [Studio Desktop build](#development) and choose **Start locally**. Studio starts the bundled runtime and connects to it. Each [local workspace](docs/getting-started.md#local-workspaces) has its own files and SQLite database.

**Browser** — [Start a Sandclave server](https://github.com/sandclave/sandclave#quick-start), then run the web app with Node.js 22.12+ and npm.

```sh
git clone https://github.com/sandclave/studio.git
cd studio/web
npm ci
npm run dev
```

Open the URL printed by Vite. Enter the [server address](docs/getting-started.md#connecting--using-studio) (`http://127.0.0.1:8080` for the starter) and the admin token printed at startup. Choose **Connect**. Leave **Remember** off on shared devices. The browser stores remembered tokens in plaintext.

## Test a change before it goes live

In **Playground**, select the starter `assistant` and send `/help`. This works without a model key.

1. Open the loop in **Projects → Agents**. Choose **Test draft**. The starter checks three replies using a mock model and file.
2. Change the `/help` reply to `Ask me about this workspace.` and test again. The first check fails. Playground still returns the old reply.
3. Choose **Edit mock**, update the first expected reply and rerun **Test draft**.
4. Choose **Apply & save** to reload the agent without restarting the server. **Save scenario** writes the test separately. Send `/help` again in Playground to see the new reply.

For live chat, [connect a model](docs/build-an-assistant.md) and select it in the agent’s **Config** tab.

## Inside Studio

- **[Agent Builder](docs/built-in-loops.md)** — Combine [callable behaviors](docs/standard-loops.md) in a single TypeScript loop. Add commands and [tools](docs/standard-tools.md) in **Compose** or edit the same draft in code.
- **[Playground](docs/testing.md#read-a-trace)** — Follow a live message through **Trace** or step through recorded events to find a failed call.
- **[Replay & Eval](docs/testing.md)** — Choose **From thread**, review the captured messages and fill in missing mocks. Run the YAML scenario and use **Compare** to check replies and tool calls side by side.
- **[Configuration](docs/configuration.md)** and **Administration** — Manage channels, models, users, [memory](docs/memory.md), storage and limits.

From **Settings → Local workspaces**, you can deploy a saved agent to [Sandclave Cloud](https://sandclave.com). Review the code for secrets first. History, memory and provider keys stay local.

## Development

See the [web](web/README.md) and [desktop](desktop/README.md) build guides. Run `make test` from the repository root.

### Test with a Runtime checkout

With Chromium installed, run `make test-runtime SANDCLAVE_DIR=../sandclave` to check the examples and exercise the editor against a temporary server. After shared API changes, run `make docs-sync SANDCLAVE_DIR=../sandclave` before testing.

Studio is source-available under [FSL-1.1-ALv2](LICENSE). Each version converts to Apache-2.0 two years after release. See [third-party notices](THIRD_PARTY_NOTICES.md). Contributors must agree to the [CLA](.github/CLA.md).
