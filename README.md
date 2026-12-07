# ![Runes](docs/media/runes-banner.png)

**English** · [한국어](README.ko.md)

Runes is a local workspace for people building JavaScript and TypeScript apps with coding agents. Follow a button click from a feature map to its source, draw the change you want, and send the proposal to the Codex chat already working in your checkout.

[Install Runes in Codex](#install-runes-in-codex) · [Open the standalone Windows app](#open-your-first-flow)

## Watch the Aftertone demo

A small music page plays a sample but never shows its title. Follow the play button from Runes to Codex and back, then hear the synth and see *Evening Waveform* appear.

At **0:59**, the demo continues in the Runes side panel for Codex. Follow the arrow to `showTrack()`, double-click to create a `hasTrackTitle` card, then drop it on the arrow and send the proposed change to chat.

https://github.com/user-attachments/assets/8b414fed-77e2-4803-a82f-f3ab9e669aa5

[English MP4](docs/media/runes-aftertone-demo-en.mp4) · [한국어 영상](README.ko.md#aftertone-시연) · [Try the Aftertone example](examples/aftertone)

<details>
<summary>How the handoff was recorded</summary>

Runes sent the first proposal through the Codex queue to an isolated demo chat with a local model stub. The editing sequence recreates the two source changes. The viewer then checks them against the saved files. The final chapter runs the installed Runes plugin against a copy of the finished example. A recording host receives the chat message and displays the removed edge from its JSON payload.

</details>

## Install Runes in Codex

**1. Set up Codex.** Install the desktop app and sign in. With Node.js 22+ and npm installed, run the commands below to install or update the CLI and check that it supports plugins. [Desktop setup](https://developers.openai.com/codex/app/) · [Codex CLI installation](https://github.com/openai/codex#installing-and-running-codex-cli)

```sh
npm install -g @openai/codex
codex plugin --help
```

**2. Build the plugin on the computer where you use Codex.** The package includes a native viewer. You’ll need Git, stable Rust with Cargo, and a native linker. On Windows, use the MSVC Rust toolchain and the **Desktop development with C++** workload in Visual Studio Build Tools. If you already have the checkout, run the three npm commands from its root.

```sh
git clone --depth 1 https://github.com/Jaek-Kein/Runes.git
cd Runes
npm ci
npm run build:viewer
npm run build:codex-plugin
```

**3. Install and verify.** From the same directory, register the generated local marketplace and install Runes. The last command should show `runes@runes-local` as `installed, enabled`.

```sh
codex plugin marketplace add ./dist/codex-marketplace
codex plugin add runes@runes-local
codex plugin list --marketplace runes-local
```

**4. Open the map beside your chat.** If Codex was running during installation, quit and reopen it. Open this checkout as a project and ask “Open the Runes map for `examples/gyeop-press` beside this chat.” In the right panel, select the arrow from `renderPoster` to `drawPlate` to see its source line.

## Open your first flow

**On Windows x64.** Download the latest executable, double-click it and choose **Open project folder**. To follow the demo, extract **Source code (zip)** from the same release and open its `examples\aftertone` folder. The app uses the system WebView2 runtime. [Download Runes.exe](https://github.com/Jaek-Kein/Runes/releases/latest/download/Runes.exe) · [GitHub Releases](https://github.com/Jaek-Kein/Runes/releases)

1. In **Flow map**, choose the `preview` feature. Select the arrow from `startPreview` to `playTone` to read the call site.
2. Open your own project folder and choose **File → Install agent skill**. The EXE bundles the Rust viewer, the analyzer, its Node.js runtime, and the `$runes-markers` skill.
3. Open a Codex chat in that same project, review the installed hooks once, then ask the agent to use `$runes-markers` to mark a feature’s entry point and the function it calls.
4. Back in Runes, choose **New proposal**, add the change you want, and save it. Open the saved proposal and select **Send to Codex**. If several project chats qualify, pick one. A busy chat processes the proposal after its current turn. Handoff requires a local Codex CLI with `queue` support. [Desktop and handoff guide](docs/workspace.md#send-a-proposal-to-codex)

After the analyzer, viewer and desktop tests pass for a push to `main`, CI releases `Runes.exe` under a tag such as `v0.1.0+build.42`. The base version comes from `desktop/tauri.conf.json`, and the build number is the GitHub Actions run number. Release notes list changes from direct pushes and merged pull requests since the nearest published `main` build in the commit history.

<details>
<summary>Build the Windows executable from source</summary>

From this checkout, use official x64 Node.js 22 or newer, stable Rust with the MSVC toolchain, and Visual Studio C++ Build Tools.

```powershell
npm ci
npm run desktop:build
.\dist\desktop\Runes.exe examples\aftertone
```

</details>

**From a terminal.** With Node.js 22+ you can inspect the same example from this checkout. The graph command prints the source location for each relationship.

```sh
npm ci
npm run build
node dist/cli.js validate examples/aftertone --strict
node dist/cli.js graph examples/aftertone --feature preview --format text
```

For the interactive browser workspace, install stable Rust, Cargo and a native linker. Run `npm run build:viewer`, then `node dist/cli.js serve examples/aftertone --port 0` and open the printed URL. [Browser viewer guide](docs/workspace.md#run-the-browser-viewer-from-a-checkout)

## Try the local Codex plugin

In a Codex desktop chat, ask “Open Runes for this project beside this chat.” Runes opens the project map in the chat’s right panel. Use the cursor (V) to move a node or drag the background to pan. Double-click empty space to name a new card. Enter saves it as a proposed function and Escape cancels. Select a numbered connection to read its call site. Use the arrow (A) to drag between nodes, then save the proposed call. The top-right menu contains project switching, refresh, search, proposals and diagnostics. You can also add **Runes** from the chat’s panel tab menu or open the [standalone Runes workspace](codex://plugins/runes@runes-local/app/open_map) from the left sidebar.

Select a card to propose deleting its declaration and incident connections. Select an arrow to disconnect that source occurrence while keeping both declarations. Use the action beside the selection title or press Delete or Backspace on the canvas. Review the preview and send the proposal to your chat.

With the cursor, drag a card such as `requireApproval` onto a verified call or its line-number badge. The dashed arrows preview the route through the card. Drop to save one proposal for that call site, or move off the line to reposition the card. Verification looks for the gate at the selected call and a verified call from the gate to the target. It leaves the insertion unconfirmed if edits elsewhere in the caller prevent the site from being identified.

## What the graph knows

Reading agent-generated code can feel like onboarding to the same project over and over. With Runes, a reviewer can start with “what happens when I press play?” and see just the calls involved. The coding agent maintains those waypoints alongside the feature.

A marker gives a declaration a role and a durable ID. Here’s the function that reveals the title in the demo. Its ID stays the same if the function is renamed or moved.

```js
// # £showTrack.func id=preview.show-track feature=preview
function showTrack() {
  document.querySelector("#track-title").textContent = nowPlaying.dataset.track;
  nowPlaying.hidden = false;
}
```

| On the map | What you can inspect |
| --- | --- |
| **Verified** | The call to `showTrack()` resolves to that declaration. Select the edge to see the source line. |
| **Inferred** | An inline JSX callback in the login example points to a handler. The inspector identifies the inference. |
| **Proposed** | A connection you drew has an expected source change. After the agent submits its edits, review each check and accept or request changes. |

The Rust viewer watches the checkout and refreshes the map as files change. Source checks cover static structure. Run the application’s own tests to verify what users experience.

## Project status and guides

Bug reports, documentation fixes, and code contributions are welcome. See the [contributing guide](CONTRIBUTING.md) for local setup, tests, and pull requests.

Runes is experimental. The local workspace covers **V1** markers, **V2** flow visualization, **V3** visual proposals and **V4** agent handoff and review in a shared checkout.

Runes code and the agent skill are available under the MIT License. Third-party components retain their upstream licenses. [MIT License](LICENSE) · [Desktop license notices](docs/workspace.md#license-notices)

- [Marker guide and CLI](docs/marker-system.md) · [Marker specification](.agents/skills/runes-markers/references/marker-spec.md) · [Agent skill](.agents/skills/runes-markers/SKILL.md)
- [Workspace, proposals and review](docs/workspace.md) · [Implementation roadmap and release decisions (Korean)](docs/roadmap.md)
- [Aftertone, a playable landing page](examples/aftertone) · [Login, a source-analysis fixture](examples/login)
