# `src/features/settings/`

The settings window. Upstream: `client/apps/desktop/src/renderer/components/settings/`.

| File | What it holds |
|---|---|
| `SettingsView.tsx`, `SettingsNav.tsx`, `SettingsSearch.tsx` | The window, the list of pages and the search |
| `settingsFocusHooks.ts` | Startup-decoupled focus-boundary & trigger-focus restore leaf so `AppShell`/`shortcuts`/`SidebarFooter` can code-split `SettingsView` |
| `settingsSearchCatalog.ts` | What the search finds; `at` names the card that is pointed out |
| `SettingsPanels.tsx` | Which page belongs to which tab |
| `SettingsKit.tsx`, `SettingsDialog.tsx`, `settingsRowStyles.tsx` | Cards, rows, fields, tables and dialogs every page is made of |
| `general/`, `appearance/`, `personalization/`, `usage/` | Parts of the larger pages |
| `*Panel.tsx` | One page each |
| `StorageSection.tsx` | On the "about" page: size of the database, cleaning old messages, the data of the agents' browser |

Team pages live in `src/features/team/space-settings/`; `TeamSpaceSettingsView.tsx` puts them under their title.

## Rules

1. The Team pages belong to `settingsSpaceId()` and never fall back to another space. Without one (Solo, guests) the Team part of the list and its search results are hidden. When the space is gone (403, 404, guest), `handleInaccessibleSettingsSpace` leaves it; when reading fails for the moment, the window stays and offers to try again.
2. `im-bot`, `voice-input` and `billing` are hidden, as upstream hides them with a server.
3. A switch must do something. What is missing on this computer (a browser, the program that moves the mouse) is said on the page, with the way to get it. Commands on this computer and computer control are off until the user turns them on.
4. Drafts belong to the account that typed them: another account never sees or sends them.
5. Counted texts go through `trCount`.
6. What a page loads by itself is started with `untracked` inside an effect. Loading marks its signal as loading; an effect that read this signal starts itself again without end and hangs the window (`src/protocol/effectLoops.test.ts`).
7. Dialogs are `SettingsDialog`, so that Escape closes the top one only. Settings stay opaque over the window and give the focus back when they close.
