---
name: open-map
description: Open the current project's live Runes flow map beside the conversation in Codex desktop. Use for requests to open, show, or reopen the interactive Runes viewer.
---

# Open the Runes flow map

Use the project folder the user is working on, including a specific example or subfolder if named. Prefer a running viewer from this conversation when its project and config match. Otherwise resolve `../runes-markers/scripts/runes.cjs` relative to this installed skill directory and run the packaged viewer with Node.js 22+ in a persistent shell session:

```sh
node "<absolute path to runes.cjs>" serve "<project folder>" --port 0
```

Pass `--config <path>` if the user supplied a config or the project records one in `.runes/desktop.json`. Keep the process running while the map is in use. Read the loopback URL from its `Runes workspace:` startup line.

In Codex desktop, call `open_in_codex` with `target: { type: "browser", url: <viewer URL> }` and `placement: "right"` in the current chat. This opens or focuses the project's map. If the client has no panel-opening tool, return a clickable link to the running viewer.
