# Pi Roam × Effect 4.2 Deep Alignment Notes

A source-verified engineering reference capturing the real, empirically discovered capabilities and sharp edges of `@earendil-works/pi-roam@1.12.0`, `@earendil-works/chord@1.12.0`, `effect@4.2.3`, `@effect/ui-devtools@4.2.3`, and `@alchemy.run/domain@2.0.0-beta.88`.

Everything below was verified directly against the installed packages and live multi-host tests. Use this guide to keep glue code thin and avoid re-implementing capabilities either platform already provides.

---

## 1. Chord's Built-In Shared Wire Holds (`RemoteObject`)

Source: `@earendil-works/chord/docs/shared-holds/design.md`.

- A consuming Chord host maintains **one `RemoteObject` per sharing key `(contract, params, caller)`**.
- Any subsequent `host.hold(Contract, params, ctx)` on that host joins the existing `RemoteObject` **synchronously**:
  - **0 wire messages** and **0 round trips** when already held.
  - Identical `Object.is` values for every member (`a.member.value === b.member.value`).
  - Independent per-reference bindings (`release`, `state`, watches, event subscriptions, parked calls).
  - The wire hold closes only when the last binding releases or ends.

### Architectural Payoff
- **No custom `HeldStore` or `HydratedPinTable`**: When Pi Roam's `thingPage` holds a Thing on wave 1 (handling page-chrome `loading` / `unavailable` / `failed`), an `<EffectIsland />`'s `watchHold` stream calls `host.hold(...)` and attaches synchronously to the live `RemoteObject` on frame 1 with zero duplicate wire holds—and zero `ReadTracker` warnings when `thingPage` omits redundant `read`.
- **No custom `keep()` table for in-flight RPCs**: `callHold` takes a short-lived `host.hold` binding inside `Effect.acquireRelease` and releases it on settlement/interruption. If a view already holds the Thing, the call binding is free (0 wire messages) and natively keeps the `RemoteObject` alive even if the view unmounts mid-RPC.
- **No `follow-probe` trial-and-error state machine**: `@earendil-works/pi-roam/v1` exports the type `FollowedName<C>` (not runtime `followedNames`). Typing `follow?: readonly FollowedName<C>[]` on `watchHold` / `makeChordQuery` enforces followable members at compile time.

---

## 2. Effect UI 4.2 `Query.StreamService` + `Query.Cache`

Source: `effect/dist/ui/Query.d.ts`, `effect/dist/ui/internal/runtime.js`.

Effect UI's `Query.StreamService` maps 1-to-1 onto Chord holds:

| Chord Hold Lifecycle | Effect UI 4.2 Native Primitive |
| :--- | :--- |
| Reference deduplication across sibling islands | `Query.Cache` keyed by `(Query, Args)` |
| 30-second linger (`HELD_LINGER_MS`) | `idleTimeToLive: "30 seconds"` (`"0 millis"` for `linger: false` presence contracts) |
| Initial `loading` / `failed { transient \| waiting }` | Stream emits nothing yet → Effect UI stays `Initial` (loading) |
| `live` → `loading` / `transient` reconnect | `Query.reconnecting` → keeps last `Success` with `waiting: true` |
| `denied` / `ended` / missing granted member | `Query.clearSuccess` then fail `ChordUnavailableError` → immediately purges stale restricted data |
| Optimistic mutation with rollback | `ViewQuery.patch(args, fn)` on `Command.Service` `optimistic` option |
| Page connectivity signal | `Query.Connectivity` fed by `Query.makeSignal` from Pi Roam's `PageConnection` registry |
| Plugin unload / reload cleanup | Closing `HostTier`'s `Scope` closes `Query.Cache`, interrupting every stream and releasing every Chord hold |

### Critical Gotchas
1. **Per-root `Query.Cache` shadowing in `BrowserHost.mountEffect`**:
   `effect/dist/ui/internal/runtime.js` unconditionally writes a fresh per-root cache cell onto the root context (`Context.add(ctx, queryCore.CacheKey, queries.cell)`). Providing `Query.Cache` only on the outer `Effect.provide(...)` will **not** share caches across islands. You **must** wrap the island's root component in `Component.provide(component, [fullLayer])`, which executes inside the root and shadows the per-root cell with the shared `HostTier` cache.
2. **Fiber affinity of `Query.reconnecting` and `Query.clearSuccess`**:
   Both effects only take effect when executed on the `Query.StreamService` stream's **own fiber**. Never call them from an external watcher callback; emit tagged internal events into `Stream.callback`'s queue and handle them in `Stream.flatMap`.
3. **Node.js `HtmlScheduler` handle leak**:
   `HtmlScheduler` allocates `new MessageChannel()` whose `MessagePort` handles stay ref'd in Node.js and prevent clean test exit. Provide `Scheduler.MixedScheduler` whenever `process.versions?.node` is defined.
4. **Effect 4 `Stream.runCollect` and `Command.Service.toLayer`**:
   - `Stream.runCollect` returns a plain `Array` (not `Chunk`).
   - `Command.Service.toLayer` accepts an `Effect` that resolves ambient build-time dependencies (`yield* PiHost`) and returns the `(args) => Effect<Result, Err>` handler.

---

## 3. Pure-`.ts` Pi Roam UI & Zero-JSX React Interop

Source: `@earendil-works/pi-roam/src/api/v1/web.ts`, `dist/src/things/thing-page.d.ts`, `effect/dist/ui/Mount.d.ts`.

### Native Pi Roam Registrations Need Zero Wrappers & Zero JSX
All Pi Roam web registrations (`thingPage`, `workspaceView`, `workspacePage`, `appView`, `personView`, `groupView`, `PiSettings`, `requestForm`) and icons (`BoltIcon`, `MonitoringIcon`, etc.) in `@earendil-works/pi-roam/v1/web` are plain TypeScript values/functions.

- One universal bridge `effectView(Component, options?)` returning `FunctionComponent<unknown>` (contravariant top type!) plugs straight into every Pi Roam extension point—past, present, and future.
- **TypeScript `thingPage` `AnyThingView` Gotcha**: `thingPage` types `views: Vs & ThingViews<K, Vs>` where `AnyThingView` only lists `{ id, component: ComponentType<never>, route?, read? }`. Passing a generic call expression `effectView(...)` inline inside `views: [{ id, title, area, component: effectView(...) }]` triggers excess-property checks against `AnyThingView` (`'title' does not exist`). Assign `const MyView = effectView(MyScreen, { layer })` first, then pass `component: MyView`.
- **Structural `AnyMountableComponent`**: `Component.Members` is invariant in `Msg` (`update` contravariant, `message` codec covariant), so a `message: Schema.Never` component (e.g., a read-only status line) is not assignable to `Component.Members<..., any, ...>`. Type the erased mount boundary structurally via `{ readonly [Component.TypeId]: unknown }`.
- **Effect UI HTML event payloads**: `h.input.on("input", (ev) => ...)` and `h.textarea.on("input", (ev) => ...)` deliver typed `{ value: string }` directly (`ev.value`), not raw DOM `currentTarget.value`.

### Generic Inline Portals (`reactPortal`)
Effect UI's `Mount.make(name, { args }, (node, initial, changes) => ...)` provides:
- The live DOM `HTMLElement` (`node`),
- Initial `args`,
- A `changes: Stream<Args>` emitting updated props on every Effect UI re-render, and
- A `Scope` that runs finalizers when the element unmounts.

Running `Stream.runForEach(changes, ...)` and returning `Component.noop` (zero parked `Effect.never` fibers!) into a per-island `PortalRegistry` read via `useSyncExternalStore` + React `createPortal` gives `reactPortal(AnyReactComponent)` in ~100 lines—embedding any host Pi Roam or Elanor React widget (`BoltIcon`, `TextEditor`, `Notice`, `Share`, `Invite`, etc.) inline inside pure `.ts` Effect UI views while preserving every React ancestor context (`HostProvider`, `Links`, `CommandScope`, `Theme`).

---

## 4. `FacetHost` vs Live `Host` & React 19 `<StrictMode>`

- `defineFacet((host, self) => ...)` receives a restricted declaration-time `FacetHost` (`.serve`, `.principalKey` only — **no** `.hold` or `.registry`).
- Inside `contribute(host, id, (runtimeSelf) => ...)`, `runtimeSelf` IS a full Chord `Self`: it has `runtimeSelf.registry(Reg)`, `runtimeSelf.open(open, close)`, `runtimeSelf.contribute(...)`, `runtimeSelf.writable(...)`, `runtimeSelf.derive(...)`, and `runtimeSelf.events()`.
- The live page `Host` (with `.hold` and `.registry`) comes from React's `useHost()`.
- **StrictMode render purity**: Never call `provider.tierFor(host)` synchronously during React render—`createHostTier` calls `host.registry(...)` and `followActiveLanguage`/`followActiveTheme`, which can trigger state updates in sibling `HeldThingView` components (`Cannot update a component while rendering a different component`). Resolve `tierFor(host)` inside `useEffect`.
- **Cross-bundle singleton atoms**: Chord bundles every plugin's `web.ts` independently. Effect 4.2 services (`PiHost`, `Query.Cache`, `AtomRegistry`, `MessageLog`, `Controllables`) match across bundles automatically because their keys are strings, **but** `Atom.make(...)` creates a unique object identity per bundle. Store shared Pi Roam atoms (`PiTheme`, `PiLanguage`, `PiConnection`) on `globalThis[Symbol.for("igouss.effect-ui/atoms/v1")]` so updates published by `igouss.effect-ui` reach every consumer plugin bundle!
- **Real WebSocket `host.get` vs `host.hold`**: Over an async WebSocket (unlike instant `memoryLinkPair` in tests), `host.hold(ThingsList, ...)` starts in `loading` state where member properties can still be uninitialized. Always `await host.get(ThingsList, ...)` (or wait for `ref.state.value.kind === "live"`) before calling `.watch(ctx)`.
- **Keep pure Effect UI views separate from `.css` side-effect imports**: Put `Html.component(...)` views in `views.ts` (zero `.css` imports) and import `./web.css` only in the thin `web.ts` wiring facet so headless Node `HtmlScene` tests (`node --test`) import `views.ts` directly without hitting `ERR_UNKNOWN_FILE_EXTENSION` for `.css`.
- **Live-toggleable companion sinks**: `EffectUiDebugSinks` contributes factories `(host: Host<PiRoamPrincipal>) => { sink, dispose }`. `HostTier` instantiates new factories with the real `host` and disposes removed ones automatically on live toggle or reload.

---

## 5. Chord Server, Multi-Caller Fanout & Worker Mechanics

- **`thingServer` member shapes**:
  - State members behind ticks: lazy thunks `() => Watchable<T>`.
  - Event members behind ticks: lazy thunks `() => EventSource<T>`.
  - **Method members**: **direct async functions** `async (args, ctx) => Promise<R>` (NOT `() => async ...`).
  - **`self.writable(v)` is a `NativeWatchable` (no delta ops)**: always wrap in `self.derive([w], ([v]) => v)` before returning it as a remote JSON state member.
- **Per-caller `implement` isolation**: `thingServer` calls `implement({ thing, workspace, self })` per `(thing, caller)`. Any shared server-side state or push event (such as a worker calling `requestControl` to emit `events.controlRequested` to a browser person's sink) must fan out via facet-scoped `Set`s registered/unregistered in `self.open(open, close)`.
- **Global singletons & `PI_WORKSPACE`**:
  - `Things` is a singleton (`await ctx.get(Things, {})`, no `{ workspace }`).
  - `setRowFacts(thingsRef, kind, { row: thing, ...facts }, ctx)` takes `row`, not `thing`.
  - `PI_WORKSPACE` (`"pi"`) is a sentinel for `Workspace`; resolve the real root UUID first (`const pi = await host.get(Workspace, { workspace: PI_WORKSPACE }, ctx); pi.info.value.workspace`) before querying `ThingsList` or holding Global things.
- **Contracts & `events`**: Both `plug.thing(..., { events })` and `plug.remote(..., { events })` take raw `PiSchema`s in `events` (they wrap them in `event(...)` internally). And `remote` contracts with `admit` require `admission: obj(...)` or `ticks` declared on the contract.
- **Chord `Documents.line` + `thingValue`**: `valueAt.update(fn, ctx)` serializes writes on Chord's FIFO `Documents.line` with atomic rollback on throw. Pure sync domain commands execute directly inside `update` with zero semaphores; only Effectful/async commands run outside `tx` on a bounded OCC (`version` CAS) retry loop.
- **Worker tools**: Pi Roam's `@earendil-works/pi-roam/v1/worker/harness` already ships `defineTool`, `answered`, `thingTools`, `thingHarness`, `getThing` (by explicit `thingId`), and `inEffectAt` (nearest thing in effect at a workspace/session). Wrap them with `runChordEffect` (`ctx.abortSignal -> Fiber.interrupt`) and `toPiSchema` rather than re-inventing tool plumbing.

---

## 6. Effect 4.2 Schema ↔ Chord `snapshot.js` Dialect

Source: `@earendil-works/chord/dist/contracts/snapshot.js`, `effect/dist/SchemaAST.d.ts`.

Chord's `snapshot.js` enforces a strict JSON Schema subset (`CHORD_KEYWORDS`) and `isOpenObject`:
```js
const isRecord = "patternProperties" in node && !("properties" in node);
const isObject = node.type === "object" || "properties" in node;
return isObject && !isRecord && node.additionalProperties !== false;
```

Effect 4.2 `Schema.toJsonSchemaDocument` quirks handled cleanly in `src/schema.ts`:
1. **`Schema.Struct({})`** emits `{ not: { type: "null" } }` → replace empty `Objects` AST with a marked `new SchemaAST.String({ ...ann, "x-eui-empty-obj": true })` (note: `Schema.Unknown.ast` drops custom annotations; `Schema.String.ast` preserves them!) and emit `{ type: "object", properties: {}, additionalProperties: false }`.
2. **`fromPiSchema(origin)`** round-trip → store `origin` in a `WeakMap<SchemaAST.AST, PiSchema>`, substitute a marked `SchemaAST.String` before `toJsonSchemaDocument`, and restore `origin` verbatim during normalization.
3. **`Schema.Number`** emits `anyOf: [{ type: "number" }, { type: "string", enum: ["Infinity", "-Infinity", "NaN"] }]` → collapse to `{ type: "number" }`.
4. **`Schema.Never`** emits `{ not: {} }` → map to `{ allOf: [false] }` (must be an object, not boolean `false`, because `checkValue` uses a `WeakMap` keyed by schema objects).
5. **`Schema.optional(T)`** produces a `Union([T, Undefined])` with `context.isOptional = true`, which JSON Schema maps to `null` → strip `Undefined` using `Schema.optionalKey(Schema.make(ast)).ast`.
6. **Open `Record(String, V)`** → `{ type: "object", patternProperties: { "^.*$": V } }`; **patterned `Record`** → keep `patternProperties` and set `additionalProperties: false`; **`StructWithRest`** → lift open-record `allOf` into `patternProperties: { "^(?!(?:k1|k2)$).*$": V }` + `additionalProperties: false`.
7. **Chord esbuild CJS restrictions**: Never import `"effect"`, `"effect/ConfigProvider"`, `"@alchemy.run/domain"`, or `"@alchemy.run/domain/Model"` in any facet—all pull `import.meta?.env` and fail `empty-import-meta: "error"`.

---

## 7. `@effect/ui-devtools` Over Authenticated `/chord` (CSP-Safe)

Source: `@effect/ui-devtools/dist/Inspector.d.ts`, `effect/dist/ui/MessageLog.d.ts`, `effect/dist/ui/html/BrowserHost.d.ts`.

- **Never** import `@effect/ui-devtools/DevTools` (embeds `srcdoc` iframe and `127.0.0.1:4774`).
- **`Inspector.make({ size })`** already provides the ring buffer, sessions, instances, `resolve`, `state`, `back`/`forward` causal chains, `previous`, `find`, `clear`, and `Inspector.diff` (preserving `{ "~redacted": true }` placeholders).
- **`MessageLog.makeEncoded(onBatch)`** already queues entries off the update path, encodes Wire frames asynchronously, and applies `Schema.Redacted` placeholders.
- **Time travel & dispatch**: Capture raw `{ model, props }` from `Mounted`/`Update` entries alongside `makeEncoded`, register mounted roots with `BrowserHost.Controllables`, and execute `root.pause(stateAtSeq)` / `root.resume` / `root.instance(id).dispatch(msg)` pushed via Chord `events.controlRequested`.
- **Self-recording isolation**: Mount DevTools UI islands with `inspect: false` → provides `MessageLog.noop` + `NOOP_CONTROLLABLES` on `BrowserHost.mountEffect`.
- **Critical `effect@4.2.3` `sideEffects` tree-shaking trap**: `effect/package.json` omits `./dist/ui/MessageLog.js` from `"sideEffects"`, even though line 61 executes top-level `messageLog.load(Recorder.make)`. If a consumer web bundle only references the re-exported `MessageLog.MessageLog` / `MessageLog.noop`, esbuild tree-shakes `MessageLog.js` out and leaves `messageLog.recorder === undefined` (silently disabling DevTools recording in production!). `EffectIsland` invokes `MessageLog.makeMemory({ size: 1 })` once (`ensureMessageLogRecorder()`) so esbuild retains `MessageLog.js` in every consumer web bundle.
- **Island unmount ordering**: Always `Scope.close(islandScope, Exit.void)` *before* disposing the per-island debug channel (`islandDebug.dispose()`), catching any unmount rejection via `reportError`, and never fall back to a shared sink after `islandDisposed = true`—otherwise `MountEnded`/`Unmounted` entries leak into a phantom fallback session.
- **Error-handling & fault-isolation rules**:
  - Use `isChordUnavailableError` / `isChordFailedError` (structural `_tag` + `instanceof`) across web bundles so cross-bundle errors match reliably; preserve `PluginError.code` in `toChordError`.
  - Distinguish expected shutdown (`isExpectedTeardownError(err, signal)`: aborted signal, `aborted`, `released`, `AbortError`) from real failures — never swallow errors with `.catch(() => {})` or `Effect.catchCause(() => Effect.void)`.
  - On raw `MessageLog.Entry` (`Failed` / `LayerFailed`), `entry.component` is the `Component` object (`entry.component.definition.name`), not a string; observe `Failed`/`LayerFailed` even for `inspect: false` islands so DevTools UI crashes still reach `reportError` and render `<EffectIsland />`'s error fallback (`instance === 0` is the root component).
  - Isolate debug sink callbacks (`factory`, `attachIsland`, `record`, `dispose`) and post-commit server hooks (`rowFacts`, `onCommittedEvents`) so one broken observer never breaks sibling sinks or rejects an already-committed write.
  - In worker tools (`defineEffectTool`), rethrow when `context.abortSignal?.aborted === true` per Pi Roam's harness convention.

---

## 8. `@alchemy.run/domain` Sharp Edges

- **Direct rejections vs Effects**: In Effect 4.2, `Rejection` extends `Schema.TaggedError`, which satisfies `Effect.isEffect(x) === true`. Always check `isDirectRejection(raw, cmd)` *before* `Effect.isEffect(raw)` so synchronous `decide` functions returning `new MyRejection()` stay on the zero-fiber sync fast path.
- **`View.evolve` routing contract** (`@alchemy.run/domain/lib/internal.js`): `evolveView` checks `targetId(input.source) === targetId(input.key)`. Pass `{ name: aggregate.aggregateName, event, source: streamId, envelope, key: streamId }` (`source` = `streamId`, **not** the Aggregate class!).
- **Type inference without `any & X` collapse**: In TypeScript, `any & { domain: DomainThingMeta<Agg, ...> }` collapses to `any`, erasing `Agg`, `Views`, and `IdField`. Constrain functions like `domainThingWeb` against `{ readonly contract: Contract; readonly domain: DomainThingMeta<Agg, Views, Input, Events, IdField> }`.
- **Type extractors**: View state is `V["~state"]`; command args are `Omit<C["Type"], "_tag" | IdField>`; rejections are `R["Type"]`.

---

## 9. Testing Capabilities & Gotchas

- **Zero-React / Zero-DOM component tests**: Effect UI's `HtmlScene.make(Comp, props)` + `s.given(m => m, { queryName: ... })` + `s.type(HtmlLocator.label(...))` + `s.click(HtmlLocator.role(...))` + `s.fail(Cmd, err)` + `s.expect(HtmlLocator.role("alert")).toHaveText(...)` runs synchronously in ~18ms.
- **Real SQLite integration**: `@earendil-works/pi-roam/v1/testing` provides `kindServer`, `runTool`, `toolNames`, and `n.reload()`.
  - `n.things.make(...)` returns `ThingId` directly.
  - `runTool(part, name, args, ctx)` takes a `HarnessPart` (`{ tools }`) and returns a JSON `string`; `toolNames(part)` returns alphabetically sorted names.
  - `translationsFacet()`, `themesFacet()`, `localeChoiceFacet()`, `themeChoiceFacet()` are factory functions (`()`); `localeChoiceFacet` and `themeChoiceFacet` serve remote types (server-only, not on an unaddressed `pageHost`).
- **JSDOM + React 19 `<StrictMode>`**:
  - Polyfill `HTMLSlotElement.prototype.assign` in JSDOM so `BrowserHost`'s `Controllable.pause` Shadow DOM rendering succeeds.
  - Node's `t.after(...)` executes hooks in **FIFO** order (not LIFO!). Put React `root.unmount()` → `pageHost.close()` → `workerHost.close()` → `n.close()` → restore globals → `dom.window.close()` inside a single ordered `t.after` block so hosts always close cleanly with zero leaked handles.
