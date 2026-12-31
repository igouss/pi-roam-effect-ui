# igouss.effect-ui

Shared host-tier runtime plugin for authoring standalone Pi Roam v1 plugins end-to-end with **Effect 4.2**, **`@alchemy.run/domain`**, and **Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) in pure `.ts` files with zero React imports and zero `.tsx`.

## Zero Cargo Cult

Consumer plugins import `effect/*` and `effect/ui/*` directly at module top level. There is no `defineEffectFeature` closure, no curated module allow-list, no duplicated `pi-schema` DTOs, no string-keyed `slots` dictionary, and no Mode A vs Mode B component split.

## What igouss.effect-ui Owns

`igouss.effect-ui` publishes `EffectUiPlatform` (`version: 2`) on a Chord Web Registry and owns only the genuinely page-wide singletons:

- Shared `PiChord` reference multiplexer covering `watch`, `call`, and `events` (`defineChordSubscription`), with partial-read-safe 1-wave `pinHydrated` hydration, identity deduplication, 30-second linger, `followMembers` probing, `keep` RPC protection, and hot-reload draining
- Unified `AtomRegistry` provided in `HostTierServices` so `UiAtom.share` works uniformly across `PiI18n`, `PiSlots`, `PiViewport`, `PiPaneVisibility`, `PiRoute`, and consumer atoms
- Static Elanor-tokenized stylesheets (`theme.css` and `theme-overlays.css`) using Pi Roam's `--semantic-*` design tokens (light/dark parity, zero runtime `<style>` injection)
- `mountIsland` engine managing per-island synchronous `Scope`, `Query.Cache`, and dynamic inline `PortalRegistry`

## Authoring a Full-Stack Pure-.ts Plugin

A plugin consists of five pure `.ts` files (see `examples/smoke-consumer/`):

1. `domain.ts`: Model aggregates, tagged-union states, commands, events, rejections, invariants, and views using `igouss-effect-ui/domain` (Chord-CJS-safe `@alchemy.run/domain/*` subpaths).
2. `contract.ts`: Compile the domain model into a Pi Roam `ThingKind` and Chord contract with `defineDomainThing(...)`. Command arguments (closed objects) and `Accepted | Rejected` outcome unions are generated automatically via `toPiSchema(...)`.
3. `server.ts`: Serve the `DomainThing` on `thingServer` with `serveDomainThing(...)`, executing pure/sync commands atomically inside `valueHandle.update` on Chord's native `Documents.line`, running effectful/async `decide` and `transitions` with deterministic `Clock` and bounded OCC retry, persisting durable `thingValue` state, and bridging `ctx.abortSignal` via `runChordEffect`.
4. `worker.ts`: Auto-derive strictly `kebab-case` agent tools from Views (`get-<view>`) and Commands (`<kebab-command>`) with `domainThingTools(...)`.
5. `web.ts`: Derive fully typed Effect UI `Query.StreamService`s and `Command.Service`s (carrying typed `DomainRejected` unions and optional `Query.patch` optimistic updates) with `domainThingWeb(MyThing, options)`, build pure `.ts` `Html.component(...)` views, and register them with `registerThingPage(self, MyThing, { title, icon: "bolt", views, settings, status })`.

When a `DomainThing` is passed to `registerThingPage`, `domainThingWeb(target).layer` is wired automatically when `config.layer` is omitted (or merged when `config.layer` is provided).

## Inline Host Widgets Without JSX

Use dynamic inline portals inside pure `.ts` Effect UI views with zero consumer `react` imports and zero string slot dictionaries:

- `Elanor`: `Elanor.Notice`, `Elanor.EmptyState`, `Elanor.FileCard`, `Elanor.Chip`, and `Elanor.Component` wrapping real host `@earendil-works/elanor-react` widgets via `createPortal` (0 KB bundle cost)
- `PiUi`: `PiUi.Icon`, `PiUi.WorkingMark` (with pure-CSS 6-dot braille fallback), `PiUi.Settings`, `PiUi.Transcript`, `PiUi.SessionComposer`, `PiUi.PathChip`, and `PiUi.ThingItem`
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
