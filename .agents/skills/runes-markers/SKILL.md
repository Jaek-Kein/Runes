---
name: runes-markers
description: Maintain Runes markers in JavaScript and TypeScript features, inspect source-backed flow graphs, and implement Runes workspace proposals. Use for a Runes proposal handoff, a marker request, or edits to a marked feature.
---

# Runes Markers

Keep feature boundaries discoverable while preserving agreement between source code and its markers. Markers describe declarations; they do not prove execution flow.

Read [references/marker-spec.md](references/marker-spec.md) before adding or migrating markers. It defines the supported syntax, roles, attachment rules, IDs, and diagnostic codes. Read [references/workflows.md](references/workflows.md) when renaming, moving, splitting, sharing, or reviewing marked code.

## Work with the feature

- Inspect the relevant source and existing markers, plus `runes.config.json` if present. Follow the user's feature scope. Do not annotate the whole repository as a side effect of a local change.
- Mark useful boundaries: feature entry points, significant components, handlers, hooks, shared stores, and HTTP wrappers. Leave trivial helpers and inline callbacks unmarked unless they are meaningful navigation targets.
- Place a standalone marker before a supported named declaration, before `export`/`default`/`async` or decorators. Match the declaration name exactly.
- Choose a project-unique explicit `id` for each new marker, retaining it across symbol renames and file moves. Search existing IDs before choosing one. IDs identify declarations, not display names or relationships.
- Use `feature=` for one or more existing feature slugs when useful. Shared declarations keep one ID and may carry multiple features. Labels are optional, short, and descriptive.
- Change markers together with code. Remove the marker when deleting its declaration. For copied code, assign a new ID. Never invent nodes or edges to satisfy a planned graph.

```ts
// # £submitOrder.func id=checkout.submit-order feature=checkout
export async function submitOrder() {
  // implementation
}
```

## Validate the result

The Codex plugin ships `scripts/runes.cjs` alongside this skill's `SKILL.md`. When that file is present, resolve its absolute path from this installed skill and run it with Node.js 22+ from the target project. Use the same command prefix for proposal operations. If the handoff specifies a config, or the project's `.runes/desktop.json` records a viewer config, pass that path with `--config`.

```sh
node "<absolute skill directory>/scripts/runes.cjs" validate . --strict
node "<absolute skill directory>/scripts/runes.cjs" graph . --format text
```

For a desktop-only installation, the project's `.runes/desktop.json` records the location of the installed `Runes.exe` and an optional `config` shared with the viewer. For example, in PowerShell:

```powershell
$runesDesktop = Get-Content -Raw -LiteralPath .runes/desktop.json | ConvertFrom-Json
$runesScope = @()
if ($runesDesktop.config) { $runesScope = @('--config', $runesDesktop.config) }
& $runesDesktop.exe validate . --strict @runesScope | Out-Host
& $runesDesktop.exe graph . @runesScope | ConvertFrom-Json
```

The pipeline waits for the Windows GUI executable to finish. Check `$LASTEXITCODE` after validation. When using the Runes source checkout, `node dist/cli.js` after `npm run build` provides the same analysis commands. Use the actual executable and project root in commands below.

Run validation over the complete configured project so duplicate IDs across features are visible. For a focused inventory, run `scan <project-root> --feature <slug> --format json`; its diagnostics still cover the complete scan. Do not narrow `include` or weaken checks merely to hide unrelated failures. Identify pre-existing failures separately.

Fix errors introduced by the change and run the project's normal checks relevant to the implementation. If no CLI is available, check attachment, name agreement, and project-wide ID uniqueness manually and explicitly state that automated marker validation was unavailable. Do not claim a graph, runtime behavior, marker completeness, or business semantics were verified by this declaration inventory.

Report the affected feature/IDs, meaningful identity changes, and validation outcome. Keep marker maintenance within the user's authorized implementation work.

## Implement a workspace proposal

When a Runes handoff arrives in this chat, read the saved proposal before editing. For a JSON graph handoff, use `proposalId` and `projectRoot` with `proposal show` in step 1, including `--config` when supplied. The saved record contains the full intent and exact source anchors. Older handoffs include the lookup command directly. A queued proposal still needs an agent claim. If its history shows another agent has already claimed it or the developer has closed it, report that status before starting duplicate work. Use the CLI selected above wherever the steps below say `runes`.

1. Run `runes proposal show <id> <root>`. Read the requested operations, referenced source ranges, history and current verification results.
2. Claim an open proposal with `runes proposal claim <id> <root> --actor <name>`. Implement the requested behavior in the target repository, retaining existing explicit IDs and marking new boundaries identified in the proposal.
   For a node removal, delete the declaration and its marker and update callers and imports. For an edge removal with a site, change the selected source occurrence and preserve both declarations and other occurrences of that relationship. A derived HTTP endpoint disappears when its last request is removed.
3. Run the target project's relevant behavior checks, full marker validation and `runes proposal verify <id> <root>`. Inspect each unmatched check. Report any requirement that remains partial, inferred or blocked.
4. Run `runes proposal submit <id> <root> --actor <name> --note "<changes and test results>"`. The developer reviews the implementation and the per-change evidence in the viewer.
