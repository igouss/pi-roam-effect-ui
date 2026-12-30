# Architecture — `pi-roam-effect-ui` (v2)

`pi-roam-effect-ui` turns standalone [Pi Roam](https://github.com/earendil-works/pi) v1 plugins into full-stack **Effect 4.2 + `@alchemy.run/domain` + Effect UI** applications authored in pure **`.ts`** files — with **zero React application code**, **zero `.tsx` files**, **zero implicit state**, and **zero legacy ceremony**.

## 1. What Cargo Cult Was Removed (and Why)

Early drafts of this project imported artificial constraints from hypothetical "shared runtime" fears. Removing every one of them made the platform dramatically smaller, safer, and easier to author:

| Removed v1 Cargo Cult | Why It Was Wrong | v2 First-Principles Design |
| :--- | :--- | :--- |
| **"0 bytes of `effect` in consumer plugins"** & `defineEffectFeature((eui) => ...)` god-bag closures | Forced every consumer component, query, and command inside a giant closure, broke top-level ES imports, and created a brittle `eui.*` namespace bag. | **Direct top-level ES imports** (`effect/*`, `effect/ui/*`). Effect 4.2 keys `Context.Service`s by string / `Symbol.for`, so separate Chord plugin bundles share `igouss.effect-ui`'s `LiveHostTier` seamlessly. |
| **Curated module subsets** (`curated-schema.ts`, `curated.ts`) | Arbitrarily hid Effect and `effect/ui/kit` primitives behind manual allow-lists while duplicating upstream exports. | **Zero curation.** Import any subpath of `effect/*`, `effect/ui/kit/*`, or `igouss-effect-ui/domain`. Chord's esbuild tree-shakes unused code per plugin. |
| **Hand-duplicated `pi-schema` & `effect/Schema` DTOs** | Every change to a command, view, or error had to be edited in two schema languages and kept in sync manually. | **Single full-stack source of truth.** Model once in `@alchemy.run/domain` + `effect/Schema`; `toPiSchema` compiles directly into Chord's normalized JSON Schema vocabulary. |
| **`.tsx` facets, consumer `react` imports, `icon: BoltIcon`, and string-keyed `ReactSlot({ id })` + `slots` dictionaries** | Leaked JSX and React into every consumer plugin and forced fragile string IDs matching Effect UI placeholders to React props. | **100% pure `.ts` plugins** (`0` `.tsx` files across `src/`, `plugins/`, `examples/`, `test/`). `registerThingPage` accepts semantic icon names (`icon: "bolt"`), and dynamic `PortalRegistry` (`Elanor.*`, `PiUi.*`, `defineReactPortal`, `defineReactStreamPortal`) mounts host React widgets inline inside pure `.ts` views. |
| **Mode A (`held.data` props) vs. Mode B (`Query.StreamService`) component split** | Forced plugins to write two incompatible component shapes depending on whether data came from `thingPage` or a secondary hold. | **Unified 1-wave hydration (`PiChord.pinHydrated`).** `registerThingPage` pins `props.held` into `PiChord` before island mount, so every view reads `h.queries.*` in one network wave with **zero duplicate `host.hold(...)` WebSocket holds**. |
| **Client polling (`pollControlRequests`) in DevTools & plain-TS server/worker** | Added polling latency, wasted traffic, and left server/worker handlers outside Effect's typed error and cancellation model. | **Event-driven Chord remote `events.controlRequested`** (`self.events()`), full-stack Effect server (`serveDomainThing` + `runChordEffect`), and auto-derived worker tools (`domainThingTools`). |
| **Implicit mutable flags & module globals** | Boolean/nullable flag soup allowed impossible states (`saving && !dirty`, `paused && detached`), and module singletons leaked across reloads. | **Zero implicit state.** Mutually exclusive states are tagged sum types (`Schema.Union` of `Schema.TaggedStruct`s); mutable runtime state lives inside explicit `Ref` / `StateRef` owners scoped per `Host`, per `ThingId`, and per island `Scope`. |

## 2. Full-Stack `@alchemy.run/domain` -> Pi Roam Pipeline

A consumer plugin is five pure `.ts` files (see [`examples/smoke-consumer/`](../examples/smoke-consumer/)):

1. **`domain.ts` (`igouss-effect-ui/domain`)**: Defines `@alchemy.run/domain` Aggregates, tagged-union State, Commands, Events, typed Rejections, Invariants, Views, and `CurrentThingCall` (`RequestContext`).
   - `src/domain/index.ts` re-exports the 15 Chord-CJS-safe `@alchemy.run/domain/*` building-block subpaths (never the root barrel or `Model`, which pull `effect/ConfigProvider` / `import.meta?.env`).
2. **`contract.ts` (`defineDomainThing` + `toPiSchema`)**: Compiles the domain model into a Pi Roam `ThingKind` and Chord contract:
   - Each `View` becomes a Chord `state` member.
   - Each `Command` becomes a Chord `method` with a closed JSON Schema argument object (`additionalProperties: false`) and a wire outcome union `Accepted { version, reply } | Rejected { rejection }`.
   - Tick grants are derived automatically from declared `readTick` / `writeTick` / `commandTicks` / `viewTicks`.
3. **`server.ts` (`serveDomainThing` + `runChordEffect`)**: Serves the `DomainThing` on Pi Roam's `thingServer`:
   - Runs commands inside an Effect `ManagedRuntime`.
   - Coordinates writes via a host-served `local` object holding a per-Thing `Semaphore(1)` (zero module globals).
   - Persists `{ version, state, views }` in durable `thingValue` (`domain-store`).
   - Executes real `decide`, `invariants`, `evolve`, `reply`, and `View.evolve` via the shared pure `executeDomainCommand` engine.
   - Bridges Chord's `ctx.abortSignal` directly into `Fiber.interrupt` via `runChordEffect`.
4. **`worker.ts` (`domainThingTools`)**: Auto-derives strictly `kebab-case` Pi Roam agent tools from Views (`get-<view>`) and Commands (`<kebab-command>`), returning structured replies or typed domain rejections to Code Mode agents.
5. **`web.ts` (`domainThingWeb` + `registerThingPage`)**:
   - `domainThingWeb(MyThing)` derives Effect UI `Query.StreamService`s (backed by hydrated `PiChord`) and `Command.Service`s whose failure union is `DomainRejected | ChordCommandError` — driving exhaustive `Command.match` UI handling.
   - `registerThingPage(self, MyThing, { title, icon: "bolt", views, settings, status, make })` accepts pure `.ts` `Html.component(...)` views, pins `props.held` into `PiChord` for 1-wave hydration, and auto-wires `domainThingWeb(target).layer` when `config.layer` is omitted (or merges it with `config.layer`).

## 3. Slim Shared Host Tier (`igouss.effect-ui`, `EffectUiPlatform` v2)

`igouss.effect-ui` owns **only** the genuinely page-wide singletons shared across plugins:

- **`PiChord`** (`src/chord.ts`, `src/chord/`): `WeakMap<Contract, Map<paramsKey, HoldEntry>>` reference multiplexer with 30-second linger (`HELD_LINGER_MS`), dynamic `followMembers` probing, `keep` semantics for in-flight RPCs, reload generation draining (`markReload`), and `pinHydrated` 1-wave hydration.
- **`AtomRegistry`, `PiI18n`, `PiSlots`, `DebugSinkHub`**: shared reactive language follower, page-slot registry, and optional DevTools fanout hub.
- **Static Elanor-tokenized stylesheets**: `src/kit/theme.css` and `src/kit/theme-overlays.css`, consuming Pi Roam's 491 `--semantic-*` design tokens (light/dark + manual `[data-color-scheme]` override, zero runtime `<style>` injection).
- **`mountIsland` (`src/platform.ts`)**: mounts each `<EffectIsland />` inside a synchronously created child `Scope` (`Effect.runSync(Scope.make())`) with isolated `AtomRegistry`, `Query.Cache`, `PortalRegistry`, `PiViewport`, `PiPaneVisibility`, `PiLinks`, and optional `PiRoute`. Unmounting runs `Scope.close(scope, Exit.void)` atomically — eliminating React 19 `StrictMode` double-mount races and `RemountAtApplies` leaks.

On plugin reload or apply, `pageHold` (`EffectUiHostLifecycle`) calls `platform.disposeHostTier(host)`, draining lingering holds, clearing debug sinks, and disposing the host tier cleanly.

## 4. Inline Host Interop Without JSX (`PortalRegistry`, `Elanor.*`, `PiUi.*`, `Ui.*`)

- **`PortalRegistry` (`src/portal.ts`)**: replaces string-keyed `slots` dictionaries with monotonic `portal-N` IDs and owner-token-guarded `mount` / `update` / `release` calls.
- **`<EffectIsland />` (`plugins/effect-ui/contract.web.ts`)**: subscribes via `useSyncExternalStore` and portals each active React mount into its Effect UI DOM node via `createPortal`, preserving every Pi Roam / Elanor / Base UI React ancestor context.
- **`Elanor` (`src/web/elanor.ts`)**: inline pure-`.ts` wrappers over real host `@earendil-works/elanor-react` widgets (`Notice`, `EmptyState`, `FileCard`, `Chip`, and generic `Component`) at 0 KB bundle cost.
- **`PiUi` (`src/web/pi-ui.ts`)**: inline pure-`.ts` wrappers for `Icon` (semantic `PiIconName` registry), `WorkingMark` (with pure-CSS 6-dot braille fallback), `Settings`, `Transcript`, `SessionComposer`, `PathChip`, and `ThingItem`.
- **`Ui` (`src/kit/primitives.ts`)**: Elanor-tokenized Effect UI helpers split cleanly into `controls.ts`, `layout-feedback.ts`, and `overlays.ts`.

## 5. Event-Driven CSP-Safe DevTools & WebMCP (`igouss.effect-ui-devtools`)

- Toggleable live (`default: "off"`, `icon: "monitoring"`, `requires: ["igouss.effect-ui"]`).
- Attaches to `igouss.effect-ui`'s `EffectUiDebugSinks` registry (`MessageLog` + `BrowserHost.Controllables` fanout) with zero runtime overhead when disabled.
- Never mounts the CSP-blocked `panel: true` `srcdoc` iframe or opens loopback port `127.0.0.1:4774`.
- Streams `MessageLog.WireEntry` frames over Pi Roam's authenticated `/chord` WebSocket (preserving `Schema.Redacted` placeholders verbatim) into a server-side `@effect/ui-devtools/Inspector` hosted in a `local` object (`inspector-backend.ts`, `inspector-queries.ts`, `inspector-types.ts`).
- Pushes control requests immediately over Chord remote **`events.controlRequested`** (`self.events()`) — zero polling.
- Supports first-class WebMCP via `DevTools.layer({ panel: false, webMcp })`, automatically unregistering tools via `Effect.abortSignal` on plugin disable or reload.
- Gates `dispatch` off by default in Inspector settings.
- Exposes 13 strictly `kebab-case` Code Mode agent tools (`list-sessions`, `list-instances`, `list-entries`, `count-entries`, `get-entry`, `get-chain`, `get-state`, `diff-state`, `find-instances`, `get-picked`, `show-entry`, `resume`, `dispatch`) and a pure-`.ts` Inspector UI wrapped in `MessageLog.noop`.

## 6. Zero-Mock Testing & Hermetic Nix Packaging

- **`igouss-effect-ui/testing`**:
  - `makeDomainTestHarness(MyThing, options)` executes real `@alchemy.run/domain` `decide`, `invariants`, `evolve`, and `View.evolve` with live event recording.
  - `makeDomainWebTestLayer(MyThing, options)` wires `domainThingWeb(MyThing).layer` over `makeDomainTestHarness` for end-to-end `Query` stream and `Command` rejection tests.
  - `HtmlScene` / `HtmlLocator` test pure-`.ts` Effect UI views headlessly without Chromium — including acknowledging inline `Elanor.*` and `PiUi.*` portal mounts via `expectMount(...)`.
- **`test/bundler.test.ts`**: asserts **0 `.tsx` files**, no host packages in runtime dependencies, pure-CommonMark plugin READMEs, and runs Chord's real `discoverPlugins` + `buildFacet` across `igouss.effect-ui`, `igouss.effect-ui-devtools`, and `igouss.smoke-consumer`.
- **`flake.nix`**: zero-input Nix flake exporting `overlays.default` (`pkgs.pi-roam-effect-ui`). Unpacks `effect` and `@effect/ui-devtools` directly from `package-lock.json` SRI hashes with `allowedReferences = [ ]` (zero native addons, zero `z3-solver` at runtime, zero `/nix/store` references), matching `igouss/pi-roam-kit`'s exact Nix convention.

## Related Documentation

- [Pi Roam & Chord Integration Notes](pi-roam-integration-notes.md)
- [Domain Model (`@alchemy.run/domain`)](domain-model.md)
- [igouss.effect-ui README](../plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](../plugins/effect-ui-devtools/README.md)
