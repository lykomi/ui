# LYKOMI UI

[Find guidance by task](docs/README.md) · `python3 scripts/guidance.py --changed origin/main --json`

[![CI](https://github.com/lykomi/ui/actions/workflows/ci.yml/badge.svg)](https://github.com/lykomi/ui/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40lykomi%2Fweb-ui)](https://www.npmjs.com/package/@lykomi/web-ui)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**An opinionated starter for agent apps on the [AG-UI protocol](https://github.com/ag-ui-protocol/ag-ui), [Microsoft Agent Framework](https://github.com/microsoft/agent-framework), and [Microsoft Foundry](https://learn.microsoft.com/azure/foundry/).**

One command scaffolds a React app with a Home composer, a contextual Guide
page, and a streaming FastAPI agent. Tool calls render as live UI; modules
compose pages and features. The framework includes an MSAL adapter for apps
that need sign-in.

LYKOMI UI is an independent open-source project, not a Microsoft product.

> **Status: alpha (0.x).** API surface is iterating. Pre-1.0 changes can break callers in minor bumps; expect lock-step updates.

![The LYKOMI UI starter: an agent tool call streamed over AG-UI, rendered as a tool card above the assistant's markdown reply](docs/assets/starter.png)

<sub>The generated starter after one prompt — a server-side tool call streamed over AG-UI and rendered as a tool card, with the reply streaming in below. Captured from the real app by `pnpm screenshot:starter`.</sub>

## Why LYKOMI UI

- **AG-UI wiring hardened in production.** LYKOMI UI ships its own assistant-ui ↔ AG-UI layer: the `AGUIRunner` protocol engine plus an assistant-ui shim, with the stream-integrity handling long-running agents actually need — silent-close detection (a stream that dies mid-answer must not render as a clean, truncated completion), server heartbeats, a stalled-stream watchdog, and run errors surfaced in the message instead of an empty bubble. An official `@assistant-ui/react-ag-ui` provider now exists; at 0.0.x it drops AG-UI `CUSTOM`/`RAW` events and has no watchdog, so this stack keeps its own layer for now.
- **Chat as a control surface, not a widget.** Tool calls stream into real UI — tool cards, panels, context pins, client-side tools that modify shared app state.
- **Composable by design.** Features plug in as `ChatModule`s (pages, tool UIs, theme layers, providers, chat persistence) — the shell stays generic.
- **Auth included.** MSAL/Entra sign-in wired through the transport layer (`@lykomi/agent/msal`), overridable for local dev or non-MSAL deployments.
- **Cross-runtime core.** The transport has zero React and zero DOM — reserved for future native / Outlook / Teams shells.
- **Agent-ready repo.** AGENTS.md everywhere, doc-grounding MCPs, and a Claude Code plugin for apps built on it (below).

## Quick Start

**Requirements:** Node.js <!-- fact:dev-node -->22<!-- /fact:dev-node -->+ and pnpm · [uv](https://docs.astral.sh/uv/) (runs the FastAPI agent service) · Azure CLI signed in with `az login` (the agent authenticates to Foundry via `DefaultAzureCredential`).

Use the workspace pin <!-- fact:workspace-pnpm -->pnpm@10.23.0<!-- /fact:workspace-pnpm --> when reproducing an install with Corepack.

```bash
npm create lykomi-app my-app     # scaffolds + installs
cd my-app
cp agent/.env.example agent/.env     # set FOUNDRY_PROJECT_ENDPOINT + FOUNDRY_MODEL
az login
pnpm dev
```

Set `FOUNDRY_PROJECT_ENDPOINT` and `FOUNDRY_MODEL` to your own Foundry project
and deployment before sending a message. Home shows the composer and clickable
tool demos; Guide demonstrates chat beside editable work, with shared window tabs, resizable panels and active-window context. Both use the LYKOMI
palette and locally bundled Manrope. The FastAPI Agent Framework service and
hello/weather tools are ready to replace with your own. The generated app ships
its own `AGENTS.md` + README covering theming, adding tools, and MCP servers.

## Packages

| Package                                             | Tier          | Role                                                                                                                                             |
| --------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`@lykomi/agent`](packages/agent)                   | Cross-runtime | Pure-TS AG-UI transport — `AGUIRunner`, vanilla zustand stores, MSAL subpath, service-fetch factory. Zero React, zero `@assistant-ui/*`.         |
| [`@lykomi/web-primitives`](packages/web-primitives) | React-DOM     | Leaf UI primitives — Button, Checkbox, Input, Textarea, Field, FieldSet, `cn()`.                                                                 |
| [`@lykomi/web-ui`](packages/web-ui)                 | React-DOM     | The actual agent UI — chat, composer, AG-UI adapter, message rendering, tool cards, panels, sidebar, context pins, theme runtime, and UI stores. |
| [`@lykomi/web-shell`](packages/web-shell)           | React-DOM     | Browser bootstrap/layout — `bootstrapShell({ modules, pages, theme, authProvider })` mounts the SPA around `web-ui`. Module-agnostic.            |

Existing apps using `@iloveagents/foundry-*` should replace the package names
with their `@lykomi/*` counterparts and install the new versions together.
The old packages remain available on npm for existing deployments; the new
scope is where future LYKOMI UI releases will ship.

Future tiers reserved by convention: `@lykomi/native-{ui,shell,primitives}` (React Native), `@lykomi/unity-*` (Unity), and `@lykomi/{outlook,teams}-shell`.

## Bootstrap An Existing React App

Use the shell package when you want LYKOMI UI as the app foundation but keep
your own routes, auth provider, and theme.

```bash
pnpm add @lykomi/web-shell @lykomi/web-ui @lykomi/agent @lykomi/web-primitives
```

```tsx
import "./index.css";
import { bootstrapShell } from "@lykomi/web-shell";
import { ChatContent } from "@lykomi/web-ui";

bootstrapShell({
  pages: [{ path: "/", element: <ChatContent /> }],
  theme: [{ id: "brand", definition: { branding: { appName: "LYKOMI UI" } } }],
});
```

Keep this import in your Tailwind entry CSS — plus `@source` directives so
Tailwind scans the built packages for the utility classes they use:

```css
@import "@lykomi/web-ui/styles.css";
@source "../node_modules/@lykomi/web-ui/dist";
@source "../node_modules/@lykomi/web-shell/dist";
@source "../node_modules/@lykomi/web-primitives/dist";
```

The default shell ships an MSAL auth provider that expects
`VITE_MSAL_CLIENT_ID` / `VITE_MSAL_AUTHORITY` / `VITE_MSAL_API_SCOPE` env vars —
without them the shell renders a config-error screen. For local, unauthenticated
dev pass your own `authProvider` (or an `agentFetch`) to `bootstrapShell`; see
the [`web-shell` README](packages/web-shell/README.md).

Features plug in as **ChatModules** — pages, tool UIs, theme layers, context
providers, and chat persistence contributed through one typed contract instead
of hardcoded wiring. See [`packages/web-shell/AGENTS.md`](packages/web-shell/AGENTS.md).

### Use As A Template Or Copy

Use a full copy when you want to own and deeply customize the UI, shell, and
agent service. Package-backed apps receive central fixes through dependency
updates; copied apps manually merge upstream improvements.

## How It Fits Together

```
Browser                                        Server
┌────────────────────────────────────┐         ┌──────────────────────────────┐
│ bootstrapShell()      (web-shell)  │         │ FastAPI + Agent Framework    │
│   └─ ChatModules: pages, toolUIs,  │  AG-UI  │   └─ add_agent_framework_    │
│      theme, providers, persistence │◄───────►│      fastapi_endpoint        │
│ Chat UI + tool cards  (web-ui)     │   SSE   │                              │
│ AGUIRunner transport  (agent)      │         │ Microsoft Foundry models     │
│ UI primitives   (web-primitives)   │         │ (DefaultAzureCredential)     │
└────────────────────────────────────┘         └──────────────────────────────┘
```

Details: import-direction graph, extension points, and the AG-UI runner
contract in [`AGENTS.md`](AGENTS.md) and each package's `AGENTS.md`.

## Develop

```bash
pnpm install
pnpm test           # build + lint + typecheck + unit tests
pnpm pack:check     # inspect real npm tarballs before publishing
pnpm smoke:starter  # scaffold, install, and build a generated starter
pnpm typecheck

pnpm screenshot:starter   # regenerate docs/assets/starter.png from the real app
```

Packages publish built ESM JavaScript and `.d.ts` declarations. CI also runs
`pnpm smoke:starter:browser`, which opens the generated starter in Playwright
Chromium, sends the hello-world quick start, streams a mocked AG-UI tool call,
and verifies the rendered chat response.

## Agent-Ready

The repo ships first-class support for AI coding agents:

- [`AGENTS.md`](AGENTS.md) (root + per-package, [open standard](https://agents.md/)) — read natively by Codex, Cursor, and Copilot coding agent; `CLAUDE.md` shims feed the same content to Claude Code.
- [`.mcp.json`](.mcp.json) — doc-grounding MCP servers (context7 + Microsoft Learn) for the fast-moving assistant-ui / AG-UI / Agent Framework stack.
- **Claude Code plugin** — apps _built on_ LYKOMI UI (including generated starters) can install the grounding + ChatModule-authoring skills:

  ```
  /plugin marketplace add lykomi/ui
  /plugin install lykomi-ui@lykomi-ui
  ```

  Plugin source: [`plugins/lykomi-ui/`](plugins/lykomi-ui/).

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) — setup, test suite, and the
Changesets release flow. Security reports: [`SECURITY.md`](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).

### Optional 3D preview

[`@lykomi/web-3d`](packages/web-3d/) adds a lazy GLB viewer,
an assembly tree and AG-UI part tools. It is a preview feature, released
independently, with no AR or backend indexing dependency.

## Learn by building

Every generated starter includes five local coding skills for Codex and Claude Code, plus an interactive **Showcase** at `/showcase`. Explore forms, filtered tables, dashboards, process guidance, persistent workbench windows and feedback states beside a live AG-UI context inspector. Copy the actual example source and adapt it to your app. UI interactions and context inspection work without credentials; connect your agent for real conversations and guarded edits. The entire showcase is a removable, lazy ChatModule. See the [starter guide](packages/create-lykomi-app/template/README.md#component-showcase).
