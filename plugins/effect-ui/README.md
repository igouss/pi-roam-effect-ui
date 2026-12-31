# Effect UI

Shared host-tier runtime plugin for authoring standalone Pi Roam v1 plugins end-to-end with **Effect 4.2**, **`@alchemy.run/domain`**, and **Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) in pure `.ts` files with zero React imports and zero `.tsx`.

## Zero Cargo Cult

Consumer plugins import `effect/*` and `effect/ui/*` directly at module top level. There is no `defineEffectFeature` closure, no curated module allow-list, no duplicated `pi-schema` DTOs, no string-keyed `slots` dictionary, and no Mode A vs Mode B component split.

## What igouss.effect-ui Owns

`igouss.effect-ui` publishes `EffectUiPlatform` (`version: 2`) on a Chord Web Registry and owns only the genuinely page-wide singletons:

- Shared `PiChord` reference multiplexer covering `watch`, `call`, and `events` (`defineChordSubscription`), with partial-read-safe 1-wave `pinHydrated` hydration, identity deduplication, 30-second linger (`defineRemoteContract` / `markNeverLingers` for `linger: false`), refusal burst deduplication, `followMembers` probing, `keep` RPC protection, and hot-reload draining
- Live Chord registry and host signals: `watchHostRegistry` / `defineRegistryQuery`, `PiConnection` (`PageConnection` -> Effect UI `Query.Connectivity` + `PiConnectionShared`), and `PiTheme` (`followActiveTheme` + `PiThemeShared` + `SetThemeMode` command)
- `Scope`-owned `Layer.effect` web services with zero `.dispose()` on consumer-facing service interfaces, full `*Effect` methods, and static `Context.Service` companion helpers (`PiI18nLive`, `PiSlotsLive` with `SetPageSlot`/`RemovePageSlot`, `PiViewportLive`, `PiPaneVisibilityLive`, `PiConnectionLive`, `PiThemeLive`, `PiRouteLive`, `DebugSinkHubLive`, `PortalRegistryLive`, and `PiChordLive`)
- Deduplicated Effect UI `Subscription` bindings across every live signal (`onPiLanguageChange`, `onPiThemeChange`, `onPiConnectionChange`, `onPiNarrowViewportChange`, `onPiPaneVisibilityChange`, `onPiRouteChange`, `onPageSlotChange`, `onHostRegistryChange`, `defineRegistrySubscription`, `defineChordStateSubscription`, and tuple-`deps` `defineChordSubscription`)
- Pre-compiled `WeakMap` schema codecs (`src/domain/codecs.ts`) and direct `Rejection` sync fast-path detection (`isDirectRejection`)
- Node-safe `Scheduler.MixedScheduler` fallback in `createHostTier` and `igouss-effect-ui/testing` (preventing `HtmlScheduler` `MessagePort` hangs in Node tests)
- Explicit `HostTierServices` and `IslandServices` unions across `LiveHostTier`, `mountIsland`, and `makeTestPiLayer` (so `extraLayer` may depend on per-island `PiRoute` and `PiLinks` without type erasure)
- Unified `AtomRegistry` provided in `HostTierServices` so `UiAtom.share` works uniformly across `PiI18n`, `PiSlots`, `PiViewport`, `PiPaneVisibility`, `PiRoute`, `PiConnection`, `PiTheme`, and consumer atoms
- Ambient Effect services for domain, server, and worker facets: single `CurrentThingCall` `RequestContext` leaf module, `PiServer` (`getOneThingEffect`, `raiseServerRequestEffect`), `ChordSelf`, `CurrentChordCtx` (`runChordTx`, `makeChordJob`, `runChordEffect`), `DomainEvents.typed`, and `PiWorkerTool` (`defineEffectTool`, `raiseAgentRequestEffect`, `resolveWorkerThing` / `resolveWorkerThingEffect`)
- Followed and paged list bridges (`defineChordPagedList` for 0-arg `more(ctx)`, `defineChordInfiniteQuery` for `Query.InfiniteService`), standard Pi Roam list queries, `FilePolicyQuery` + `lockedFieldsForThing`, `RequestInboxRevisionQuery`, `RequestInboxInfiniteQuery`, and `SetMyMarkCommand`
- Collaborative shared text (`texts` in `defineDomainThing` / `serveDomainThing` / `DomainTexts` / auto-derived `read-*`, `write-*`, `edit-*` worker tools), `implements` / `summary` / `accepts` / `rowFacts` (`setRowFacts`) lifecycle hooks, durable jobs (`implementChordJob` / `CurrentChordJob` / `makeChordJob`), and `streamToFollowAttach` / `atomToFollowAttach` / `makeAtomFollowAttach` / `runChordTx`
- Static Elanor-tokenized stylesheets (`theme.css` and `theme-overlays.css`) using Pi Roam's `--semantic-*` design tokens (light/dark parity, zero runtime `<style>` injection)
- `mountIsland` engine managing per-island synchronous `Scope`, shared `Query.Cache`, synchronous initial hydration pinning, and dynamic inline `PortalRegistry`

## Authoring a Full-Stack Pure-.ts Plugin

A plugin consists of five pure `.ts` files (see `examples/smoke-consumer/`):

1. `domain.ts`: Model aggregates, tagged-union states, commands, events, rejections, invariants, and views using `igouss-effect-ui/domain` (Chord-CJS-safe `@alchemy.run/domain/*` subpaths).
2. `contract.ts`: Compile the domain model into a Pi Roam `ThingKind` and Chord contract with `defineDomainThing(...)`. Command arguments (closed objects) and `Accepted | Rejected` outcome unions are generated automatically via `toPiSchema(...)`.
3. `server.ts`: Serve the `DomainThing` on `thingServer` with `serveDomainThing(...)`, executing pure/sync commands atomically inside `valueHandle.update` on Chord's native `Documents.line`, running effectful/async `decide` and `transitions` with deterministic `Clock` and bounded OCC retry, persisting durable `thingValue` state, and bridging `ctx.abortSignal` via `runChordEffect`.
4. `worker.ts`: Auto-derive strictly `kebab-case` agent tools from Views (`get-<view>`) and Commands (`<kebab-command>`) with `domainThingTools(...)`.
5. `web.ts`: Derive fully typed Effect UI `Query.StreamService`s and `Command.Service`s (carrying typed `DomainRejected` unions and zero-duplication `optimistic: "predict"` powered by pure `decide` + `ViewClass.evolve`) with `domainThingWeb(MyThing, options)`, build pure `.ts` `Html.component(...)` views, and register them with `registerThingPage` (and `registerWorkspacePage`, `registerPersonView`, `registerGroupView`, `registerPiSettings`, `registerRequestForm`, `registerCommand`, `registerModalRouteView`), enforcing `EffectComponentAccepting<Props, Events>` at compile time.

When a `DomainThing` is passed to `registerThingPage`, `domainThingWeb(target).layer` is wired automatically when `config.layer` is omitted (or merged when `config.layer` is provided).

## Inline Host Widgets Without JSX

Use dynamic inline portals inside pure `.ts` Effect UI views with zero consumer `react` imports and zero string slot dictionaries:

- `Elanor`: `Elanor.Notice`, `Elanor.EmptyState`, `Elanor.FileCard`, `Elanor.Chip`, and `Elanor.Component` wrapping real host `@earendil-works/elanor-react` widgets via `createPortal` (0 KB bundle cost)
- `PiUi`: `PiUi.Icon`, `PiUi.WorkingMark` (with pure-CSS 6-dot braille fallback), `PiUi.Settings`, `PiUi.Transcript`, `PiUi.SessionComposer`, `PiUi.PathChip`, `PiUi.ThingItem`, `PiUi.CodeText`, and `PiUi.CollabTextEditor`
- Custom portals: `defineReactPortal`, `defineReactStreamPortal`, and `mountReactComponent`
- Elanor-tokenized Effect UI primitives: `Ui` (`UiCard`, `UiStack`, `UiRow`, `UiField`, `UiTextInput`, `UiTextArea`, `UiSelect`, `UiSearchField`, `UiButton`, `UiIconButton`, `UiBadge`, `UiNotice`, `UiLoadingStatus`, `UiErrorLine`, `UiNotAvailable`, `UiEmptyState`, `UiDialog`, `UiDrawer`, `UiConfirmSheet`, `UiConfirmPopover`, `UiPopover`, `UiMenu`, and row helpers)

## Unified 1-Wave Hydration and Reload Safety

`registerThingPage` passes Pi Roam's `props.held` snapshot into `<EffectIsland hydrate={...} />`, which calls `tier.chord.pinHydrated(contract, params, held)` before mounting the island. `h.queries.*` streams emit immediately from the page hold and follow live updates with zero duplicate `host.hold(...)` calls.

On plugin reload or apply, `pageHold` disposes the host tier, `PiChord` drains lingering holds without dropping in-flight `keep` RPCs, and debug sinks detach cleanly. Optional companion plugins such as `igouss.effect-ui-devtools` attach through the `EffectUiDebugSinks` Chord Web Registry.

## Testing

Use `igouss-effect-ui/testing` to test aggregates, commands, rejections, and views headlessly without React or a browser:

- `makeDomainTestHarness(MyThing, options)` runs real `@alchemy.run/domain` `decide`, `invariants`, `evolve`, and `View.evolve` with live event recording
- `makeDomainWebTestLayer(MyThing, options)` wires `domainThingWeb(MyThing).layer` over `makeDomainTestHarness` for end-to-end `Query` stream and `Command` rejection tests
- `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, and `TestQuery` drive pure `.ts` Effect UI components, including acknowledging inline `Elanor.*` and `PiUi.*` portal mounts with `expectMount(...)`
