# Contributing to Runes

**English** · [한국어](CONTRIBUTING.ko.md)

A useful first contribution is a small JS or TS example that reproduces a missing graph edge. Documentation fixes, clearer diagnostics, and reports of confusing steps in the viewer are welcome too. The Aftertone demo shows what a working flow looks like. [Try the example](examples/aftertone) · [Project overview](README.md)

## Report a problem

Search existing issues first. If you open one, describe what you tried, what you expected, and what happened. Include the release tag or commit, your OS, and whether you used the CLI, browser viewer, or desktop app. [GitHub Issues](https://github.com/Jaek-Kein/Runes/issues)

- For a graph problem, share the smallest source snippet and markers that reproduce it, the command or clicks, and the expected and actual nodes or edges.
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
| Windows desktop (`desktop/`) | Use official Windows x64 Node.js 22+, stable Rust with the MSVC target, and Visual Studio C++ Build Tools. Packaging fetches the official Node checksums and license. Run `npm run desktop:build`, then `npm run test:desktop`. To try the window, launch `dist\desktop\Runes.exe` on a machine with WebView2. |

## Maintain markers

Place the marker immediately before the named declaration. Keep its explicit ID when you move or rename the declaration, and update the marker’s symbol to match the code. Give a new declaration its own ID. Run strict validation over the configured project, inspect the graph, and test the feature’s behavior. [Marker guide](docs/marker-system.md) · [Marker specification](.agents/skills/runes-markers/references/marker-spec.md) · [Workspace guide](docs/workspace.md)

## Open a pull request

Open a pull request against `main`. Describe the user-visible change, link any relevant issue, and list the checks you ran. For a graph fix, a short before-and-after excerpt helps the reviewer see which relationship changed. For a viewer change, a screenshot from the demo project can show the interaction. [Pull requests](https://github.com/Jaek-Kein/Runes/pulls)

The project uses the MIT License for its own code and agent skill. Third-party components retain their upstream licenses. [MIT License](LICENSE) · [Desktop license notices](docs/workspace.md#license-notices)
