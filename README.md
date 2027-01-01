# pi-roam-effect-ui

Minimal, unbraided **Effect 4.2 + Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) platform for authoring standalone [Pi Roam](https://github.com/earendil-works/pi) v1 plugins in pure **`.ts`** — with **zero React application code**, **zero `.tsx` files**, and an optional **`@alchemy.run/domain`** full-stack adapter.

## Design Philosophy: Thin & Unbraided

Both Pi Roam (Chord) and Effect 4.2 already have clean, composable architectures. Rather than re-implementing `HeldStore`, wrapping every Pi Roam hook, or braiding DDD into the core runtime, `pi-roam-effect-ui` keeps a strict ownership boundary:

- **Pi Roam & Chord own** wire-hold sharing (`RemoteObject`), delta sync, admission, ticks, revocation, durable `thingValue`/`Documents.line`, plugin rollouts/remounts, and page registration (`thingPage`, `workspaceView`, `appView`, `PiSettings`, `requestForm`).
- **Effect 4.2 & Effect UI own** `Query.StreamService` / `Query.Cache` (30s `idleTimeToLive` linger, deduplication, `Query.reconnecting`, `Query.clearSuccess`, `Query.patch`), `Command.Service`, `Subscription`, `UiAtom.share` + `AtomRegistry`, `effect/ui/kit`, `HtmlScene` testing, and `@effect/ui-devtools/Inspector` + `MessageLog.makeEncoded`.
- **Our glue only bridges the exact runtime seams** — cutting the codebase by ~75% while preserving every capability.

## Package Exports (Strict One-Way DAG)

### Core (Zero `@alchemy.run/domain` dependency)
- `igouss-effect-ui/schema` (`src/schema.ts`) — `toPiSchema`, `fromPiSchema` (lossless `WeakMap` round-trip), and canonical `Pi*Schema` codecs (`PiWorkspaceIdSchema`, `PiThingIdSchema`, etc.).
- `igouss-effect-ui/chord` (`src/chord/`) — `PiHost`, `CurrentChordCtx`, `runChordEffect` (`ctx.abortSignal -> Fiber.interrupt`), `watchWatchable`, `watchHold`, `callHold`, `subscribeEvent`, `makeChordQuery`, `makeChordCommand`, `chordEventSubscription`, `matchChordQuery`, `ChordUnavailableError`, `ChordFailedError`, `formatChordError`.
- `igouss-effect-ui/server` (`src/server/index.ts`) — `runChordEffect`, `CurrentChordCtx`, `effectRuntime` (Chord `contribute` + `self.open/close` disposal), `effectJob`.
- `igouss-effect-ui/worker` (`src/worker/index.ts`) — `PiWorker`, `defineEffectTool` (strict `kebab-case`, `toPiSchema`, `abortSignal -> Fiber.interrupt`), `withWorkerThing`, `registerEffectHarness`.
- `igouss-effect-ui/web` (`src/web/`) — `createHostTier`, `EffectIsland`, `effectView` (plugs directly into Pi Roam's native `thingPage`, `workspaceView`, `appView`, `PiSettings`, `requestForm`, etc.), generic `reactPortal(Component)` for inline Pi Roam / Elanor React widgets with zero JSX, `PiLanguage` / `PiTheme` / `PiConnection` shared atoms, and `PiPage` (`links`, `route`, `slot`, `onPageSlot`).

### Optional `@alchemy.run/domain` Adapter
- `igouss-effect-ui/domain` (`src/domain/index.ts`) — Chord-CJS-safe `@alchemy.run/domain/*` building blocks, `defineDomainThing`, `CurrentThingCall`, `executeDomainCommand`, `predictDomainView`.
- `igouss-effect-ui/domain/server` (`src/domain/server.ts`) — `serveDomainThing` (native `Documents.line` sync fast path + bounded OCC async path on `thingValue`, `rowFacts`, push `events`, lifecycle hooks).
- `igouss-effect-ui/domain/worker` (`src/domain/worker.ts`) — `domainThingTools`, `domainThingToolVerbs`.
- `igouss-effect-ui/domain/web` (`src/domain/web.ts`) — `domainThingWeb` (typed `queries`, `commands` with `DomainRejected` + optional `optimistic: "predict"`, `subscriptions`, and `layer`).

### Testing & Plugins
- `igouss-effect-ui/testing` (`src/testing/index.ts`) — `makeDomainTestHarness`, `makeTestPiLayer`, plus re-exports of Effect UI's `HtmlScene`, `HtmlLocator`, `Scene`, `Story`, `TestHost`, `TestQuery`.
- `plugins/effect-ui/` (`igouss.effect-ui`, default: `on`) — serves `EffectUiHost` (`HostTierProvider`), `EffectUiDebugSinks`, and static Elanor-tokenized CSS (`src/web/theme.css`, `src/web/theme-overlays.css`).
- `plugins/effect-ui-devtools/` (`igouss.effect-ui-devtools`, default: `off`) — thin, CSP-safe Chord transport over `@effect/ui-devtools/Inspector` + `MessageLog.makeEncoded` + `BrowserHost.Controllables`, pushing `show-entry`/`resume`/`dispatch` over Chord `events.controlRequested`, exposing 12 `kebab-case` agent tools + optional WebMCP registration, and isolating its own UI via `inspect: false`.
- `examples/smoke-consumer/` — pure-`.ts` 5-file reference plugin (`domain.ts`, `contract.ts`, `server.ts`, `worker.ts`, `web.ts`).

## Local Validation & Consumer Development

```sh
npm run typecheck
npm test
npm run check:plugin
```

When developing a separate consumer plugin against a local checkout (`"igouss-effect-ui": "file:../pi-roam-effect-ui"`), install with `npm install --ignore-scripts --install-links` so npm copies the package cleanly without symlinking `../pi-roam-effect-ui/node_modules/@earendil-works/chord` (avoiding dual-Chord `instanceof Method` mismatches during `node --test`).

## Documentation

- [Architecture](docs/architecture.md)
- [Pi Roam × Effect 4.2 Deep Alignment Notes](docs/pi-roam-effect-alignment.md)
- [Pi Roam & Chord Integration Notes](docs/pi-roam-integration-notes.md)
- [Optional Domain Adapter (`@alchemy.run/domain`)](docs/domain-model.md)
- [Agent Engineering Guide](AGENTS.md)
- [igouss.effect-ui README](plugins/effect-ui/README.md)
- [igouss.effect-ui-devtools README](plugins/effect-ui-devtools/README.md)
