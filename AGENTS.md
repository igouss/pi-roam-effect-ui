# AGENTS.md — `pi-roam-effect-ui`

Engineering guide and hard-won invariants for agents working in this repository. Read `docs/pi-roam-effect-alignment.md` for the full source-verified deep dive into how Pi Roam (Chord), Effect 4.2 / Effect UI, `@effect/ui-devtools`, and `@alchemy.run/domain` align.

## Core Design Rule: Stay Thin & Unbraided

Before adding any abstraction, check the **ownership line**:

1. **Pi Roam + Chord own** wire-hold sharing (`RemoteObject`), delta sync, admission, ticks, revocation, `thingValue`, `Documents.line`, `thingPage`/`workspaceView`/`appView`/`PiSettings`/`requestForm`, and plugin rollouts. **Never** rebuild `HeldStore`, custom linger tables, follow-probing state machines, or per-extension-point `register*` wrappers.
2. **Effect 4.2 + Effect UI + `@effect/ui-devtools` own** `Query.StreamService`, `Query.Cache` (`idleTimeToLive: "30 seconds"`, `Query.reconnecting`, `Query.clearSuccess`, `ViewQuery.patch`), `Command.Service`, `Subscription`, `UiAtom.share` + `AtomRegistry`, `effect/ui/kit`, `HtmlScene` + `HtmlLocator`, `MessageLog.makeEncoded`, `BrowserHost.Controllables`, and `Inspector.make()`.
3. **`@alchemy.run/domain` is strictly optional** (`src/domain/*` only). Core modules (`src/schema.ts`, `src/chord/*`, `src/server/*`, `src/worker/*`, `src/web/*`, `plugins/*`) must have **zero** runtime dependency on `@alchemy.run/domain`.

## Strict Dependency DAG

```
src/schema.ts  -->  src/chord/*  -->  src/server/* | src/worker/* | src/web/*
                                                                       |
                                       src/domain/* (strictly optional)|
```

## Non-Negotiable Invariants & Gotchas

- **Zero `.tsx` files anywhere**; zero React imports in consumer web facets (`examples/**/web.ts`). Use `effectView(Component, opts)` with Pi Roam's native `thingPage` / `workspaceView` / `appView`, and `reactPortal(Component)` for inline host React widgets.
- **Chord esbuild subpath discipline**: Never import `"effect"`, `"effect/ConfigProvider"`, `"@alchemy.run/domain"`, `"@alchemy.run/domain/Model"`, `"effect/ui/kit"` (barrel), or `"@effect/ui-devtools/DevTools"` (CSP violation: `srcdoc` + `127.0.0.1:4774`). Always import direct subpaths (`effect/Effect`, `effect/Schema`, `effect/ui/kit/Button`, `@effect/ui-devtools/Inspector`, `@earendil-works/pi-roam/v1*`).
- **Shared `Query.Cache` across sibling islands**: `BrowserHost.mountEffect` creates a per-root `Query.Cache` on the outer context (`effect/dist/ui/internal/runtime.js`). Always wrap mounted island roots in `Component.provide(component, [fullLayer])` so the page-wide `HostTier` cache shadows the per-root cell.
- **`Query.reconnecting` & `Query.clearSuccess`**: Must run on the `Query.StreamService` stream's own fiber (inside `Stream.flatMap`), never from an external callback.
- **`FacetHost` vs live `Host`**: `defineFacet((host, self) => ...)` receives `FacetHost` (no `.hold` or `.registry`). Use `contribute(host, id, (runtimeSelf) => ...)` for `runtimeSelf.registry(...)` / `runtimeSelf.open(...)`, and pass the real page `Host` from `useHost()` inside `useEffect` (never during React render — React 19 `<StrictMode>`).
- **Chord `thingServer` implementation**: State and event members behind ticks are lazy thunks (`() => watchable`); **methods are direct async functions** (`async (args, ctx) => ...`); `self.writable(v)` is a `NativeWatchable`, so wrap it in `self.derive([w], ([v]) => v)` for remote JSON state members. `implement` runs **per `(thing, caller)`**, so cross-caller state/events need facet-level fanout sets cleaned up in `self.open/close`.
- **Node.js event-loop hygiene**: Provide `Scheduler.MixedScheduler` when `process.versions?.node` is present (avoids `HtmlScheduler`'s ref'd `MessageChannel` ports), never park `Effect.never` fibers (use `Scope` finalizers or `Stream.runForEach`), and never leave `--test-force-exit` in `package.json`.
- **Cross-bundle safety & local consumer dev**: Chord bundles each plugin's `web.ts` separately (only `@earendil-works/pi-roam/v1*`, `react`, and `react-dom` are host externals — plugins do NOT share bundled JS chunks, only runtime state and CSS). `HostTier` exposes raw shared services (`host`, `atomRegistry`, `reactivity`, `queryCache`, `connectivity`, `debugSlot`, `bindBundleAtoms`) so `<EffectIsland />` builds `Layer.succeed(...)` inside its own `effect` bundle with zero cross-bundle `Layer` AST coupling and mirrors `PiTheme`/`PiLanguage`/`PiConnection` into each bundle's local atom descriptors via `tier.bindBundleAtoms(...)` (zero `globalThis` state across bundles). For local `file:` consumer plugins, install with `npm install --ignore-scripts --install-links`.
- **Per-island DevTools isolation**: Every mounted `<EffectIsland />` calls `BrowserHost.mountEffect` with its own `seq: 1 / instance: 1` counters. `DebugSinkSlot.attachIsland(islandId, componentName)` gives each island its own isolated DevTools session id so sibling islands never collide in `@effect/ui-devtools/Inspector`.
- **Unrepresentable-by-construction invariants (enforced in `test/bundler.test.ts` + `lint/no-legacy-cargo-cult.grit`)**:
  - Raw `host.hold(...)` is restricted exclusively to `src/chord/bridge.ts` (all other modules use `watchHold`, `callHold`, `subscribeEvent`, or `host.get`).
  - Capability checks must be fail-closed (`snap.can.<tick> === true` / `!== true`, never `!== false` or `=== false`), and `DomainThing` carries exact `Ticks` into `DomainViewSnapshot<V, Ticks>`.
  - Never call `Object.keys(ticksOf(contract))` (`ticksOf` returns `TickInfo[]`); use `recordKeys(...)` (which rejects arrays via `{ readonly length?: never }`) or iterate `info.name` directly.
  - `AnyMountableComponent` requires `definition.name` (never `Function.prototype.name`, which esbuild minifies), and `EffectIsland` calls `ensureMessageLogRecorder()` so esbuild never tree-shakes `effect/ui/MessageLog`'s `Recorder.make` registration.
  - Zero `ThingKind<any` in `src/`, zero bare empty `catch {}`, zero silent `.catch(() => {} / undefined)`, and zero `Effect.catchCause(() => Effect.void)` in `src/` or `plugins/` (use `isExpectedTeardownError(err, signal)` to filter expected shutdown and report unexpected errors via `reportError`/`reportWarning`).
  - Exhaustive `CHORD_CODE_KIND: Readonly<Record<ChordErrorCode, "unavailable" | "failed">>` in `src/chord/errors.ts` (never a partial `Set`) so new or transient Chord codes (`unavailable`, `not_ready`, `contract_mismatch`) cannot silently fall through.
  - `HostTier` runtime shape is version-locked to `EffectUiHost.version` in `test/type-alignment.test.ts` (adding/removing any `HostTier` property requires bumping `EffectUiHost`'s registry version), and persisted `thingValue` JSON schemas (`StoredDomainSnapshotSchema`, `InspectorConfigSchema`) are golden-locked in `test/schema-conformance.test.ts`.
  - Worker tools (`defineEffectTool`) must rethrow when `context.abortSignal?.aborted === true` (Pi Roam harness convention), and server post-commit hooks (`rowFacts`, `onCommittedEvents`) must isolate failures via `reportError` rather than rejecting already-committed writes.
- **Always pass an explicit `timeout`** when running tests in bash, and verify `npm run typecheck && npm test && npm run check:plugin` after changes.
