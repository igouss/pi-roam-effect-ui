# Architecture — `pi-roam-effect-ui` (v2)

`pi-roam-effect-ui` turns standalone [Pi Roam](https://github.com/earendil-works/pi) v1 plugins into full-stack **Effect 4.2 + `@alchemy.run/domain` + Effect UI** applications authored in pure **`.ts`** files — with **zero React application code**, **zero `.tsx` files**, **zero implicit state**, and **zero legacy ceremony**.

## 1. What Cargo Cult Was Removed (and Why)

| Removed v1 Cargo Cult | Why It Was Wrong | v2 First-Principles Design |
| :--- | :--- | :--- |
| **"0 bytes of `effect` in consumer plugins"** & `defineEffectFeature((eui) => ...)` god-bag closures | Forced every consumer component, query, and command inside a giant closure, broke top-level ES imports, and created a brittle `eui.*` namespace bag. | **Direct top-level ES imports** (`effect/*`, `effect/ui/*`). Effect 4.2 keys `Context.Service`s by string / `Symbol.for`, so separate Chord plugin bundles share `igouss.effect-ui`'s `LiveHostTier` seamlessly. |
| **Curated module subsets** (`curated-schema.ts`, `curated.ts`) | Arbitrarily hid Effect and `effect/ui/kit` primitives behind manual allow-lists while duplicating upstream exports. | **Zero curation.** Import any subpath of `effect/*`, `effect/ui/kit/*`, or `igouss-effect-ui/domain`. Chord's esbuild tree-shakes unused code per plugin. |
| **Per-Thing `Semaphore(1)` + extra `DomainHost` local object** | Duplicated Chord's native `Documents.line` transaction queue inside `thingValue.update(...)` and risked reading stale per-attempt state. | **Native `Documents.line` + OCC.** Pure/sync commands execute atomically inside `valueHandle.update(...)`; effectful/async commands run outside `tx` and commit via bounded Optimistic Concurrency Control (`version` CAS). |
| **Hand-duplicated `pi-schema` & `effect/Schema` DTOs** | Every change to a command, view, or error had to be edited in two schema languages and kept in sync manually. | **Single full-stack source of truth.** Model once in `@alchemy.run/domain` + `effect/Schema`; `toPiSchema` compiles directly into Chord's normalized JSON Schema vocabulary. |
| **`.tsx` facets, consumer `react` imports, `icon: BoltIcon`, and string-keyed `ReactSlot({ id })` + `slots` dictionaries** | Leaked JSX and React into every consumer plugin and forced fragile string IDs matching Effect UI placeholders to React props. | **100% pure `.ts` plugins** (`0` `.tsx` files). `registerThingPage` accepts semantic icon names (`icon: "bolt"`), and dynamic `PortalRegistry` (`Elanor.*`, `PiUi.*`, `defineReactPortal`, `defineReactStreamPortal`) mounts host React widgets inline inside pure `.ts` views. |
| **Mode A (`held.data` props) vs. Mode B (`Query.StreamService`) component split** | Forced plugins to write two incompatible component shapes depending on whether data came from `thingPage` or a secondary hold. | **Unified 1-wave hydration (`PiChord.pinHydrated`).** `registerThingPage` and `registerWorkspaceView` pin `props.held` into `PiChord` before island mount, so every view reads `h.queries.*` in one network wave with **zero duplicate `host.hold(...)` WebSocket holds**. |
| **Split-brain `AtomRegistry`, `Query.Cache`, & erased `domainThingWeb` types** | Prevented `UiAtom.share` readers from observing page + island atoms together, isolated optimistic `Query.patch` per island, and forced `as { ... }` casts on queries and commands. | **Single `tier.atomRegistry` + shared `Query.Cache` in `HostTierServices`**, static top-level `UiAtom.Shared` keys, per-island `Subscription`s (`onPiRouteChange`, `onPiPaneVisibilityChange`), and end-to-end static types. |
| **Client polling & stubbed DevTools sink** | Added polling latency and left browser wire streaming / time-travel control unwired. | **Event-driven Chord remote `events.controlRequested`** plus host-scoped `createBrowserDevToolsSink` streaming `MessageLog.WireEntry` frames and an interactive time-travel/resume/clear `InspectorScreen`. |

## 2. Full-Stack `@alchemy.run/domain` -> Pi Roam Pipeline

A consumer plugin is five pure `.ts` files (see [`examples/smoke-consumer/`](../examples/smoke-consumer/)):

1. **`domain.ts` (`igouss-effect-ui/domain`)**: Defines `@alchemy.run/domain` Aggregates, tagged-union State, Commands, Events, typed Rejections, Invariants, Transitions, Views, `CurrentThingCall` (`RequestContext`), and zero-cast command middleware (`ThingCallMiddleware`, `DomainTextsMiddleware`).
   - `src/domain/index.ts` re-exports the 15 Chord-CJS-safe `@alchemy.run/domain/*` building-block subpaths (never the root barrel or `Model`, which pull `effect/ConfigProvider` / `import.meta?.env`) plus canonical lossless Pi Roam ID schemas (`PiWorkspaceIdSchema` .. `PiEpochMsSchema`).
2. **`contract.ts` (`defineDomainThing` + `toPiSchema`)**: Compiles the domain model into a Pi Roam `ThingKind` and Chord contract:
   - Each `View` becomes a Chord `state` member.
   - Each `Command` becomes a Chord `method` with a closed JSON Schema argument object (`additionalProperties: false`) and a wire outcome union `Accepted { version, reply } | Rejected { rejection }`.
   - `toPiSchema` + `src/schema-normalize.ts` strip `Undefined` from `Schema.optional(T)`, collapse Effect 4 `Schema.Number` unions, map `Schema.Never` to WeakMap-safe `{ allOf: [false] }`, normalize empty structs & `StructWithRest` records, strip unsupported Draft-2020-12 keywords, and round-trip `fromPiSchema(...)` losslessly.
   - Supports `storeVersion` / `migrateStore` for durable schema evolution and declared `events` for push channels.
   - Tick grants are derived automatically from declared `readTick` / `writeTick` / `commandTicks` / `viewTicks`.
   - Captures literal `idField` and `declaredEventTags` for compile-time arg inference and runtime event enforcement.
3. **`server.ts` (`serveDomainThing` + `runChordEffect`)**: Serves the `DomainThing` on Pi Roam's `thingServer`:
   - Persists `{ version, state, views }` in durable `thingValue` (`domain-store`) with `storeVersion` / `migrateStore`, strict decode refusal on corrupt writes, and `reportError` diagnostics for corrupt reads and invariant violations.
   - **Fast path (pure/sync `decide` + `transitions`):** Executes `tryExecuteDomainCommandSync` directly inside `valueHandle.update((rawCurrent) => ..., ctx)` against Chord's authoritative `tx.draft` value on `Documents.line` — zero semaphores, zero extra local objects.
   - **Async path (effectful `decide` / `transitions`):** Executes `executeDomainCommand` outside `self.tx` with deterministic `Clock` bound to `nowUtc`, enforces declared event tags + `invariants` + `transitions`, folds views via `ViewClass.evolve` (3-arg `HandlerContext`), and commits on a single-fiber bounded OCC retry loop (`version` CAS) via `runEffectWithAbortSignal`.
   - Supports Effect-returning `onMaking` / `onMade` / `onDeleted` / `onCommittedEvents` hooks (with `PiServer`, `CurrentChordCtx`, and typed `DomainEvents` auto-provided), latest-wins coalescing `rowFacts` (`DomainRowFactsHook<DT>`), Effect-returning `implementChordJob.finish`, and automatic emission of committed domain events to declared Chord `events` channels (`emit` / `emitEffect`).
   - Hosts `ManagedRuntime` inside a single `contribute(...)` object **only** when `options.layer` is provided (`src/server/events.ts`), using explicit tagged `StateRef<RuntimeSlotState<R>>` and disposing cleanly on unload/reload.
   - Bridges Chord's `ctx.abortSignal` directly into `Fiber.interrupt` via `runChordEffect`.
4. **`worker.ts` (`domainThingTools` + `withWorkerThingEffect`)**: Auto-derives strictly `kebab-case` tools from Views and Commands with `$defs` intact. `defineEffectTool` preserves Chord `Context` (`normalizeChordContext` + `CurrentChordCtx`); `withWorkerThingEffect` / `PiWorkerTool.withThing` keep Thing resolution and RPC execution inside one Chord call scope (preventing released-ref errors).
5. **`web.ts` (`domainThingWeb` + registration helpers)**:
   - `domainThingWeb(MyThing, { mode?, optimistic: "predict" | ..., predictState? })` memoizes canonical `Query.StreamService` tags per `DomainThing`, derives typed `Command.Service`s (with `DomainRejected<Rej> | ChordCommandError`, `mode: "queue"`, and `optimistic: "predict"` via `src/domain/predict.ts`), `texts.<short>.{ Query, Write, Edit }` clients (`src/web/domain-texts-client.ts`), and 3rd-pillar `subscriptions` for declared Chord `events`.
   - Pure `.ts` registration helpers (`registerThingPage` with `inspect: false` support, `registerWorkspaceView` / `Page`, `registerAppView`, `registerPersonView`, `registerGroupView`, `registerPiSettings`, `registerRequestForm<I, A>`, `registerCommand`, `registerModalRouteView`, `registerInterfaceHeading`, `registerToolCard`, `registerEntryRenderer`, `registerSessionHeaderPart`, `registerSessionSidePart`) enforce `EffectComponentAccepting<Props, Events>`, pin `props.held` for 1-wave hydration, and use semantic icon names.
   - Worker `thingHarness` bridges (`src/worker/harness.ts`) expose `CurrentHarnessCtx` (`chord`, `hold`), `abortSignal -> Fiber.interrupt`, `resolveWorkerThing`, and typed `HeldDomainThing.readView(...)` / `can(...)`.

## 3. Slim Shared Host Tier (`igouss.effect-ui`, `EffectUiPlatform` v2)

`igouss.effect-ui` owns **only** the genuinely page-wide singletons shared across plugins:

- **`PiChord`** (`src/chord.ts`, `src/chord/`): `WeakMap<Contract, Map<paramsKey, HoldEntry>>` reference multiplexer covering `watch`, `call`, and `events` (`defineChordSubscription`), with 30s linger, 1-wave `followMembers` probing, hot-reload draining, and multi-pin `ReadTracker`-safe `pinHydrated` deduplication.
- **Unified `AtomRegistry`, shared `Query.Cache`, & `Scope`-owned services (`HostTierServices`)**: Provided via `Layer.effect` with Chord-owned `EffectUiPlatform` contributor disposal (React 19 `<StrictMode>` safe), full `*Effect` methods, static `Context.Service` companions, typed command helpers, canonical `Pi*Schema` codecs, and deduplicated `Subscription`s (`onPiLanguageChange` .. `defineChordSubscription`).
- **`PiI18n`, `PiSlots`, `DebugSinkHub`, & localized errors**: `src/errors.ts` preserves human messages and `i18n: MessageData` envelopes (`renderChordError`).
- **Static Elanor-tokenized stylesheets**: `src/kit/theme.css` and `src/kit/theme-overlays.css`, consuming Pi Roam's `--semantic-*` design tokens with zero runtime `<style>` injection.
- **`mountIsland` (`src/platform.ts`)**: Mounts each `<EffectIsland />` in a child `Scope` sharing `tier.atomRegistry` and `Query.Cache`, supporting `inspect: false` (`MessageLog.noop` + `NOOP_CONTROLLABLES` on `BrowserHost.mountEffect`'s outer context).

## 4. Inline Host Interop Without JSX (`PortalRegistry`, `Elanor.*`, `PiUi.*`, `Ui.*`)

- **`PortalRegistry` (`src/portal.ts`)**: monotonic `portal-N` IDs and owner-token-guarded `mount` / `update` / `release` calls.
- **`<EffectIsland />` (`plugins/effect-ui/contract.web.ts`)**: uses `useSafeNarrowViewport`, initial-mount seed dedup (`mountedSeedRef`), `useSyncExternalStore` + `createPortal` for React contexts, and forwards `inspect: false` when needed.
- **`Elanor` (`src/web/elanor.ts`)**, **`PiUi` (`src/web/pi-ui.ts`)**, and **`Ui` (`src/kit/primitives.ts`)**: pure `.ts` inline wrappers (`Elanor.Notice` defaults open when `detail` is set; `Elanor.EmptyState` sets `Title` `level: 3`).

## 5. Event-Driven CSP-Safe DevTools (`igouss.effect-ui-devtools`)

- Toggleable live (`default: "off"`, `icon: "monitoring"`, `requires: ["igouss.effect-ui"]`); initializes safely before async `thingValue` loads (`server.ts`).
- Resolves Pi's root workspace id via `useWorkspace(PI_WORKSPACE, ["info"])` before holding `EffectUiInspector` (`SINK_READ = ["config"]`).
- Contributes `createBrowserDevToolsSink()` from a host-scoped Chord `contribute(...)` object (never React `StrictMode`), buffers and replays pre-connection `WireEntry` frames across the full Effect 4.2 `Wire` tag set (preserving `Schema.Redacted` placeholders), and isolates Inspector views via `inspect: false` (zero self-recording feedback loops).
- Pushes `show-entry`, `resume`, and `dispatch` over Chord remote **`events.controlRequested`** (`Deferred`-backed timeouts, zero polling), registers CSP-safe WebMCP tools (`effect_ui_*`), and exposes 13 single-scope `kebab-case` agent tools.

## 6. Zero-Mock Testing & Hermetic Nix Packaging

- **`igouss-effect-ui/testing`**: `makeDomainTestHarness`, `makeDomainWebTestLayer`, `makeTestPiLayer`, `makeTestPiChord`, `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, and `TestQuery`.
- **`test/schema-conformance.test.ts`**: verifies `toPiSchema` / `src/schema-normalize.ts` against Chord's `snapshot.js` and `pi-schema`'s `checkValue` (empty structs, finite numbers, `Schema.Never`, tuples, records, `StructWithRest`, recursion, round-trips).
- **`test/real-kind-server.test.ts`**: real SQLite `kindServer` + `workerHost` + `withChordHost` suite covering permissions, live revocation, OCC retries, collab texts, `rowFacts`, push events, live `n.reload()`, worker `inEffectAt`, `registerDomainThingHarness`, and DevTools tools.
- **`test/real-react-e2e.test.ts`**: 3-tier React 19 `<StrictMode>` + SQLite + worker + page suite covering `SmokeDoc`, rejections, live updates, DevTools streaming (zero self-recording / `PropsChanged`), time-travel `show-entry`/`resume`, remote `dispatch`, and web facet `reload`.
- **Fitness & Bundler (`architecture-fitness`, `evolution-fitness`, `validation`, `bundler`)**: enforce zero cycles, facet isolation, `lint/*.grit` AST rules, `< 19,500`-byte file caps, `0` `.tsx`, manifest checks, `flake.nix` <-> `package-lock.json` parity, zero leaked handles, and Chord `buildFacet`.
- **`flake.nix`**: zero-input Nix flake exporting `overlays.default` (`pkgs.pi-roam-effect-ui`) with `allowedReferences = [ ]` (stripping dev-only `lint/`).

## Related Documentation

- [Pi Roam & Chord Integration Notes](pi-roam-integration-notes.md)
- [Domain Model (`@alchemy.run/domain`)](domain-model.md)
- [igouss.effect-ui README](../plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](../plugins/effect-ui-devtools/README.md)
