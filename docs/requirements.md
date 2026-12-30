# Requirements & Technical Specification: `pi-roam-effect-ui` (`igouss.effect-ui`)

**Status:** Living specification for implementation in a dedicated session
**Companion document:** [Research Findings — Effect UI & Pi Roam Integration](research-findings.md)

---

## 1. Purpose & Vision

Build **`igouss.effect-ui`**, a **Shared Runtime Pi Roam Plugin** and idiomatic **Effect 4.2 + Effect UI (`effect/ui`, `effect/ui/html`, `effect/ui/kit`)** integration platform for custom Pi Roam plugins.

With this platform:
- **`igouss.effect-ui`** is installed once on Pi Roam (just like `igouss.webhooks`) and bundles `effect/*`, `effect/ui`, `effect/ui/html`, curated `effect/ui/kit` primitives, Elanor-tokenized `theme.css`, and the Chord/Pi Roam bridge **exactly once** (~250–270 KB gz total, cached by `/sw.js`).
- **Consumer plugins** (`igouss.pr-arch-review`, `igouss.github`, `igouss.webhooks`, `igouss.arbiter`, etc.) declare `"requires": ["igouss.effect-ui"]`, import only the tiny type-only `igouss-effect-ui/contract.web` (~1 KB gz), keep their own web bundles to **~2–10 KB gz**, and write **zero React application logic**—no `useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, `useHeld`, or `useAction`.

### Goals
- **Zero bundle duplication across plugins**: One copy of `effect/ui`, curated `effect/ui/kit`, and `theme.css` per page regardless of how many `igouss.*` plugins use Effect UI.
- **Idiomatic Effect first**: Explicit typed errors (`Schema.TaggedErrorClass`), explicit dependencies (`Context.Service` / `Layer`), pure `update` state machines, declarative `Query.StreamService` live sync, and cancellable `Command.Service` RPCs.
- **Cross-plugin shared sync & zero generation leaks**: Two-tier runtime scoping—one shared `PiChord` wire-hold cache & `AtomRegistry` across plugins, with isolated per-consumer `Query.Cache` / `Scope` lifecycles that garbage-collect cleanly on hot-reload (`RemountAtApplies`).
- **Native Pi Roam integration**: Works inside every Pi Roam UI extension point (`thingPage`, `workspaceView`, `appView`, `settings`, `status`, `make`, `sidePart`, `requestForm`, `CodingRailSections`, and custom registries like `GitHubPrActions`).
- **Bidirectional interop**: Supports embedding Pi Roam React components (`<HostedView>`, `<Settings>`, `<TextEditor>`, `<CodeText>`, `<Markdown>`, and third-party contributed React actions) inside Effect UI layouts via `createPortal`.
- **Single source of truth for schemas**: Bridge `@earendil-works/pi-schema` contracts from `contract.ts` into `effect/Schema` without duplicating DTO definitions.
- **Native visual parity**: Style `effect/ui/kit` primitives with Pi Roam's 491 `--semantic-*` Elanor design tokens in static CSP-compliant CSS.
- **Agent- and test-first**: Fast headless tests using `effect/ui/testing` (`Story`, `Scene`, `TestQuery`) and `effect/ui/html/testing` (`HtmlScene`) via `createTestEffectUi()` without launching React or a browser, plus real Chord `buildFacet` & browser verification.

### Non-Goals
- Replacing Pi Roam's core shell (`pi.chrome`, `pi.coding`, `pi.transcript`) or forking `@earendil-works/pi-roam`.
- Building a separate standalone web server outside Pi Roam's plugin system (though Effect UI components written as `(eui) => ...` factories remain naturally surface-portable if a standalone web/native/TUI shell is ever added later).
- Requiring React component wrappers for internal UI composition inside a plugin.

---

## 2. Repository & Multi-Plugin Package Layout

`pi-roam-effect-ui` uses Pi Roam's **multi-plugin repository layout (Layout C)** (`"chord": { "plugins": ["plugins/effect-ui", "plugins/effect-ui-devtools"] }` in `package.json`). This keeps `effect` and `@effect/ui-devtools` locked to the exact same version (required by `@effect/ui-devtools`), ships both plugins from one git source (`github:igouss/pi-roam-effect-ui`), allows toggling `igouss.effect-ui-devtools` on/off independently in Pi Roam's Plugins tab, and exports `./contract.web` and `./testing` for consumer plugins:

```text
pi-roam-effect-ui/
├── package.json                  # "chord": { "plugins": ["plugins/effect-ui", "plugins/effect-ui-devtools"] }
│                                 # Exports "./contract.web", "./testing"; deps: { "effect": "4.2.3", "@effect/ui-devtools": "4.2.3" }
├── tsconfig.json                 # Extends @earendil-works/pi-roam/tsconfig.plugin.json
├── biome.json                    # Extends @earendil-works/pi-roam/biome.plugin.json + bans "effect" barrel
├── plugins/
│   ├── effect-ui/                # Plugin 1: igouss.effect-ui (default: "on", icon: "layers")
│   │   ├── plugin.json           # Manifest ("name": "igouss.effect-ui", "icon": "layers", "default": "on")
│   │   ├── plugin.ts             # export const effectUiPlugin = plugin("igouss.effect-ui")
│   │   ├── README.md             # Pure CommonMark plugin docs
│   │   ├── CHANGELOG.md
│   │   ├── contract.web.tsx      # TINY consumer entry (~1 KB runtime): EffectUi types, EffectUiPlatform & EffectUiDebugSinks registry tokens, defineEffectFeature, <EffectIsland />, typed view factories (ZERO runtime effect imports!)
│   │   ├── web.tsx               # Bundles effect/ui ONCE, serves EffectUiPlatform & EffectUiDebugSinks registries, registers pageHold lifecycle, imports kit/theme.css
│   │   └── messages.ts           # Plugin translations (fallback/error messages)
│   └── effect-ui-devtools/       # Plugin 2: igouss.effect-ui-devtools (default: "off", icon: "monitoring")
│       ├── plugin.json           # Manifest ("name": "igouss.effect-ui-devtools", "icon": "monitoring", "default": "off", "requires": ["igouss.effect-ui"])
│       ├── plugin.ts             # export const effectUiDevtoolsPlugin = plugin("igouss.effect-ui-devtools")
│       ├── README.md             # Pure CommonMark plugin docs
│       ├── CHANGELOG.md
│       ├── contract.ts           # Chord remote contract for streaming MessageLog.Wire batches & control commands over /chord
│       ├── server.ts             # Server-side @effect/ui-devtools/Inspector + optional /x/igouss.effect-ui-devtools/viewer route (with route-level CSP)
│       ├── worker.ts             # Pi Roam Code Mode agent tools (igouss__effect_ui_devtools__*)
│       ├── web.tsx               # Contributes sink to EffectUiDebugSinks, WebMCP (panel: false, document.modelContext), ⌘K "Open Effect UI Inspector", CSP-safe native inspector modal/sidePart
│       └── messages.ts           # DevTools UI translations
├── src/
│   ├── platform.ts               # Builds the live EffectUi runtime namespace + lazy LiveHostTier (PiChord / AtomRegistry / PiI18n / PiMessageLog / DebugSinks fanout)
│   ├── schema.ts                 # fromPiSchema() bridge (@earendil-works/pi-schema -> effect/Schema, R = never)
│   ├── errors.ts                 # Typed ChordFailure tagged errors (Unavailable, Failed, Refused, InvalidParams)
│   ├── chord.ts                  # Shared PiChord service (WeakMap<Contract, ...> ref-counted holds, followMembers, 30s linger, keep, AbortSignal, reloadState drain)
│   ├── query.ts                  # defineChordHoldQuery, 4-state view helper, defineThingQuery, WorkspaceQuery, ThingsListQuery, ManagedThingsListQuery, SelectionListQuery, LocateQuery, TargetNamesQuery, MeQuery, PublicBaseQuery
│   ├── command.ts                # defineChordCommand (tick-gated RPCs, keep, fiber cancellation -> AbortSignal, optimistic patches)
│   ├── services/
│   │   ├── host.ts               # PiHost service (raw Chord Host<PiRoamPrincipal>)
│   │   ├── links.ts              # PiLinks service + navigation Commands (OpenLink, ReplaceLink, href)
│   │   ├── route.ts              # PiRoute service + ViewRoute<P> Commands & Atom
│   │   ├── slots.ts              # PiSlots service + pageSlotAtom() wrapping slotOf()
│   │   ├── i18n.ts               # PiI18n service + language Atom wrapping followActiveLanguage()
│   │   ├── environment.ts        # PiViewport (narrow viewport) & PiPaneVisibility (usePaneShown) Atoms
│   │   └── logging.ts            # PiMessageLog layer -> Pi Roam reportError / reportWarning + EffectUiDebugSinks fanout
│   ├── portal.ts                 # ReactSlot Mount.make() + PortalRegistry service for Effect UI -> React embedding
│   ├── kit/
│   │   ├── curated.ts            # Curated subset of effect/ui/kit re-exports (~15-20 primitives to keep bundle ~260 KB gz)
│   │   ├── theme.css             # Static CSP-safe Elanor-tokenized styles + [data-selectable] rule (loaded ONCE by plugins/effect-ui/web.tsx)
│   │   └── primitives.ts         # Styled helpers: UiButton, UiIconButton, UiTitleRow, UiRowList, UiSearchField, UiConfirmPopover, UiConfirmSheet, UiField, UiTextInput, UiTextArea, UiSelect, UiStack, UiRow, UiCard, UiBadge, UiDialog, UiDrawer, UiPopover, UiMenu, UiLoadingStatus, UiErrorLine, UiNotAvailable, UiEmptyState
│   └── testing/
│       ├── index.ts              # createTestEffectUi(), makeTestPiLayer()
│       ├── mock-chord.ts         # In-memory PiChord + controlled stream/grant/failure test doubles
│       └── mock-services.ts      # Test layers for PiLinks, PiSlots, PiI18n, PiRoute, PiViewport
├── examples/
│   └── smoke-consumer/           # Minimal consumer plugin proving ~2-10 KB gz bundle, zero runtime effect import, CSP, portals, hot-reload
└── test/
    ├── schema.test.ts
    ├── chord.test.ts
    ├── query-command.test.ts
    ├── runtime-reload.test.ts
    ├── devtools.test.ts          # Inspector ingestion, causal chains, redaction, WebMCP registration/teardown, agent tool contract tests
    ├── island.test.tsx           # Component / DOM / portal / key-isolation / StrictMode / theme & viewport continuity tests
    └── bundler.test.ts           # Runs Chord's buildFacet() on igouss.effect-ui, igouss.effect-ui-devtools, AND smoke-consumer (asserting 0 errors & consumer bundle < 20 KB gz!)
```

---

## 3. Functional Requirements

### FR-1: Shared Runtime Plugin (`igouss.effect-ui`) & Two-Tier Lifecycle
- **FR-1.1 (Single Runtime Registry)**:
  - `contract.web.tsx` defines `EffectUiPlatform = effectUiPlugin.registry<EffectUiPlatformApi, EffectUiPlatformApi | undefined>("platform", { version: 1 })`.
  - `contract.web.tsx` MUST contain **zero runtime imports** of `"effect"` or `"effect/*"` (strictly `import type` only), so consumer plugins importing `igouss-effect-ui/contract.web` never bundle `effect`.
  - `web.tsx` calls `host.serve(EffectUiPlatform, { compose: (table) => table[0]?.value })` and contributes the `EffectUiPlatformApi` containing:
    - Effect core & UI namespaces (`Effect`, `Layer`, `Schema`, `Scope`, `Stream`, `Option`, `Cause`, `Duration`, `Ui`, `Html`, `Kit`, `UiSchema`, `Query`, `Command`, `Subscription`, `UiAtom`, `Mount`, `BrowserHost`)
    - Pi Roam bridge helpers (`fromPiSchema`, `defineChordHoldQuery`, `defineThingQuery`, `defineChordCommand`, standard things-layer queries, `pageSlotAtom`, `ReactSlot`, `UiPrimitives`)
    - Internal mount engine (`mountIsland(options)`) used by `<EffectIsland />`.
- **FR-1.2 (Lazy Shared Page-Wide Tier + `pageHold` Lifecycle)**:
  - `EffectUiPlatform.getOrCreateHostTier(host)` creates **one shared `LiveHostTier`** per Chord `Host` **lazily on first access** (cached in a `WeakMap<Host, LiveHostTier>`), eliminating any mount-order race between `pageHold` and the first consumer `<EffectIsland />`.
  - `web.tsx` registers one `pageHold(self, EffectUiHostLifecycle)` component that attaches `reloadState(host)` drain & teardown hooks (and pre-warms `PiI18n`), disposing cleanly in `useEffect` cleanup when `igouss.effect-ui` unloads or reloads.
  - `LiveHostTier` holds:
    - One shared **`PiChord`** service (keyed by `WeakMap<Contract, Map<paramsKey, Entry>>`—**never** sharing a `Contract` object across plugin generations)
    - One shared **`AtomRegistry`** (for `PageSlot`s and `PiI18n`)
    - One shared **`PiI18n`** active-language follower
    - One shared **`PiMessageLog`** error reporter
- **FR-1.3 (Per-Consumer Feature Composition & Zero Generation Leaks)**:
  - Provide **`defineEffectFeature((eui: EffectUi) => T)`** backed by `WeakMap<EffectUiPlatformApi, T>` so consumer plugins compose components, queries, and commands cleanly across files (`otherFeature.get(eui)`), remain 100% independent of Chord's plugin-path evaluation order, build once per platform generation (never per render), and GC automatically on reload.
  - Pure view helpers (`(h: Html.H<Msg>, ...) => ...`), `Model` types, and domain logic remain normal top-level functions outside `defineEffectFeature`.
  - Consumer-specific `Query.Cache` and `Command.Service` layers live in a **per-consumer child runtime / island `Scope`** stacked on top of the shared `LiveHostTier` (`PiChord`, `AtomRegistry`, `PiI18n`). When a consumer plugin reloads via `RemountAtApplies`, its child `Query.Cache` and `Scope` dispose completely without leaking closures into `igouss.effect-ui`.
- **FR-1.4 (Graceful Degradation)**:
  - If `igouss.effect-ui` is disabled or still loading (`useRegistry(EffectUiPlatform) === undefined`), `<EffectIsland />` renders a clean non-crashing fallback (`null` while loading, or a concise message if the registry is unavailable).

### FR-2: Shared `PiChord` Service & Reference Lifecycle
- **FR-2.1**: Expose `PiChord` as an Effect `Context.Service` wrapping Chord's `Host<PiRoamPrincipal>`.
- **FR-2.2**: Implement reference deduplication keyed by **`WeakMap<Contract, Map<paramsKey, Entry>>`** (by `Contract` object identity, matching Pi Roam's `HeldStore`—since Chord's transport layer already shares one WebSocket wire hold across different plugins' copies of a contract via *decision: "References share one wire hold"*, keying by `WeakMap<Contract, ...>` guarantees single-wire-hold deduplication **without** pinning retired plugin generations or causing fingerprint mismatches!) with:
  - Reference counting across active watchers and in-flight calls.
  - 30-second linger (`HELD_LINGER_MS = 30_000`, cap `256`, or `0` for `linger: false` contracts) drained on `reloadState(host)`.
  - Dynamic `followMembers(ref, members)` lease merging when multiple watchers follow different member sets of the same object.
  - `keep(ref)` semantics: an in-flight RPC increments the reference count until it settles, ensuring navigating away mid-mutation never drops a deliberate save unless the Effect fiber itself is explicitly interrupted.
- **FR-2.3**: Map Chord's `RefState` (`loading`, `live`, `failed`, `ended`) and `ChordError` codes into typed `Schema.TaggedErrorClass` errors:
  - `ChordUnavailableError` (`forbidden`, `forbidden/revoked`, `not_found`, `released/ended`, with optional `why`)
  - `ChordFailedError` (transient/broken/waiting failure with `code`, `reason`, `message`, `retryable`)
  - `ChordRefusedError` (method/action refusal returned to a caller)
  - `ChordInvalidParamsError` (contract schema refusal)
- **FR-2.4**: Expose `retry(Contract, params)` to invoke `ref.retry()` on a failed reference.
- **FR-2.5**: Observe `ref.granted` changes and member `Watchable` updates in a single coherent stream without tearing down the underlying reference.

### FR-3: Reactive Reads via `Query.StreamService`
- **FR-3.1**: Provide `defineChordHoldQuery(options)` building a typed `Query.StreamService` backed by `PiChord`:
  - Emits **pure `Schema`-serializable snapshots**: `{ readonly data: ReadData, readonly can: Record<TickName, boolean> }` (never live JS closures).
  - Defaults `idleTimeToLive` to `"30 seconds"` (configurable; `0` for `linger: false` contracts).
  - Supports `prefetch(args)` for pre-holding on `pointerdown`.
  - Signals `reconnecting` when `RefState` transitions from `live` back to `loading` so watchers preserve the last rendered value with `waiting: true`.
  - Fails with `ChordUnavailableError` / `ChordFailedError` when denied, revoked, ended, or broken.
- **FR-3.2**: Provide built-in query factories for Pi Roam's standard things-layer contracts (from `@earendil-works/pi-roam/v1`):
  - `defineThingQuery(Kind, { name, read, schema })` -> `Kind.contract` with `paramsOf(workspace, thing)`
  - `WorkspaceQuery`, `ThingsListQuery`, `ManagedThingsListQuery`, `SelectionListQuery`, `LocateQuery`, `TargetNamesQuery`, `MeQuery`, `PublicBaseQuery`
- **FR-3.3 (Mode A vs. Mode B Data-Acquisition Boundary)**:
  - **Mode A — 1-Wave `thingPage` Handoff (default for `thingPage` views, `settings`, and `status`)**: Declare `read: [...]` on `thingPage`; `effectThingView` / `effectSettingsView` / `effectStatusView` reads each declared field of `held.data` once at the thin React boundary (satisfying Pi Roam's `read-tracker.ts` with zero unused-read warnings) and forwards pure `{ data, can }` snapshots into the Effect UI root via `root.setProps`—achieving 1-wave latency with zero duplicate holds.
  - **Mode B — Effect-Native `Query.StreamService` over `PiChord`**: Use for all secondary, dynamic, or cross-thing reads (`ThingsList`, `Workspace`, `TargetNames`, `PrArchReviewer` inside `GitHubPrActions`, `appView`, `sidePart`, `CodingRailSections`).
- **FR-3.4 (4-State Query View & Passive Pane Opening)**:
  - Provide a canonical 4-state `Query.StreamService` view helper that explicitly distinguishes **loading** (`UiLoadingStatus` / `WorkingMark`), **empty** (`UiEmptyState`), **refused read** (`ChordUnavailableError` -> `UiNotAvailable`), and **failure** (`ChordFailedError` -> `UiErrorLine`).
  - Opening a pane must be passive: component `init` subscribes to `Query.StreamService` reads only and never fires a mutating `Command.Service` or background sync on mount.
  - Observability/status views should show when a reading was sampled and represent missing readings as explicit gaps rather than `0`.

### FR-4: Typed Mutations via `Command.Service`
- **FR-4.1**: Provide `defineChordCommand(options)` wrapping `Command.Service`:
  - Acquires/keeps the target Chord reference via `PiChord`, checks the required tick via `withTicks` (encapsulated inside `PiChord`), and invokes the method.
  - Bridges Effect fiber interruption into an `AbortController` passed to Chord via `withAbortSignal(BACKGROUND_CONTEXT, controller.signal)`.
  - Catches `isChordError` refusals and fails with typed `ChordRefusedError` / `ChordUnavailableError` (or custom domain errors via a mapper).
  - Supports Effect UI's native `optimistic` (`MyHoldQuery.patch(args, fn)`) and `invalidates` options.
- **FR-4.2**: Support both single-flight (busy-guarded, equivalent to `action.run`) and overlapping/latest-wins (fiber-interrupting, equivalent to `action.overlap` + abort) command patterns cleanly.

### FR-5: Schema Interoperability (`@earendil-works/pi-schema` ↔ `effect/Schema`)
- **FR-5.1**: Provide `fromPiSchema<S extends PiSchema>(piSchema: S, options?: { identifier?: string })` returning an `effect/Schema` codec typed as `Static<S>` with `R = never` (satisfying `Query.StreamService`'s `Service.NoServices` constraint):
  - Uses `compile(piSchema)` for runtime validation and `pi-schema`'s `equal` for structural equivalence.
  - Encodes/decodes as JSON pass-through so `MessageLog`, DevTools, and `Story` tests serialize Chord values cleanly.
- **FR-5.2**: Provide helper constructors for deriving `args` / `success` schemas directly from `contract.ts` definitions.

### FR-6: Pi Roam Platform Services (`PiLinks`, `PiRoute`, `PiSlots`, `PiI18n`, `PiViewport`, `PiPaneVisibility`)
- **FR-6.1 (`PiLinks`)**: Wraps `useLinks()`—pure `href(target, to?)` for `<a href>` (intercepted by `followLinks` + respecting `LinkBase`) and silent `OpenLink` / `ReplaceLink` `Command`s.
- **FR-6.2 (`PiRoute`)**: Per-island service wrapping `ViewRoute<P>`—reactive `value` + `GoRoute` / `ReplaceRoute` `Command`s. Must **never** mount `BrowserRouter` inside an island.
- **FR-6.3 (`PiSlots`)**: Wraps `slotOf(host, PageSlot, part)` via `pageSlotAtom(slot, part)` (including `ready` for stored slots awaiting `Me`), enabling live state sharing with both Effect UI and React views across reloads.
- **FR-6.4 (`PiI18n`)**: Wraps `followActiveLanguage(host)` and `renderMessage` into a reactive `UiAtom` translator for any `defineMessages` catalog.
- **FR-6.5 (`PiViewport` & `PiPaneVisibility`)**: Reactive `UiAtom<boolean>`s bridged from `useNarrowViewport()` and `usePaneShown()`.

### FR-7: Thin React Mount Adapters (`contract.web.tsx`)
- **FR-7.1 (`<EffectIsland />`)**:
  - Reads `EffectUiPlatform` via `useRegistry(EffectUiPlatform)` and creates a child `Scope` **synchronously** (`Effect.runSync(Scope.make())`) inside `useEffect`, forking `BrowserHost.mountEffect(component, props, el, { head: false, key, onEmit, fallback })` within that `Scope`.
  - Always generates a distinct `key` via React `useId()` (optionally suffixed with a domain ID) to prevent accessibility ID collisions across repeated mounts.
  - Updates props via `root.setProps(nextProps)` **without** remounting.
  - Keeps volatile React callbacks (`onEmit`, `onState`, `links`, `route`) in stable refs so parent re-renders never trigger unmount/remount.
  - Runs `Scope.close(scope, Exit.void)` in `useEffect` cleanup—atomically interrupting in-flight mounts and running all finalizers (preventing React 19 StrictMode double-mount races, target-switch leaks, and `RemountAtApplies` leaks).
- **FR-7.2 (Typed Pi Roam View Factories)**:
  - `effectThingView`, `effectSettingsView`, `effectStatusView`, `effectMakeForm`, `effectWorkspaceView`, `effectAppView`, `effectSidePart`, and generic `effectView` (for `requestForm`, `CodingRailSections`, `HomeParts`, `PiSettings`, `GitHubPrActions`, etc.).
- **FR-7.3 (Declarative Chrome & ⌘K Hooks)**:
  - Optional wrapper config allowing an Effect UI root to emit `TitleBarTitle`, `useChrome(visible)`, or register `useCommand` (⌘K) bindings that dispatch typed `Message`s via `root.send(msg)`.

### FR-8: Bidirectional React Portal Slot (`ReactSlot`)
- **FR-8.1**: Provide `PortalRegistry` (managed by `<EffectIsland />`) and `ReactSlot` (`Mount.make`).
- **FR-8.2**: Placing `h.div.onMount(ReactSlot({ id }))` inside an Effect UI view portals the mapped React node via `createPortal(node, el)` into that DOM node, preserving all React ancestor contexts (`HostProvider`, `ViewHostProvider`, `MarkdownEnginesProvider`, `CodeTokenizerContext`, `CommandScope`).
- **FR-8.3**: Removing the element from the Effect UI view cleanly removes the portal on `Mount` finalization.
- **FR-8.4**: Supports embedding contributed registries (`GitHubPrActions`), Pi Roam's `WorkingMark` (`@earendil-works/pi-roam/v1/web/transcript`, with a pure-CSS 6-dot fallback if `pi.transcript` is disabled), and Pi Roam base components (`<HostedView>`, `<Settings>`, `<AddThing>`, `<TextEditor>`, `<CodeText>`, `<Markdown>`).

### FR-9: Observability, Error Reporting & `@effect/ui-devtools` Hook
- **FR-9.1**: `PiMessageLogLayer` intercepts `Failed` and `LayerFailed` entries, formats the `Cause`, and calls Pi Roam's `reportError(what, error)`.
- **FR-9.2**: Default styled `fallback` renderer matching Pi Roam's `ErrorLine` styling.
- **FR-9.3**: Optional dev-mode `MessageLog.makeMemory({ capacity })` fanout for debugging messages/model state.
- **FR-9.4 (`EffectUiDebugSinks` Extension Hook for `@effect/ui-devtools`)**:
  - `igouss.effect-ui` exposes a Chord Web Registry `EffectUiDebugSinks` allowing an optional companion plugin (`igouss.effect-ui-devtools`) to attach both a `MessageLog` sink (fanned out with `PiMessageLogLayer` via `MessageLog.fanoutAll`) and a `BrowserHost.Controllables` registry (combined via `controllablesAll`), with **zero bundle or runtime overhead** when no DevTools plugin is installed/enabled.
  - Consumer plugins and islands require zero changes to participate in DevTools inspection, Pick, Time travel, or agent inspection—every mounted `<EffectIsland />` automatically reports to the shared `MessageLog` and registers with `Controllables`.
- **FR-9.5 (Companion `igouss.effect-ui-devtools` Plugin — Planned in Phase 6)**:
  - Co-located in the same multi-plugin repository (`plugins/effect-ui-devtools`, `"icon": "monitoring"`, `"default": "off"`, `"requires": ["igouss.effect-ui"]`) so `effect` and `@effect/ui-devtools` stay strictly version-locked and everyday pages carry zero DevTools bundle weight when switched off.
  - **Do NOT mount** `@effect/ui-devtools`'s stock `DevTools.layer({ panel: true })` `srcdoc` iframe (blocked by Pi Roam's `style-src 'self'` CSP) or loopback server `127.0.0.1:4774` (blocked by `connect-src 'self'` CSP).
  - **Server + Agent Tools (`server.ts` / `worker.ts`)**: When enabled for a tab (opt-in toggle via ⌘K or Preferences), stream encoded `MessageLog.Wire` batches over a Chord remote contract on `/chord` into `@effect/ui-devtools/Inspector` on the server, and expose native Pi Roam Code Mode agent tools (`igouss__effect_ui_devtools__*`: `list_sessions`, `list_instances`, `list_entries`, `count_entries`, `get_entry`, `get_chain`, `get_state`, `diff_state`, `find_instances`, `get_picked`, plus explicit opt-in `show_entry` / `resume` / `dispatch`). Respects `Schema.Redacted` placeholders and Pi Roam's authentication/permissions remotely and over Tailscale.
  - **First-Class WebMCP (`document.modelContext`)**: Enable `DevTools.layer({ panel: false, webMcp: { dispatch } })` inside `igouss.effect-ui-devtools/web.tsx` whenever `document.modelContext` exists in the browser (`panel: false` skips the CSP-blocked `srcdoc` iframe). Registers all 15 read/control `effect_ui_*` tools (annotated `{ debugging: true }`) for automatic discovery by `chrome-devtools-mcp --categoryExperimentalThirdParty` and WebMCP-capable browsers; `effect_ui_dispatch` is gated behind an explicit Preferences / ⌘K toggle (off by default). All registered tools automatically unregister via `Effect.abortSignal` when the DevTools layer closes on plugin disable or `RemountAtApplies`.
  - **Human Inspector UI**: Provide a CSP-safe native Pi Roam inspector (`modalRouteView` opened via ⌘K **"Open Effect UI Inspector"** or session `sidePart`, built in Effect UI with `MessageLog.noop` + static `theme.css` + CSSOM Pick highlight) and/or serve `@effect/ui-devtools/dist/viewer.html` on `/x/igouss.effect-ui-devtools/viewer` with its own route `Http` CSP over same-origin WebSocket.

### FR-10: Styling, Curated `effect/ui/kit` Elanor Theme & Packaging
- **FR-10.1**: `igouss.effect-ui/web.tsx` loads **one** static, CSP-compliant `theme.css` styling `effect/ui/kit` primitives using Pi Roam's 491 `--semantic-*` Elanor tokens (automatically honoring both `prefers-color-scheme` and Pi Roam's manual `[data-color-scheme="dark"]` / `[data-color-scheme="light"]` overrides; zero inline `<style>` tags; verified `effect/ui/html` writes inline styles via CSSOM under `style-src-attr 'none'`). Preserve original colours of embedded images and documents. Include `[data-selectable] { -webkit-user-select: text; user-select: text; }` so both mouse selection (including Safari) and Pi Roam's Cmd+A (`pane-commands.tsx`) work automatically on read-only panes.
- **FR-10.2 (Rule of Two)**: Curate ~15–20 core `effect/ui/kit` primitives first (`Button`, `Input`, `Checkbox`, `Switch`, `Select`, `Combobox`, `Field`, `Fieldset`, `Form`, `Dialog`, `AlertDialog`, `Drawer`, `Popover`, `Menu`, `ContextMenu`, `Tooltip`, `Tabs`, `Accordion`, `Collapsible`, `ScrollArea`, `Separator`) to keep the single shared runtime plugin around ~250–270 KB gz. Keep specialised UI local to a consumer plugin until at least two plugins need it, then extract the shared primitive together with its styles.
- **FR-10.3 (Host-Aligned Primitives, Accessibility & Selection)**:
  - Provide styled helpers mirroring Pi Roam's host control vocabulary: `UiButton` (`pending` state for actions), `UiIconButton` (TypeScript-required translated `ariaLabel`), `UiTitleRow` (omitting repeated headings when the session tab or phone strip already names the pane), `UiRowList` (`UiCheckRow`, `UiSwitchRow`, `UiPickRow`, `UiValueRow`, `UiRowNote`), `UiSearchField` (required translated `clearLabel`, `autoFocus={false}` by default), `UiConfirmPopover` (row-anchored) / `UiConfirmSheet` (unanchored), `UiField`, `UiTextInput`, `UiTextArea`, `UiSelect`, `UiStack`, `UiRow`, `UiCard`, `UiBadge`, `UiDialog`, `UiDrawer`, `UiPopover`, `UiMenu`, `UiLoadingStatus` (bridging Pi Roam's `WorkingMark` from `@earendil-works/pi-roam/v1/web/transcript` paired with a translated label for data loads), `UiErrorLine`, `UiNotAvailable`, and `UiEmptyState`.
  - Apply `{ preventDefault: true }` on handled navigation/dismissal keys so Pi Roam's `key-dispatch.ts` does not double-handle them. On row deletion, move focus to the next row or section heading rather than dropping focus to `<body>`.
  - For read-only panes, mark visible content regions with `data-selectable` while keeping interactive toolbars and controls outside the selectable region.
- **FR-10.4 (Manifest Icon & Pure-CommonMark README)**:
  - Declare distinct semantic `"icon"` tokens from Pi Roam's verified `PLUGIN_ICONS` table in each plugin's `plugin.json` (`"layers"` for `igouss.effect-ui`, `"monitoring"` for `igouss.effect-ui-devtools`), never omitting it to fall back to `"shapes"`.
  - Keep plugin `README.md` pure text CommonMark (no inline `<svg>`/HTML and no external `https://` image URLs, which Pi Roam's plugin viewer and CSP strip/block).

### FR-11: Testing Harness (`igouss-effect-ui/testing`)
- **FR-11.1**: Export `createTestEffectUi()`, `makeTestPiChord()`, and `makeTestPiLayer()` so consumer plugins can test `makeXxxView(testEui)` directly in `npm test` with zero React and zero browser.
- **FR-11.2**: Support all 3 testing tiers:
  1. **Headless logic tests** (`Story` / `TestQuery` + `TestClock`)
  2. **HTML component tests** (`HtmlScene` / `HtmlLocator`)
  3. **Pi Roam integration & bundler tests** (`buildFacet` on both `igouss.effect-ui` and `examples/smoke-consumer`, plus React `<EffectIsland />` mount/unmount/portal/reload tests under `@earendil-works/pi-roam/v1/testing/register`).

---

## 4. Non-Functional Requirements

- **NFR-1 (Chord Bundler Compliance & Size Budget)**:
  - Inside `igouss.effect-ui`: strictly Effect subpath imports (`effect/Effect`, `effect/Layer`, etc.); never `"effect"` or `"effect/ConfigProvider"`. Enforced by Biome `noRestrictedImports` + automated `buildFacet` test.
  - Inside consumer plugins: `contract.web.tsx` must pull **0 bytes of `effect`** into consumer bundles; verified by `test/bundler.test.ts` asserting `examples/smoke-consumer` web facet builds cleanly and stays **< 20 KB gz**.
  - `igouss.effect-ui` shared web facet target: **< 280 KB gz** with curated kit.
- **NFR-2 (CSP Compliance)**: Zero runtime `<style>` injection, zero `eval`/`new Function`, zero inline event handlers. Zero CSP errors under Pi Roam's `style-src 'self'`.
- **NFR-3 (TypeScript, `tsgo`, Host Packages & Biome Plugin Kit Compliance)**: Passes `tsc --noEmit` (including TypeScript 7.1 `tsgo` used by `igouss.*` repos) with `@earendil-works/pi-roam/tsconfig.plugin.json` (`strict`, `verbatimModuleSyntax`, `erasableSyntaxOnly`), `biome check`, and `pi-roam plugin check`. `igouss-effect-ui/package.json` MUST keep `@earendil-works/pi-roam`, `react`, `react-dom`, `@earendil-works/elanor-react`, `marked`, and `@base-ui/react` strictly in `peerDependencies`/`devDependencies` (never `dependencies`/`optionalDependencies`, per `hostDependencyIn`).
- **NFR-4 (Zero Generation Leaks)**: Unmounting an island, reloading a consumer plugin, or reloading `igouss.effect-ui` releases 100% of Chord references, DOM listeners, timers, portals, and Effect fibers.
- **NFR-5 (StrictMode Resilience)**: Handles React 19 StrictMode mount -> unmount -> remount cleanly without double-holding or losing cached data.
- **NFR-6 (Accessibility & Unique IDs)**: Built on `effect/ui/kit` + typed ARIA; simultaneous mounts never collide on generated element IDs; icon buttons enforce translated accessible names at the type level.
- **NFR-7 (Theme & Viewport Continuity)**: Changing color scheme (light/dark) or narrow/wide viewport (`PiViewport`) while an input has focus must preserve the local draft, text selection, and DOM focus without remounting `<EffectIsland />`. Verified in `test/island.test.tsx` and Chromium.

---

## 5. Acceptance Pilot: Migrating `igouss.pr-arch-review`

To prove the Shared Runtime Plugin end-to-end on a real plugin, the acceptance milestone installs `igouss.effect-ui` on Pi Roam and migrates **`igouss.pr-arch-review`**:

1. **Manifest & Bundle Verification**:
   - `igouss.pr-arch-review/plugin.json` adds `"igouss.effect-ui"` to `"requires"`.
   - `igouss.pr-arch-review` web facet builds to **< 15 KB gz** (zero bundled `effect` code).
2. **`PolicySettings` (`thingPage` settings)**:
   - Models server config (`fromPiSchema(ArchPolicyConfig)`) separately from local dirty draft edits so live `Query.StreamService` updates preserve unsaved user edits (and surface stale-revision conflicts rather than clobbering the draft).
   - Uses a typed `ConfigurePolicy` `Command.Service` that exhaustively handles success vs `ChordRefusedError` and pairs `UiRowList` / `UiSwitchRow` / `UiField` with `UiButton` (`pending`).
3. **`ReviewerStatus` (`thingPage` status line)**:
   - 1-wave handoff (`effectStatusView`) + live `PiI18n` formatting + `WorkingMark` when reviews are pending.
4. **`ReviewerScreen` (`thingPage` view)**:
   - Live-streaming `reviews` list via `Query.StreamService` + 4-state rendering (`UiLoadingStatus`, `UiEmptyState`, `UiNotAvailable`, `UiErrorLine`), `data-selectable` on read-only review content, Elanor-tokenized `UiCard` / `UiBadge`, and `PiLinks`.
5. **`RunArchitectureReviewAction` (`GitHubPrActions` cross-plugin registry)**:
   - Effect UI mounted inside `igouss.github`'s React Pull Requests header, sharing `PiChord` holds, calling `TriggerReview`, triggering `onRefreshPr` via `onEmit`, and opening review sessions via `PiLinks`.
   - Automatic state reset on `pr.key` change with zero `useEffect`, and unique mount `key` safety.
6. **Live Verification**:
   - `npm run check`, headless `Story` + `HtmlScene` tests, and live Pi Roam Apply pass with zero CSP/console errors, matching light/dark Elanor themes, and clean hot-reload across both consumer-only apply and runtime-plugin apply.

---

## 6. Phased Implementation Plan

### Phase 0 — Plugin Repo Bootstrap & Bundler Guardrails
- Scaffold `igouss.effect-ui` (`plugin.json` with semantic `"icon": "layers"`, `plugin.ts`, `package.json` keeping all host packages out of `dependencies`, `tsconfig.json`, `biome.json` with `noRestrictedImports`, `contract.web.tsx`, `web.tsx`).
- Verify `effect@4.2.3` type-checking under `typescript@^7.1.2` (`tsgo`) + `erasableSyntaxOnly` + `verbatimModuleSyntax`.
- Add `examples/smoke-consumer/` and `test/bundler.test.ts` verifying Chord `buildFacet` on both `igouss.effect-ui` and `smoke-consumer` (asserting 0 errors and consumer bundle < 20 KB gz).

### Phase 1 — Core Effect ↔ Chord Bridge
- Implement `errors.ts`, `schema.ts` (`fromPiSchema` with `R = never` + `equal` + JSON codec), `chord.ts` (shared `PiChord` keyed by `WeakMap<Contract, Map<paramsKey, Entry>>` with 30s linger, `followMembers`, `keep`, `AbortSignal`, `reloadState` drain).
- Implement `query.ts` (`defineChordHoldQuery`, 4-state view helper, Mode A 1-wave handoff, and things-layer queries) and `command.ts` (`defineChordCommand`).
- Unit test with `makeTestPiChord()` and `TestClock`.

### Phase 2 — Platform Services, `defineEffectFeature` & Lazy `LiveHostTier`
- Implement `PiHost`, `PiLinks`, `PiRoute`, `PiSlots` (`pageSlotAtom`), `PiI18n` (`followActiveLanguage`), `PiViewport`, `PiPaneVisibility`, `PiMessageLogLayer` (`reportError`), `EffectUiDebugSinks` registry hook (`MessageLog` + `Controllables` fanout), and `defineEffectFeature` (`WeakMap<EffectUi, T>`).
- Wire `EffectUiPlatform` registry + lazy `getOrCreateHostTier(host)` + `pageHold` lifecycle in `web.tsx` with two-tier reload isolation.
- Unit test consumer reload vs runtime reload teardown and mount-order independence (verifying zero leaked holds/closures).

### Phase 3 — Consumer Contract Adapters (`contract.web.tsx`) & Bidirectional `ReactSlot`
- Implement `<EffectIsland />` (synchronous `Scope.make()` + forked `BrowserHost.mountEffect` with `head: false`, `useId()` `key`, `setProps`, `onEmit`, `fallback`, atomic `Scope.close` cleanup, graceful fallback if `igouss.effect-ui` is off).
- Implement `PortalRegistry` + `ReactSlot` (`Mount.make` + `createPortal`), including `WorkingMark` portal with pure-CSS 6-dot fallback.
- Implement typed view factories (`effectView`, `effectThingView`, `effectSettingsView`, `effectStatusView`, `effectMakeForm`, `effectWorkspaceView`, `effectAppView`, `effectSidePart`).

### Phase 4 — Curated `effect/ui/kit` & Elanor Theme
- Curate `src/kit/curated.ts`, author static CSP-safe `src/kit/theme.css` using `--semantic-*` tokens, and build `src/kit/primitives.ts` with `{ preventDefault: true }` key handling.
- Verify light/dark themes, top-layer `<dialog>`/`popover`, and zero CSP violations in Chromium.

### Phase 5 — End-to-End Pilot (`igouss.pr-arch-review`)
- Install `igouss.effect-ui` on Pi Roam, migrate `igouss.pr-arch-review`, verify bundle sizes, tests, live UI, and hot-reload.

### Phase 6 — Companion DevTools & WebMCP Plugin (`igouss.effect-ui-devtools`)
- Implement `plugins/effect-ui-devtools` (`"icon": "monitoring"`, `"default": "off"`, `"requires": ["igouss.effect-ui"]`) attaching to `EffectUiDebugSinks`.
- Enable first-class **WebMCP** via `DevTools.layer({ panel: false, webMcp: { dispatch } })` (`document.modelContext` -> `effect_ui_*` tools with `dispatch` gated by an explicit Preferences / ⌘K toggle and automatic `Effect.abortSignal` teardown on reload).
- Stream `MessageLog.Wire` batches over `/chord` to server-side `@effect/ui-devtools/Inspector` and expose native Pi Roam agent tools (`igouss__effect_ui_devtools__*`: `list_sessions`, `list_instances`, `list_entries`, `count_entries`, `get_entry`, `get_chain`, `get_state`, `diff_state`, `find_instances`, `get_picked`, explicit opt-in `dispatch` / `show_entry` / `resume`).
- Ship CSP-safe human inspector UI (native `modalRouteView` / `sidePart` with `MessageLog.noop` and/or `/x/igouss.effect-ui-devtools/viewer` serving `dist/viewer.html` with route-level CSP).
- Add `test/devtools.test.ts` (including WebMCP registration/unregistration on reload) and include `igouss.effect-ui-devtools` in `test/bundler.test.ts`.

---

## 7. Open Decisions to Track

1. **Contract versioning discipline for `igouss.effect-ui`**:
   - Because `EffectUiPlatform` is a runtime registry consumed across plugins, bump its registry version only on breaking API changes; additive exports (`Kit` primitives, new helpers) stay backwards-compatible on `{ version: 1 }`.
2. **Optional future Pi Roam upstream improvement**:
   - If Earendil ever adds plugin-provided browser import maps or adds `effect/*` to `KINDS.web.hostPackages`, consumer plugins could optionally drop the `(eui) => ...` factory wrapper—while keeping all internal `Model`/`Message`/`update`/`Query`/`Command` logic identical.
3. **Server/Worker Effect adoption**:
   - Keep `server.ts` / `worker.ts` in plain TypeScript initially, or add an optional `src/server/` helper in a later phase for running Effect services inside Chord server/worker facets?
