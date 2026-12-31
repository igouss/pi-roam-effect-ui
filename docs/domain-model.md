# Domain Model (`@alchemy.run/domain`) — `pi-roam-effect-ui`

Both the `igouss.effect-ui` platform internals and consumer plugins built on it are modeled with [`@alchemy.run/domain`](https://alchemy.run/domain). The three platform aggregates live under [`domain/`](../domain/) and are specified as executable Given/When/Then stories in [`test/domain.test.ts`](../test/domain.test.ts).

All aggregates and views enforce **zero implicit state**: mutually exclusive phases, lease states, connection states, and playback modes are represented as explicit tagged sum types (`Schema.Union` of `Schema.TaggedStruct` variants) so invalid combinations are unrepresentable by construction.

## Bounded Context: `PiRoamEffectUiDomain`

Defined in [`domain/index.ts`](../domain/index.ts).

### 1. `ChordHoldEntry` ([`domain/hold-lifecycle.ts`](../domain/hold-lifecycle.ts))
Models a cached `(ContractGeneration, CanonicalParamsKey)` reference managed by `PiChord` (`src/chord.ts`).

- **Explicit State Sum Types:**
  - `HoldEntryState`: `Unheld` | `Held`
  - `HoldLease`: `Active { users, inFlightCalls }` | `Lingering` (a lingering entry can never have active users or in-flight calls)
  - `LingerPolicy`: `"Allowed" | "Immediate"`
  - `HoldConnection`: `Connecting` | `Live` | `Reconnecting` | `Failed { retainsSnapshot }` | `Unavailable` (an ended reference transitions directly to `Unheld`)
- **Invariants & Transitions:**
  - `PositiveActiveLease`: when `lease._tag === "Active"`, `users >= 0 && inFlightCalls >= 0 && users + inFlightCalls >= 1`
  - `NoLingerAcrossReload`: when `lease._tag === "Lingering"`, `lingerPolicy === "Allowed" && takenGeneration === currentGeneration`
  - `DisjointFollowSets`: no member appears in both `followedMembers` and `knownNonFollowable`
  - `KeepPreservesTakenGeneration` (transition): `BeginCallKeep` on an existing `Held` entry never mutates `takenGeneration`
  - `NonFollowableMonotonic` (transition): confirmed non-followable members are never removed
- **v2 1-Wave Hydration Extension (`pinHydrated`):** `PiChord.pinHydrated(Type, params, initial)` pins page-level `props.held` snapshots under a token-guarded `HydratedPinRecord` (`WeakMap<Contract, StateRef<ReadonlyMap<paramsKey, HydratedPinRecord>>>`), emitting immediately and routing method calls through the pinned capability map with zero duplicate `host.hold(...)` WebSocket holds.
- **Read view:** `HoldCacheSummaryView` projects `phase` (`Unheld | Active | Lingering`), `nonFollowableCount`, and `generation`.

### 2. `IslandMount` ([`domain/island-lifecycle.ts`](../domain/island-lifecycle.ts))
Models an `<EffectIsland />` mount lifecycle and its token-guarded `PortalRegistry` (`src/portal.ts`, `src/platform.ts`, `plugins/effect-ui/contract.web.ts`).

- **Explicit State Sum Types:**
  - `IslandLifecycle`: `Unmounted` | `Mounting { mountKey, controllableRegistered, propsRevision }` | `Mounted { mountKey, controllableRegistered, propsRevision, portals, playback }` | `Closed`
  - `IslandPlayback`: `Live` | `PausedTimeTravel { seq }`
  - `Unmounted` and `Closed` carry no `mountKey`, no `portals`, and no `playback` state by type construction.
- **Invariants & Transitions:**
  - `NeverOwnsDocumentHead`: `headOwned === false` (Pi Roam's `pi.chrome` remains sole owner of `document.title` and `<head>`)
  - `PausedRequiresControllable`: when `lifecycle._tag === "Mounted"` and `playback._tag === "PausedTimeTravel"`, `controllableRegistered === true`
  - `ClosedIsTerminal` (transition): once `lifecycle._tag === "Closed"`, no command can transition back to another phase
- **v2 Dynamic Inline Portals:** `PortalRegistry` replaces static string-keyed `slots` dictionaries with monotonic `portal-N` IDs and owner-token-guarded `mount`/`update`/`release` operations used by `Elanor.*` and `PiUi.*` inline wrappers inside pure `.ts` Effect UI views.

### 3. `DevToolsSession` ([`domain/devtools-session.ts`](../domain/devtools-session.ts))
Models a page's `DebugSinkHub` (`src/services/logging.ts`) and `igouss.effect-ui-devtools` inspection session (`plugins/effect-ui-devtools/*`).

- **Explicit State Sum Types:**
  - `SinkAttachment`: `Detached` | `Attached { webMcp, playback, boundRoots }`
  - `RecordingMode`: `"Enabled" | "Disabled"`
  - `DispatchPolicy`: `"Forbidden" | "Allowed"`
  - `WebMcpRegistration`: `"Unregistered" | "Registered"`
  - `SessionPlayback`: `Live` | `Paused { seq }`
  - WebMCP registration, pause state, and bound roots exist **only** inside `Attached`, making detached-pause and detached-WebMCP unrepresentable by construction.
- **Invariants & Transitions:**
  - `MonotonicSeq`: `lastIngestedSeq >= 0`
  - `BoundRootsAreMounted`: when `sink._tag === "Attached"`, `sink.boundRoots ⊆ mountedRoots`
  - `SeqNeverDecreases` (transition): `lastIngestedSeq` is monotonically non-decreasing across every step
- **v2 Event-Driven Control Push:** Remote control requests are emitted over Chord `events.controlRequested` (`self.events()`), replacing polling while keeping the same explicit session state invariants.
- **Read view:** `DevToolsOverviewView` projects `recording`, `dispatchPolicy`, `sink` (`Detached | Attached`), `lastIngestedSeq`, and `dispatchedCount`.

## Consumer Domain Modeling (`defineDomainThing`)

`src/domain/index.ts` re-exports the 15 Chord-CJS-safe `@alchemy.run/domain/*` building block subpaths (avoiding the root barrel and `Model` subpath which pull `effect/ConfigProvider`). Canonical domain type definitions and zero-dep extractors live in `src/domain/types.ts`, `WeakMap`-memoized schema codecs live in `src/domain/codecs.ts`, and pure zero-`@alchemy.run/domain`-runtime folding and optimistic prediction (`evolveDomainViewWithEvents`, `foldDomainEvents`, `isDirectRejection`, `tryExecuteDomainCommandSync`, `predictDomainCommand`, `predictDomainViewState`, powering `domainThingWeb(MyThing, { optimistic: "predict" })`) live in `src/domain/predict.ts`. `defineDomainThing` (`src/domain/thing.ts`) brings the same zero-implicit-state discipline to every consumer plugin:

- Compiles `Aggregate`, `Command`, `Event`, `Rejection`, and `View` definitions directly into a Pi Roam `ThingKind` and Chord contract via `toPiSchema`.
- Compiles each command into a Chord method returning a typed `Accepted | Rejected` outcome union so domain rejections are preserved end-to-end across server, worker, and web.
- Executes real `decide`, `invariants`, `transitions`, `evolve`, `reply`, and `View.evolve` via `executeDomainCommand` (and `tryExecuteDomainCommandSync`), shared between `serveDomainThing` (native `Documents.line` sync fast-path + single-fiber bounded OCC slow-path, with optional `ManagedRuntime` only when `options.layer` is provided) and `makeDomainTestHarness` (zero-mock testing).
- Supports zero-cast ambient Effect services in `decide` and `transitions` via `ThingCallMiddleware` (`CurrentThingCall`), `DomainTextsMiddleware` (`DomainTexts.forThing`), and `PiServerMiddleware` (`PiServer` / `ChordSelf` / `CurrentChordCtx` / `DomainEvents.typed`).
- Exemplified end-to-end by `SmokeDocAggregate` in [`examples/smoke-consumer/domain.ts`](../examples/smoke-consumer/domain.ts) and verified in [`test/full-stack-domain.test.ts`](../test/full-stack-domain.test.ts).

## Runtime Ownership (Zero Module Globals)

| Domain Model | Explicit State Owner |
| :--- | :--- |
| `ChordHoldEntry` | `Ref<HoldRecordState>` per entry + `Ref<ChordTableState>` per `makePiChord(host)` instance + `WeakMap` hydrated pins (`src/chord.ts`) |
| `IslandMount` | Per-platform `StateRef<ReadonlyMap<object, LiveHostTier>>` (`platform.hostTierFor(host)`) + `StateRef<IslandHandleState>` per island + `PortalRegistry` (`src/platform.ts`, `src/portal.ts`, `plugins/effect-ui/contract.web.ts`) |
| `DevToolsSession` | `thingValue` (`InspectorConfigValue`) + `InspectorHostLive` `Scope`-managed runtime + `Deferred` control requests + `events.controlRequested` (`plugins/effect-ui-devtools/server.ts`) + `Ref<DebugSinkHubState>` (`src/services/logging.ts`) + `Scope`-managed `webmcp.ts` |
| Consumer `DomainThing` | Durable `thingValue` (`domain-store`) with native `Documents.line` sync fast-path + single-fiber bounded OCC slow-path inside `serveDomainThing` (`src/server/index.ts`) |

## Related Documentation

- [Architecture (v2 Zero-Cargo-Cult Design)](architecture.md)
- [Pi Roam & Chord Integration Notes](pi-roam-integration-notes.md)
