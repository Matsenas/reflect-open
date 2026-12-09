# Fork ledger

What `Matsenas/reflect-open` changes relative to `team-reflect/reflect-open`,
and where each change stands. The maintenance rules (branches, syncing,
mergeability) live at the end of [AGENTS.md](AGENTS.md); this file is the
inventory those rules are applied to.

## Kinds of change

Decide the kind before writing the change: it sets where the code goes and how
the change ends.

| Kind | Example | Where it lives | Long-term goal |
| --- | --- | --- | --- |
| **General improvement** | Note aliases, the iCloud sync fix | Built against upstream first, mirrored unchanged into the fork | Upstream merges it and the fork stops carrying it |
| **Fork-only feature** | Task buckets, a calendar tab | New modules (`apps/web/src/features/<name>/`, a new `packages/<name>`, a new plugin), with small hooks into upstream files | Stays in the fork, kept easy to merge |
| **Fork identity and config** | App name and ID, updater, version marker | Overlays (`apps/tauri/tauri.fork.conf.json`, the fork section of `AGENTS.md`) | Never edits upstream-owned files |

## Changes

| Change | Kind | Fork commit | Upstream status | Notes |
| --- | --- | --- | --- | --- |
| Fork maintenance rules | Fork identity and config | `f73f44f1` | Fork-only | The `# Fork Maintenance` section at the end of `AGENTS.md`. |
| R2 asset publisher plan | Fork-only feature | [Matsenas/reflect-open#2](https://github.com/Matsenas/reflect-open/pull/2) | Fork-only | Planned, not built: [docs/plans/fork-r2-asset-publisher.md](docs/plans/fork-r2-asset-publisher.md). Runs outside the app, so it never touches app code. |
| OpenAI data-residency regions | General improvement | [Matsenas/reflect-open#3](https://github.com/Matsenas/reflect-open/pull/3) | Not offered | Region picker in desktop and mobile AI provider settings (`openai-region-select.tsx`, `ai-provider-config-service.ts`, `language-model-service.ts`). |
| Mac build overlay | Fork identity and config | [Matsenas/reflect-open#4](https://github.com/Matsenas/reflect-open/pull/4) | Fork-only | `tauri.fork.conf.json`: ad-hoc signing, no iCloud entitlements, macOS 11 minimum (llama.cpp needs 10.15 or later). Build steps in `AGENTS.md`. |
| Fork auto-updates | Fork identity and config | [Matsenas/reflect-open#12](https://github.com/Matsenas/reflect-open/pull/12) | Fork-only | `.github/workflows/fork-release.yml` plus the updater key and endpoint in `tauri.fork.conf.json`. |
| Note aliases in the context sidebar | General improvement | `11cfb119` | Open: [team-reflect/reflect-open#1444](https://github.com/team-reflect/reflect-open/pull/1444) | Ported to the core services in the 2026-11 sync, so #1444 needs the same port before it can merge. If upstream merges a revised version, take theirs on sync. |
| iCloud self-conflicts no longer duplicate lines | General improvement | [Matsenas/reflect-open#5](https://github.com/Matsenas/reflect-open/pull/5) | Not offered | `crates/graph-io/src/conflict/own_writes.rs`, the self-conflict check in `icloud/sweep.rs`, and the draft guard in `conflict/union.rs`. Upstream's [#1736](https://github.com/team-reflect/reflect-open/pull/1736) covers plain prefix extensions only. The fork still adds reworded or trimmed self-conflicts and drafts under a different list marker. Worth offering upstream. |
| `open` 5.4.5 stops zombie processes | General improvement | [Matsenas/reflect-open#11](https://github.com/Matsenas/reflect-open/pull/11) | Not offered | `Cargo.lock` only. `open` 5.4.0 never reaped its helper, leaving one zombie per opened link or file. Drop once upstream's lockfile reaches 5.4.5. |
| Planner (todo lists and a week calendar) | Fork-only feature | [Matsenas/reflect-open#14](https://github.com/Matsenas/reflect-open/pull/14) | Fork-only | `apps/web/src/features/task-planner/`. A Planner screen over Reflect's own tasks, with nothing stored outside the notes: a list is the task's first `#tag`, a slot is its `[[YYYY-MM-DD]]` due date plus an optional `HH:MM-HH:MM` after it, a length and a repeat are `(45m)` and `(weekly)`, and notes and subtodos are the bullets and tasks nested under it. List colours live under the fork-only settings key `taskPlannerGroups`. Upstream seams: the `planner` route kind and `planner` section (`route.ts`, `navigation-service.ts`'s default section root, `sidebar-route.ts`, `route-content.tsx`, and `mobile-tab-bar.tsx`, where it lights the Tasks tab), the `nav.planner` command (`packages/app/src/commands/app-commands.ts` and its handler in `use-workspace-commands.ts`), and the Planner row in `sidebar.tsx`. |
| Google Calendar in the task planner | Fork-only feature | This PR | Fork-only | Setup and troubleshooting: [docs/fork-google-calendar.md](docs/fork-google-calendar.md). `apps/web/src/features/google-calendar/` plus the loopback listener `apps/tauri/src/oauth_loopback.rs`. Signs in with the user's own Google OAuth client (type Desktop app, PKCE, scopes `calendar.readonly` and `calendar.events`) through the system browser; the client and tokens live in the keychain entries `google-calendar-oauth-client` and `google-calendar-auth`, and events are fetched live from Google, never stored. Google events can be dragged, resized and created from the grid; nothing is deleted. Upstream seams: the `mod` line and the fork-command branch in `apps/tauri/src/lib.rs`'s invoke handler, and the `<GoogleCalendarField />` line in `integrations-section.tsx`. The listener's commands sit outside the generated command table, so the web side calls them through `apps/web/src/services/tauri-oauth-loopback.ts`. |
| Multiple Google accounts plan | Fork-only feature | [Matsenas/reflect-open#14](https://github.com/Matsenas/reflect-open/pull/14) | Fork-only | Planned, not built: [docs/plans/fork-google-accounts.md](docs/plans/fork-google-accounts.md). Account cards with per-account Calendar and Email switches in Settings → Accounts. |
| Calendar event details plan | Fork-only feature | [Matsenas/reflect-open#14](https://github.com/Matsenas/reflect-open/pull/14) | Fork-only | Planned, not built: [docs/plans/fork-calendar-event-details.md](docs/plans/fork-calendar-event-details.md). A popover on event click with guests and an automatic Google Meet. |
| Email client plan | Fork-only feature | [Matsenas/reflect-open#14](https://github.com/Matsenas/reflect-open/pull/14) | Fork-only | Planned, not built: [docs/plans/fork-email-client.md](docs/plans/fork-email-client.md). An Email sidebar entry over Gmail for the accounts enabled in Settings. |

## Keeping this current

- **New change:** add a row in the same PR that introduces it.
- **Offered upstream:** set the status to `Open:` with the upstream PR link.
- **Upstream merged it, or shipped an equivalent:** after the sync that brings
  it in, confirm the fork's copy is gone or identical, then delete the row.
- **Weekly sync:** when merging the `sync/upstream` PR, check its "Conflicts
  with fork changes" list against this table.

Status values: `Fork-only`, `Not offered`, `Open: <upstream PR>`.
