# Requirements & Technical Specification: `pi-roam-effect-ui`

**Status:** Draft specification for implementation in a dedicated session
**Companion document:** [Research Findings — Effect UI & Pi Roam Integration](research-findings.md)

---

## 1. Purpose & Vision

Build a reusable, idiomatic **Effect 4.2 + Effect UI (`effect/ui`, `effect/ui/html`, `effect/ui/kit`)** integration library for custom Pi Roam plugins.

With this library, plugin authors write **zero React application logic**—no `useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, `useHeld`, or `useAction`. Every plugin screen, form, settings panel, rail section, and cross-plugin action is implemented as pure Effect UI (`Model`, `Message`, `update`, `Query.StreamService`, `Command.Service`, `Subscription`, `Html.component`, `effect/ui/kit`) and integrates seamlessly into Pi Roam's UI, theme, navigation, hot-reload, error reporting, and plugin registries.

### Goals
- **Idiomatic Effect first**: Explicit typed errors (`Schema.TaggedErrorClass`), explicit dependencies (`Context.Service` / `Layer`), pure `update` state machines, declarative `Query.StreamService` live sync, and cancellable `Command.Service` RPCs.
- **Native Pi Roam integration**: Works inside every Pi Roam UI extension point (`thingPage`, `workspaceView`, `appView`, `settings`, `status`, `make`, `sidePart`, `requestForm`, `CodingRailSections`, and custom registries like `GitHubPrActions`).
- **Bidirectional interop**: Supports embedding Pi Roam React components (`<HostedView>`, `<Settings>`, `<TextEditor>`, `<CodeText>`, `<Markdown>`, and third-party contributed React actions) inside Effect UI layouts via `createPortal`.
- **Single source of truth for schemas**: Bridge `@earendil-works/pi-schema` contracts from `contract.ts` into `effect/Schema` without duplicating DTO definitions.
- **Native visual parity**: Style `effect/ui/kit` primitives with Pi Roam's 491 `--semantic-*` Elanor design tokens in static CSP-compliant CSS.
- **Agent- and test-first**: Fast headless tests using `effect/ui/testing` (`Story`, `Scene`, `TestQuery`) and `effect/ui/html/testing` (`HtmlScene`) without launching React or a browser, plus real Chord build & browser verification.

### Non-Goals
- Replacing Pi Roam's core shell (`pi.chrome`, `pi.coding`, `pi.transcript`) or forking `@earendil-works/pi-roam`.
- Building a separate standalone web server outside Pi Roam's plugin system (though the Effect UI components built with this library will naturally remain surface-portable if a standalone web/native/TUI shell is ever added later).
- Requiring React component wrappers for internal UI composition inside a plugin.

---

## 2. Repository & Package Layout

Recommended layout for `pi-roam-effect-ui`:

```text
pi-roam-effect-ui/
├── package.json                  # Workspace/library package + devDeps (@earendil-works/pi-roam, effect@^4.2.3)
├── tsconfig.json                 # Extends @earendil-works/pi-roam/tsconfig.plugin.json
├── biome.json                    # Extends @earendil-works/pi-roam/biome.plugin.json + bans "effect" barrel
├── src/
│   ├── index.ts                  # Public barrel (all Effect-side + React adapter exports)
│   ├── schema.ts                 # fromPiSchema() bridge (@earendil-works/pi-schema -> effect/Schema)
│   ├── errors.ts                 # Typed ChordFailure tagged errors (Denied, Ended, Refused, Unavailable, Failed)
│   ├── chord.ts                  # PiChord service (ref-counted holds, followMembers, keep, AbortSignal)
│   ├── query.ts                  # defineChordHoldQuery, defineThingQuery, defineWorkspaceQuery, defineThingsListQuery, ...
│   ├── command.ts                # defineChordCommand (tick-gated RPCs, keep, cancellation, optimistic patches)
│   ├── services/
│   │   ├── host.ts               # PiHost service (raw Chord Host<PiRoamPrincipal>)
│   │   ├── links.ts              # PiLinks service + navigation Commands (open, replace, href)
│   │   ├── route.ts              # PiRoute service + ViewRoute<P> Commands & Atom
│   │   ├── slots.ts              # PiSlots service + slotAtom() wrapping slotOf()
│   │   ├── i18n.ts               # PiI18n service + language Atom wrapping followActiveLanguage()
│   │   ├── environment.ts        # PiViewport (narrow viewport) & PiPaneVisibility (usePaneShown) Atoms
│   │   └── logging.ts            # PiMessageLog layer -> Pi Roam reportError / reportWarning + dev ring buffer
│   ├── runtime.ts                # Per-plugin shared PluginRuntime (ManagedRuntime + reloadState disposal)
│   ├── react/
│   │   ├── island.tsx            # Core <EffectIsland /> adapter (Scope, BrowserHost.mountEffect, setProps, portals)
│   │   ├── portal.ts             # ReactSlot Mount.make() + PortalRegistry service for Effect UI -> React embedding
│   │   └── views.tsx             # Typed factories: effectView, effectThingView, effectSettingsView, effectMakeForm, effectStatusView, effectAppView, effectSidePart
│   ├── kit/
│   │   ├── theme.css             # Static CSP-safe Elanor-tokenized styles for effect/ui/kit primitives
│   │   └── primitives.ts         # Thin styled helpers over effect/ui/kit (Button, Input, Field, Checkbox, Switch, Dialog, Drawer, Select, Stack, Card, ErrorBanner, StatusBadge)
│   └── testing/
│       ├── index.ts              # Test helpers & mock layers
│       ├── mock-chord.ts         # In-memory PiChord + controlled stream/grant/failure test doubles
│       └── mock-services.ts      # Test layers for PiLinks, PiSlots, PiI18n, PiRoute, PiViewport
├── examples/
│   └── smoke-plugin/             # Minimal valid Pi Roam plugin exercising buildFacet, CSP, hot-reload, portals
└── test/
    ├── schema.test.ts
    ├── chord.test.ts
    ├── query-command.test.ts
    ├── runtime-reload.test.ts
    ├── island.test.tsx           # Component / DOM / portal / key-isolation tests
    └── bundler.test.ts           # Runs Chord's actual buildFacet() to guarantee 0 bundler errors
```

---

## 3. Functional Requirements

### FR-1: Per-Plugin Shared Effect Runtime (`PluginRuntime`)
- **FR-1.1**: Provide `createPluginRuntime(options)` that creates a **single shared `ManagedRuntime` per `(Plugin, Host)`** (cached via `WeakMap<Host, PluginRuntime>`), so all mounted islands within the same plugin share one:
  - `Query.Cache` (`Query.layer()`) — preserves 30s `idleTimeToLive` linger across tab switches, split panes, and Back navigation.
  - `AtomRegistry` (`AtomRegistry.layer`) — shares `PageSlot`, `PiI18n`, and plugin atoms across islands.
  - `PiChord` reference manager — deduplicates live Chord references across views and commands.
  - `PiMessageLog` error reporter.
  - Optional plugin-supplied `Layer`s (shared domain services, `Query.StreamService` layers, `Command.Service` layers).
- **FR-1.2**: Subscribe to Chord's `reloadState(host)`. When a plugin apply settles (generation ends), dispose the retired `PluginRuntime` cleanly so no references, timers, or closures from the old plugin generation leak.
- **FR-1.3**: Support registering a tiny optional Pi Roam `pageHold` hook (or lazy init on first island mount) so page-wide plugin services can start on the first wave if desired.

### FR-2: `PiChord` Service & Reference Lifecycle
- **FR-2.1**: Expose `PiChord` as an Effect `Context.Service` wrapping Chord's `Host<PiRoamPrincipal>`.
- **FR-2.2**: Implement internal reference deduplication keyed by `(Contract, paramsKey)` with:
  - Reference counting across active watchers and in-flight calls.
  - Dynamic `followMembers(ref, members)` lease merging when multiple watchers follow different member sets of the same object.
  - `keep(ref)` semantics: an in-flight RPC increments the reference count until it settles, ensuring navigating away mid-mutation never drops or aborts a deliberate save unless the Effect fiber itself is explicitly interrupted.
- **FR-2.3**: Map Chord's `RefState` (`loading`, `live`, `failed`, `ended`) and `ChordError` codes into a discriminated union of typed `Schema.TaggedErrorClass` errors:
  - `ChordUnavailableError` (`forbidden`, `forbidden/revoked`, `not_found`, `released/ended`, with optional human-readable `why`)
  - `ChordFailedError` (transient/broken/waiting failure with `code`, `reason`, `message`, `retryable`)
  - `ChordRefusedError` (method/action refusal returned to a caller)
  - `ChordInvalidParamsError` (contract schema refusal)
- **FR-2.4**: Expose `retry(Contract, params)` to invoke `ref.retry()` on a failed reference.
- **FR-2.5**: Support observing `ref.granted` changes and member `Watchable` updates in a single coherent stream without tearing down the underlying reference.

### FR-3: Reactive Reads via `Query.StreamService`
- **FR-3.1**: Provide `defineChordHoldQuery(options)` that builds a typed `Query.StreamService` backed by `PiChord`:
  - Emits **pure `Schema`-serializable snapshots**: `{ readonly data: ReadData, readonly can: Record<TickName, boolean> }` (never live JS closures).
  - Defaults `idleTimeToLive` to `"30 seconds"` (configurable, with `0` for `linger: false` contracts like presence).
  - Supports `prefetch(args)` for pre-holding on `pointerdown`.
  - Signals `reconnecting` when the underlying `RefState` transitions from `live` back to `loading` so watchers preserve the last rendered value with `waiting: true`.
  - Fails the stream with `ChordUnavailableError` / `ChordFailedError` when denied, revoked, ended, or broken.
- **FR-3.2**: Provide ergonomic built-in query factories for Pi Roam's standard things-layer contracts (using exports from `@earendil-works/pi-roam/v1`):
  - `defineThingQuery(Kind, { name, read, schema })` -> holds `Kind.contract` with `paramsOf(workspace, thing)`
  - `WorkspaceQuery` -> holds `Workspace`
  - `ThingsListQuery` -> holds `ThingsList` (supports optional `kind` and `from` filters)
  - `ManagedThingsListQuery` -> holds `ManagedThingsList`
  - `SelectionListQuery` -> holds `SelectionList`
  - `LocateQuery`, `TargetNamesQuery`, `MeQuery`, `PublicBaseQuery`
- **FR-3.3**: Support **1-Wave `thingPage` Handoff**: for views/status lines where Pi Roam's `thingPage` already declares `read: [...]` for 1-wave loading, provide a typed helper that extracts pure `{ data, can }` snapshots from `held` at the thin React boundary (satisfying Pi Roam's read-tracker) and passes them into the Effect UI component via props (or seeds the query entry) with zero extra network waves.

### FR-4: Typed Mutations via `Command.Service`
- **FR-4.1**: Provide `defineChordCommand(options)` wrapping `Command.Service`:
  - Acquires/keeps the target Chord reference via `PiChord`, checks the required tick via `withTicks` (only inside the `PiChord` service implementation, keeping plugin components pure), and invokes the method.
  - Bridges Effect fiber interruption into an `AbortController` passed to Chord via `withAbortSignal(BACKGROUND_CONTEXT, controller.signal)`.
  - Catches `isChordError` refusals and fails with typed `ChordRefusedError` / `ChordUnavailableError` (or custom domain errors via a mapper).
  - Supports Effect UI's native `optimistic` (`MyHoldQuery.patch(args, fn)`) and `invalidates` options.
- **FR-4.2**: Support both single-flight ("busy-guarded", equivalent to `action.run`) and overlapping/latest-wins ("switchMap" / fiber-interrupting, equivalent to `action.overlap` + abort) command patterns cleanly via Effect concurrency primitives or model state.

### FR-5: Schema Interoperability (`@earendil-works/pi-schema` ↔ `effect/Schema`)
- **FR-5.1**: Provide `fromPiSchema<S extends PiSchema>(piSchema: S, options?: { identifier?: string })` returning an `effect/Schema` codec typed as `Static<S>`:
  - Uses `compile(piSchema)` for runtime validation.
  - Uses `pi-schema`'s `equal` for structural equivalence (ensuring `Query.Cache` and `Mount` diffing work accurately).
  - Encodes/decodes as JSON pass-through so `MessageLog`, DevTools, and `Story` tests serialize Chord values cleanly.
- **FR-5.2**: Provide `fromPiSchemaStruct` or helper types for deriving `args` / `success` fields directly from `contract.ts` definitions.

### FR-6: Pi Roam Platform Services (`PiLinks`, `PiRoute`, `PiSlots`, `PiI18n`, `PiViewport`, `PiPaneVisibility`)
- **FR-6.1 (`PiLinks`)**: Wraps Pi Roam's `Links` (`useLinks()`).
  - Pure `href(target, to?)` for rendering standard `<a href>` tags (intercepted automatically by Pi Roam's `followLinks` and respecting `LinkBase`).
  - Silent `Command`s `OpenLink` (`links.open`) and `ReplaceLink` (`links.replace`).
- **FR-6.2 (`PiRoute`)**: Per-island service wrapping `ViewRoute<P>` (when mounted in a routed view/app/sidePart).
  - Exposes current `value` reactively (via `UiAtom` or prop) and `GoRoute` / `ReplaceRoute` `Command`s.
  - Must **never** mount Effect UI's `BrowserRouter` inside a Pi Roam island.
- **FR-6.3 (`PiSlots`)**: Wraps Pi Roam's `slotOf(host, PageSlot, part)`.
  - Provide `pageSlotAtom(slot, part)` turning any Pi Roam `PageSlot<T>` into a writable `UiAtom` (including `ready` status for stored slots awaiting `Me`), so Effect UI components seamlessly share persisted state with React views and survive plugin hot-reload.
- **FR-6.4 (`PiI18n`)**: Wraps Chord's `followActiveLanguage(host)` and `renderMessage`.
  - Exposes a reactive `UiAtom` of the active `Language` / translator `t(key, ...args)` for any plugin `defineMessages` catalog—zero dependency on React's `useMessages`.
- **FR-6.5 (`PiViewport` & `PiPaneVisibility`)**:
  - Reactive `UiAtom<boolean>`s bridged from `useNarrowViewport()` (desktop vs phone layout) and `usePaneShown()` (for `keepMounted: true` views so hidden panes pause active side effects).

### FR-7: Thin React Mount Adapters
- **FR-7.1 (`<EffectIsland />` & `effectView`)**:
  - Mounts an Effect UI `Html.component` into a container `<div>` using `BrowserHost.mountEffect(component, props, el, { head: false, key, onEmit, fallback })` inside a child `Scope` forked from the plugin's shared `PluginRuntime`.
  - Generates a guaranteed-unique `key` via React `useId()` (optionally combined with a caller-supplied `keyPrefix` / domain ID) to prevent accessibility ID collisions across repeated mounts.
  - Calls `root.setProps(nextProps)` on prop updates **without** remounting the Effect UI tree.
  - Stores volatile React callback props (`onEmit`, `onState`, `links`, `route`) in stable refs so parent re-renders never cause unnecessary unmount/remount cycles.
  - Closes the child `Scope` in `useEffect` cleanup (handling unmount, target switch, React StrictMode double-mount, and `RemountAtApplies`).
- **FR-7.2 (Typed Pi Roam View Factories)**:
  - `effectThingView(runtime, component, options?)` -> returns `ComponentType<ThingViewProps<K, R, P>>`
  - `effectSettingsView(runtime, component, options?)` -> returns `ComponentType<ThingSettingsProps<K, R>>` (forwards `readOnly` & `kept`)
  - `effectStatusView(runtime, component, options?)` -> returns `ComponentType<ThingViewProps<K, R>>` (defaults to 1-wave handoff, inline display wrapper)
  - `effectMakeForm(runtime, component, options?)` -> returns `ComponentType<MakeProps<Input>>` (bridges `onEmit` -> `onState`)
  - `effectWorkspaceView(runtime, component, options?)` -> returns `ComponentType<WorkspaceViewProps<R, P>>`
  - `effectAppView(runtime, component, options?)` -> returns `ComponentType<AppProps<R>>` (supports `onEmit` for `useChrome(visible)` and `TitleBarTitle`)
  - `effectSidePart(runtime, component, options?)` -> returns `ComponentType<SidePartProps<V>>` (bridges `usePaneShown()`)
  - `effectView(runtime, component, options?)` -> generic factory for `requestForm`, `CodingRailSections`, `HomeParts`, `PiSettings`, and custom registries like `GitHubPrActions`.
- **FR-7.3 (Declarative Chrome & ⌘K Hooks)**:
  - Optional wrapper config allowing an Effect UI root to emit `TitleBarTitle` (`{ title, subtitle?, icon? }`), `useChrome(visible)`, or register `useCommand` (⌘K) bindings that dispatch typed `Message`s into `root.send(msg)`.

### FR-8: Bidirectional React Portal Slot (`ReactSlot`)
- **FR-8.1**: Provide a `PortalRegistry` service managed by `<EffectIsland />` and a `ReactSlot` Effect UI `Mount.make` definition.
- **FR-8.2**: Inside an Effect UI view, placing `h.div.onMount(ReactSlot({ id, render }))` (or keyed by a registered React renderer map passed to the island) causes `<EffectIsland />` to call `createPortal(node, el)` into that exact DOM element, preserving all React ancestor contexts (`HostProvider`, `ViewHostProvider`, `MarkdownEnginesProvider`, `CodeTokenizerContext`, `CommandScope`).
- **FR-8.3**: Removing the element from the Effect UI view cleanly removes the portal from React state on `Mount` scope finalization.
- **FR-8.4**: Must support rendering:
  - Contributed plugin registries (e.g. iterating over `useRegistry(GitHubPrActions)` inside an Effect UI `GitHubPullRequestsScreen`).
  - Pi Roam's `<HostedView>`, `<Settings>`, `<AddThing>`, `<TextEditor>`, `<CodeText>`, `<Markdown>`.

### FR-9: Observability & Error Reporting
- **FR-9.1**: Provide `PiMessageLogLayer` (implementing Effect UI's `MessageLog`) that intercepts `Failed` and `LayerFailed` entries, formats the `Cause` cleanly, and invokes Pi Roam's `reportError(what, error)` (from `@earendil-works/pi-roam/v1`).
- **FR-9.2**: Provide a default styled `fallback` renderer for `BrowserHost.mountEffect` showing a clear error card (matching Pi Roam's `ErrorLine` styling) with optional retry/reset action.
- **FR-9.3**: Support an optional dev-mode `MessageLog.makeMemory({ capacity })` fanout exposed on a debug handle for inspecting recent messages/model diffs during development and agent debugging.

### FR-10: Styling & `effect/ui/kit` Elanor Theme
- **FR-10.1**: Ship a static `theme.css` (zero inline `<style>`, 100% `style-src 'self'` CSP-compliant) styling `effect/ui/kit` primitives using Pi Roam's `--semantic-*` tokens (`--semantic-color-*`, `--semantic-dimension-*`, `--semantic-typography-*`, `--semantic-font-family-ui`).
- **FR-10.2**: Provide lightweight, composable, type-safe wrapper helpers in `src/kit/primitives.ts` for common Pi Roam UI patterns:
  - `UiButton` (primary / secondary / ghost / danger / pending spinner state)
  - `UiField`, `UiTextInput`, `UiTextArea`, `UiCheckbox`, `UiSwitch`, `UiSelect`
  - `UiStack`, `UiRow`, `UiCard`, `UiBadge`, `UiSeparator`
  - `UiDialog`, `UiConfirmDialog`, `UiDrawer`, `UiPopover`, `UiMenu` (top-layer native `<dialog>` & `popover`, with `{ preventDefault: true }` on `Escape` / navigation keys so Pi Roam's global key dispatcher doesn't double-handle)
  - `UiErrorLine`, `UiNotAvailable`, `UiEmptyState` (matching Pi Roam's four hold states: `loading`, `unavailable`, `failed`, `ready`)
- **FR-10.3**: Automatically follow Pi Roam's light/dark theme and responsive desktop/phone widths with zero JS theme wiring.

### FR-11: Testing Harness
- **FR-11.1**: Provide `src/testing` exports:
  - `makeTestPiChord()`: controllable in-memory `PiChord` test double allowing tests to push state snapshots, change granted ticks mid-session, simulate `reconnecting` / `unavailable` / `failed` transitions, and assert RPC calls & cancellations.
  - `makeTestPiLayer()`: composes mock `PiChord`, `PiLinks` (recording `open`/`replace` calls), `PiSlots` (in-memory slot store), `PiI18n` (English catalog), `PiViewport`, and `Query.layer()`.
- **FR-11.2**: Document and test 3 testing tiers:
  1. **Headless logic tests** (`Story` / `TestQuery` + `TestClock`): zero DOM, instant execution, deterministic concurrency & race testing.
  2. **HTML component tests** (`HtmlScene` / `HtmlLocator`): DOM assertions, ARIA checks, form & keyboard interactions without React.
  3. **Pi Roam integration & bundler tests**: `buildFacet` verification + React `<EffectIsland />` mount/unmount/portal/reload tests under `@earendil-works/pi-roam/v1/testing/register`.

---

## 4. Non-Functional Requirements

- **NFR-1 (Chord Bundler Compliance)**: Every file in `pi-roam-effect-ui` and consumer plugins MUST use Effect subpath imports (`effect/Effect`, `effect/Layer`, `effect/Schema`, `effect/Scope`, `effect/Stream`, `effect/ui`, `effect/ui/html`, `effect/ui/kit`) and NEVER import from `"effect"` or `"effect/ConfigProvider"`. Verified by an automated test running Chord's `buildFacet` and enforced by a Biome `noRestrictedImports` rule.
- **NFR-2 (CSP Compliance)**: Zero runtime `<style>` injection, zero `eval`/`new Function`, zero inline event handlers. Must pass under Pi Roam's `style-src 'self'` CSP with zero browser console CSP errors.
- **NFR-3 (TypeScript & Biome Plugin Kit Compliance)**: Must pass `tsc --noEmit` with `@earendil-works/pi-roam/tsconfig.plugin.json` (`strict`, `verbatimModuleSyntax`, `erasableSyntaxOnly`), `biome check`, and `pi-roam plugin check`.
- **NFR-4 (Zero Leaks Across Hot Reload & Navigation)**: Closing an island's `Scope` or firing `reloadState` must release 100% of Chord references, DOM listeners, timers, portals, and Effect fibers (verified in `runtime-reload.test.ts`).
- **NFR-5 (StrictMode Resilience)**: Must handle React 19 StrictMode's mount -> unmount -> remount dev cycle cleanly without double-holding references or losing cached `Query.StreamService` data.
- **NFR-6 (Accessibility & Unique IDs)**: All interactive primitives must come from `effect/ui/kit` (or typed ARIA attributes in `effect/ui/html`), and multiple simultaneous mounts of the same component must never collide on generated element IDs.

---

## 5. Acceptance Pilot: Migrating `igouss.pr-arch-review`

To prove the library end-to-end on a real plugin (rather than only a toy counter), the acceptance milestone migrates **`igouss.pr-arch-review`** to `pi-roam-effect-ui`:

1. **`PolicyScreen` (`thingPage` view)**:
   - Replace the 7 `useState` hooks + `useEffect` sync with a pure Effect UI `Model` separating server config (`Query.StreamService` or 1-wave handoff via `fromPiSchema(ArchPolicyConfig)`) from local dirty draft edits (so background updates never wipe in-progress edits!).
   - Replace `action.run(...).then(() => setSaved(true))` with a typed `ConfigurePolicy` `Command.Service` that exhaustively matches success vs `ChordRefusedError` (fixing the existing false-"Saved" bug).
2. **`ReviewerStatus` (`thingPage` status line)**:
   - Demonstrates lightweight 1-wave handoff (`effectStatusView`) + live `PiI18n` formatting.
3. **`ReviewerScreen` (`thingPage` view)**:
   - Demonstrates live-streaming `reviews` list via `Query.StreamService` + Elanor-tokenized `UiCard` / `UiBadge` styling + `PiLinks`.
4. **`RunArchitectureReviewAction` (`GitHubPrActions` cross-plugin registry)**:
   - Demonstrates Effect UI mounted inside another plugin's React UI (`igouss.github`), holding `ThingsList` -> `PrArchReviewer` via Effect queries, firing `TriggerReview` `Command.Service`, calling `onRefreshPr` via `onEmit`, and opening the created review session via `PiLinks` `OpenLink` command.
   - Demonstrates distinct mount `key` safety and automatic state reset on `pr.key` prop update without `useEffect`.
5. **Verification**:
   - `npm run check` (TypeScript + Biome + `pi-roam plugin check`) passes cleanly.
   - Headless `Story` + `HtmlScene` tests cover all 4 components including error/refusal/readOnly states.
   - Live Pi Roam Apply succeeds, UI renders with zero CSP/console errors, dark/light themes match native Elanor, and hot-reload (`pi-roam apply`) remounts cleanly with zero leaked holds.

---

## 6. Phased Implementation Plan

### Phase 0 — Repo Bootstrap & Bundler Guardrails
- Initialize `package.json`, `tsconfig.json`, `biome.json` (with `noRestrictedImports` banning `"effect"` barrel and `"effect/ConfigProvider"`).
- Install `effect@^4.2.3` and peer/dev `@earendil-works/pi-roam`.
- Add `test/bundler.test.ts` running Chord's `buildFacet` on a minimal `examples/smoke-plugin` web facet to lock in bundler compatibility from day 1.

### Phase 1 — Core Effect ↔ Chord Bridge
- Implement `errors.ts`, `schema.ts` (`fromPiSchema`), `chord.ts` (`PiChord` service with ref counting, `followMembers`, `keep`, `AbortSignal`, `granted` tracking).
- Implement `query.ts` (`defineChordHoldQuery` + standard Pi Roam things-layer queries) and `command.ts` (`defineChordCommand`).
- Unit test with `makeTestPiChord()` and `TestClock` (linger expiry, reconnect preservation, fiber interruption -> abort, optimistic patch confirmation & rollback).

### Phase 2 — Platform Services & Shared Plugin Runtime
- Implement `PiHost`, `PiLinks`, `PiRoute`, `PiSlots` (`pageSlotAtom`), `PiI18n` (`followActiveLanguage`), `PiViewport`, `PiPaneVisibility`, and `PiMessageLogLayer` (`reportError` bridge).
- Implement `PluginRuntime` with `WeakMap<Host, PluginRuntime>` sharing and `reloadState(host)` teardown.
- Unit test reload teardown and slot/i18n reactivity.

### Phase 3 — React Adapters & Bidirectional `ReactSlot`
- Implement `<EffectIsland />` (`BrowserHost.mountEffect` with `head: false`, `useId()` `key`, `setProps`, `onEmit`, `fallback`, StrictMode-safe `Scope` lifecycle).
- Implement `PortalRegistry` + `ReactSlot` (`Mount.make` + `createPortal`).
- Implement typed factories (`effectView`, `effectThingView`, `effectSettingsView`, `effectStatusView`, `effectMakeForm`, `effectWorkspaceView`, `effectAppView`, `effectSidePart`).
- Test multi-mount ID isolation, prop updates without remount, portal context preservation, and unmount cleanup.

### Phase 4 — Elanor-Tokenized `effect/ui/kit` Styling
- Author `src/kit/theme.css` mapping Pi Roam's `--semantic-*` tokens onto `effect/ui/kit` primitives.
- Author `src/kit/primitives.ts` helpers and verify light/dark mode, focus rings, keyboard handling (`preventDefault: true`), and top-layer `<dialog>`/`popover` behavior under Pi Roam's CSP.

### Phase 5 — End-to-End Pilot (`igouss.pr-arch-review`)
- Migrate `igouss.pr-arch-review` web UI to `pi-roam-effect-ui`.
- Verify live in Pi Roam (Global Settings, Project Override, Review History, GitHub PR Detail Action, dark/light themes, plugin Apply hot-reload, error reporting in Plugins tab).

---

## 7. Open Decisions to Confirm Before Implementation

1. **Distribution mechanism across `igouss.*` plugins**:
   - Git repository URL (`github:igouss/pi-roam-effect-ui`) vs publishing an npm package (`@igouss/pi-roam-effect-ui`)? Note: Pi Roam's git-installed plugins (`igouss.github`, `igouss.webhooks`, `igouss.arbiter`, etc.) need a reachable git URL or npm package in their `package.json`, not a local `file:../` path.
2. **Scope of `src/kit`**:
   - Start minimal (the ~12 primitives needed for `igouss.pr-arch-review` and `igouss.github`) and grow organically per plugin, or build out a broader theme covering all 45+ `effect/ui/kit` components up front?
3. **Server/Worker Effect adoption**:
   - Keep `server.ts` / `worker.ts` in plain TypeScript for now, or also include a small `src/server/` helper in `pi-roam-effect-ui` for running Effect services inside Chord server/worker facets later?
