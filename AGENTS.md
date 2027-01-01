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
- **Always pass an explicit `timeout`** when running tests in bash, and verify `npm run typecheck && npm test && npm run check:plugin` after changes.
