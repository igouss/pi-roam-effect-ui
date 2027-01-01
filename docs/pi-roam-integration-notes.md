# Pi Roam & Chord Integration Notes

Empirically verified mechanics for running `effect@4.2.3`, `@effect/ui-devtools@4.2.3`, and optional `@alchemy.run/domain` inside `@earendil-works/pi-roam@1.12.0` / `@earendil-works/chord@1.12.0`.

## 1. Chord Bundler Rules

Chord bundles facets with esbuild (`bundle: true`, `format: "cjs"`, `target: "es2022"`, `empty-import-meta: "error"`, `dynamic-import: false`) and natively supports pure `.ts` `web.ts` facets.

- Never import `"effect"`, `"effect/ConfigProvider"`, `"@alchemy.run/domain"`, or `"@alchemy.run/domain/Model"` — they pull `import.meta?.env` and fail `empty-import-meta`.
- Always import direct subpaths (`effect/Effect`, `effect/Schema`, `effect/ui/html/Html`, `effect/ui/kit/Button`, `igouss-effect-ui/domain`).
- Never import `@effect/ui-devtools/DevTools` (embeds `srcdoc` iframe and `127.0.0.1:4774`, violating Pi Roam CSP). Use `@effect/ui-devtools/Inspector` over `/chord`.

## 2. Shared Wire Holds & `Query.Cache`

- Chord's page host shares one `RemoteObject` per `(contract, params)` across all references held on that host. When Pi Roam's `thingPage` holds a Thing and an Effect `watchHold` stream calls `host.hold(...)` for the same Thing, it attaches synchronously to the live `RemoteObject` with zero extra wire messages.
- Effect UI's `BrowserHost.mountEffect` creates a per-root `Query.Cache` by default, so `<EffectIsland />` wraps the mounted component in `Component.provide(component, [fullLayer])` to share the single page-wide `Query.Cache` across all sibling islands.
- `watchHold` executes `Query.reconnecting` (keeping the last snapshot with `waiting: true`) on transient drops and `Query.clearSuccess` before failing with `ChordUnavailableError` on denial/revocation.
- In Node.js/JSDOM tests, `HostTier` and `<EffectIsland />` provide `Scheduler.MixedScheduler` so `HtmlScheduler` never leaks ref'd `MessagePort` handles.

## 3. Host Lifecycle & `FacetHost`

- `defineFacet((host, self) => ...)` receives a declaration-time `FacetHost` (which has `.serve(...)`, not `.hold(...)` or `.registry(...)`).
- `igouss.effect-ui` therefore serves a `HostTierProvider` (`tierFor(pageHost)`) via `EffectUiHost` and watches `EffectUiDebugSinks` through `contribute(host, ..., (runtimeSelf) => ...)` using `runtimeSelf.registry(EffectUiDebugSinks)` and `runtimeSelf.open/close` disposal.
- `<EffectIsland />` acquires `provider.tierFor(useHost())` inside `useEffect` (never during React render) for full React 19 `<StrictMode>` compliance.

## 4. Schema Compilation (`toPiSchema` / `fromPiSchema`)

`src/schema.ts` prepares Effect 4 ASTs (marking `fromPiSchema` leaves and empty `Struct({})`, stripping `Undefined` from `Schema.optional(T)`) and normalizes `Schema.toJsonSchemaDocument` output to Chord's `contracts/snapshot.js` dialect:

- Collapses `Schema.Number`'s finite/non-finite union to `{ type: "number" }`.
- Maps `Schema.Never` to WeakMap-safe `{ allOf: [false] }`.
- Converts open `Record(String, V)` to `patternProperties: { "^.*$": V }` and `StructWithRest` to closed objects with negative-lookahead `patternProperties`.
- Closes object schemas (`additionalProperties: false`), maps `oneOf -> anyOf`, and strips unsupported keywords (`$schema`, `contentMediaType`, `contentEncoding`).
