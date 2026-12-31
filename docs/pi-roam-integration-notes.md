# Pi Roam & Chord Integration Notes (Effect 4.2 + Effect UI)

Concrete, empirically verified technical mechanics behind integrating `effect@4.2.3`, `@alchemy.run/domain`, and Effect UI with `@earendil-works/pi-roam@1.12.0` / `@earendil-works/chord@1.12.0` (unmodified host).

## 1. Chord Bundler Rules & Subpath Discipline

Chord compiles plugin facets with esbuild (`bundle: true`, `format: "cjs"`, `target: "es2022"`, `minify: true`, `empty-import-meta: "error"`, `dynamic-import: false`). `FACET_EXTENSIONS` includes `.ts`, so pure `web.ts` facets compile natively with zero `.tsx` files.

### Restricted Barrel Imports

| Import | Chord `buildFacet` | Reason |
| :--- | :--- | :--- |
| `"effect"` | **FAIL** | Pulls `effect/dist/ConfigProvider.js` (`import.meta?.env`) -> `empty-import-meta` error. |
| `"effect/ConfigProvider"` | **FAIL** | Direct `import.meta?.env` usage. |
| `"@alchemy.run/domain"` / `"@alchemy.run/domain/Model"` | **FAIL** | Pulls `alchemy/Util/sha256` -> `alchemy/Output` -> `effect/ConfigProvider`. |
| `"effect/*"`, `"effect/ui"`, `"effect/ui/html"`, `"effect/ui/kit/*"` | **PASS** | Zero `import.meta`, zero `__dirname`/`__filename`, zero dynamic `import()`. |
| `"igouss-effect-ui/domain"` (15 direct `@alchemy.run/domain/*` subpaths) | **PASS** | Zero `ConfigProvider` edge. |

`biome.json` enforces these restrictions via `noRestrictedImports`, and `test/bundler.test.ts` runs real `discoverPlugins` + `buildFacet` on every plugin.

## 2. Server Concurrency: Native `Documents.line` & OCC

In Pi Roam's `thing-value.js`, every `plugin.thingValue(...)` creates a singleton host-lifetime local object backed by Chord's `Documents.tx`, which acquires `Documents.line` (a FIFO transaction queue with seal-fence and abort rollback). `valueHandle.update(fn, ctx)` passes the authoritative `stored.value` into `fn`.

- **Sync fast path:** `serveDomainThing` runs `tryExecuteDomainCommandSync` directly inside `valueHandle.update((rawCurrent) => ..., ctx)`. Throws roll back `self.tx` atomically. Zero semaphores and zero extra local objects are created.
- **Async OCC path:** When `decide` or any `transition` returns an `Effect`, it runs outside `self.tx` (with deterministic `Clock` bound to `nowUtc` and `CurrentThingCall`), then commits via a bounded CAS loop (`latest.version === baseRecord.version` inside `valueHandle.update`).
- **Optional `ManagedRuntime`:** When `options.layer` is provided, a single `contribute(host, ...)` local object hosts the runtime in `self.open(open, close)` and disposes it cleanly on unload/reload. When omitted, zero extra local objects are registered.
- **Domain kernel fidelity:** `execute.ts` checks `Cmd.events` declared tags, calls `ViewClass.evolve(state, { name, event, source, envelope, key })` (3-arg `HandlerContext`), enforces both `Aggregate.definition.invariants` and `Aggregate.definition.transitions`, and binds `Clock.Clock` to `nowUtc`.

## 3. Cross-Bundle Effect 4.2 Service Identity & Unified `AtomRegistry`

Effect 4.2 and Effect UI key `Context.Service`s by string keys and `Symbol.for(...)` markers (`Query.Cache`, `MessageLog`, `Renderer`, `AtomRegistry`, `PiChord`, `PortalRegistry`, `PiHost`, `PiI18n`, `PiSlots`, `PiLinks`, `PiRoute`, `PiViewport`, `PiPaneVisibility`), so separate Chord plugin bundles resolve cleanly against `igouss.effect-ui`'s shared `LiveHostTier`.

- `HostTierServices` includes `AtomRegistry.AtomRegistry` (`tier.atomRegistry`), shared by `PiI18n`, `PiSlots`, `PiViewport`, `PiPaneVisibility`, `PiRoute`, and consumer `UiAtom.share` keys.
- `PiI18n.languageShared`, `PiViewport.narrowShared`, `PiPaneVisibility.shownShared`, and `PiRoute.shared` expose literal-named `UiAtom.Shared` keys usable directly in `Html.component({ reads })`.

## 4. Schema Compilation (`toPiSchema` & `fromPiSchema`)

`toPiSchema` (`src/schema.ts`) calls `Schema.toJsonSchemaDocument(schema)` and normalizes recursively for Chord's strict contract vocabulary (`dist/contracts/snapshot.js`):

1. Strips `$schema`.
2. Maps `oneOf` -> `anyOf`.
3. Converts open records (`Schema.Record(Schema.String, V)`) into `patternProperties: { "^.*$": ... }`.
4. Closes struct objects (`additionalProperties: false`) when omitted or `true`.
5. Merges `doc.definitions` into `$defs`.

`fromPiSchema` / `piSchemaStruct` wrap pre-existing `@earendil-works/pi-schema` contracts as `Schema.declare` codecs with `DecodingServices = never` and `EncodingServices = never`.

## 5. `PiChord` (Watch, Call, Events) & 1-Wave Hydration

`PiChord` (`src/chord.ts` + `src/chord/{types,follow-probe,hold-table,watch-stream}.ts`) mirrors Pi Roam's `HeldStore` semantics with explicit immutable `Ref` state:

- **Watch (`state` -> `Query.StreamService`):** `WeakMap<Contract, Map<paramsKey, HoldEntry>>`, `HELD_LINGER_MS = 30_000`, `HELD_LINGER_CAP = 256`, `followMembers` probing, and $O(k)$ identity deduplication (`lastGranted === ref.granted && values.every(Object.is)`).
- **Call (`methods` -> `Command.Service`):** `keep` semantics protecting in-flight RPCs across reload drains, plus `ctx.abortSignal` bridged to fiber interruption.
- **Events (`EventMember` -> `Subscription`):** `PiChord.events` wraps `EventMember.on` (both hydrated and leased), paired with `defineChordSubscription` (`src/subscription.ts`).
- **Partial-read-safe hydration (`pinHydrated`):** `HydratedPinTable.watch` intercepts only when `read.every((m) => Object.hasOwn(pin.source.data, m))`; requests for unhydrated members transparently fall through to `watchChordHold`. `<EffectIsland />` keys pins with canonical `paramsKey(...)`.
- **Hot-reload drain:** `EffectUiHostLifecycle` observes the `Translations` registry and calls `tier.markReload()` whenever a web plugin rollout updates the page.

## 6. Localized Chord Errors (`src/errors.ts`)

`formatChordErrorMessage` preserves human-readable `error.message` strings (falling back to `details.message.key` only when `.message` is empty). `ChordUnavailableError`, `ChordFailedError`, `ChordRefusedError`, and `ChordInvalidParamsError` carry optional `i18n: LocalizedMessageDataSchema`. `renderChordError(error, i18n)` renders translated catalog text when available and otherwise falls back to `formatChordErrorMessage(error)`.

## 7. DOM, CSSOM, CSP, Keyboard, Selection & Extension Points

- `BrowserHost.mountEffect` always uses `head: false` and a React `useId()`-derived `key`.
- All styles live in static CSS (`src/kit/theme.css` + `src/kit/theme-overlays.css`) using Pi Roam's 491 `--semantic-*` tokens (`prefers-color-scheme` + `[data-color-scheme]`).
- Overlays use native `<dialog>.showModal()` / `showPopover()`; `[data-selectable]` integrates with Cmd+A; handled keys pass `{ preventDefault: true }`.
- `igouss.effect-ui-devtools` uses `panel: false` + authenticated `/chord` + Chord `events.controlRequested` (zero `srcdoc` iframes, zero loopback ports).

| Pi Roam Extension Point | Pure-`.ts` Registration Helper (`igouss-effect-ui/web`) |
| :--- | :--- |
| `thingPage` (`views`, `settings`, `status`, `make`, `face?`, `configuration?`, `hiddenLine?`) | `registerThingPage(self, target, config)` |
| `workspaceView` (`read?`, `area?`, `kinds?`, `nests?`, `keepMounted?`) | `registerWorkspaceView(self, config)` (auto-hydrates `props.held`!) |
| `appView` | `registerAppView(self, config)` |
| Custom React component slots (`ToolCards`, `EntryRenderers`, etc.) | `effectComponentView(component, options)` |
| Direct React boundary | `<EffectIsland component={...} props={...} hydrate={...} extraLayer={...} />` |
