# Using the Runes workspace

## Windows desktop app

Download the Windows x64 executable and double-click it. Select **Open project folder** and choose the directory containing your JavaScript or TypeScript project. To explore the music demo, extract **Source code (zip)** from the matching release and choose `examples/aftertone`. [Download Runes.exe](https://github.com/Jaek-Kein/Runes/releases/latest/download/Runes.exe) · [GitHub Releases](https://github.com/Jaek-Kein/Runes/releases)

Each push to `main` builds the Windows app. After the analyzer, viewer and desktop tests pass, CI publishes the tested `Runes.exe`. The tag takes the form `v0.1.0+build.N`. The base version comes from `desktop/tauri.conf.json` and currently matches the npm package version, `0.1.0`. The `+build.N` suffix records the GitHub Actions run number as SemVer build metadata.

Release notes come from Git history. Starting at the released commit, CI finds its nearest ancestor with a published `main` build and lists the changes since that build, including direct commits and merged pull requests. The download link follows the latest successful release.

You can also pass the project path as the executable’s first argument. From the folder containing `Runes.exe`, use the same project path for proposal commands.

```powershell
.\Runes.exe "C:\Projects\my-app"
.\Runes.exe skill install "C:\Projects\my-app" | Out-Host
.\Runes.exe proposal list "C:\Projects\my-app" | ConvertFrom-Json
```

Copying the single Windows x64 EXE is sufficient on a machine with WebView2. The app expands its bundled Node runtime, analyzer and their notices to a versioned cache under `%LOCALAPPDATA%\Runes\runtime`. It verifies the cache on reuse. The project keeps its source and proposal history in its own directory. Windows supplies the WebView runtime separately. [Tauri WebView2 requirements](https://v2.tauri.app/reference/webview-versions/)

**File → Install agent skill** writes the embedded skill, marker spec, maintenance workflows and agent metadata under `.agents/skills/runes-markers/` in the target project. The installer also records the executable location and selected config in `.runes/desktop.json` so the agent can run the same checks from its own working directory. Run `skill install` again after moving the EXE. An identical installation is reusable. A different local edition is preserved unless you pass `--force`, which creates a backup under `.runes/`.

The same EXE provides `scan`, `validate`, `graph` and `proposal`. For a custom project config, launch with `Runes.exe <root> --config <path>`, and use that config when installing the skill from the CLI. `Runes.exe skill show | Out-Host` prints the bundled instructions.

To build the executable from source, install an official x64 Node.js 22+ release, Rust with the `x86_64-pc-windows-msvc` target and Visual Studio Build Tools with Desktop development with C++. Packaging reads the official Node checksums and license online. Run these commands from the checkout in a build-tools shell.

```powershell
npm ci
npm run desktop:build
npm run test:desktop
.\dist\desktop\Runes.exe examples\login
```

### License notices

The MIT License covers Runes code and its agent skill. If you copy the skill directory into another project by hand, copy the repository’s root `LICENSE` into `.agents/skills/runes-markers/` alongside `SKILL.md`. [MIT License](../LICENSE)

From the folder containing the Windows executable, run `.\Runes.exe licenses | Out-Host` in PowerShell to read the Runes license and the upstream notices for Node.js, TypeScript and esbuild. The runtime cache also contains those upstream notices in `THIRD-PARTY-NOTICES.txt`.

### Desktop build measurements

On Windows 11 x64 with an i9-12900H, we measured the proposal-handoff build against the two-file login fixture (six nodes and five edges). Across ten paired launches, median time from process start to the first complete workspace response was 2.98 s with a new Runes runtime cache and 0.51 s on the second launch. The 95th percentiles were 3.91 s and 0.61 s. On a warm backend, 100 sequential loopback reads including JSON decoding took 0.45 ms at the median and 0.66 ms at the 95th percentile. Window creation, WebView rendering and Codex handoff latency are outside this measurement.

## Run the browser viewer from a checkout

From the Runes checkout, install dependencies and build the analyzer with Node.js 22+. Building the viewer also requires stable Rust, Cargo and the native linker for your target. Once compiled, the viewer runs with Node.js and the checkout's analyzer dependencies. Cargo is only used at build time.

```sh
npm ci
npm run build
npm run build:viewer
node dist/cli.js serve examples/login --port 0
```

Open the printed loopback URL. The default port is 4173. Port 0 chooses an available port. Replace `examples/login` with your project path and use `--config <path>` to select a scanner config. Ctrl+C stops the viewer. Rebuild the viewer when changing its embedded browser assets or Rust code. Set `RUNES_VIEWER_BIN` to use a compiled viewer from another directory.

The native Rust process serves the embedded interface, watches project files and caches the latest snapshot. Sources are analyzed at startup, on relevant changes and when processing a proposal. Connected browser tabs receive server-sent events. The graph stays usable while the next snapshot is computed. A scan failure appears in the workspace and a subsequent successful scan restores it.

## Read a flow

```sh
node dist/cli.js graph examples/login --format text
node dist/cli.js graph examples/login --feature auth --out .runes/auth-graph.json
```

In **Flow map**, choose a feature and toggle **Include neighbors** to see declarations that cross its boundary. Search by declaration name or ID. Select a node or edge to open its source excerpt in the inspector. The `graph --feature` export includes direct neighbors, while the v0.1 `scan --feature` export filters declarations by membership. Both report diagnostics for the full configured project.

| Evidence | Example in the map | What it establishes |
|---|---|---|
| Verified | `auth.submit → auth.login-request` | A call expression resolves to the imported marked declaration. |
| Inferred | `auth.login-form → auth.submit` | The inline JSX callback contains a call to the handler. |
| Proposed | An extra processing step between the handler and request | A developer requested a change. Open the proposal to inspect its checks. |

The analyzer resolves supported bindings in the configured source set, including local imports, aliases and re-exports. Literal native `fetch` requests contribute endpoint nodes. Dynamic request targets or methods produce a diagnostic. Runtime dispatch, framework-specific routing and external packages can leave gaps in a graph. Use the application's own tests for execution order, branch coverage and behavior.

## Send a proposal to Codex

1. Open the project in Runes. Choose **File → Install agent skill** when setting up the project or upgrading from a version that only supported copying the handoff. This also installs `SessionStart` and `UserPromptSubmit` hooks in the project's `.codex/hooks.json`. In Codex, use **Review hooks** to trust these commands. A new, empty chat may first register when you send its first prompt. An already-open chat can register on its next prompt once Codex has loaded the hooks. [Codex hook review](https://learn.chatgpt.com/docs/hooks#review-and-trust-hooks)
2. In **Proposals**, select a proposal with the status **Open**. Runes remembers top-level chats that run an analysis or proposal command on this project, even without hooks. It prefers registrations seen in the past seven days for this checkout and Codex profile. With no recent registrations it asks the local Codex CLI for chats with this project's exact working directory. One candidate is selected automatically. With multiple candidates, choose the intended chat. Use **Refresh chats** after opening a new chat.
3. Choose **Send to Codex**. The message contains the skill name and a command for reading the proposal with the viewer's project path and config. **Queued** confirms Codex received the request. On a busy chat, it runs after the current turn. An agent's `proposal claim` changes the proposal to **In progress**. The delivery record survives a viewer restart and prevents duplicate sends.

The EXE uses an existing local Codex installation with `codex queue` support. It can locate a native CLI, the Windows npm installation, or the CLI bundled with Codex Desktop. To select a specific installation, set `RUNES_CODEX_BIN` to its absolute executable path before opening Runes. Use the same `CODEX_HOME` as the target chat. Graph viewing and the **Copy command** handoff also work independently of Codex.

If Codex explicitly rejects the send, refresh the list and retry. If the process stops between dispatch and confirmation, the viewer retains a pending or unconfirmed record. Check the chat before using **Copy command** to forward the proposal manually.

## Take a change from design to review

1. In a working copy of the login example, select the call from `auth.submit` to `auth.login-request`, then choose **Insert step**. Add a function such as `prepareSession` with ID `auth.prepare-session`. The composer records the node, the removal of the original direct call and the two replacement calls. Create the proposal and use **Preview on map** to inspect it.
2. Use **Send to Codex** in the proposal, or give another coding agent the **Copy command** handoff. The agent can inspect and claim the proposal with the commands below from the Runes checkout. With a custom config, append the same `--config <path>` to each command. [Runes skill](../.agents/skills/runes-markers/SKILL.md)

   ```sh
   node dist/cli.js proposal list examples/login
   node dist/cli.js proposal show <id> examples/login
   node dist/cli.js proposal claim <id> examples/login --actor agent
   ```

3. The agent edits source in the target checkout. For this proposal, the handler calls the new marked function, which calls the existing request wrapper. The agent runs the application's checks and compares the implementation with the proposal.

   ```sh
   node dist/cli.js validate examples/login --strict
   node dist/cli.js proposal verify <id> examples/login
   node dist/cli.js proposal submit <id> examples/login --actor agent --note "Summarize the implementation and test results"
   ```

4. Open **Proposals** to read the note, history and result of each check. Fully matched submissions can be accepted. Unmatched submissions can return to the agent for changes. A source error blocks verification. A removed relationship requires evidence that its old link is absent in the current static graph. Inferred edges alone cannot verify a requested link.

The CLI prints JSON for agent commands. `verify` exits 0 for a match, 1 for partial, unmatched or blocked verification, and 2 for a command or I/O failure. Each invocation reads the latest source. Agents can work while the viewer is closed. The actor is a local display name.

Proposal history lives under `.runes/proposals/` in the scanned checkout. It uses append-only records and requires a filesystem that supports hard links. Back up this directory to retain proposals when moving the project. A new analysis recomputes current verification even for previously accepted proposals.

## Run the checks

```sh
npm test
npm run validate:example
npm run runes -- validate . --strict
npm run test:viewer
```

The viewer integration test starts the real Rust executable on a free port, creates a temporary project, edits its source, checks live verification and reopens the saved proposal after a restart.
