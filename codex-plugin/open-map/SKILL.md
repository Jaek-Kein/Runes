---
name: open-map
description: Open the Runes MCP App from the Codex sidebar or as an app tab in the current conversation. Use for requests to open or reopen the interactive project flow map in Codex.
---

# Open the Runes flow map

Call the installed Runes MCP server's `open_map` tool with the absolute `projectRoot` of the current project or named example. Pass the optional project-relative `config` when specified in the request or project desktop settings. The tool returns the Runes app view.

For direct navigation, the app has a global sidebar entry and a conversation app-tab entry, both titled **Runes**. If the host has not loaded the tool, offer the native app link `codex://plugins/runes@runes-local/app/open_map` and report the discovery state. A request for the native app should stay inside that surface.
