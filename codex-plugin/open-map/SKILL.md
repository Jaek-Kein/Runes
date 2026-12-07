---
name: open-map
description: Open the Runes MCP App from the Codex sidebar or as an app tab in the current conversation. Use for requests to open or reopen the interactive project flow map in Codex.
---

# Open the Runes flow map

To show the map beside the current chat, call the installed Runes MCP server's `open_map` tool with the absolute `projectRoot` of the current project or named example. Pass the optional project-relative `config` when specified in the request or project desktop settings. The app requests the chat's side panel and loads the supplied folder.

Users can also select **Runes** from the current chat's panel tab menu. If the host has not loaded the tool, report its discovery state and point to the chat's panel tab menu. The global sidebar entry opens the standalone Runes workspace.
