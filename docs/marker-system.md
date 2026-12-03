# Runes Mark — v0.1

This guide covers agent-maintained markers and the read-only declaration inventory for JavaScript and TypeScript. The [flow workspace](workspace.md) consumes the same marker and source data for relationship analysis, visualization and proposals.

## Quick start

Requires Node.js 22 or newer and npm. In the Runes checkout:

```sh
npm ci
npm run build
npm run validate:example
npm run runes -- scan examples/login --format json --out .runes/login.json
```

The login fixture has five marked declarations across two files: the page, form, submit handler, validation function, and request wrapper. It demonstrates source analysis; it is not a runnable application.

## Annotate a declaration

```tsx
// # £LoginPage.entry id=auth.login-page feature=auth label="Sign in"
export default function LoginPage() {
  return <LoginForm />;
}
```

The name follows the current source declaration. The explicit ID stays the same when the declaration is renamed or moved. Features are optional memberships, and a shared declaration may belong to several features.

Read the [full marker specification](../.agents/skills/runes-markers/references/marker-spec.md) for syntax, supported targets, roles, attachment, identity rules, and diagnostics. This is the canonical spec and is packaged with the skill so the skill remains portable.

## Configure a target project

Create `runes.config.json` at the target root:

```json
{
  "version": 1,
  "include": ["src", "app"],
  "exclude": ["src/generated"]
}
```

Include only paths that exist. Paths are relative to the target project and refer to files or directories, not globs. Without config the scanner traverses the root, skipping dependency/generated directories, symlinks, and TypeScript declaration files. `.gitignore` is not consulted. Use explicit include/exclude paths to control scope. See the [config schema](../schemas/config.schema.json).

Run the built CLI from the Runes checkout against a target project:

```sh
node dist/cli.js validate /path/to/project --strict
node dist/cli.js scan /path/to/project --feature auth --format json
node dist/cli.js scan /path/to/project --format json --out .runes/project.json
```

On Windows, pass a path such as `"F:\Programming\My App"`. `--config` is relative to the scanned root; `--out` is relative to the shell's working directory. A report can be written even when diagnostics cause exit 1, so consumers must check its diagnostics. Reports replace the chosen output file atomically; scanned source files and the active config cannot be used as output paths.

`validate` and `scan` use the same analyzer. Text validation prints diagnostics and totals; text scan also lists nodes. JSON is described by the [inventory schema](../schemas/scan-result.schema.json). `--feature` filters only the returned nodes, so errors in another feature cannot be hidden by the filter.

Exit codes: `0` success, `1` validation diagnostics, `2` usage/config/I/O failure. Warnings fail only with `--strict`. Use `node dist/cli.js` directly for clean stdout JSON; npm may print script banners. Use `--out` when invoking through npm.

## Use the agent skill

The project skill lives at [.agents/skills/runes-markers](../.agents/skills/runes-markers/SKILL.md). Ask the agent to use `$runes-markers` while implementing or refactoring a marked feature. The skill covers selecting useful boundaries, maintaining stable IDs, assigning feature membership, and running full-project validation.

With the desktop distribution, open the repository in `Runes.exe` and choose **File → Install agent skill**, or run `Runes.exe skill install <project-root>`. The installed skill can locate the same EXE for analysis and proposal commands. For a source checkout, you can also copy the entire `runes-markers` folder, including `references` and `agents`, into the target repository's `.agents/skills/` and supply the path to the built Runes CLI.

An example request:

> Use $runes-markers to add a validation step to the login feature. Keep existing IDs, add an ID for the extracted validation function, and validate the complete configured project with the Runes CLI.

## Library API

After building, this checkout exports the following from `dist/index.js`:

```js
import { analyzeSource, scanProject } from './dist/index.js';

const file = analyzeSource(sourceText, 'src/login.ts');
const project = await scanProject('/path/to/project');
```

`analyzeSource` parses one in-memory file and validates syntax, metadata, and attachment. `scanProject` also handles discovery, config, project-wide ID uniqueness, and empty-scan warnings. Neither API executes source code or needs application dependencies. This is a syntax check, not a TypeScript type check. Semantic roles are authored assertions; a `http` marker does not prove that a function sends requests.

## Development and boundaries

```sh
npm test
npm run validate:example
npm run runes -- validate . --strict
```

The implementation uses the TypeScript 6 compiler AST for declaration and literal spans, and its scanner for real comments. The dependency is constrained to the 6.0 line because the compiler API changes between major versions. See the [official compiler API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API).

Tests exercise attachment, strings/regex/templates/JSX, invalid markers, rename/move identity, cross-file duplicates, config scope, reports, and CLI exit codes. The skill is also checked with the skill-creator frontmatter validator during development.

The v0.1 inventory exports declarations and diagnostics. Use the separate `graph` command to export relationships with source evidence. Marker coverage, historical ID continuity and role/body agreement require developer review. Methods, destructured bindings, anonymous declarations and multiple declarations in one variable statement are outside the attachment model.
