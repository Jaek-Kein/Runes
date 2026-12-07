# Contributing to Runes

**English** · [한국어](CONTRIBUTING.ko.md)

A useful first contribution is a small JS or TS example that reproduces a missing graph edge. Documentation fixes, clearer diagnostics, and reports of confusing steps in the viewer are welcome too. The Aftertone demo shows what a working flow looks like. [Try the example](examples/aftertone) · [Project overview](README.md)

## Report a problem

Search existing issues first. If you open one, describe what you tried, what you expected, and what happened. Include the release tag or commit, your OS, and where you saw the issue (CLI, browser viewer, Runes desktop app, or Runes panel in Codex). [GitHub Issues](https://github.com/Jaek-Kein/Runes/issues)

- For a graph problem, share the smallest source snippet and markers that reproduce it, the command or clicks, and the expected and actual nodes or edges.
- For a panel issue, include the plugin version shown by `codex plugin list --marketplace runes-local`. If two arrows connect the same functions, identify the source line and column of the one you selected.
- For a Codex handoff problem, say where it stopped, such as chat discovery, sending, or agent claim. The displayed status and a redacted error usually suffice. Use a throwaway project and invented identifiers in examples. Keep private chat transcripts, thread IDs, source paths, credentials, and Codex profile files out of public reports and screenshots.

## Develop and test

Install Node.js 22 or newer, then run these commands from the root of a Runes checkout.

```sh
npm ci
npm test
node dist/cli.js graph examples/aftertone --feature preview --format text
```

`npm test` builds the TypeScript CLI and runs the Node test suite. Pick the additional checks that exercise your change.

| Change | What to run |
| --- | --- |
| Analyzer or CLI (`src/`) | Run `npm run validate:example` for the login fixture. For a changed fixture, run `node dist/cli.js validate <project-root> --strict` against its folder. |
| Browser viewer (`web/`, `viewer/`) | Install stable Rust, Cargo and a native linker. Run `npm run test:viewer` to rebuild and test the Rust server and its embedded UI. Then run `node dist/cli.js serve examples/aftertone --port 0` and open the printed URL to check the interaction. |
| Codex panel and proposal handoff (`codex-plugin/`, shared UI in `web/`) | Build the native viewer with `npm run build:viewer`, then run `npm run test:codex-plugin`. This packages the plugin and checks the MCP app entry points, project scope and proposal JSON. |
| Windows desktop (`desktop/`) | Use official Windows x64 Node.js 22+, stable Rust with the MSVC target, and Visual Studio C++ Build Tools. Packaging fetches the official Node checksums and license. Run `npm run desktop:build`, then `npm run test:desktop`. To try the window, launch `dist\desktop\Runes.exe` on a machine with WebView2. |

### Try a panel change in Codex

Canvas interactions and the MCP server live in `codex-plugin/sidebar/`. Edit `proposal-message.mjs` there to change the message sent to chat. The operations recorded in a proposal and their source checks live in `src/proposals.ts`. The packaging script writes the installable marketplace to `dist/codex-marketplace/`. [Panel source](codex-plugin/sidebar) · [Packaging script](scripts/build-codex-plugin.mjs) · [Plugin integration tests](test/integration/codex-plugin.test.mjs)

To exercise a change end to end, install the local build and open a copy of `examples/aftertone` in a demo chat. [Install Runes in Codex](README.md#install-runes-in-codex) · [Watch the panel walkthrough at 0:59](README.md#watch-the-aftertone-demo)

1. Select the `startPreview → showTrack` arrow. The inspector should open `preview.js` at the `showTrack();` call.
2. Double-click empty canvas space, enter `hasTrackTitle` and press Enter. Drag the new card onto that arrow and check that the preview routes through it. The separate arrow to `playTone` should still be visible.
3. Send the proposal to the demo chat. In the JSON, `removedEdges` should identify the original call site and `addedEdges` should contain the two connections through the new card.

## Maintain markers

Place the marker immediately before the named declaration. Keep its explicit ID when you move or rename the declaration, and update the marker’s symbol to match the code. Give a new declaration its own ID. Run strict validation over the configured project, inspect the graph, and test the feature’s behavior. [Marker guide](docs/marker-system.md) · [Marker specification](.agents/skills/runes-markers/references/marker-spec.md) · [Workspace guide](docs/workspace.md)

## Open a pull request

Open a pull request against `main`. Describe the user-visible change, link any relevant issue, and list the checks you ran. For a graph fix, a short before-and-after excerpt helps the reviewer see which relationship changed. For a viewer change, a screenshot from the demo project can show the interaction. [Pull requests](https://github.com/Jaek-Kein/Runes/pulls)

When updating the Aftertone video, update the affected MP4 in `docs/media/` and the inline video attachment in the corresponding README. Play the embedded video and seek to the panel chapter to check that its timestamp matches the guide. [English demo](README.md#watch-the-aftertone-demo) · [Korean demo](README.ko.md#aftertone-시연)

The project uses the MIT License for its own code and agent skill. Third-party components retain their upstream licenses. [MIT License](LICENSE) · [Desktop license notices](docs/workspace.md#license-notices)
