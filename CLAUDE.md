# Rasgeth — notes for coding agents

- The product is called **Rasgeth** (since 3.9.0; it was RedGiant, and the app RGCompanion). That is the only name a
  person sees: write it through `PRODUCT_NAME`/`DESKTOP_APP_NAME` (`packages/protocol/src/brand.ts`), `{product}` in
  the page's `t()`, `kProductName`/`kDesktopAppName` (`apps/companion/lib/brand.dart`). Inside, the technical prefix
  stays `redgiant`/`rg`: `REDGIANT_*` variables, `@redgiant/*` packages, the Dart package `rgcompanion`, services,
  data folders, tables, `rg.*` keys. `node scripts/name-audit.mjs` finds old names a person would see; a name that
  must stay goes in `scripts/name-keep.json` with its reason. Never again a repository `Frostmoore/redgiant2`: since
  it was renamed to `Frostmoore/rasgeth` (3.9.0), GitHub's redirects from the old name keep old links working only while no
  repository takes that name back.
- pnpm monorepo, TypeScript (strict, NodeNext). Packages in `packages/*`.
- Commands: `pnpm build` (tsc -b), `pnpm test` (vitest), `pnpm lint` / `pnpm format` (Biome).
- Shared types and zod schemas live **only** in `@redgiant/protocol`.
- Tests must never call a real model; use `FakeProvider` or recorded HTTP (`packages/providers/test/helpers.ts`).
  Live checks live in `*.live.test.ts` and run only with `pnpm test:live`.
- Every provider must pass the shared contract suite (`packages/providers/test/contract.test.ts`).
- Code, comments and docs in English.
- The event log is the source of truth: `AgentSession` writes every step to `EventStore` first; state is
  rebuilt with `rebuildHistory`. Tests use an in-process Postgres (PGlite, see `test/pglite.ts`).
- Keep the prompt prefix stable: tools are sorted by name (`canonicalTools`), the system prompt never
  changes inside a session, history is append-only (compaction is an explicit event).
- Tools off by default, switched on by kits (3.9.4, decision «Strumenti spenti di serie, accesi a gruppi quando
  servono»): every catalog entry (`TOOL_CATALOG`) has a `kit` except the essential ones, which never switch off. A
  conversation starts with the essential tools, the `core` kit, the kits of its profile (`KIT_PROFILES`: God
  team, helpers and platform, orchestrators team and helpers) and whatever the person switched on (Settings > Tools, for every agent or for
  one: "on" | "auto" | "off"); one pure rule decides (`toolState` in `packages/protocol/src/tools.ts`, tested as a
  table: change the table first). The split is fixed at the start (`session.started.toolsOff` for those the person
  switched off, `toolsDeferred` for those off by default) and resuming rebuilds it from the log; model profiles
  change descriptions only, never the tool set. With `request_tool` an agent switches on a kit (or one tool): off by
  default it comes on at once, without asking; switched off by the person it needs their yes (G36.15). Either way an
  explicit `session.tools_added` event (`by` agent | person) and the tools join at the end of the set. Every tool
  left aside is declared to the provider as deferred (`ToolDef.deferred`) and request_tool's result names those it
  switches on (`refs`): Anthropic keeps them out of the cached prefix (`defer_loading`, `tool_reference`), every
  other provider gets only the callable ones, the named ones appended (`forProvider`: one prefix rebuild per kit,
  like a compaction). Creators may switch tools off for an agent they just made (`create_agent` `tools_off`), never
  essential ones.
- Cache discipline: reasoning is always sent back (Anthropic native blocks; `reasoning_content` for local servers),
  effort/thinking stay fixed for a session (only the human changes the model or effort, from the composer: `setSessionModel`), and compaction reuses the exact same request plus one message.
- Memory (p3.20.9): a session's history holds pictures only by reference (`image-memory.ts`: empty `data` plus a hidden
  blob key); old inline ones move to `rg_blobs` when a history is rebuilt (the log is never rewritten) and the bytes
  come back right before each request (`fullRequest`, bounded LRU `REDGIANT_IMAGE_CACHE_MB`). Every way of starting the
  server sets `--max-old-space-size` to half the usable memory (`packages/supervisor/src/heap.ts`; the Windows launcher and
  the Mac app mirror it; the administrator's `NODE_OPTIONS` wins). Listeners added after an `await` need a "gone" check.
- Keys (G36.20): every key Rasgeth keeps (providers, chats, mailboxes, MCP sign-ins, GitHub/Gitea…) lives in the
  encrypted keychain as an entry with `usedBy` (`Vault.setSystem`/`syncSystem`/`systemValue`), held in memory by the
  server, never in a file in clear, a log, an event or an answer. `secrets.json` and the private files are used only
  while the keychain cannot open, and move in at the next start (written, read back, then shredded). Keys from the
  environment stay locked sources («set by the administrator»).
- Sandboxes: file tools work on the shared directory, commands run in the container (`ContainerWorkspace`).
  Secrets never go into sandbox env: credentials belong to egress routes. Docker tests: `*.docker.test.ts`,
  run with `REDGIANT_DOCKER_TESTS=1 pnpm test:docker`.
- After `pnpm format` lines move: edit JSON with a parser and check that every text replacement happened.
- Scope rules live in one pure function (`can` in `packages/hierarchy/src/scopes.ts`) and are tested as a table;
  change the table first. Approvals never resolve to "allow" on a failure or timeout. The one "allow" not
  given by a person is their classifier's (G36.17, Settings > Requests to you: "don't ask me anything", or after
  their time runs out if they chose so): an explicit decision with its reason in the log, never on a truly dangerous
  request, and a classifier that fails is a no; questions and plans (`ask_user`, `propose_plan`) are always the
  person's, whatever the mode or timeout (3.10). Requests asked of the person reach every channel at once (the page
  and every linked chat, no per-channel choice; the first answer closes the other copies and says where); "don't ask
  me anything" sends no permission request anywhere, except the truly dangerous requests (G36.17b, rewritten 2026-12-03: only what destroys and cannot be recovered;
  `criticalOf` in `packages/hierarchy/src/critical.ts`, a pure function tested as a table, change the table first). It
  reads what a command does and on what, never `sudo` itself, in three levels (`criticalLevel` in
  `packages/protocol/src/critical.ts`, one per action). **Never** (refused even if the person asks: a deny, never a
  request): wiping a whole system folder (`rm -rf /`, `/etc`, `/usr`, `/var`, `/home`, `C:\Windows`…). **Always
  asks**: deleting a whole project, a home or a data folder, dropping a non-test database or its real tables (a name
  with test/tmp/dev/staging/demo is a test), formatting or writing straight onto a disk. **The person chooses**: real
  payments, keys and passwords going out, switching off the protections: three switches in Settings > Requests to you
  (on = ask, `criticalAsk`) plus per-agent exceptions with caps for payments (`agentExceptions`, the agent's Tools
  tab); off, they are ordinary requests. **Everything else is ordinary** and follows the person's choice, the
  classifier included: any `sudo`, reading, single files, restarts, packages, users, firewall, a push, what the agent
  made itself in this conversation. One confirmation per job: after a yes, every action on the same target (a disk
  with its partitions, a folder and what is under it, a database) passes until the turn ends (`CriticalGrants`, in the
  broker); another target asks again. A critical request reaches every channel in both modes, and its time running out
  is a no. The policy's `humanOnly` dangers (a plain `git push`, deploys, ordinary messages, keychain use) are ordinary
  requests: they skip the parent agents and then follow the person's choice, classifier included.
- Archived projects (p3.5.3): archiving stops the project's turns (tasks stay open), pauses its automations and
  sandboxes and marks its agents `archived` in the registry; `can`/`canKnowledge` then let agents only read, and every
  gate (`assertActive`, `readOnlyScope`) refuses turns and file changes until it is restored. Nothing is deleted.
- Server: one WebSocket connection handles its messages strictly in order; `RedGiantCore.send` returns `{ done }`
  (never an async function returning a bare promise: it would wait for the whole turn).
- Run programs with `Workspace.execFile` (no shell) whenever arguments may come from a model or a user.
- Start without internet (3.9.1): nothing that needs the network is awaited before the port opens. What the
  start connects to (keys checked with their provider, Telegram, chats, subscriptions) runs through
  `SetupService.retries` (`NetworkRetries`, `src/offline.ts`): in the background, one try at a time, tried again
  while the network is missing, listed in `platformInfo().waitingNetwork` (the page's and the app's «no internet»
  notice). Hanging name lookups take Node's thread pool (half of it at most): the image runs the server with
  `UV_THREADPOOL_SIZE=16`, or the database's own lookup waits behind them.
  The image carries pnpm's native binary and its own build: after an image change the entrypoint uses that
  build when the live code is the image's, and the supervisor installs packages only when the lockfile changed.
- Tasks (RD17): `delegate` opens one; it closes only through `complete_task` with a verifier that exits 0, or a
  justified "not testable"; the stop hook reminds the agent and gives up after three reminders ("abandoned").
- Sandboxes are created once per workspace and reused (`RedGiantCore.sandboxFor`): never call
  `SandboxProvider.create` twice for the same id while sessions run.
- Web UI (`packages/web`): Preact + signals; all state in `src/state.ts` (pure `buildItems` turns events into chat
  items); every text through `t()` with both `it` and `en`; rendered Markdown always through `renderMarkdown`
  (DOMPurify). Look at it, don't guess: `scripts/demo-server.mjs` + `scripts/screenshots.mjs` (Playwright image).
  The layout follows Officina (the user's request): left bar with conversations and settings only, tabs in the middle,
  the project's files and an area for open files and terminals on the right, everything else in Settings. No emoji
  and no symbol characters as icons anywhere (UI and Telegram texts): drawn icons from `src/icons.tsx`. Light and
  dark themes (or the system's) through the CSS variables in `styles.css`. No native checkboxes or radio buttons:
  on/off is our switch (`Toggle` in `ui.tsx`, `Switch`/`SwitchRow` in `SettingsKit.tsx`), choices are our drawn
  controls. Never the browser's native dialogs (alert, prompt, confirm): our Modal (`askConfirm`/`askText` in
  `src/components/dialogs.tsx`; `test/no-native-dialogs.test.tsx` fails if one comes back).
- The app (`apps/companion`, G42, D1): every new page feature ships in the app in the same version;
  `apps/companion/parity.json` says how (native or embed) and CI fails when the page has a Settings section, viewer
  kind, chat item or wire message the table does not name (`packages/web/test/companion-parity.test.ts`). Native in
  Flutter: the conversation and everything around it, requests and questions, agents, files, projects, Settings; a
  web view only for the Canvas's editors and viewers, widgets, artifacts and previews, through the page's embed
  (`/embed.html#token=…&embed=…`, `protocol/src/embed.ts`: fragment only, token in memory, the app's theme and
  language, no bar of the page) and its bridge (`toApp`/`onApp` in `web/src/embed.ts`, `EmbedView`/`EmbedBridge` in
  `lib/embed/`, vectors from `tool/embed_vectors.mjs`). Same colours (`colors_parity_test.dart`), fonts and drawn
  icons as the page; no Checkbox/Radio, every window through `lib/ui/dialogs.dart`.
- Local engines: llama.cpp must run with `--slot-save-path` (shared with the server) and `--ctx-checkpoints 8`, so
  sliding-window models (Gemma, Inkling…) keep their prefix between turns. Never `--swa-full` (3.12.10): it kept
  every token in every layer, 12-28 GB at 65 536 tokens, and pushed the model out of the card (3-5x slower, Rig).
  On a card the context is booked at 8 bits; how much fits is `contextInCard` (protocol, plan_contesto.md).
- Extensions never install themselves: an agent's proposal is tested in a throwaway sandbox and waits for the
  user (`ExtensionBuilder.decide`); only the user's own extensions install directly once their tests pass. The one
  exception is the user's choice (G29.4, policy `skills: "auto"`): an agent's _skill_ (instructions) installs once
  tested; tools that run code always wait. Skills improve with use (3.9.7): an agent's new version of an installed
  skill (`updates`, with `change`: what changed, and `summary`: why) is tested the same way and **always** waits for
  the person, whatever the policy, who decides on one line «what changed: why» (`skillUpdateLine`, protocol) with
  the whole comparison on request; the request reaches every channel like the other requests (`SkillUpdateRequests`).
  Every installed skill keeps its versions (`SkillVersions`: who, why, when) and only the person goes back to one,
  as a new version; a new version reaches agents from their next session (the index and `skill_load` stay fixed).
- Automations (`@redgiant/automations`): recipes choose an agent, never its tools; a run never overlaps the previous
  one; webhook bodies reach the agent as data, never as instructions. Test schedules with the service's fake clock
  (`now`, `tick`), never by waiting for real time.
- Platform (G14): God's `platform_*` tools act with the human's authority because the human approves them (danger
  `platform`, human only). Configuration changes keep their `before` and are undoable; code changes go through a
  worktree, tests and a trial copy with a clean environment (no secrets), and only a supervised server may promote.
  Never run God-written code with the server's environment.
- Test SQL helpers reject unused parameters, as real Postgres does: keep it that way.
- Packaging (G15): the server runs in Docker as `node` with the data in one volume; sandboxes mount their folders from
  that volume (`dataVolume`, subpath, `NoCopy`). Never use host paths for sandbox mounts in the image.
- Release kinds (G36.19): every release carries a signed `release.json` (`packaging/update/release-info.mjs` from
  `packaging/release-kind.json`, signed like the manifests, attached first by `release.yml`'s `release-info` job).
  Before tagging, set `release-kind.json`: `version` = the tag, `kind` normal | mandatory | breaking, `minVersion`, and
  `note` it/en; keep the carried `requiredBelow`/`cleanInstallBelow`. Without a valid signature a kind counts for
  nothing; a breaking release is never applied in place (no differential, no installer over it). The rule is one pure
  function, `assessRelease` (protocol), mirrored in `ReleaseInfo.cs`; change both tables together.
- Evals: every task's verifier must reject the starting files and accept a reference solution (tested); add both
  when adding a task.
- Maintenance (2026-11-29): `docs/MAINTENANCE.md` lists every external pin (llama.cpp builds, models, cloud catalogs
  and API versions, runtimes, downloaded tools, CI) with where it lives and what an update involves. Check it before a
  release and monthly; a new external pin gets its row there in the same commit, with a sha256 if downloaded.
