# Pi Roam & Chord Integration Notes (Effect 4.2 + Effect UI)

Concrete, empirically verified technical mechanics behind integrating `effect@4.2.3`, `@alchemy.run/domain`, and Effect UI with `@earendil-works/pi-roam@1.12.0` / `@earendil-works/chord@1.12.0` (unmodified host).

## 1. Chord Bundler Rules & Subpath Discipline

Chord compiles plugin facets with esbuild using:

- `bundle: true`, `format: "cjs"`, `target: "es2022"`, `minify: true`
- `define: { __dirname: "__chord_plugin_dirname", __filename: "__chord_plugin_filename" }`
- `logOverride: { "empty-import-meta": "error" }`
- `supported: { "dynamic-import": false }`
- `FACET_EXTENSIONS = [".ts", ".tsx", ".js", ".mjs"]` (in `chord/dist/node/plugins/discover.js`) — pure `web.ts` facets are discovered and compiled natively with zero `.tsx` files.

### Restricted Barrel Imports (Why Subpaths Are Required)

| Import | Chord `buildFacet` | Reason |
| :--- | :--- | :--- |
| `"effect"` | **FAIL** | Pulls `effect/dist/ConfigProvider.js` (`import.meta?.env`) -> `empty-import-meta` error. |
| `"effect/ConfigProvider"` | **FAIL** | Direct `import.meta?.env` usage. |
| `"@alchemy.run/domain"` / `"@alchemy.run/domain/Model"` | **FAIL** | Pulls `alchemy/Util/sha256` -> `alchemy/Output` -> `effect/ConfigProvider`. |
| `"effect/Effect"`, `"effect/Layer"`, `"effect/Schema"`, `"effect/ui"`, `"effect/ui/html"`, `"effect/ui/kit/*"` | **PASS** | Zero `import.meta`, zero `__dirname`/`__filename`, zero dynamic `import()`. |
| `"igouss-effect-ui/domain"` (15 direct `@alchemy.run/domain/*` subpaths) | **PASS** | Re-exports `Aggregate`, `Command`, `Decision`, `Event`, `InMemory`, `Platform`, `Policy`, `Projection`, `Query`, `Rejection`, `RequestContext`, `Saga`, `Stream`, `View` with zero `ConfigProvider` edge. |

`biome.json` enforces these restrictions via `noRestrictedImports` (with overrides permitting root `@alchemy.run/domain` only in standalone `domain/**/*.ts` and `test/**/*.ts` story tests), and `test/bundler.test.ts` runs real `discoverPlugins` + `buildFacet` on every plugin.

## 2. Cross-Bundle Effect 4.2 Service Identity

Because Chord bundles dependencies per plugin (externalizing only `KINDS.web.hostPackages`), consumer plugins import `effect/*` and `effect/ui/*` directly at top level without any `defineEffectFeature((eui) => ...)` closure. Effect 4.2 and Effect UI key `Context.Service`s by deterministic string keys and `Symbol.for(...)` markers (`Query.Cache`, `MessageLog`, `Renderer`, `PiChord`, `PortalRegistry`, `PiHost`, `PiI18n`, `PiSlots`, `PiLinks`, `PiRoute`, `PiViewport`, `PiPaneVisibility`), so a consumer plugin's bundled Effect services resolve seamlessly against `igouss.effect-ui`'s shared `LiveHostTier`.

## 3. Schema Compilation (`toPiSchema` & `fromPiSchema`)

### `toPiSchema` (`effect/Schema` -> Chord JSON Schema)

Chord's `dist/contracts/snapshot.js` enforces a strict JSON Schema vocabulary and rejects open objects in method arguments (`argument objects must be closed (additionalProperties: false)`). `toPiSchema` (`src/schema.ts`) calls `Schema.toJsonSchemaDocument(schema)` and normalizes recursively:

1. Strips `$schema`.
2. Maps `oneOf` -> `anyOf`.
3. Converts open record objects (`Schema.Record(Schema.String, V)`, including `Schema.Record(Schema.String, Schema.Unknown)` where Effect 4 emits `{ type: "object" }`) into `patternProperties: { "^.*$": ... }` so Chord recognizes them as records.
4. Closes struct objects (`properties` present) by setting `additionalProperties: false` when omitted or `true` (Effect 4 emits `additionalProperties: true` for `Schema.Struct(...)`).
5. Merges `doc.definitions` into `$defs`.

Note: Chord's `schemaFingerprint(schema, name)` requires both arguments; `method(argsSchema, resultSchema)` takes two positional arguments in `@earendil-works/pi-roam/v1`.

### `fromPiSchema` / `piSchemaStruct` (`pi-schema` -> `effect/Schema`)

When consuming pre-existing `@earendil-works/pi-schema` contracts (like Pi Roam's standard things-layer contracts `Workspace`, `ThingsList`, `ManagedThingsList`, `SelectionList`, `Locate`, `TargetNames`, `Me`, `PublicBase` in `StandardQueriesLayer`), `fromPiSchema` builds a `Schema.declare<Static<S>>` with `DecodingServices = never` and `EncodingServices = never` (satisfying `Query.Service.NoServices`), using `checkValue` as guard and `equal` for structural equivalence.

## 4. `PiChord` Reference Multiplexing & 1-Wave Hydration

Chord's transport already deduplicates WebSocket wire holds across plugins (*"References share one wire hold"*). `PiChord` (`src/chord.ts` + `src/chord/{types,follow-probe,hold-table,watch-stream}.ts`) mirrors Pi Roam's internal `HeldStore` semantics using explicit immutable `Ref` / `StateRef` state:

- **Per-contract identity cache**: `WeakMap<Contract, Map<paramsKey, HoldEntry>>` — avoids cross-generation pinning or fingerprint mismatches while sharing wire holds.
- **Linger & reload**: `HELD_LINGER_MS = 30_000`, `HELD_LINGER_CAP = 256`; `markReload()` increments the reload generation and drains lingering entries without dropping active `keep` RPC calls.
- **Follow probing**: probes `followMembers` per contract and caches known non-followable members so reads never fail on non-followable state members.
- **1-wave hydration (`pinHydrated`)**: `registerThingPage` passes Pi Roam's `props.held` into `<EffectIsland hydrate={...} />`, which pins `(contract, params)` under a token-guarded `HydratedPinRecord` before mounting the island. `watch` emits immediately and follows live updates; `call` dispatches directly against the pinned capability map (`can[tick]` / `plain`) with **zero extra `host.hold(...)` calls**.
- **Reconnect & error mapping**: `RefState` transitions map cleanly to `Query.reconnecting` (preserving last snapshot with `waiting: true`), `Query.clearSuccess`, `ChordUnavailableError`, `ChordFailedError`, `ChordRefusedError`, and `ChordInvalidParamsError`.

## 5. DOM, CSSOM, CSP, Keyboard, Selection & Theme Parity

- **Embedded island mount (`BrowserHost.mountEffect`)**: always passes `head: false` (Pi Roam's `pi.chrome` stays sole owner of `document.title` and `<head>`) and a distinct `key` derived from React `useId()` (preventing accessibility ID collisions across repeated mounts).
- **Container-scoped delegation**: Effect UI attaches delegated capture event listeners to the island container element, not `document`.
- **Strict CSP (`style-src 'self'`, `connect-src 'self'`)**:
  - `effect/ui/html` writes inline positioning styles via CSSOM (`element.style`), not `<style>` elements or `style="..."` attributes.
  - All plugin styles live in static CSS (`src/kit/theme.css` and `src/kit/theme-overlays.css`).
  - `@effect/ui-devtools`'s stock `panel: true` `srcdoc` iframe and loopback port `127.0.0.1:4774` are blocked by Pi Roam's CSP; `igouss.effect-ui-devtools` uses `panel: false` + authenticated `/chord` + Chord `events.controlRequested`.
- **Native top-layer overlays**: `effect/ui/kit` `<dialog>.showModal()` and `showPopover()` render in the browser top layer, escaping Pi Roam's `overflow: hidden` panes cleanly.
- **Elanor design tokens**: `theme.css` consumes Pi Roam's 491 `--semantic-*` CSS custom properties, honoring both `prefers-color-scheme` and manual `[data-color-scheme="dark" | "light"]` overrides with zero JS theme wiring or remounts.
- **Text selection & keyboard**: `[data-selectable] { -webkit-user-select: text; user-select: text; }` integrates with Pi Roam's `reset.css` and Cmd+A (`pane-commands.tsx`); handled keys use `{ preventDefault: true }` so Pi Roam's bubbling `window` `key-dispatch.ts` does not double-handle them.

## 6. Host Package Guard & Extension Points

Pi Roam's `hostDependencyIn` check forbids placing `@earendil-works/pi-roam`, `react`, `react-dom`, `@earendil-works/elanor-react`, `marked`, or `@base-ui/react` in runtime `dependencies` or `optionalDependencies` (`test/bundler.test.ts` asserts this). Keep `@alchemy.run/domain` as an optional `peerDependency` + pinned `devDependency` so the Nix derivation stays pure-JS with `allowedReferences = [ ]` (no `z3-solver` or native addons shipped).

| Pi Roam Extension Point | Pure-`.ts` Registration Helper (`igouss-effect-ui/web`) |
| :--- | :--- |
| `thingPage` (`views`, `settings`, `status`, `make`) | `registerThingPage(self, target, { title, icon, layer?, views, settings, status, make })` |
| `workspaceView` | `registerWorkspaceView(self, { id, title, icon, read?, component, extraLayer? })` |
| `appView` | `registerAppView(self, { id, title, icon, component, extraLayer? })` |
| Custom React component slots (`ToolCards`, `EntryRenderers`, `GitHubPrActions`, etc.) | `effectComponentView(component, { mapProps?, islandKey?, route?, extraLayer?, onEmit? })` |
| Direct React boundary | `<EffectIsland component={...} props={...} hydrate={...} extraLayer={...} />` |
