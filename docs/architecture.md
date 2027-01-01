# Architecture — `pi-roam-effect-ui`

`pi-roam-effect-ui` provides a thin, unbraided bridge between **Pi Roam v1 / Chord** and **Effect 4.2 + Effect UI** so plugins can be authored end-to-end in pure `.ts` files with zero JSX, zero React application code, and minimal glue surface area.

## 1. Strict Ownership Line

| Concern | Owner | Glue Responsibility |
| :--- | :--- | :--- |
| Wire-hold sharing (`RemoteObject`), delta sync, admission, ticks, revocation, `thingValue`, `Documents.line`, `thingPage`/`workspaceView`/`appView`/`PiSettings`/`requestForm`, plugin rollout | **Pi Roam + Chord** | Do not re-implement `HeldStore` or wrap Pi Roam's registration APIs. Bridge `host.hold`, `ctx.abortSignal`, and React props at the boundary. |
| Component state, `Query.StreamService` + `Query.Cache` (30s `idleTimeToLive`, deduplication, `Query.reconnecting`, `Query.clearSuccess`, `Query.patch`), `Command.Service`, `Subscription`, `UiAtom.share` + `AtomRegistry`, `effect/ui/kit`, `HtmlScene` testing, `MessageLog` + `Inspector` | **Effect 4.2 + Effect UI + `@effect/ui-devtools`** | Provide one page-wide `HostTier` (`PiHost`, `AtomRegistry`, `Query.Cache`, `Reactivity`, `DebugSinkSlot`) and feed Chord directly into Effect's native primitives. |
| Aggregates, Commands, Events, Rejections, Invariants, Views | **`@alchemy.run/domain`** *(optional)* | Isolated optional adapter (`src/domain/*`) built cleanly on top of the core bridge. |

## 2. Strict One-Way Dependency DAG

1. **`src/schema.ts` (`./schema`)**: Compiles `effect/Schema` to Chord's `snapshot.js` JSON Schema dialect (`toPiSchema`) and wraps existing `pi-schema` codecs losslessly (`fromPiSchema` via `WeakMap`).
2. **`src/chord/` (`./chord`)**: Thin Chord <-> Effect bridge modeled on `effect/ui/UiRpc`:
   - `runChordEffect` (`ctx.abortSignal -> Fiber.interrupt`, `CurrentChordCtx`).
   - `watchWatchable`, `watchHold` (joins Chord's shared `RemoteObject`, runs `Query.reconnecting` on transient drops and `Query.clearSuccess` on denial/revocation), `callHold` (short-lived shared binding + abort bridging), `subscribeEvent`.
   - `makeChordQuery` (`Query.StreamService` + 30s `idleTimeToLive` linger), `makeChordCommand`, `chordEventSubscription`, `matchChordQuery`.
   - Two tagged errors (`ChordUnavailableError`, `ChordFailedError`) + `formatChordError`.
3. **`src/server/index.ts` (`./server`)** & **`src/worker/index.ts` (`./worker`)**: Domain-independent server (`effectRuntime`, `effectJob`, `runChordEffect`) and worker (`PiWorker`, `defineEffectTool`, `withWorkerThing`, `registerEffectHarness`) bridges.
4. **`src/web/` (`./web`)** & **`plugins/effect-ui/`**:
   - `HostTier` (`createHostTier`) owns `PiHost`, `AtomRegistry` (`PiLanguage`, `PiTheme`, `PiConnection -> Query.Connectivity`), shared `Query.Cache`, and a live `DebugSinkSlot`.
   - `EffectIsland` + `effectView(Component, options?)` mount Effect UI components via `BrowserHost.mountEffect(..., { head: false, key: reactUseId })` + `Component.provide(..., [fullLayer])` so sibling islands share one `Query.Cache` and plug straight into Pi Roam's native `thingPage`, `workspaceView`, `appView`, `PiSettings`, `requestForm`, etc.
   - `reactPortal(Component)` embeds any Pi Roam or Elanor React widget (`BoltIcon`, `TextEditor`, `Notice`, `Share`, etc.) inline inside pure `.ts` views via `Mount.make` + `createPortal`, preserving React ancestor contexts.
   - `PiPage` exposes Pi Roam's `links`, `route`, and `slot(pageSlot, part?)` (`onPageSlot`).
5. **`src/domain/` (`./domain`, `./domain/server`, `./domain/worker`, `./domain/web`)**: Strictly optional `@alchemy.run/domain` compiler (`defineDomainThing`, `serveDomainThing`, `domainThingTools`, `domainThingWeb` with optional `optimistic: "predict"`).
6. **`plugins/effect-ui-devtools/`**: Live-toggleable, CSP-safe Chord transport wrapping `@effect/ui-devtools/Inspector` + `MessageLog.makeEncoded` + `BrowserHost.Controllables`, pushing `show-entry`/`resume`/`dispatch` over Chord `events.controlRequested` with multi-caller fanout, optional WebMCP tools, 12 `kebab-case` agent tools, and `inspect: false` self-recording isolation.

## 3. Verification

- `test/schema-conformance.test.ts` — Chord `snapshot.js` & `pi-schema` `checkValue` parity.
- `test/chord-bridge.test.ts` — real multi-host Chord `watchHold`, `callHold`, `subscribeEvent`, shared `RemoteObject` count, `Query.Cache`, denial, and abort interruption.
- `test/domain-stack.test.ts` — domain harness, real SQLite `kindServer`, sync fast-path + async OCC retries, `rowFacts`, push events, live revocation, live `n.reload()`, `domainThingTools`, and DevTools worker tools.
- `test/web-e2e.test.ts` — headless Effect UI `HtmlScene` + real 3-tier React 19 `<StrictMode>` + SQLite + `reactPortal` + DevTools streaming/time-travel/remote dispatch.
- `test/bundler.test.ts` — real Chord `discoverPlugins` + `buildFacet`, zero `.tsx`, facet isolation, and `flake.nix` integrity.
