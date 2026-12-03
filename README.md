# Runes

**A new way to pair-code with agents.**

A marker-driven code flow visualization and collaboration project for agent-assisted web development.

**Status:** Experimental local workspace covering V1–V4 · **Focus:** Web Development

---

## Open Runes on Windows

Launch **`Runes.exe`**, choose your project folder, then choose **File → Install agent skill** to make `$runes-markers` available to the project's coding agent. The EXE contains the complete skill, Rust viewer, Node.js runtime and source analyzer. The window uses the system WebView2 runtime. You can also install the skill and inspect the project from PowerShell:

```powershell
.\Runes.exe "F:\Projects\My App"
.\Runes.exe skill install "F:\Projects\My App" | Out-Host
.\Runes.exe validate "F:\Projects\My App" --strict | Out-Host
.\Runes.exe proposal list "F:\Projects\My App" | ConvertFrom-Json
```

Open a proposal and choose **Send to Codex** to place it in the project's Codex chat. Runes remembers the chat when an agent runs its CLI. Installing the skill also adds project hooks that can register a chat when you open it or send a prompt. Review those hooks in Codex once. If several chats qualify, select the destination in the viewer. Sending requires a local Codex CLI with the `queue` command. [Chat selection and delivery](docs/workspace.md#send-a-proposal-to-codex)

To build the single Windows x64 executable from source, use an official x64 Node.js 22+ release, the stable Rust MSVC toolchain and Visual Studio C++ Build Tools. Run `npm ci` and `npm run desktop:build`. The output is `dist/desktop/Runes.exe`. [Desktop and workspace guide](docs/workspace.md)

## Try the marker CLI

The marker CLI and source analyzer require Node.js 22+.

```sh
npm ci
npm run build
npm run validate:example
npm run runes -- scan examples/login --format json --out .runes/login.json
npm run runes -- graph examples/login --format text
```

To open the **flow workspace**, install a stable Rust toolchain with Cargo and its native linker, then run the following from this checkout:

```sh
npm run build:viewer
npm run view:example
```

Open the printed local URL. Select the edge from `auth.submit` to `auth.login-request` to inspect the call site or propose a step between them. The Rust viewer embeds the interface, watches the project, and serves cached graph data. The browser uses native SVG and JavaScript. The TypeScript analyzer runs on demand as a separate process.

- [Marker system guide and CLI](docs/marker-system.md)
- [Workspace and agent handoff guide](docs/workspace.md)
- [Full implementation roadmap (한국어)](docs/roadmap.md)
- [Marker specification v0.1](.agents/skills/runes-markers/references/marker-spec.md)
- [Runes agent skill](.agents/skills/runes-markers/SKILL.md)
- [Login example](examples/login)

New markers use a durable ID and optional feature membership:

```ts
// # £login.http id=auth.login-request feature=auth
export async function login() { /* ... */ }
```

The original short syntax below is supported with a missing-ID warning. IDs remain stable across declaration renames and file moves.

## Overview

Runes is an open-source project exploring a new way for developers and AI coding agents to understand, navigate, and collaborate on web applications.

As AI agents take on more implementation work, the way developers interact with code is changing. Yet most development tools still expect humans to navigate and understand code through files, functions, and traditional source-level interfaces.

Runes proposes a different approach: **let agents leave meaningful markers as they write code, transform those markers into visual representations of application flows, and use those representations as a shared interface for development.**

Starting with code flow visualization, Runes aims to evolve into a workspace where developers can explore features, express architectural intentions, and collaborate with coding agents through interactive graphs.

Rather than replacing source code or traditional development tools, Runes seeks to introduce a new layer of interaction between developers, agents, and the code they work on.

## Motivation

### The way we write code has changed. The way we work with it hasn't.

AI coding agents have significantly reduced the effort required to implement features.

Developers can now delegate substantial implementation work to agents, but understanding and modifying the resulting code often requires the same manual exploration as before.

We still navigate files, trace function calls, inspect state transitions, and reconstruct relationships between components.

Sometimes, reading agent-generated code feels like onboarding to a new project over and over again.

Other times, it feels like being assigned as a reviewer to every pull request.

But the problem goes beyond code reading.

When developers want to change a feature, they must first understand its structure, translate their intentions into instructions, and rely on agents to interpret those instructions correctly.

Even when working with an AI coding partner, much of the collaboration still happens through natural language and source code.

**What if developers and agents could share a visual understanding of the application instead?**

Runes starts with this question:

> What if we could start with what matters and reveal the implementation details only as we need them?

## Core Concept

### Leave a mark. Follow the flow.

Runes introduces a lightweight annotation convention designed for AI coding agents to use during development.

Instead of requiring developers to manually document every function and relationship, agents leave semantic markers as they implement or modify code.

For example:

```tsx
// # £LoginPage.entry
export default function LoginPage() {
  return <LoginForm />;
}

// # £handleSubmit.func
async function handleSubmit() {
  await login();
}

// # £login.http
async function login() {
  return fetch("/api/login", {
    method: "POST",
  });
}
```

Markers describe the semantic roles of functions, components, and other parts of the application.

Runes aims to combine these markers with source code analysis to construct an interactive representation of the application.

A simplified flow might look like this:

```text
LoginPage [entry]
    |
    v
LoginForm [component]
    |
    v
handleSubmit [func]
    |
    v
login [http]
    |
    v
POST /api/login
```

This graph is a conceptual example. Actual relationships will be determined through source code analysis rather than marker order alone.

The initial goal is to help developers understand where a feature begins, how it progresses, and which parts of the application are involved.

But visualization is only the beginning.

### From understanding code to shaping it

Runes envisions a development workflow where developers can interact directly with the structure of an application.

Instead of describing every architectural change through natural language, developers could manipulate a visual representation of the code.

For example, they could introduce a validation step between two functions, propose a different connection between components, or define how a feature interacts with shared state.

Runes would translate these interactions into structured development intentions that coding agents could use to modify the underlying source code.

The resulting implementation would then be analyzed and reflected in the graph.

```text
Source Code
    |
    v
Semantic Markers
    |
    v
Interactive Flow Graph
    |
    v
Developer Intent
    |
    v
AI Coding Agent
    |
    v
Updated Source Code
    |
    +----> Graph Synchronization
```

Through this cycle, Runes aims to make visual representations more than documentation.

**They become a shared development interface between humans and agents.**

## Workspace features

### Agent-Native Marking

Runes provides an [agent skill](.agents/skills/runes-markers/SKILL.md) that guides coding agents to create, update, and validate semantic markers during development.

Markers are intended to become part of the agent's normal implementation workflow, minimizing the need for manual annotation.

### Code Flow Visualization

The analyzer resolves marked functions, components, hooks and stores, and discovers literal HTTP requests. Select a node or relationship to read the relevant source. Edges carry a kind, an evidence range and a certainty level.

### Live Synchronization

The Rust viewer watches the configured project. Edits, file moves, deletions and external proposal updates refresh connected tabs over server-sent events.

### Feature-Focused Development

Select a feature and include its immediate neighbors to inspect shared declarations. The agent CLI exports the nodes, adjacent relationships, files and checks involved in a change proposal.

### Visual Design and Graph Editing

Select endpoints to propose a connection, reconnect an edge, or insert a marked step between two declarations. Preview the changes on the map. Each proposal stores structured expectations separately from the observed graph.

### Human–Agent Collaboration

An agent working in the same checkout can claim a proposal, implement it with its coding tools, verify it against the latest source and submit it. The developer can review the checks, request changes, accept or reject the proposal. Notes and status history persist across viewer restarts.

## Architecture

Runes has three main components.

| Component | Responsibility |
|---|---|
| **Runes Skill** | Guides coding agents to create, maintain, and validate semantic markers |
| **Runes Core** | Parses markers, resolves symbols, analyzes code relationships, and generates graph data |
| **Runes Visualizer** | A Rust workspace with a Tauri desktop window or browser view for interactive graphs, live updates, proposals and reviews |

### Design Principles

**Human–Agent Collaboration First**

Runes is designed around the idea that developers and coding agents should be able to work from a shared understanding of the application.

**Code as the Source of Truth**

Semantic markers and visual graphs describe code structure and intent, but the actual source code remains authoritative.

Runes should distinguish verified relationships, inferred information, and proposed changes.

**Feature-Oriented Development**

Developers should be able to focus on the functionality they are working on without repeatedly reconstructing unrelated parts of the codebase.

**Agent-Native Workflow**

Markers should be created and maintained naturally during agent-assisted development, without requiring extensive manual documentation.

**Visualize Before Modifying**

Developers should be able to understand and explore application structures before proposing changes.

**Explicit and Verifiable Changes**

Visual modifications should express development intentions rather than silently mutate source code.

Agent-generated changes should be validated against the actual implementation before being reflected as verified graph relationships.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| **V1 — Mark** | Marker specification, agent skill, declaration inventory and validation CLI | Implemented |
| **V2 — Visualize** | Static relationships with evidence, Rust viewer, interactive graph and live sync | Implemented locally |
| **V3 — Design** | Feature scope and neighbors, graph editing, proposal previews and structured expectations | Implemented locally |
| **V4 — Collaborate** | Automatic Codex chat registration, queued proposal handoff, agent claims, source verification and review history | Implemented for a shared checkout |

The [full roadmap](docs/roadmap.md) tracks the deliverables, acceptance criteria and remaining release decisions for each phase.

## Project Status

Runes is an experimental local tool. The login example is a source-analysis fixture with five marked declarations and one discovered HTTP endpoint. Source verification checks static structure. Application tests remain responsible for behavior. The [workspace guide](docs/workspace.md) describes the supported analysis and collaboration boundaries.

The marker syntax, architecture, supported frameworks, and implementation details are subject to change.

The project name may also change before its first public release.



A license has not yet been selected.

---

**Runes — Leave a mark. Shape the flow.**
