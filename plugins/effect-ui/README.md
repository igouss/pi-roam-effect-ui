# igouss.effect-ui

Shared host-tier runtime plugin for authoring standalone Pi Roam v1 plugins end-to-end with **Effect 4.2**, **`@alchemy.run/domain`**, and **Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) in pure `.ts` files with zero React imports and zero `.tsx`.

## What igouss.effect-ui Owns

`igouss.effect-ui` publishes `EffectUiPlatform` (`version: 2`) on a Chord Web Registry and owns only the genuinely page-wide singletons:

- Shared `PiChord` reference multiplexer with 1-wave `pinHydrated` hydration (so nested `h.queries.*` open zero duplicate WebSocket holds)
- Shared `AtomRegistry`, `PiI18n`, `PiSlots`, and `DebugSinkHub`
- Static Elanor-tokenized stylesheet (`theme.css`)
- `mountIsland` engine managing per-island child `Scope`, `Query.Cache`, and dynamic inline `PortalRegistry`

Consumer plugins import `effect/*` and `effect/ui/*` directly at module top level. There is no `defineEffectFeature` closure and no module curation bag.

## Authoring a Full-Stack Pure-.ts Plugin

A plugin consists of five pure `.ts` files (see `examples/smoke-consumer/`):

1. `domain.ts`: Model aggregates, commands, events, rejections, invariants, and views using `igouss-effect-ui/domain` (which re-exports Chord-CJS-safe `@alchemy.run/domain/*` subpaths).
2. `contract.ts`: Compile the domain model into a Pi Roam `ThingKind` and Chord contract with `defineDomainThing(...)`. Command arguments and `Accepted | Rejected` outcome unions are generated automatically via `toPiSchema(...)`.
3. `server.ts`: Serve the `DomainThing` on `thingServer` with `serveDomainThing(...)`, providing an Effect `ManagedRuntime`, durable `thingValue` persistence, per-Thing `Semaphore(1)` serialization, and `ctx.abortSignal` interruption bridging.
4. `worker.ts`: Auto-derive strictly `kebab-case` agent tools from Views and Commands with `domainThingTools(...)`.
5. `web.ts`: Derive Effect UI `Query.StreamService`s and `Command.Service`s with `domainThingWeb(MyThing)`, build pure `.ts` `Html.component(...)` views, and register them with `registerThingPage(self, MyThing, { title, icon: "bolt", views, settings, status })`.

When a `DomainThing` is passed to `registerThingPage`, `domainThingWeb(target).layer` is wired automatically when `config.layer` is omitted (or merged when `config.layer` is provided).

## Inline Host Widgets Without JSX

Use dynamic inline portals inside pure `.ts` Effect UI views with zero consumer `react` imports and zero string slot dictionaries:

- `Elanor`: `Elanor.Notice`, `Elanor.EmptyState`, `Elanor.FileCard`, `Elanor.Chip`, and `Elanor.Component` wrapping real host `@earendil-works/elanor-react` widgets via `createPortal`
- `PiUi`: `PiUi.Icon`, `PiUi.WorkingMark`, `PiUi.Settings`, `PiUi.Transcript`, `PiUi.SessionComposer`, `PiUi.PathChip`, and `PiUi.ThingItem`
- Custom portals: `defineReactPortal`, `defineReactStreamPortal`, and `mountReactComponent`
- Elanor-tokenized Effect UI primitives: `Ui` (`UiCard`, `UiStack`, `UiRow`, `UiField`, `UiTextInput`, `UiTextArea`, `UiSelect`, `UiSearchField`, `UiButton`, `UiIconButton`, `UiBadge`, `UiNotice`, `UiLoadingStatus`, `UiErrorLine`, `UiNotAvailable`, `UiEmptyState`, `UiDialog`, `UiDrawer`, and row helpers)

## Unified 1-Wave Hydration

`registerThingPage` passes Pi Roam's `props.held` snapshot into `<EffectIsland hydrate={...} />`, which calls `tier.chord.pinHydrated(contract, params, held)` before mounting the island. `h.queries.*` streams emit immediately from the page hold and track live updates with zero duplicate `host.hold(...)` calls.

## Reload Safety and Companion DevTools

On plugin reload or apply, `pageHold` calls `tier.markReload()` and clears debug sinks. `PiChord` tracks holds with explicit immutable `Ref` state and a reload generation counter so pre-reload holds never linger past teardown. Optional companion plugins such as `igouss.effect-ui-devtools` attach sinks through the `EffectUiDebugSinks` Chord Web Registry.

## Testing

Use `igouss-effect-ui/testing` to test aggregates, commands, rejections, and views headlessly without React or a browser:

- `makeDomainTestHarness(MyThing, options)` runs real `@alchemy.run/domain` `decide`, `invariants`, `evolve`, and `View.evolve` with live event recording
- `makeDomainWebTestLayer(MyThing, options)` wires `domainThingWeb(MyThing).layer` over `makeDomainTestHarness` for end-to-end `Query` stream and `Command` rejection tests
- `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, and `TestQuery` drive pure `.ts` Effect UI components, including acknowledging inline `Elanor.*` and `PiUi.*` portal mounts with `expectMount(...)`
