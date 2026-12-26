# Beatrice NSH Client (`beatrice-client-nsh`) — GEB Layer 1 Architecture Map

> **GEB Fractal Doc Rule**: Whenever a module's boundaries, wire contracts, invariants, or file topology change,
> synchronously update Layer 1 (this file), Layer 2 (the module's `AGENTS.md`), and Layer 3 (`INPUT / OUTPUT / POS`).

## Repository Boundaries

- **Target repository (read/write)**: `beatrice-client-nsh` (Native Shell `nsh` + GPUI + TSX + Rust `beatrice-native`).
- **Reference repository (STRICTLY READ-ONLY)**: `../beatrice` (`client/` for desktop behavior & visual truth,
  `server/` for verified wire contracts). Never modify reference or server files.
- **Guardrails & Specs**:
  - [docs/FULL-PARITY-SPEC.md](docs/FULL-PARITY-SPEC.md) & [docs/parity-manifest.json](docs/parity-manifest.json) — machine-checked capability inventory.

## Active Architecture Rules & Invariants

- **Layered DAG & Budgets**: `scripts/arch-guard.mjs` enforces L1–L6 layering (0 cycles, 0 reverse edges, 0 lazy leaks,
  0 case-insensitive path collisions); `scripts/bundle-budget.mjs --build` guards JS/bytecode/chunk budgets.
  Both run with `nsh check` in `.github/workflows/ci.yml`.
- **Generated Directories (Do Not Hand-Edit)**: `src/agent/upstream/` (`scripts/agent-sources.mjs`),
  `src/desktop-tools/definitions/` (`scripts/desktop-tool-definitions.mjs`),
  `src/components/chat/toolUse/` (`scripts/tool-use-sources.mjs`),
  `src/i18n/zh-TW.ts` + `src/i18n/traditional.ts` (`scripts/i18n-zh-tw.mjs`).
- **Windows Path Safety**: Files in the same folder must differ in more than letter case.
- **Solo Window & Pane Isolation**: Read `src/state/windowState.ts` before adding "active task" state.
  Use `windowSignal` / `windowComputed` for per-window state, `paneSignal` for split-pane task state,
  `stay` after `await`, `bindWindow` for layout/blur/timers, and `inMain` for background work.
- **Lazy Message Hydration**: Task messages in `src/state/messageStore.ts` stay in WAL SQLite until requested;
  read its header before iterating across sessions.
- **Team Mutation & Reachability**: Update Team issue rows via `changeIssueRows` (`teamStore.ts`),
  gate empty states with `isAwaited(list)` (`features/team/LoadStates.tsx`),
  target issue updates explicitly via `patchIssue(id, ...)`, and route HTTP calls through `serverFetch` (`src/transport/reachability.ts`).
- **Desktop Tools Boundary**: `src/desktop-tools/` reads app state only via `hostBridge.ts`
  (lazily bound by `src/state/desktopToolsHost.ts`, 0 reverse imports).
- **i18n & Branding**: Only `zh-CN` ships eagerly; other locales load lazily via `loadTexts` / `localeReady`
  (`all.ts` is test-only). Use `tr("app.title")` / `{appTitle}` instead of hardcoded product names.

## Directory Topology (Layer 1 → Layer 2)

| Directory | Responsibility | Layer 2 Doc |
|---|---|---|
| `.github/workflows/` | CI workflow (`ci.yml`: `arch-guard`, `nsh check`, `bundle-budget --build`) | — |
| `src/app/` | Bootstrap (`AppRoot`), shell & lazy mounts (`AppShell`), multi-window hosts, tray, shortcuts, deferred themes/wallpapers | — |
| `src/state/app/` | Core signals, auth/SSE lifecycle, Team shell actions, Solo workspace/session/turn/history actions, turn context & post-turn hooks | [src/state/app/AGENTS.md](src/state/app/AGENTS.md) |
| `src/state/` | Pure domain models (`models/`), WAL SQLite persistence, `secretStoreBackend`, `authCredentialCipher`, `mcpTokenCipher`, window/pane/scroll/layout/draft/editor/search & Team/Orca/Terminal stores | — |
| `src/utils/` | Shared L6 leaf helpers (`values.ts`, `sharedClock`, lazy `pinyin`, `errors`, `text`, `wait`, `clipboard`, `localFiles`, `base64`) | — |
| `src/transport/` | Control Plane REST & SSE (`team/`), Execution Node JSON-RPC & WS adapters (`nodeM3/`, `wsAdapter`), `reachability.ts`, demo defaults | [src/transport/nodeM3/AGENTS.md](src/transport/nodeM3/AGENTS.md) |
| `src/agent/` | Solo Claude Code & Codex runtimes/translators, prompt/memory/env builders, desktop tool callbacks, browser control, generated `upstream/` | — |
| `src/desktop-tools/` | Client-side agent tools (collab, automations, history, MCP, feedback, browser, computer) via `hostBridge.ts`; generated `definitions/` | — |
| `src/components/chat/` | Shared Solo & Team `MessageStream`, streaming Markdown/KaTeX/Mermaid, picture actions, share-as-image, Find-in-Page, `MessageActionBar`, tool UI | — |
| `src/components/new-chat/` | Shared composer popovers & controls (`AtMentionPanel`, `AddRemoteProjectDialog`, model/permission/effort/folder/worktree pickers) | — |
| `src/features/solo/` | Solo workspace shell, message stream, history card, sidebar search & menus, composer, Automations, Plugins/Skills (`AddPackageDialog`), Browse, Orca | [src/features/solo/AGENTS.md](src/features/solo/AGENTS.md) |
| `src/features/team/` | Team Inbox, Issues (views, detail, `IssueCommentComposer`, Create), Goals, Projects & Files, Autopilots/Wakeups, Employees/Squads, Skills, Usage, Chat (`ChatThreadListPane`), Settings, Guest | — |
| `src/features/right-sidebar/` | Terminal, Review & Git graph, Files (`FilesTab` + `files/`), Savepoints, Sidebar Browser, Subagents/Tasks, Side Chats, Orca, `PanelKit` | — |
| `src/features/settings/` | Settings window: 12 personal pages, `SettingsKit`, decoupled `settingsFocusHooks`, search, and open-space Team settings | [src/features/settings/AGENTS.md](src/features/settings/AGENTS.md) |
| `src/i18n/` | Symmetric `zh-CN` / `en-US` dictionaries, lazy locale loader, generated `zh-TW.ts` & `traditional.ts` | — |
| `src/protocol/` | Wire contract, persistence, UI harness, and regression suites (`nsh test`), shared fixtures (`fixtures/waitUntil.ts`) | — |
| `ext/beatrice-native/` | Rust `nshm` extension: WS/NDJSON, `NativeCodec`, `SecretStore` (Win DPAPI), UTF-8, LRU Mermaid/KaTeX SVG, WAL SQLite v2, `TrayPointer`, `HostTools`, media/forge | — |

## Verification Gate Commands

```bash
node scripts/arch-guard.mjs
node scripts/bundle-budget.mjs --build
node scripts/parity-audit.mjs --strict-guards
cargo test --manifest-path ext/beatrice-native/Cargo.toml --lib
cargo check --manifest-path ext/beatrice-native/Cargo.toml --target wasm32-unknown-unknown
node --test scripts/arch-guard.test.mjs scripts/bundle-budget.test.mjs scripts/check-nsh-test-junit.test.mjs scripts/rename-brand.test.mjs scripts/verify-windows-release.test.mjs tools/dev-proxy/proxy.test.mjs
nsh check
nsh test
```
