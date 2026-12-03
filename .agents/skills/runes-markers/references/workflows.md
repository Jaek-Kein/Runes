# Marker maintenance workflows

## Add a feature

Find existing feature slugs and IDs first. Add markers to a small set of useful boundaries, using existing code structure rather than extracting declarations solely to increase marker coverage. New IDs should describe durable responsibility. The `graph` command derives relationships from source expressions and reports their evidence locations.

## Rename or move

Before:

```ts
// # £login.http id=auth.session-request feature=auth
export async function login() { /* ... */ }
```

After renaming to `createSession` or moving to another source file:

```ts
// # £createSession.http id=auth.session-request feature=auth
export async function createSession() { /* ... */ }
```

Change the marker name with the declaration and keep the explicit ID. Do not leave the old marker at the original location. Scan the full configured project to catch accidental copies.

## Extract validation

Keep `id=auth.submit` on the existing submit handler. Add a new marker to the extracted validation declaration:

```ts
// # £validateCredentials.func id=auth.validate-credentials feature=auth
export function validateCredentials(input: Credentials) { /* ... */ }
```

The code must actually call the validation step. Marker validation alone cannot verify this behavior; use the application's relevant behavior checks.

## Share a declaration

Retain one marker and ID at the declaration. Add feature membership when helpful, such as `feature=auth,checkout`. Do not clone a declaration or assign two markers to represent multiple consumers.

## Migrate legacy markers

Preserve marker names and roles that still agree with code. Assign project-unique explicit IDs to remove RUNES009 warnings. Correct stale names, move orphan markers next to their declarations, and remove markers for deleted code. Do not reinterpret marker order as a call graph. Validate all configured source files after migration.

## Review a change

Check marker attachment, name agreement, stable identities, duplicates, useful feature membership, and removal of stale markers. Run the Runes validator and relevant application checks. If the scan excludes changed files, report the coverage gap instead of silently changing configuration or claiming they were validated.
