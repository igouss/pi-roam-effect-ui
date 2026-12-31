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
| **Split-brain `AtomRegistry` & erased `domainThingWeb` types** | Prevented `UiAtom.share` readers from observing page + island atoms together and forced `as { ... }` casts on queries and commands. | **Single `tier.atomRegistry` provided in `HostTierServices`** plus end-to-end static types (including `Query.patch` optimistic updates and typed `DomainRejected` unions). |
| **Client polling & stubbed DevTools sink** | Added polling latency and left browser wire streaming / time-travel control unwired. | **Event-driven Chord remote `events.controlRequested`** plus real `createBrowserDevToolsSink` streaming `MessageLog.WireEntry` frames and driving `Controllable.pause` / `resume` / `dispatch`. |

## 2. Full-Stack `@alchemy.run/domain` -> Pi Roam Pipeline

A consumer plugin is five pure `.ts` files (see [`examples/smoke-consumer/`](../examples/smoke-consumer/)):

1. **`domain.ts` (`igouss-effect-ui/domain`)**: Defines `@alchemy.run/domain` Aggregates, tagged-union State, Commands, Events, typed Rejections, Invariants, Transitions, Views, and `CurrentThingCall` (`RequestContext`).
   - `src/domain/index.ts` re-exports the 15 Chord-CJS-safe `@alchemy.run/domain/*` building-block subpaths (never the root barrel or `Model`, which pull `effect/ConfigProvider` / `import.meta?.env`).
2. **`contract.ts` (`defineDomainThing` + `toPiSchema`)**: Compiles the domain model into a Pi Roam `ThingKind` and Chord contract:
   - Each `View` becomes a Chord `state` member.
   - Each `Command` becomes a Chord `method` with a closed JSON Schema argument object (`additionalProperties: false`) and a wire outcome union `Accepted { version, reply } | Rejected { rejection }`.
   - Tick grants are derived automatically from declared `readTick` / `writeTick` / `commandTicks` / `viewTicks`.
   - Captures literal `idField` and `declaredEventTags` for compile-time arg inference and runtime event enforcement.
3. **`server.ts` (`serveDomainThing` + `runChordEffect`)**: Serves the `DomainThing` on Pi Roam's `thingServer`:
   - Persists `{ version, state, views }` in durable `thingValue` (`domain-store`).
   - **Fast path (pure/sync `decide` + `transitions`):** Executes `tryExecuteDomainCommandSync` directly inside `valueHandle.update((rawCurrent) => ..., ctx)` against Chord's authoritative `tx.draft` value on `Documents.line` — zero semaphores, zero extra local objects.
   - **Async path (effectful `decide` / `transitions`):** Executes `executeDomainCommand` outside `self.tx` with deterministic `Clock` bound to `nowUtc`, enforces declared event tags + `invariants` + `transitions`, folds views via `ViewClass.evolve` (3-arg `HandlerContext`), and commits via bounded OCC retry (`version` CAS).
   - Hosts `ManagedRuntime` inside a single `contribute(...)` object **only** when `options.layer` is provided, disposing cleanly on unload/reload.
   - Bridges Chord's `ctx.abortSignal` directly into `Fiber.interrupt` via `runChordEffect`.
4. **`worker.ts` (`domainThingTools`)**: Auto-derives strictly `kebab-case` Pi Roam agent tools from Views (`get-<view>`) and Commands (`<kebab-command>`), returning structured replies or typed domain rejections to Code Mode agents.
5. **`web.ts` (`domainThingWeb` + `registerThingPage`)**:
   - `domainThingWeb(MyThing, { mode?, optimistic? })` derives fully typed Effect UI `Query.StreamService`s (backed by hydrated `PiChord`) and `Command.Service`s whose `error` union is `DomainRejected<Rej> | ChordCommandError` (with zero `any` casts and optional native `Query.patch` optimistic updates, defaulting `mode` to `"queue"` grouped by `(workspace, thing)`).
   - `registerThingPage(self, MyThing, { title, icon: "bolt", views, settings, status, make, face?, configuration?, hiddenLine? })` accepts pure `.ts` `Html.component(...)` views, pins `props.held` into `PiChord` for 1-wave hydration, and auto-wires `domainThingWeb(target).layer` when `config.layer` is omitted.

## 3. Slim Shared Host Tier (`igouss.effect-ui`, `EffectUiPlatform` v2)

`igouss.effect-ui` owns **only** the genuinely page-wide singletons shared across plugins:

- **`PiChord`** (`src/chord.ts`, `src/chord/`): `WeakMap<Contract, Map<paramsKey, HoldEntry>>` reference multiplexer covering all three Chord pillars: `watch` (`state` -> `Query.StreamService` with $O(k)$ identity deduplication), `call` (`methods` -> `Command.Service`), and `events` (`EventMember` -> `Subscription` via `defineChordSubscription`). Includes 30-second linger (`HELD_LINGER_MS`), dynamic `followMembers` probing, `keep` semantics for in-flight RPCs, hot-reload draining (`markReload` triggered on `Translations` registry updates), and partial-read-safe `pinHydrated` 1-wave hydration.
- **Unified `AtomRegistry` (`HostTierServices`)**: Provided directly in `tier.layer` so every `UiAtom.share` key (`PiI18n.languageShared`, `PiViewport.narrowShared`, `PiPaneVisibility.shownShared`, `PiRoute.shared`, `PiSlots.slot(...).shared`, and consumer atoms) works uniformly in `Html.component({ reads })`.
- **`PiI18n`, `PiSlots`, `DebugSinkHub`, & localized errors**: `src/errors.ts` preserves both human-readable fallback messages and `i18n: MessageData` envelopes (`renderChordError`).
- **Static Elanor-tokenized stylesheets**: `src/kit/theme.css` and `src/kit/theme-overlays.css`, consuming Pi Roam's 491 `--semantic-*` design tokens (light/dark + manual `[data-color-scheme]` override, zero runtime `<style>` injection).
- **`mountIsland` (`src/platform.ts`)**: Mounts each `<EffectIsland />` inside a synchronously created child `Scope` (`Effect.runSync(Scope.make())`) sharing `tier.atomRegistry` with isolated `Query.Cache`, `PortalRegistry`, `PiViewport`, `PiPaneVisibility`, `PiLinks`, and always-ready `PiRoute`.

## 4. Inline Host Interop Without JSX (`PortalRegistry`, `Elanor.*`, `PiUi.*`, `Ui.*`)

- **`PortalRegistry` (`src/portal.ts`)**: monotonic `portal-N` IDs and owner-token-guarded `mount` / `update` / `release` calls.
- **`<EffectIsland />` (`plugins/effect-ui/contract.web.ts`)**: subscribes via `useSyncExternalStore` and portals each active React mount into its Effect UI DOM node via `createPortal`, preserving every Pi Roam / Elanor / Base UI React ancestor context; keys hydration pins canonically with `paramsKey`.
- **`Elanor` (`src/web/elanor.ts`)**, **`PiUi` (`src/web/pi-ui.ts`)**, and **`Ui` (`src/kit/primitives.ts`)**: pure `.ts` inline wrappers over real host widgets and Elanor-tokenized Effect UI kit primitives.

## 5. Event-Driven CSP-Safe DevTools (`igouss.effect-ui-devtools`)

- Toggleable live (`default: "off"`, `icon: "monitoring"`, `requires: ["igouss.effect-ui"]`).
- Contributes `createBrowserDevToolsSink()` directly into `EffectUiDebugSinks` (no imperative attach race with `syncSinks`).
- Streams encoded `MessageLog.WireEntry` frames (via `MessageLog.makeEncoded`, preserving `Schema.Redacted` placeholders) over authenticated `/chord` when `recordingEnabled && streamingEnabled`.
- Tracks mounted `BrowserHost.Controllable` roots by real Effect UI `root.session` and executes `show-entry` (`Controllable.pause`), `resume` (`Controllable.resume`), and `dispatch` (`ControlledInstance.dispatch`) pushed immediately over Chord remote **`events.controlRequested`** — zero polling.
- All Inspector views (`InspectorScreen`, `InspectorSettings`, `InspectorStatus`) read live hydrated `EffectUiInspector` state via `defineThingQuery(EffectUiInspector, ...)`, wrapped in `MessageLog.noop`.
- Exposes 13 strictly `kebab-case` Code Mode agent tools and retires deleted Inspector Things cleanly in `deleted`.

## 6. Zero-Mock Testing & Hermetic Nix Packaging

- **`igouss-effect-ui/testing`**: `makeDomainTestHarness`, `makeDomainWebTestLayer` (preserving full static types and providing `AtomRegistry`), `makeTestPiLayer`, `makeTestPiChord` (including `events` + `emitEvent`), `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, and `TestQuery`.
- **`test/bundler.test.ts`**: asserts **0 `.tsx` files**, no host packages in runtime dependencies, pure-CommonMark plugin READMEs, and runs Chord's real `discoverPlugins` + `buildFacet` across `igouss.effect-ui`, `igouss.effect-ui-devtools`, and `igouss.smoke-consumer`.
- **`flake.nix`**: zero-input Nix flake exporting `overlays.default` (`pkgs.pi-roam-effect-ui`) with `allowedReferences = [ ]`.

## Related Documentation

- [Pi Roam & Chord Integration Notes](pi-roam-integration-notes.md)
- [Domain Model (`@alchemy.run/domain`)](domain-model.md)
- [igouss.effect-ui README](../plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](../plugins/effect-ui-devtools/README.md)
