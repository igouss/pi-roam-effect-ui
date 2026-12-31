# pi-roam-effect-ui

Full-stack **Effect 4.2 + `@alchemy.run/domain` + Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) platform for authoring standalone [Pi Roam](https://github.com/earendil-works/pi) v1 plugins in pure **`.ts`** — with **zero React application code**, **zero `.tsx` files**, **zero implicit state**, and **zero cargo-cult ceremony**.

## Design Philosophy: Zero Cargo Cult

Early specs layered artificial restrictions onto Pi Roam plugin authoring (`"0 bytes of effect in consumers"`, `defineEffectFeature((eui) => ...)` god-bag closures, curated allow-lists, `.tsx` facets, string-keyed `slots` dictionaries, Mode A/B component splits, and polling DevTools control). v2 deletes all of that:

- **Direct top-level imports**: Import `effect/*`, `effect/ui/*`, and `igouss-effect-ui/*` normally — no closure injection and no curated module bags.
- **One schema, full stack**: Model aggregates, commands, events, typed rejections, invariants, and views once with `@alchemy.run/domain` + `effect/Schema`; `toPiSchema` compiles directly to Chord JSON Schema across server, worker, and web.
- **Pure `.ts` end to end**: Zero `.tsx` files anywhere in the repository (`src/`, `plugins/`, `examples/`, `test/`). Semantic icon names (`icon: "bolt"`) and dynamic inline `PortalRegistry` wrappers replace JSX and string slot IDs.
- **Unified 1-wave hydration**: `registerThingPage` pins `props.held` into `PiChord` before mounting an island so every view reads `h.queries.*` in one wave with zero duplicate WebSocket holds.
- **Zero implicit state**: Tagged sum types replace boolean/nullable flag soup; explicit `Ref` / `StateRef` owners scoped per `Host`, per `ThingId`, and per island `Scope` replace module globals.

## Integration Highlights (Effect / Effect UI / Pi Roam)

- **Shared Host Tier (`igouss.effect-ui`, `EffectUiPlatform` v2, default: `on`, icon: `layers`)**: Owns only the genuinely page-wide singletons — `PiChord` (`watch`, `call`, `events` -> `defineChordSubscription`, partial-read-safe `pinHydrated` 1-wave hydration, $O(k)$ identity dedup, 30s linger, `followMembers` probing, and hot-reload draining), unified `AtomRegistry` (providing `UiAtom.Shared` keys for `PiI18n`, `PiViewport`, `PiPaneVisibility`, `PiRoute`, and `PiSlots`), `DebugSinkHub`, localized error rendering (`renderChordError`), static Elanor-tokenized stylesheets (`theme.css` + `theme-overlays.css`), and `mountIsland`.
- **Full-Stack Domain Compiler (`./domain`, `./server`, `./worker`, `./web`, `./testing`)**:
  - `defineDomainThing` compiles `@alchemy.run/domain` Aggregates + Views into a Pi Roam `ThingKind` with closed argument schemas, `Accepted | Rejected` wire outcome unions, literal `texts` / `events` generics, and typed `ThingCallMiddleware` / `DomainTextsMiddleware` / `PiServerMiddleware` for zero-cast `decide` and `transitions`.
  - `serveDomainThing` + `runChordEffect` execute pure/sync commands atomically inside `valueHandle.update` on Chord's native `Documents.line` (zero semaphores), run effectful/async `decide` and `transitions` on a single-fiber bounded OCC retry loop with deterministic `Clock`, support Effect-returning `onMaking` / `onMade` / `onDeleted` hooks and typed `rowFacts`, persist durable `thingValue` storage, and bridge `ctx.abortSignal` -> `Fiber.interrupt` via `runEffectWithAbortSignal`.
  - `domainThingTools` auto-derives strictly `kebab-case` agent tools from Views, Commands, and collaborative `texts`; `defineEffectTool` preserves Chord `Context` (`normalizeChordContext` + `CurrentChordCtx`), and `withWorkerThingEffect` / `PiWorkerTool.withThing` keep Thing resolution and execution inside one Chord call scope.
  - `domainThingWeb` memoizes canonical `Query.StreamService` tags and derives fully typed `Command.Service`s (with typed `DomainRejected` unions, `mode: "queue"`, and zero-duplication `optimistic: "predict"` powered by pure `decide` + `ViewClass.evolve`), collaborative `texts.<short>.{ Query, Write, Edit }` clients, and 3rd-pillar `subscriptions` for declared Chord `events`, auto-wired by `registerThingPage`.
  - Pure `.ts` registration helpers (`registerThingPage` with `inspect: false` isolation, typed `KeptFrom` + `status` parity, `registerWorkspaceView`, `registerWorkspacePage`, `registerAppView`, `registerPersonView`, `registerGroupView`, `registerPiSettings`, `registerRequestForm`, `registerCommand`, `registerModalRouteView`, `registerInterfaceHeading`, `registerToolCard`, `registerEntryRenderer`, `registerSessionHeaderPart`, `registerSessionSidePart`) enforce `EffectComponentAccepting<Props, Events>` at compile time; `PiChord.watch`/`events` enforce `ChordStateKeyOf<C>`/`ChordEventKeyOf<C>`.
  - `registerEffectThingHarness` & `registerDomainThingHarness` (`src/worker/harness.ts`) bridge Pi Roam's dynamic worker `thingHarness` with `CurrentHarnessCtx` (`chord`, `hold`), `abortSignal -> Fiber.interrupt`, and typed `HeldDomainThing.readView(...)` / `can(...)`.
  - Shared `LiveHostTier` binds `Reactivity.layer` and its page-wide `Query.Cache` (connected to Pi Roam's `/chord` `PageConnection` and `reportWarning`) directly onto every mounted island root via `Component.provide(...)`, so sibling islands share caches, optimistic patches, invalidations, and connectivity signals.
  - Server hooks & services add `DomainEvents.typed(...)` (included in `PiServerMiddleware`), Effect-returning `onCommittedEvents`, Effect-returning `implementChordJob.finish`, latest-wins coalescing `createRowFactsPublisher`, and zero parked `Effect.never` fibers (`PiI18nLive`, `PiThemeLive`, single-fiber `streamToFollowAttach`).
  - Complete `*Effect` service methods & idiomatic static `Context.Service` companion helpers across `PiI18n`, `PiTheme` (`SetThemeMode.to`), `PiConnection`, `PiViewport`, `PiPaneVisibility`, `PiLinks` (`OpenLink.to`/`ReplaceLink.to`), `PiRoute`, `PiSlots`, `PortalRegistry`, `DebugSinkHub`, `PiChord`, `DomainTexts`, `DomainEvents`, `CurrentChordJob`, `PiServer`, and `PiWorkerTool`.
  - Cohesive, deduplicated Effect UI `Subscription` bindings across every live signal (`onPiLanguageChange`, `onPiThemeChange`, `onPiConnectionChange`, `onPiNarrowViewportChange`, `onPiPaneVisibilityChange`, `onPiRouteChange`, `onPageSlotChange`, `onHostRegistryChange`, `defineRegistrySubscription`, `defineChordStateSubscription`, and tuple-`deps` `defineChordSubscription`).
  - Pre-compiled `WeakMap`-memoized schema codecs (`src/domain/codecs.ts` + `browser-sink.ts`), direct `Rejection` sync fast-path detection (`isDirectRejection`), Node-safe `Scheduler.MixedScheduler` (eliminating `HtmlScheduler` `MessagePort` hangs), and strict `--test-timeout=10000`.
  - Executable **Architecture & Evolution Fitness Suites** (`test/architecture-fitness.test.ts`, `test/evolution-fitness.test.ts`, `test/validation.test.ts`) plus **Real-Runtime Verification Suites** (`test/schema-conformance.test.ts`, `test/real-kind-server.test.ts`, `test/real-react-e2e.test.ts`) and **Biome 2.3.5 + GritQL custom AST rules** (`lint/*.grit` + per-facet `noRestrictedImports`) enforcing zero runtime cycles, strict facet isolation, zero `@alchemy.run/domain` / `/server` leaks into web/worker/plugins, zero React in consumer web facets, zero `.tsx`, zero module-scope mutable `let`, zero parked `Effect.never`, zero raw `BrowserHost.mount` / `MessageChannel` / `DevTools.layer`, `flake.nix` <-> `package-lock.json` integrity parity, official Pi Roam manifest checks, unique Effect service/atom IDs, zero leaked event-loop handles, full Chord `snapshot.js` / `pi-schema` conformance (`src/schema-normalize.ts`), i18n parity, `< 19,500`-byte file caps, `kebab-case` tool verbs, fast test timeout, and 100% live vs test-double service key parity.
  - Upfront boundary validation in `defineDomainThing` (`src/domain/validate.ts`), `validateHydratedHoldSource` (`PiChord.pinHydrated`), bidirectional `toPiSchema` / `fromPiSchema` guards, and strict DevTools `WireEntry` / JSON path / pagination checks.
  - Standard Pi Roam services include `FilePolicyQuery` + `lockedFieldsForThing`, `RequestInboxRevisionQuery`, `RequestInboxInfiniteQuery`, and `resolveWorkerThing` / `resolveWorkerThingEffect` / `withWorkerThingEffect`.
- **Inline Host Widget Portals (`Elanor.*`, `PiUi.*`, `Ui.*`)**: Mount real host `@earendil-works/elanor-react` widgets (`Notice` with `defaultOpen` when `detail` is set, `EmptyState` with `Title` `level: 3`, `FileCard`, `Chip`, `Component`) and Pi Roam tokens (`Icon`, `WorkingMark`, `Settings`, `Transcript`, `SessionComposer`, `PathChip`, `ThingItem`) inline inside pure `.ts` views via `createPortal` — preserving React ancestor contexts with zero consumer `react` imports.
- **Event-Driven CSP-Safe DevTools & WebMCP (`igouss.effect-ui-devtools`, default: `off`, icon: `monitoring`)**: Toggleable live without restart. Resolves Pi's root workspace id via `useWorkspace(PI_WORKSPACE, ["info"])`, isolates its own views via `inspect: false` (`MessageLog.noop` + `NOOP_CONTROLLABLES` at the `BrowserHost.mountEffect` boundary), buffers and replays pre-connection `WireEntry` frames across the full Effect 4.2 `Wire` tag set (preserving `Schema.Redacted` placeholders), pushes control requests via Chord remote **`events.controlRequested`** (zero polling) with `Deferred`-backed timeouts, initializes safely before async `thingValue` loads, registers CSP-safe `Scope`-managed WebMCP tools (`effect_ui_*` on `document.modelContext`, gating `effect_ui_dispatch` on `dispatchAllowed`), and exposes 13 single-scope `kebab-case` Code Mode agent tools plus a pure-`.ts` Inspector UI.
- **Reference Consumer (`examples/smoke-consumer`)**: Complete 5-file pure-`.ts` plugin (`domain.ts`, `contract.ts`, `server.ts`, `worker.ts`, `web.ts`) exercising the entire stack.
- **Hermetic Zero-Reference Nix Overlay (`flake.nix`)**: Zero-input flake exporting `overlays.default` (`pkgs.pi-roam-effect-ui`), unpacking `effect` and `@effect/ui-devtools` directly from `package-lock.json` SRI hashes with `allowedReferences = [ ]` (deployed via `infra3-nix`).

## Package Exports

- `igouss-effect-ui/domain` — Chord-CJS-safe `@alchemy.run/domain/*` building blocks, `CurrentThingCall`, `defineDomainThing`, `foldDomainEvents`, `executeDomainCommand`, `toPiSchema`
- `igouss-effect-ui/server` — `serveDomainThing`, `runChordEffect`
- `igouss-effect-ui/worker` — `domainThingTools`, `domainThingToolVerbs`
- `igouss-effect-ui/web` — `domainThingWeb`, `registerThingPage`, `registerWorkspaceView`, `registerAppView`, `effectComponentView`, `defineChordSubscription`, `renderChordError`, `Elanor`, `PiUi`, `Ui`, `matchQueryResult`, `defineReactPortal`, `defineReactStreamPortal`, `mountReactComponent`
- `igouss-effect-ui/testing` — `makeDomainTestHarness`, `makeDomainWebTestLayer`, `makeTestPiLayer`, `makeTestPiChord`, `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, `TestQuery`
- `igouss-effect-ui/devtools/contract` — `EffectUiInspector` contract and schemas

## Local Validation

```sh
npm run validate
```

(`validate` runs `typecheck`, `lint` including GritQL AST plugins, and the full `< 10s` test + fitness + bundler suite.)

## Documentation

- [Architecture (v2 Zero-Cargo-Cult Design)](docs/architecture.md)
- [Pi Roam & Chord Integration Notes](docs/pi-roam-integration-notes.md)
- [Domain Model (`@alchemy.run/domain`)](docs/domain-model.md)
- [igouss.effect-ui README](plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](plugins/effect-ui-devtools/README.md)
