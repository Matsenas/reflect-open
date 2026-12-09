### Purpose

This document tells AI agents how to work in the Reflect repo safely.

### What is Reflect

Reflect is a note‑taking tool with a TypeScript codebase. This repo is Reflect V2, a rewrite of the original Reflect to make it offline-first, markdown backed, and open source.

### Product Principles

Context: [V1 Overview](docs/reflect-v1-overview.md) · [V2 Product Vision](docs/reflect-v2-product-vision.md) · [V2 Grounding Brief](docs/reflect-v2-grounding-brief.md) · [Indexing Strategy](docs/reflect-v2-indexing-strategy.md) · [Sync Strategy](docs/reflect-v2-sync-strategy.md)

- **Daily notes first.** The app opens to today's note. All capture flows into the daily note by default.
- **Association over hierarchy.** `[[Wiki Links]]` and the note graph organize notes. There are no folders.
- **Markdown is the source of truth.** Notes are `.md` files (`daily/YYYY-MM-DD.md`, `notes/`). SQLite under `.reflect/` is a rebuildable projection of the notes, with one durable exception: the `chat_*` tables hold AI chat history, which markdown cannot rebuild. Index wipes and rebuilds must leave them untouched.
- **No Reflect-hosted APIs, BYOK AI.** LLM calls go directly to user-approved providers (OpenAI, Anthropic, etc.) with user-supplied keys. Sync goes to GitHub/iCloud/Git. Never proxy through Reflect infrastructure, and never assume Reflect operates AI infrastructure.
- **`private: true` is a hard block.** Content of notes with this frontmatter flag must never reach any external service (AI, transcription, or other). Enforce at every call site.
- **Keyboard-native UX.** Every core workflow must be reachable from the keyboard. This is product identity, not polish.
- **Minimal UI.** Do less, and do it well. Don't add surfaces that compete with the editor.
- **Secrets in the OS keychain.** API keys and credentials never go in markdown, Git, or `.reflect/`.
- **Portable data.** Full export (JSON, markdown, HTML) must work from day one.
- **No Electron.** The desktop shell is Tauri.
- **MIT open-source core.** Write as if the code is public and will be critiqued.

### Agent workflow

- **Verify before answering.** For factual questions about the code, read the
  source and trace behavior to the final output. If you have not verified
  something, say so instead of guessing.
- **Plan proportionally.** For non-trivial, ambiguous, or high-risk changes, form a
  short plan first. Ask for sign-off when the direction affects public APIs,
  migrations, release behavior, or broad UX. Simple localized fixes can proceed once
  you understand the context.
- **Use a dedicated worktree or branch.** Check `git status` before editing and
  before staging. Preserve unrelated user changes. Ask before publishing if the
  worktree is dirty, the PR scope is ambiguous, or staging would include changes
  you did not make.
- **Prefer the clean design.** Optimize for the correct open-source shape, not the
  smallest diff. Avoid compatibility shims, dual paths, or legacy behavior unless the
  product or release context requires them.
- **Verify locally.** Before you declare work done, run the build, `pnpm check`
  (typecheck + lint; `pnpm fix` auto-fixes lint where possible), and the targeted
  tests for the code you touched. If a required check cannot run, report the reason and the residual risk.
- **Publish completed work.** When a requested implementation is complete and
  verified, commit the intended changes on an appropriate branch, push, open a normal
  ready-for-review PR, and wait for CI, Bugbot, review comments, merge conflicts, and
  other blockers to settle.

### Development workflow

`master` is the only long-lived branch: branch from it and target it with PRs.
release-please keeps a beta and a stable Release PR open side by side; merging one
publishes that channel. Between stable releases the version carries a prerelease
suffix (`0.7.0-beta.3`), published as GitHub pre-releases. See
[docs/distribution.md](docs/distribution.md).

PR titles must be conventional commits (`feat:` / `fix:` / `chore:` …, enforced by
CI). The title becomes the squash-commit message, drives the version bump, and, for
`feat`/`fix`, is the user-facing changelog entry, so write it as behavior, not
implementation. Do not use `feat!:` or `BREAKING CHANGE:` footers. See
[CONTRIBUTING.md](CONTRIBUTING.md).

release-please owns the app version in `apps/web/package.json`. Never hand-edit
that version, the changelogs (`apps/web/CHANGELOG.md`,
`apps/web/CHANGELOG.beta.md`), or the manifests under `.github/release-please/`.

What's New is the in-app list of changes shown after an update. When a PR adds a
feature or a change users will notice, add an item to `WHATS_NEW` in
`packages/app/src/whats-new/whats-new-content.ts` in the same PR. Key it by the next
marketing version (the version in `apps/web/package.json` without the prerelease
suffix). Give it an `id` that no other item, in any version, uses. Write a short
title and a one-sentence body for users, and set `platforms` to where the change
shows. Each update shows only the items the user has not seen, so change the `id`
of an extended item to show it again. Prefer to extend or merge an existing item over adding a
near-duplicate. Skip internal changes, refactors, and small fixes.

### Running tests

There are too many tests to run them all. Run only the ones for the logic you wrote:
`pnpm test --run path/to/test`.

Web JS tests are split into Vitest projects (details in
`docs/contributing/testing.md`):

- `*.test.tsx` files run in a real browser (Vitest browser mode + Playwright).
  Chromium by default; `REFLECT_TEST_BROWSER=webkit` runs WebKit (the engine of the
  production Tauri webview); `DEBUG=1` opens a headed window. One-time setup:
  `pnpm --filter @reflect/web test:install`.
- `*.test.ts` files are pure logic and run in node. A logic test that drives the DOM
  is named `.test.tsx` so it lands in the browser project.
- `console.warn` / `console.error` fail tests in the core, app and web projects.
  A new entry in `ALLOWED_CONSOLE_PATTERNS` (`apps/web/src/test-utils/setup-console.ts`)
  needs a measured reason next to it.

Rust tests: prefer per-crate runs (`cargo test -p reflect-cli`,
`cargo test -p reflect-open`); `cargo test --workspace` also works.

**Before any cargo build/check/test that compiles the desktop crate** (including
`--workspace` commands and clippy), stage the sidecars once per checkout:
`pnpm --filter @reflect/tauri sidecar`. Otherwise tauri-build fails with
`resource path binaries/<name>-<triple> doesn't exist` (`pnpm tauri dev`/`build`
stage them automatically; see [docs/cli.md](docs/cli.md)). Clippy and the tests never
run the sidecars, so they can skip them, as CI does:
`TAURI_CONFIG='{"bundle":{"externalBin":null}}' cargo clippy --workspace --all-targets`.

Rust lint warnings fail the build (`.cargo/config.toml`). Use
`CARGO_BUILD_WARNINGS=warn` while iterating.

### Repo layout

A **Turborepo + pnpm monorepo**: a React + TypeScript web app bundled by Vite, shown
by a **Tauri 2** desktop shell and a Swift iOS shell. The Rust crates form one
**Cargo workspace** at the repository root.

- `apps/web/`: the React frontend. `TAURI_ENV_PLATFORM` selects the platform root and
  the output directory, `dist/<desktop|mobile|unknown>/`.
- `apps/tauri/`: the Tauri 2 desktop shell (Rust crate `reflect-open`) and its build
  scripts. It serves `apps/web/dist/desktop`.
- `apps/ios/`: the Swift iOS shell. It serves `apps/web/dist/mobile` and links the
  Rust core through `crates/ffi`. It never references `apps/tauri/`.
- `apps/cli/`: `reflect`, the Rust read/discovery CLI ([docs/cli.md](docs/cli.md)).
- `apps/extension/`: the Chrome and Safari capture extension;
  `apps/native-host/`: its Chrome native-messaging sidecar `reflect-capture-host`
  (Plan 11).
- `apple/`: the local Swift package with iOS code shared between targets ([docs/contributing/apple-package.md](docs/contributing/apple-package.md)).
- `packages/core/`, `packages/app/`: see Services below and each package's README.
- `packages/index-wasm/`: the Rust index compiled to wasm, for the browser dev
  bridge and the tests (`pnpm build:index-wasm`).
- `crates/index-schema/`: the SQLite migrations shared by the desktop writer and the
  CLI reader.
- `design-system/`, `docs/` (product and architecture docs, `docs/plans/`).

### Sync

Read the sync safety rules in [docs/git-backup-safety.md](docs/git-backup-safety.md) (S1 to S9) before you change `git/`, `conflict/`, `icloud/`, `fs/` or `packages/core/src/sync/`.

- **TS owns policy.** Cadence, single-flight queueing and status live in `packages/core/src/sync/`. Rust owns the capabilities: `git/` (libgit2 commit, fetch, merge, push) and `icloud/` (sweep, versions, watch).
- **Conflicts.** `.md` notes go through `conflict/ladder.rs` (also used by `note_write`). Other files get a conflict copy from `conflict/copy.rs`. See S7.
- **One lock per graph.** `fs/graph_lock.rs` serializes git commands, note writes and sweep writes. Take it before you touch notes in Rust. `git_fetch` and `git_remote_head` run outside it.
- **Own writes.** `fs/own_writes.rs` records the note bytes this process wrote, so a later read can tell its own content from a change that arrived from elsewhere.

### Related repos

- **Meowdown** (`~/repos/meowdown`) is the first-party live-preview Markdown editor
  that Reflect uses through `@meowdown/core` and `@meowdown/react`. For editor
  behavior, markdown round-tripping, keybindings, slash menus, wiki links, task
  checkboxes, paste/drop, or mobile editor quirks, check that repo too. If the root
  cause is in Meowdown, fix it there and open the PR against Meowdown instead of
  papering over it in Reflect.

**Design system**

All UI work follows the Reflect design system in [`design-system/readme.md`](design-system/readme.md).

**Services (how TypeScript code is wired)**

Read [docs/plans/architecture-conventions.md](docs/plans/architecture-conventions.md)
and [docs/contributing/services.md](docs/contributing/services.md) before adding logic.
The short version:

- Three packages: `@reflect/core` (business logic, platform primitive interfaces),
  `@reflect/app` (windows, routes, commands, menus, update, theme, boot flows),
  `apps/web` (React, platform adapters). A product rule every client needs goes in
  core; windows, routes, menus and pixels go in app; React goes in web. Lint keeps
  React, TanStack and Tauri out of both packages.
- A service is `createXxxService(deps)` in `<package>/src/<domain>/<name>-service.ts`;
  it gets other services only through `deps`.
- Two roots: `createCoreServices(adapters)` and `createAppServices(core, host)`, both
  built in `apps/web/src/boot.ts`. Never import from `boot.ts` outside `main.tsx`
  and the platform roots.
- React reads `useCoreServices()` and `useAppServices()`. Command handlers are
  registered by the UI that implements them (`useCommandHandler` in
  `apps/web/src/commands/`) and close over what they need.
- Service state is a `Store`. Read the module comment of
  [packages/core/src/store.ts](packages/core/src/store.ts) before you add or change
  service state or a React read of it.
- Rust-boundary wrappers (`NoteFileService`) take an explicit `generation`. User-facing
  services read the `GraphSession` once at method entry and pass its generations down.
- Tests build services over `@reflect/core/testing` and `@reflect/app/testing`;
  web tests render with `renderInApp`. `vi.mock` only for the allowlist in
  `eslint.config.js`. See [docs/contributing/testing.md](docs/contributing/testing.md).

**Frontend ↔ Rust**

- Define commands as `Core` methods in `crates/core`, `#[tauri::command]`s in `apps/tauri/src/` for desktop-only ones, or Swift shell handlers for `plugin:` and `host.` commands, each with a row in the command table (`crates/types/src/commands.rs`). Types that cross between TS and Swift without a command (the chrome protocol, plugin events, capture files) also live in `crates/types`. Run `pnpm gen:types` after you change a row or a type.
- Bind each command as a method of the core service that owns the domain, through `ipc.call(command, args)`. The table types the args and the result. Components never call `invoke`. See [docs/contributing/adding-a-command.md](docs/contributing/adding-a-command.md).
- Add Tauri plugins in `apps/tauri/Cargo.toml` (Rust) and grant permissions in `apps/tauri/capabilities/`.

**Common commands** (run from the repo root; the rest are in `package.json`)

```bash
pnpm dev              # Vite on http://localhost:1420; add ?platform=ios to preview the
                      #   MOBILE tree in a plain browser (in-memory IPC + seeded demo graph)
pnpm tauri dev        # Full Tauri app with hot reload
pnpm tauri:dev        # The "Reflect Dev" flavor (green icon, own identifier; coexists with Reflect / Reflect Beta)
```

The mobile app is the Swift shell in `apps/ios`. Read
`docs/contributing/mobile-simulator.md` to run it, and `docs/distribution.md` for
macOS builds and TestFlight.

# Code Conventions

Favor small, composable modules, explicit contracts, tests that document behavior,
and the existing local patterns over new abstractions.

## Structured Code Style

- Keep files focused and single-responsibility. Split out helpers, hooks, and
  components when a module starts doing more than one thing.
- Use kebab-case for directories, TypeScript files, and React component files.
- Prefer `@/` imports where the project already uses them.
- Comment only non-obvious decisions or complex logic, never what the code says.
- Always write documentation for public APIs.
- Never use single-character variable names.

## TypeScript

- Prefer interfaces for object definitions. Use type aliases for unions,
  intersections, and mapped types.
- Never use `any` or `as any`. Avoid type assertions unless genuinely necessary.
- Use strict, idiomatic TypeScript with proper null handling.
- Use discriminated unions and type guards for variant data. Export helper
  predicates when they clarify a public contract.
- Use readonly fields for immutable data and generics for reusable type patterns.
- Keep shared types in `types.ts` files, or close to their consumers when local.
- Use explicit return types for public functions.
- Prefer function declarations for named functions and arrow functions for
  callbacks. Prefer async/await over Promise chains.
- A service is a class behind an interface and a factory; everything else prefers
  functions over classes.

## Data Boundaries

- Use Zod for all incoming or untrusted data: JSON, external API responses,
  file-derived metadata, and worker payloads. Never parse JSON with type
  assertions. IPC results are typed from the Rust command table and need no Zod,
  unless the data comes from disk or the network.
- Normalize casing once at the boundary; TypeScript types are camelCase.
- Every runtime SQL statement of the index is in `crates/index`; its schema
  migrations are in `crates/index-schema`. TypeScript reads the index with
  `DatabaseService.read(command, args)`; a new query is a row in the
  `index_read` block of the command table
  ([adding a command](docs/contributing/adding-a-command.md)).
- Handle Promise rejections properly, but do not add broad defensive error
  handling unless the call site needs it.

## React

- Favor named exports for components.
- One React component per file, unless a tiny private helper component is
  inseparable from its parent.
- Name props interfaces with the component name plus `Props` (`ButtonProps`).
- Do not add `use client` or `use server` directives.
- Do not `import * as React from 'react'`; import the specific React APIs.
- Never call hooks conditionally.
- Keep logic as low as possible in the tree. Prefer providers and small hooks for
  shared state.
- Move large mutation handlers, parsing, persistence, and business logic out of
  components into helpers or hooks.
- Use `zod` and `react-hook-form` for validated forms.

## UI and Styling

- Use Tailwind CSS, React, shadcn/ui components, Radix, Tailwind Aria, and
  Lucide React icons.
- Make designs responsive and give reusable React components default props.
- Always check `apps/web/src/components/ui/` before building custom UI.
- For overlays (popups, popovers, dropdowns, dialogs, tooltips, menus, comboboxes),
  use the shadcn component in `apps/web/src/components/ui/`. If it is missing
  there, install or generate it there. Never hand-roll an overlay primitive that
  shadcn covers.

# Fork Maintenance (Matsenas/reflect-open)

This checkout is a long-lived fork of `team-reflect/reflect-open` that is being
grown into a more feature-rich product. These rules override the upstream
workflow above wherever they conflict.

## Branches and syncing

- `master` is the fork's product branch: what gets built and shipped, and the
  base for every fork PR. Remotes: `origin` = `Matsenas/reflect-open`,
  `upstream` = `team-reflect/reflect-open`.
- Upstream arrives only through the rolling `sync/upstream` → `master` PR,
  opened weekly by a cloud routine. Merge it with **Create a merge commit** —
  never squash or rebase it, which rewrites upstream history and makes every
  later sync conflict.
- Squash-merge the fork's own feature PRs so each feature is one commit on
  `master`, easy to find or revert, and its conventional PR title drives the
  version bump and changelog. Before squashing, check that the PR's diff
  against `master` holds only fork changes: if its branch merged an upstream
  sync that `master` lacks, merge that sync into `master` first (with a merge
  commit), or squashing turns upstream's commits into a fork commit.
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
  Developer ID), and points the updater at a dead endpoint so upstream releases
  never auto-replace the fork build:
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
