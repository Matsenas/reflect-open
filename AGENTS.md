# Reflect

Reflect Open: a local-first, Markdown-backed, open-source note-taking app. Lints, types, and tests enforce most conventions: run `pnpm check` (typecheck and lint, `pnpm fix` autofixes) and the tests for the code you touched (`pnpm test <path>`; the full suite is too large). This file holds only what those checks cannot catch.

## Product rules

- Notes are `.md` files (`daily/YYYY-MM-DD.md`, `notes/`). `.reflect/` SQLite is a rebuildable projection, except the `chat_*` tables (AI chat history): an index wipe or rebuild must keep them.
- `private: true` notes never reach an external service (AI, transcription, anything). Check at every call site.
- No Reflect-hosted backend: AI goes straight to the user's provider with the user's key; sync goes to Git or iCloud. Secrets live in the OS keychain, never in Markdown, Git, or `.reflect/`.
- Every core workflow works from the keyboard. Add no UI surface that competes with the editor.
- Prefer the clean design over the smallest diff: no compatibility shims or dual paths without a product reason.

## Architecture

- `@reflect/core` holds product rules every client needs, `@reflect/app` windows, routes, commands, and menus, `apps/web` React and the platform adapters (`apps/web/src/services/`). `apps/tauri` is the desktop shell, `apps/ios` the Swift shell, `apps/android` the Kotlin shell.
- A service is an interface, a `#`-field class, and `createXxxService(deps)`; it gets other services only through `deps`, and is wired in `createCoreServices` / `createAppServices`.
- A native command is a row in `crates/types/src/commands.rs` plus its Rust or Swift handler, bound as a method of the core service that owns the domain (`ipc.call`). Run `pnpm gen:types` after you change a row.
- Change note text only through `NoteDocumentService`. Read [tasks-data-flow.md](docs/tasks-data-flow.md) before you change note writes, tasks, or the index writer, and [git-backup-safety.md](docs/git-backup-safety.md) before you change sync, conflicts, iCloud, or the graph lock.
- All index SQL lives in `crates/index`; TypeScript reads through `DatabaseService.read`. Parse untrusted JSON (disk, network) with Zod; IPC results are already typed.
- Rust-boundary wrappers take an explicit `generation`; user-facing services read the `GraphSession` once at method entry.
- Editor bugs that start in Meowdown (`prosekit/meowdown`) get fixed there, not patched here.

## UI

- Build overlays from the shadcn components in `apps/web/src/components/ui/`.
- Sentence case for headings, buttons, and labels; Title Case for menu items.

## Changes

- PR titles become the changelog entry: describe behavior, not implementation.
- A change users will notice gets an item in `WHATS_NEW` (`packages/app/src/whats-new/whats-new-content.ts`) under the next marketing version: a short title and one short body, extending an existing item before adding a near-duplicate. Skip internal changes and small fixes.
- `*.test.tsx` runs in a real browser, `*.test.ts` in node. Before any `cargo` command that compiles `apps/tauri`, run `pnpm --filter @reflect/tauri sidecar` once.

# Fork Maintenance (Matsenas/reflect-open)

This checkout is a long-lived fork of `team-reflect/reflect-open` that is being
grown into a more feature-rich product. These rules override the upstream
workflow above wherever they conflict.

## Branches and syncing

- `master` is the fork's product branch: what gets built and shipped, and the
  base for every fork PR. Remotes: `origin` = `Matsenas/reflect-open`,
  `upstream` = `team-reflect/reflect-open`.
- **Every PR into `master` is merged with *Create a merge commit*. Never
  squash or rebase.** The repository allows only merge commits (Settings →
  General → Pull Requests: squash and rebase merging off), so the merge button
  cannot pick anything else. Squashing an upstream sync drops upstream's
  commits from `master`'s history: GitHub then shows the fork as behind, and
  the next sync re-applies those commits and conflicts. A feature branch can
  carry upstream history too, after it merges a sync, so the same rule holds
  for feature PRs.
- Upstream arrives only through the rolling `sync/upstream` → `master` PR,
  opened weekly by a cloud routine.
- Keep a fork feature PR to one commit, or a few clean ones, by tidying the
  branch before merging (an interactive rebase of the feature branch itself,
  never of anything already on `master`). The merge commit takes the PR's
  conventional title, which drives the version bump and changelog. If a
  squash ever lands on `master` by mistake, revert it and merge the branch
  again with a merge commit; never force-push `master` to undo it.
- Never rebase or force-push `master`. Never use GitHub's *Sync fork →
  Discard commits*.
- Open fork PRs against `Matsenas/reflect-open` `master`. Open PRs against
  `team-reflect/reflect-open` only when deliberately upstreaming, from a
  branch cut from `upstream/master`.

## Keeping the fork mergeable

- **No fork-only index migrations.** The index schema version is the position
  in the ordered `Migrations::new(vec![…])` list in `crates/index-schema`, so a
  fork-appended migration collides with upstream's next one. Keep fork-only
  persisted data in a separate SQLite file or in tables created outside that
  list; change the shared migration list only in changes meant for upstream.
- **Stay out of upstream's churn hotspots.** Never hand-edit the app version in
  `apps/web/package.json`, the changelogs, or `.github/release-please/`.
  Resolve `pnpm-lock.yaml` conflicts by regenerating it (`pnpm install`), not by
  hand-merging.
- **Build features as new modules with thin integration seams.** Prefer new
  directories (`apps/web/src/features/<name>/`, a new `packages/<name>`, or
  another `plugins/tauri-plugin-*`) and keep edits to upstream-owned files to
  small wiring changes.
- **Keep fork identity in its own Tauri overlay.** Product name, bundle
  identifier, and updater endpoint/key belong in a fork-specific
  `tauri.<flavor>.conf.json`, never in the shared `tauri.conf.json`. Builds
  using the default config would replace the official app and auto-update
  back to upstream releases.
- **Offer general improvements upstream.** Every accepted upstream PR shrinks
  the fork. Editor behavior may belong in the Meowdown repo instead.
- **Record every fork change in [FORK.md](FORK.md)**, in the PR that makes
  it: its kind (general improvement, fork-only feature, or fork identity and
  config) and its upstream status.
- Keep fork-specific notes in this section, at the end of the file, so
  upstream edits to `AGENTS.md` merge cleanly.

## Building the fork's Mac app

- Toolchain: Node 24 (`.node-version`) and rustup, which reads
  `rust-toolchain.toml` and installs the pinned Rust with the
  `wasm32-unknown-unknown` target. The web bundle imports the WebAssembly
  index (`pnpm build:index-wasm`), whose SQLite build needs a clang that
  targets wasm; Apple's clang does not. With Homebrew's `llvm` and `rustup`:
  `export PATH="/opt/homebrew/opt/rustup/bin:$PATH" CC_wasm32_unknown_unknown=/opt/homebrew/opt/llvm/bin/clang AR_wasm32_unknown_unknown=/opt/homebrew/opt/llvm/bin/llvm-ar`
- Build with the fork overlay, which keeps the official name and bundle
  identifier (so settings, keychain entries and capture-host registration carry
  over), signs ad-hoc, drops the restricted iCloud entitlements (no Reflect
  Developer ID), sets macOS 11 as the minimum (llama.cpp's C++ needs 10.15 or
  later, and Tauri's default is 10.13), and points the updater at the fork's
  own releases so upstream releases never replace the fork build:
  `pnpm --filter @reflect/tauri tauri build --config tauri.fork.conf.json`
- The bundle lands in `target/release/bundle/macos/Reflect.app`. Quit Reflect,
  keep a zipped copy of the app being replaced, then copy the bundle into
  `/Applications`. Each rebuild changes the ad-hoc signature, so macOS asks
  once more for keychain access to the stored AI keys.
- Without the iCloud entitlements the app's own iCloud container is
  unavailable; graphs kept in iCloud Drive itself still sync and still get
  the conflict sweep.

## Automatic updates

- Every push to `master` that touches more than docs runs
  `.github/workflows/fork-release.yml`, or start it by hand from the Actions
  tab. It builds on `macos-26`, Apple Silicon only, and publishes a release
  with `latest.json`. The app checks that file at launch and every 6 hours, and
  shows an "Update available" toast. Installing is always the user's click.
- The version is upstream's plus `.fork.<run number>`, set at build time. Never
  commit it to `apps/web/package.json`.
- Releases are signed with the fork's updater key, in the
  `TAURI_SIGNING_PRIVATE_KEY` secret and in `~/.tauri/reflect-fork-updater.key`.
  Its public half is in `tauri.fork.conf.json`. Installed apps only trust that
  key, so losing it means installing the next build by hand. A build made with
  upstream's public key cannot update onto this channel.
- GitHub pauses Actions on forks at times. If releases stop, check the banner
  on the Actions tab; the repository owner can re-enable workflows there.
- A release ships to the user's daily app on one click, and a newer build can
  migrate `.reflect/index.sqlite` one way, so test schema-changing syncs on a
  scratch copy of the graph first.

## Running fork builds safely

- Never open the user's real notes graph with a fork or dev build while the
  installed Reflect app uses it: a newer build migrates `.reflect/index.sqlite`
  past what the installed app understands and breaks its index. Use a scratch
  copy of the graph for fork and dev builds.
