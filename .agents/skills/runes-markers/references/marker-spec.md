# Runes marker specification — v0.1

This is the normative marker specification for this repository and the portable Runes skill. The implementation exports `schemaVersion: "0.1"`. Config files separately use `version: 1`.

## Syntax

```ts
// # £LoginPage.entry id=auth.login-page feature=auth label="Sign in"
export default function LoginPage() { /* ... */ }
```

`// # £<Symbol>.<role> [id=<slug>] [feature=<slug>,<slug>] [label="JSON string"]`

- One standalone `//` comment on its own line. Indentation, blank lines, CRLF, a BOM, and ordinary intervening comments are allowed. Block and trailing comments are invalid marker locations.
- The marker binds to the next declaration after whitespace/comments, never to an earlier declaration or by marker order. Put it before all declaration modifiers and decorators.
- `Symbol` is the exact declared identifier, case-sensitive. Unicode identifiers are supported; escaped identifier spellings in a marker are not. Anonymous declarations, destructuring, methods, overload signatures, ambient declarations without a body/initializer, and multiple-variable statements are unsupported.
- Supported targets: a named function declaration with a body; one initialized identifier variable per variable statement (including arrow functions, hooks, and stores); a named class declaration. Nested declarations are supported. An inner marker belongs to its inner declaration only.
- Metadata is optional and unordered. Keys are `id`, `feature`, and `label`; unknown or duplicate keys are errors. Values may be bare non-whitespace tokens or double-quoted JSON strings. A value containing whitespace must be quoted. Fields must be whitespace separated.
- A slug starts with an ASCII letter or digit, followed by ASCII letters, digits, `.`, `_`, `:`, `/`, or `-`. IDs and feature slugs are case-sensitive. Feature lists have no empty or duplicate items and no spaces around commas. Features are exported in sorted order.
- Labels must be nonempty and contain no control characters; quote labels containing spaces and escape quotes as in JSON.
- The legacy `// # £login.http` syntax is accepted with a missing-ID warning. New markers should have explicit IDs.
- Comments whose trimmed body starts with `#` and optional whitespace followed by `£` are reserved for Runes and validated, including malformed attempts such as `#£name.func`. Ordinary prose comments are ignored. Marker-looking text in string literals, regular expressions, template text, and JSX text is ignored; comments inside template expressions or JSX expressions are real comments.

## Roles

| Role | Use |
|---|---|
| `entry` | A route/page or another feature entry point |
| `component` | A meaningful UI component |
| `func` | A handler, validation step, or other significant function |
| `hook` | A custom hook |
| `store` | A shared state declaration or state factory |
| `http` | An HTTP request boundary or wrapper |

Roles are author-supplied semantics. v0.1 validates the role vocabulary and declaration attachment, not whether the body implements the claimed role. No naming heuristic such as `use*` is enforced.

## Identity and feature membership

Explicit IDs are project-unique, durable identities chosen by the author/agent, for example `auth.login-request`. Preserve an ID through symbol renames, moves, and ordinary implementation changes. Updating a symbol name still requires updating the marker's `Symbol`.

Do not derive IDs mechanically from a current path or position. For a split, keep the old ID on the declaration retaining the original responsibility and assign new IDs to the extracted declarations. For copies, use new IDs. For merges, retain the surviving responsibility's ID and remove the other marker. v0.1 does not store historical identity aliases or verify identity across separate scans.

Without `id=`, the exported identity is `location:<relative-file>:<declaration-start-offset>:<Symbol>` with `identity: "location"`. This is only a scan-local fallback and changes after many edits. Explicit IDs have `identity: "explicit"`.

Feature membership is explicit metadata, not proof of reachability or a separate identity namespace. A shared store may use `feature=auth,checkout`. Duplicate IDs are errors even across different features.

## Output contract

`scan` and `validate` can emit the same JSON report:

- `schemaVersion`, `files`, `nodes`, `diagnostics`.
- Nodes contain identity, name, role, features, optional label, relative file, declaration kind, marker range, and declaration range.
- File paths use `/`, relative to the scanned project root. Lines and columns are 1-based; offsets and columns count UTF-16 code units. Range ends are exclusive.
- File/node traversal and feature ordering are deterministic; no timestamps or machine-specific root paths are included. Diagnostics are sorted by file, offset, and code.
- `--feature` filters returned nodes only. Files, diagnostics, and exit status still describe the complete configured project. A missing feature returns an empty node list; this does not prove the feature is absent from unmarked code.
- Invalid marker declarations are omitted; source files with syntax errors yield no nodes. Duplicate-ID nodes remain in the report alongside errors so they can be repaired. Consumers must inspect diagnostics before treating an inventory as valid.
- This is a declaration inventory. v0.1 exports no relationship edges and makes no claims about call order, static reachability, runtime execution, or whether every meaningful declaration was marked.

The machine-readable report schema is `schemas/scan-result.schema.json` in the Runes checkout.

## Diagnostics and process status

| Code | Severity | Meaning |
|---|---|---|
| RUNES001 | error | Invalid marker header |
| RUNES002 | error | Unknown semantic role |
| RUNES003 | error | Invalid, unknown, or duplicate metadata |
| RUNES004 | error | Marker is not a standalone line comment |
| RUNES005 | error | No supported declaration follows the marker |
| RUNES006 | error | Target is ambiguous, anonymous, or unsupported |
| RUNES007 | error | Marker name differs from declaration name |
| RUNES008 | error | Multiple markers attach to one declaration |
| RUNES009 | warning | Missing durable explicit ID |
| RUNES010 | error | Source syntax error (not a full type check) |
| RUNES011 | error | Duplicate ID in the configured project |
| RUNES012 | warning | No supported source files found |
| RUNES013 | warning | Source files found but no markers found |

Exit `0`: no errors (and no warnings under `--strict`). Exit `1`: marker/source diagnostics fail validation. Exit `2`: usage, config, or I/O failure; this is printed to stderr. Warnings do not fail validation unless `--strict` is set. JSON goes to stdout without banners when using `node dist/cli.js`; use `--out` when running through package-manager wrappers that print their own banners.

## Project scanning

Supported extensions: `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts`. Declaration files (`.d.ts`, `.d.mts`, `.d.cts`) are excluded. Scanning does not execute application code, load application plugins, require dependencies, or require a `tsconfig.json`.

An optional `runes.config.json` accepts `version: 1`, `include`, `exclude`, and optional `$schema`. Include/exclude entries are relative file/directory paths, not globs, and cannot escape the project root. Include defaults to `["."]`; exclude defaults to `[]`. Missing includes are I/O errors, helping catch misspelled paths. Exclusion applies to the named path and its descendants.

Symlinks are skipped, including intermediate components of an include path. Generated/dependency directories named `node_modules`, `.git`, `dist`, `build`, `target`, `coverage`, `.next`, `.nuxt`, `.runes`, `.agents`, `.codex`, `.turbo`, and `vendor` are always skipped beneath the root. Custom generated paths can be excluded. `.gitignore` is not read. Scan only directories containing source you intend to inspect.
