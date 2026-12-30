# pi-roam-effect-ui

Full-stack **Effect 4.2 + `@alchemy.run/domain` + Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) platform for authoring standalone [Pi Roam](https://github.com/earendil-works/pi) v1 plugins in pure **`.ts`** — with **zero React**, **zero `.tsx`**, **zero implicit state**, and **zero legacy ceremony**.

## Architecture (v2)

Single multi-plugin repository (`chord.plugins`: `plugins/effect-ui`, `plugins/effect-ui-devtools`) keeping `effect` and `@effect/ui-devtools` versions in strict lockstep:

- **Full-Stack `@alchemy.run/domain` + `effect/Schema` Single Source of Truth (`./domain`, `./server`, `./worker`, `./web`, `./testing`)**:
  - `toPiSchema` compiles `effect/Schema` directly into Chord-normalized JSON Schema (closed struct args, `patternProperties` records, `anyOf` unions).
  - `defineDomainThing` compiles `@alchemy.run/domain` Aggregates, Commands, typed Rejections (`Accepted | Rejected` wire union), Invariants, Events, and Views into a Pi Roam `ThingKind`.
  - `serveDomainThing` executes commands in an Effect `ManagedRuntime` with per-Thing `Semaphore(1)` serialization, durable `thingValue` storage, and `ctx.abortSignal` -> `Fiber.interrupt` propagation.
  - `domainThingTools` auto-derives strictly `kebab-case` agent tools from Views and Commands.
  - `domainThingWeb` derives Effect UI `Query.StreamService`s and `Command.Service`s with typed `DomainRejected` failures.
- **`igouss.effect-ui` (Slim Shared Host Tier, default: `on`, icon: `layers`)**:
  - Publishes `EffectUiPlatform` (`version: 2`) on a Chord Web Registry, owning only the genuinely page-wide singletons: `LiveHostTier` (`PiChord` with 1-wave `pinHydrated` hydration, `AtomRegistry`, `PiI18n`, `PiSlots`, `DebugSinkHub`, static Elanor-tokenized `theme.css`, and `mountIsland`).
  - Consumer plugins import `effect/*` and `effect/ui/*` directly at top level — no `defineEffectFeature((eui) => ...)` closure and no curated namespace bags.
  - Dynamic inline `PortalRegistry` (`Elanor.*`, `PiUi.*`, `defineReactPortal`, `defineReactStreamPortal`) mounts real host `@earendil-works/elanor-react` and Pi Roam widgets inside pure `.ts` Effect UI views with zero consumer `react` imports and zero string slot dictionaries.
- **`igouss.effect-ui-devtools` (Event-Driven DevTools Plugin, default: `off`, icon: `monitoring`)**:
  - Toggleable live in Pi Roam's Plugins tab without restart.
  - Single-source `toPiSchema` contract (`EffectUiInspector`) with push-based Chord `events.controlRequested` (zero polling).
  - Pure `.ts` Inspector UI registered via `registerThingPage`, CSP-safe `panel: false`, zero loopback ports, and 13 `kebab-case` agent tools.
- **`examples/smoke-consumer` (`igouss.smoke-consumer`)**:
  - Complete 5-file pure-`.ts` reference plugin (`domain.ts`, `contract.ts`, `server.ts`, `worker.ts`, `web.ts`) wired end-to-end with zero `.tsx` files.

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

- [igouss.effect-ui README](plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](plugins/effect-ui-devtools/README.md)
- [Domain Model (`@alchemy.run/domain`)](docs/domain-model.md)
- [Research Findings — Effect UI & Pi Roam Integration](docs/research-findings.md)
- [Requirements & Technical Specification](docs/requirements.md)
