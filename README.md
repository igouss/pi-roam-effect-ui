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

- **Shared Host Tier (`igouss.effect-ui`, `EffectUiPlatform` v2, default: `on`, icon: `layers`)**: Owns only the genuinely page-wide singletons — `PiChord` (with `pinHydrated` 1-wave hydration, 30s linger, `followMembers` probing, and reload draining), `AtomRegistry`, `PiI18n`, `PiSlots`, `DebugSinkHub`, static Elanor-tokenized stylesheets (`theme.css` + `theme-overlays.css`, 491 `--semantic-*` tokens), and `mountIsland` (synchronous child `Scope`, StrictMode- and hot-reload-safe).
- **Full-Stack Domain Compiler (`./domain`, `./server`, `./worker`, `./web`, `./testing`)**:
  - `defineDomainThing` compiles `@alchemy.run/domain` Aggregates + Views into a Pi Roam `ThingKind` with closed argument schemas and `Accepted | Rejected` wire outcome unions.
  - `serveDomainThing` + `runChordEffect` run commands in an Effect `ManagedRuntime` with per-Thing `Semaphore(1)` serialization, durable `thingValue` storage, and `ctx.abortSignal` -> `Fiber.interrupt` propagation.
  - `domainThingTools` auto-derives strictly `kebab-case` agent tools from Views and Commands.
  - `domainThingWeb` derives Effect UI `Query.StreamService`s and `Command.Service`s with typed `DomainRejected` failures, auto-wired by `registerThingPage`.
- **Inline Host Widget Portals (`Elanor.*`, `PiUi.*`, `Ui.*`)**: Mount real host `@earendil-works/elanor-react` widgets (`Notice`, `EmptyState`, `FileCard`, `Chip`, `Component`) and Pi Roam tokens (`Icon`, `WorkingMark`, `Settings`, `Transcript`, `SessionComposer`, `PathChip`, `ThingItem`) inline inside pure `.ts` views via `createPortal` — preserving React ancestor contexts with zero consumer `react` imports.
- **Event-Driven CSP-Safe DevTools & WebMCP (`igouss.effect-ui-devtools`, default: `off`, icon: `monitoring`)**: Toggleable live without restart. Streams `MessageLog.WireEntry` frames over authenticated `/chord`, pushes control requests via Chord remote **`events.controlRequested`** (zero polling), preserves `Schema.Redacted` placeholders, enables `panel: false` WebMCP (`effect_ui_*` auto-unregistered via `Effect.abortSignal`), and exposes 13 `kebab-case` Code Mode agent tools plus a pure-`.ts` Inspector UI.
- **Reference Consumer (`examples/smoke-consumer`)**: Complete 5-file pure-`.ts` plugin (`domain.ts`, `contract.ts`, `server.ts`, `worker.ts`, `web.ts`) exercising the entire stack.
- **Hermetic Zero-Reference Nix Overlay (`flake.nix`)**: Zero-input flake exporting `overlays.default` (`pkgs.pi-roam-effect-ui`), unpacking `effect` and `@effect/ui-devtools` directly from `package-lock.json` SRI hashes with `allowedReferences = [ ]` (deployed via `infra3-nix`).

## Package Exports

- `igouss-effect-ui/domain` — Chord-CJS-safe `@alchemy.run/domain/*` building blocks, `CurrentThingCall`, `defineDomainThing`, `foldDomainEvents`, `executeDomainCommand`, `toPiSchema`
- `igouss-effect-ui/server` — `serveDomainThing`, `runChordEffect`
- `igouss-effect-ui/worker` — `domainThingTools`, `domainThingToolVerbs`
- `igouss-effect-ui/web` — `domainThingWeb`, `registerThingPage`, `registerWorkspaceView`, `registerAppView`, `effectComponentView`, `Elanor`, `PiUi`, `Ui`, `matchQueryResult`, `defineReactPortal`, `defineReactStreamPortal`, `mountReactComponent`
- `igouss-effect-ui/testing` — `makeDomainTestHarness`, `makeDomainWebTestLayer`, `makeTestPiLayer`, `makeTestPiChord`, `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, `TestQuery`
- `igouss-effect-ui/devtools/contract` — `EffectUiInspector` contract and schemas

## Local Validation

```sh
npm run typecheck
npm run lint
npm test
```

## Documentation

- [Architecture (v2 Zero-Cargo-Cult Design)](docs/architecture.md)
- [Pi Roam & Chord Integration Notes](docs/pi-roam-integration-notes.md)
- [Domain Model (`@alchemy.run/domain`)](docs/domain-model.md)
- [igouss.effect-ui README](plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](plugins/effect-ui-devtools/README.md)
