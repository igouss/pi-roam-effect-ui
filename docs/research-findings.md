# Research Findings: Integrating Effect UI (`effect@4.2`) with Pi Roam & Chord

**Status:** Research complete (verified against live source on this Pi)
**Versions verified:**
- `@earendil-works/pi-roam`: `1.12.0`
- `@earendil-works/chord`: `1.12.0`
- `@earendil-works/pi-schema`: bundled with Pi Roam `1.12.0`
- `@earendil-works/design-tokens`: `0.2.3`
- `effect`: `4.2.3` (`effect/ui`, `effect/ui/html`, `effect/ui/kit`, `effect/ui/testing`, `effect/ui/html/testing`)

**Target scope:** Authoring custom user plugins (e.g. `igouss.*` plugins) idiomatically in Effect UI while integrating natively into Pi Roam's built-in web UI (no fork of Pi Roam required).

---

## 1. Executive Summary

Pi Roam's web frontend is **React 19 + Elanor (`@base-ui/react`)** hosted on **Chord** (Earendil's distributed state/sync/plugin runtime). However, Pi Roam's data, sync, storage, i18n, and navigation foundations live **outside React**:

1. **Chord's client runtime is framework-agnostic**: `Host`, `Reference`, `followMembers`, `RefState`, `reloadState`, `followActiveLanguage`, and all Pi Roam things-layer contracts (`Workspace`, `ThingsList`, `ManagedThingsList`, `SelectionList`, `ShareList`, `Locate`, `TargetNames`, `Me`, `Pi`, `PublicBase`, `MyMarks`) work directly from plain TypeScript / Effect without React hooks.
2. **Effect UI (`effect@4.2.3`) has first-class embedded island support**: `BrowserHost.mountEffect` accepts `head: false`, `key: string`, `onEmit`, and `fallback`, returns a `Renderer.Root` with `setProps(nextProps)`, and ties all DOM nodes, event listeners, subscriptions, and fibers to an Effect `Scope`.
3. **`Query.StreamService` is an almost 1-to-1 match for Pi Roam's `HeldStore`**: keyed deduplication, `idleTimeToLive: "30 seconds"` (matching `HELD_LINGER_MS`), `prefetch` (matching `usePreHold`), `patch` optimistic updates over live streams (matching `useOptimistic`), and `reconnecting` semantics.
4. **One critical build constraint was found empirically**: Chord compiles plugin facets with esbuild `format: "cjs"` and `logOverride: { "empty-import-meta": "error" }`. Importing from the root `"effect"` barrel **fails the build** (`ConfigProvider.js:745` uses `import.meta?.env`), whereas **subpath imports** (`effect/Effect`, `effect/Layer`, `effect/Schema`, `effect/Scope`, `effect/Stream`, `effect/ui`, `effect/ui/html`, `effect/ui/kit`) **pass with 0 errors and 0 warnings**.
5. **Bidirectional bridging is clean**: React mounts Effect UI via a thin `<EffectIsland />` wrapper; Effect UI can embed Pi Roam React components (`<HostedView>`, `<Settings>`, `<TextEditor>`, `<CodeText>`, or third-party contributed components like `GitHubPrActions`) via `Mount.make` + `react-dom`'s `createPortal`, preserving all React ancestor contexts.

---

## 2. How Pi Roam's Web Frontend Works

Verified from `@earendil-works/pi-roam` source (`src/web/page.tsx`, `src/web/web-modules.ts`, `src/app.ts`, `docs/page.md`, `docs/apps.md`, `docs/plugins.md`, `docs/ui-extension-points.md`):

### 2.1 Boot & Host Packages
- `src/web/page.tsx` creates one React 19 root, opens a WebSocket to `/chord` using subprotocols `["pi-roam", "pi.token.<token>"]`, and calls `startPage()` from `@earendil-works/chord/web`.
- `KINDS.web.hostPackages` (`src/app.ts` & `src/web/web-modules.ts`) externalizes **only** these packages into plugins:
  - `@earendil-works/pi-roam/v1`, `/v1/web`, `/v1/web/kit`
  - `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`
  - `@earendil-works/elanor-react`, `@earendil-works/elanor-markdown/core`, `@earendil-works/elanor-markdown/react`, `marked`
  - `@base-ui/react/{accordion,autocomplete,button,collapsible,context-menu,popover,tooltip}`
- **Every other dependency** listed in a plugin's `package.json` (including `effect`) is bundled directly into that plugin's web facet by Chord's esbuild pipeline.

### 2.2 State, Holds, Slots, and Hot Reload
- **`HeldStore` (`src/api/v1/web/held-store.ts`)**: maintains one Chord `Reference` per `(Contract, paramsKey)` with reference counting, a 30s linger (`HELD_LINGER_MS = 30_000`, `HELD_LINGER_CAP = 256`), `keep(ref)` so in-flight RPCs never lose their hold on navigation, and `reloads.subscribe(() => this.drain())` on plugin apply. Note: `heldStoreOf` is internal to the base and **not** exported from `/v1/web`—Effect UI should build its own equivalent using `Query.StreamService` + a small `PiChord` ref-counting service over `host.hold`.
- **`PageSlot` (`src/api/v1/web/page-slot.ts`)**: `slotOf(host, MySlot, part)` is exported from `/v1/web` and is **100% React-free** (`read()`, `set(v)`, `subscribe(fn)`, `remove()`, `ready()`). Survives component unmount and plugin reload, with optional per-person `localStorage` persistence and schema versioning.
- **Hot Reload (`RemountAtApplies`)**: whenever a plugin apply changes web scripts (`reloadState(host)` moves from `applying: true` to `applying: false`), Pi Roam unmounts and remounts the entire React tree under `HostProvider`. Anything stored inside React state/refs is discarded; anything tied to React unmount cleanup runs cleanly.
- **Navigation & Links (`src/api/v1/web/links.ts`, `route.ts`)**: Pi Roam owns the browser's Navigation API. A top-level `followLinks` listener intercepts plain clicks on `<a href="...">` pointing to own addresses (respecting `LinkBase` for proxied/Radius hosts). Programmatic navigation goes through `useLinks()` (`href`, `open`, `replace`) and view sub-routes via `ViewRoute<P>` (`value`, `go`, `replace`).
- **Global Key Dispatcher (`src/api/v1/web/key-dispatch.ts`)**: listens for `keydown` on `window` in the **bubbling phase**. It leaves a key press alone if `event.defaultPrevented` is true, focus is inside an input/text field, or an IME composition is active.
- **Error Reporting (`src/web/page.tsx`, `src/web/page-errors.ts`)**: uncaught errors, unhandled rejections, React `onCaughtError`, and calls to `reportError(what, error)` / `reportWarning(...)` (exported from `/v1`) are forwarded to the server and attributed to the plugin that threw them (surfaced in the Plugins UI and `pi__control__plugins__errors`).
- **CSP & CSS Layers (`src/web/page.css`)**:
  - Page CSP enforces `style-src 'self'`: **runtime-injected `<style>` elements are blocked**. All styles must be static `.css` / `.module.css` files bundled by Chord.
  - `page.css` declares `@layer reset, elanor, katex;`. Unlayered plugin CSS automatically takes precedence over reset and Elanor styles.
  - `@earendil-works/design-tokens/dist/pi/tokens.css` defines **491 `--semantic-*` CSS custom properties** on `:root` with automatic `color-scheme: light dark` support (e.g. `--semantic-color-background-canvas`, `--semantic-color-background-fill-primary`, `--semantic-color-text-secondary`, `--semantic-color-border-secondary`, `--semantic-dimension-space-padding-small`, `--semantic-dimension-radius-medium`, `--semantic-typography-ui-secondary`, `--semantic-font-family-ui`).

---

## 3. Real-World Pain Points Observed in Existing `igouss.*` Plugins

Inspecting `pi-roam-pr-arch-review/web.tsx`, `pr-action.tsx`, and `pi-roam-github/web.tsx` highlights exact problems Effect UI eliminates:

1. **Hook/effect boilerplate & state-sync bugs (`PolicyScreen` in `pi-roam-pr-arch-review/web.tsx`)**:
   - Uses 7 separate `useState` hooks to mirror `held.data.config` plus a `useEffect` that overwrites all 7 whenever `config` changes (clobbering unsaved user edits if a background update arrives).
   - Calls `action.run(...).then(() => setSaved(true))`: because `useAction.run` never throws (it resolves to `{ kind: "done" | "failed" | "busy" }`), this bug displays "Saved" even when the save failed or was busy.
   - In Effect UI, draft state vs server state is modeled explicitly in `Model` + `Query.StreamService`, and `Command.Service` returns a typed `Effect` whose success/failure branches are exhaustively matched into typed `Message` variants.
2. **Manual prop-reset effects (`RunArchitectureReviewAction` in `pr-action.tsx`)**:
   - Uses `useEffect` to clear stale `result` when `pr.key` changes, plus chains `useThings` -> `useThing` -> `useAction`.
   - In Effect UI, `props` changes flow through `update` or keyed `Query.StreamService` arguments automatically—no synchronization effects.
3. **Cross-plugin UI composition (`igouss.github` -> `GitHubPrActions`)**:
   - `igouss.github` defines a registry `GitHubPrActions` of `ComponentType<GitHubPrActionProps>` rendered inside its Pull Requests detail header, and `igouss.pr-arch-review` contributes `RunArchitectureReviewAction` to it.
   - `igouss.github` also shares `SelectedPrKey` (`PageSlot`) between a `CodingRailSections` sidebar entry and the main Pull Requests view.
   - Any Effect UI integration **must support both**:
     - Contributing an Effect UI component into a React registry (like `GitHubPrActions` or `CodingRailSections`), AND
     - Rendering foreign React components (like `GitHubPrActions`, `<HostedView>`, `<Settings>`, `<TextEditor>`, `<CodeText>`) inside an Effect UI screen.

---

## 4. Empirical Build, Bundle, & TypeScript Verification

### 4.1 Chord Bundler Test (`esbuild` with Chord's exact flags)
Tested directly against `effect@4.2.3` using the exact esbuild configuration from `chord/dist/node/plugins/build.js`:
- `bundle: true`, `format: "cjs"`, `platform: "browser"`, `target: "es2022"`, `minify: true`
- `define: { __dirname: "__chord_plugin_dirname", __filename: "__chord_plugin_filename" }`
- `logOverride: { "empty-import-meta": "error" }`
- `supported: { "dynamic-import": false }`

**Results:**

| Import style | Result | Notes |
| --- | --- | --- |
| `import { Effect, Layer, Schema } from "effect"` | **FAIL** | Pulls in `effect/dist/ConfigProvider.js:745` (`...import.meta?.env`), rejected by `empty-import-meta: "error"` |
| Subpath imports: `effect/Effect`, `effect/Layer`, `effect/Schema`, `effect/Scope`, `effect/Stream`, `effect/ui`, `effect/ui/html`, `effect/ui/kit` | **PASS (0 errors, 0 warnings)** | Zero `__dirname`/`__filename` markers, zero `import.meta`, zero dynamic `import()` |

**Measured bundle size** (with `effect/ui` + `effect/ui/html` + `effect/ui/kit` `Button`, `Switch`, `Dialog`):
- Minified: **441 KB**
- Gzipped: **156 KB**
- Note: Chord's esbuild does not pass `conditions: ["production"]`, so `#ui/dev` and `#ui/hot` resolve to `devOn.ts` and `hotOn.ts`. `hotOn.ts` uses `Symbol.for("effect/ui/hot")` on `window` (no `import.meta.hot`), so it works cleanly in Chord bundles.

### 4.2 TypeScript & Biome Plugin Kit Compatibility
Checked `@earendil-works/pi-roam/config/tsconfig.plugin.json` and `biome.plugin.json`:
- `strict: true`, `target: "ES2024"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`
- `verbatimModuleSyntax: true` -> requires `import type` for type-only imports.
- `erasableSyntaxOnly: true` -> prohibits TS `enum`, `namespace`, and constructor parameter properties. Effect 4.2's `UiSchema.TaggedEnum`, `Schema.TaggedErrorClass`, `Command.Service`, `Query.StreamService`, and `Context.Service` all use standard erasable JS syntax and comply cleanly.
- `exactOptionalPropertyTypes` is not enabled in `tsconfig.plugin.json`, so both Effect's explicit `| undefined` optional types and Pi Roam's optional properties interoperate cleanly.
- Biome's `noRestrictedImports` rule should be configured in Effect UI plugin repos to forbid importing from the `"effect"` root barrel or `"effect/ConfigProvider"`.

### 4.3 Multi-Plugin Bundle Considerations
Because Chord externalizes only `KINDS.web.hostPackages`, **each separate plugin** that imports `effect/ui` bundles its own copy (~156 KB gz).
- For a personal/team Pi Roam server (localhost / Tailscale, cached by `/sw.js` until plugin apply), 2–4 plugins is negligible (~300–600 KB gz cached).
- If scaling to 8–10+ Effect UI plugins, prefer consolidating tightly related things/views into cohesive multi-kind plugins rather than splitting every single view into a separate plugin.

---

## 5. Deep-Dive on Effect UI (`effect@4.2.3`) Integration Points

### 5.1 Embedded Island Mounting (`BrowserHost.mountEffect`)
Verified in `packages/effect/src/ui/html/BrowserHost.ts` and `Renderer.ts`:
- `BrowserHost.mountEffect(component, props, container, options)` returns `Effect<Renderer.Root<Model, Msg, Props>, never, R | Scope>`.
- **`MountOptions` directly supports embedded islands**:
  - `head: false`: **mandatory for Pi Roam**. Disables writing `document.title`, `<html lang>`, and `<head>` tags so Pi Roam's `chrome` plugin stays sole owner.
  - `key: string`: **mandatory for multi-instance mounts** (`toolCard`, split panes, repeated rows, `GitHubPrActions`). `hotOn.ts` warns if two mounted roots share a path in one document because `effect/ui/kit` derives accessibility element IDs (`aria-controls`, `aria-labelledby`, `htmlFor`) from the root path. Use React's `useId()` (or a stable domain ID like `thing` / `toolCallId`) as `key`.
  - `onEmit: (event: Events) => void`: typed push channel from the Effect UI root back to the React wrapper (for `MakeProps.onState`, `TitleBarTitle`, `useChrome`, closing a sheet, etc.).
  - `fallback`: root-level error boundary view.
- **`Renderer.Root` handle**:
  - `root.setProps(nextProps)`: updates props without remounting the component tree.
  - `root.send(msg)`: pushes external messages if needed.
  - Closing the mount's `Scope` (`Scope.close(scope, Exit.void)`) unmounts the DOM, removes listeners, stops subscriptions, and interrupts all running Effect fibers.

### 5.2 DOM, Events, Overlays, and Keyboard Isolation
Verified in `packages/effect/src/ui/html/internal/dom.ts` and `BrowserHost.ts`:
- **Container-scoped event delegation (`dom.ts:942`)**: `dom.makeHost(container)` attaches delegated capture listeners to the **mount `container` element**, NOT `document`. Effect UI islands do not collide with React's root or other plugins.
- **Native Top-Layer Overlays**: `effect/ui/kit` (`Dialog`, `AlertDialog`, `Drawer`, `Popover`, `ContextMenu`, `Menu`, `Combobox`, `Select`, `Tooltip`) uses native browser `<dialog>.showModal()` and `showPopover()`. Overlays render in the browser top layer—escaping Pi Roam's `overflow: hidden` panes without React portals or z-index battles.
- **Keyboard interoperability with Pi Roam `key-dispatch.ts`**: Pi Roam listens for `keydown` on `window` in the bubbling phase and skips events with `defaultPrevented === true` or focused inputs. Effect UI handlers marked `{ preventDefault: true }` cleanly consume handled keys without triggering Pi Roam global shortcuts.
- **Controlled inputs & IME**: Effect UI natively preserves caret/selection positions on controlled `input`/`textarea` updates and defers writes during IME composition.
- **Drag & Drop**: Effect UI's `draggable(data)` and `dropTarget({ accepts })` operate on standard `DataTransfer` MIME types and can interoperate with Pi Roam's drag-and-drop mention links.

### 5.3 `Query.StreamService` + `Command.Service` ↔ Chord Sync Mapping
Verified in `packages/effect/src/ui/Query.ts`, `Command.ts`, and `chord/dist/host/reference.d.ts`, `ref-state.d.ts`:

| Pi Roam / Chord concept | Idiomatic Effect UI counterpart |
| --- | --- |
| `HeldStore` reference deduplication | `Query.Cache` deduplication per `(StreamService, args)` |
| 30s linger (`HELD_LINGER_MS`) | `idleTimeToLive: "30 seconds"` on `Query.StreamService` |
| `usePreHold()` on `pointerdown` | `MyHoldQuery.prefetch(args)` |
| `useOptimistic` over synced state | `MyHoldQuery.patch(args, fn)` on `Command.Service` (auto-confirmed on next stream emission, auto-reverted on failure) |
| Live state + reconnect preservation | `Query.StreamService` stream + `reconnecting` (`waiting: true` while preserving last value) |
| `useAction(held)` + `HeldStore.keep` | `Command.Service` calling `PiChord.call(...)` which holds/keeps the `Reference` until settlement & bridges fiber interruption to `withAbortSignal` |
| `usePageSlot` / `slotOf` | `PiSlots` service + `UiAtom` (backed by `slotOf(host, slot, part)`) |
| `useMessages` / `Translations` | `PiI18n` service + `UiAtom` (backed by `followActiveLanguage(host)`) |
| `useLinks` | `PiLinks` service (`href` helper for `<a>` + `open`/`replace` silent `Command`s) |
| `reportError` / React `onCaughtError` | `MessageLog` layer forwarding `Failed` & `LayerFailed` entries to Pi Roam `reportError` |

**Critical design rule: Pure Schema data in Queries, live handles in `PiChord`**
- `Query.StreamService` encodes/compares `Success` through `effect/Schema` (for structural dedup, `MessageLog`, DevTools, and `Story` tests).
- Never store live Chord `Reference` or tick method closures (`held.can.write`) inside `Query` data or `Model`.
- Instead, `Query.StreamService` emits pure Schema snapshots `{ data, can: { read: boolean, write: boolean, ... } }` and fails on Chord `denied`/`ended`/`failed` states with typed `Schema.TaggedError`s.
- Mutations run through `Command.Service` -> `PiChord.call(Contract, params, tick, fn)`, which looks up or acquires the live `Reference`, checks grant, keeps it alive until completion, and forwards fiber interruption via `AbortController` -> Chord `withAbortSignal`.

### 5.4 Pi Roam Things-Layer Contracts Usable Directly from Effect
Verified in `src/api/v1/index.ts` and `dist/src/things/{thing-page,lists-page}.js`:
- `useThing(Kind, workspace, thing, read)` -> `host.hold(Kind.contract, paramsOf(workspace, thing), ctx, { follow })`
- `useWorkspace(workspace, read)` -> `host.hold(Workspace, { workspace }, ctx, { follow })`
- `useThings(workspace, filter)` -> `host.hold(ThingsList, { workspace, kind: filter.kind?.name ?? NO_KIND, from: filter.from ?? "" }, ...)`
- `useManagedThings` -> `ManagedThingsList`
- `usePeople` -> `ShareList`
- `useSelection` -> `SelectionList`
- `useLocate` -> `Locate`
- `useTargetNames` -> `TargetNames`
- Also directly holdable: `Me`, `Pi`, `PublicBase`, `MyMarks`, `ArchivedPlace`, `DefaultApp`, `ThingPlace`.

**Two data-acquisition modes for `thingPage` / `workspaceView`**:
1. **Pure Effect Hold (`read: []` on registration)**: `thingPage` still checks admission and draws `NotAvailable` if denied, with zero unused-read warnings; Effect UI holds the members via `Query.StreamService` (and can hold additional contracts like `ThingsList` or `TargetNames` uniformly).
2. **1-Wave Handoff (`read: [...]` on registration)**: When 1-wave initial load latency matters (e.g. `?view=<id>` or compact `status` lines), declare `read` on `thingPage`, read `held.data` once in the thin React adapter (satisfying Pi Roam's read-tracker), and pass the pure snapshot + grant flags into the Effect UI root's props (or seed `Query.Cache`).

### 5.5 Bidirectional Bridging: Rendering React Inside Effect UI (`Mount.make` + `createPortal`)
Verified in `packages/effect/src/ui/Mount.ts` and `@earendil-works/pi-roam/v1/web`:
- `Mount.make(name, { args }, (el, args, changes) => Effect)` attaches a scoped Effect lifecycle directly to a DOM element inside an Effect UI view.
- `createPortal` is exported directly from `@earendil-works/pi-roam/v1/web`.
- By keeping a portal registry inside the outer `<EffectIsland />` React shell, an Effect UI view can render a `ReactSlot` mount onto any `<div>`, and the React shell portals any React node into that DOM element—**preserving all React ancestor contexts** (`HostProvider`, `ViewHostProvider`, `MarkdownEnginesProvider`, `CodeTokenizerContext`, `PageCommandScope`).
- This enables Effect UI views to natively host:
  - Foreign plugin registries (`GitHubPrActions`)
  - Pi Roam base components (`<HostedView>`, `<Settings>`, `<AddThing>`, `<Share>`)
  - Heavy shared Pi Roam components without re-bundling their libraries (`<TextEditor>` CodeMirror 6 in shadow root, `<CodeText>` lazy Shiki, `<Markdown>` KaTeX/Pele/Shiki).

### 5.6 Schema Sharing (`@earendil-works/pi-schema` ↔ `effect/Schema`)
Verified in `@earendil-works/pi-schema/dist/index.d.ts`:
- Chord contracts (`contract.ts`) must use `@earendil-works/pi-schema` (`obj`, `str`, `bool`, `int`, `arr`, `opt`, `union`, etc.).
- `pi-schema` exports `compile(schema)` (fast runtime validator) and `equal` (structural deep equality).
- A thin `fromPiSchema<S extends PiSchema>(schema: S)` helper built on `Schema.declare` (with `compile(schema).check` as guard, `equal` as equivalence, and JSON pass-through encoding) lets `contract.ts` remain the **single source of truth** without duplicating every DTO in `effect/Schema`.

### 5.7 Unstyled UI Kit Available Out of the Box (`effect/ui/kit`)
`effect@4.2.3` ships 45+ unstyled accessible primitives in `effect/ui/kit`, including:
- Controls & Forms: `Button`, `Input`, `NumberField`, `Checkbox`, `CheckboxGroup`, `RadioGroup`, `Switch`, `Slider`, `Select`, `Combobox`, `Autocomplete`, `Toggle`, `ToggleGroup`, `Field`, `Fieldset`, `Form`, `FileDrop`, `DateField`, `DatePicker`, `TimeField`, `Calendar`, `RangeCalendar`, `OTPField`
- Overlays & Navigation: `Dialog`, `AlertDialog`, `Drawer`, `Popover`, `Tooltip`, `PreviewCard`, `Menu`, `ContextMenu`, `Menubar`, `Tabs`, `Accordion`, `Collapsible`, `Toolbar`, `NavigationMenu`, `NavigationLinks`, `Toast`, `Toaster`
- Layout & Virtualization: `ScrollArea`, `Separator`, `Avatar`, `Progress`, `Meter`, `VirtualList`, `VirtualGrid`, `SortableList`, `SortableGroup`

### 5.8 Testing Capabilities (`effect/ui/testing` & `effect/ui/html/testing`)
- `effect/ui/testing`: `Story` (pure `init`/`update`/`Command` verification without DOM), `Scene` (component integration with mock layers), `TestQuery` (deterministic `Query.StreamService` + `TestClock` testing), `TestHost`, `Play`, `Case`.
- `effect/ui/html/testing`: `HtmlScene`, `HtmlLocator`, `HtmlPlay`, `BrowserCase`, `TestHtmlHost`, `TestGlobalEvents`, `TestMediaQueries`, `TestAnimationFrames`.
- Runs cleanly under Node's built-in test runner (`node --test`) alongside Pi Roam's `@earendil-works/pi-roam/v1/testing` server/worker tests.

---

## 6. Inventory of Pi Roam UI Extension Points & Bridge Strategy

| Pi Roam Extension Point | Props from Pi Roam | Recommended Effect UI Bridge Pattern |
| --- | --- | --- |
| `thingPage` view (`ThingViewProps`) | `workspace`, `thing`, `held`, `route` | `effectThingView` (`EffectIsland` + `PiRoute`; Mode 1 pure `Query.StreamService` or Mode 2 1-wave handoff) |
| `thingPage` settings (`ThingSettingsProps`) | `ThingViewProps` + `readOnly`, `kept` | `effectSettingsView` (passes `readOnly` & `kept` as reactive props) |
| `thingPage` status (`ThingViewProps`) | `workspace`, `thing`, `held`, `route` | Mode 2 1-wave handoff (compact inline view; avoid extra hold round-trip) |
| `thingPage` make (`MakeProps<Input>`) | `workspace`, `overrides`, `prefill`, `blocked`, `onState` | `effectMakeForm` using `onEmit` to push `MakeState<Input>` up to `onState` |
| `workspaceView` (`WorkspaceViewProps`) | `workspace`, `held`, `route` | `effectWorkspaceView` |
| `appView` (`AppProps<R>`) | `root`, `path`, `focus`, `route` | `effectAppView` + `ReactSlot` for `<HostedView>` & `<Settings>`, `onEmit` for `useChrome` / `TitleBarTitle` |
| `sidePart` (`SidePartProps<V>`) | `session`, `conversation`, `route` | `effectSidePart` + `usePaneShown()` bridged as reactive prop/atom (respects `keepMounted: true`) |
| `requestForm` (`RequestFormProps<I, A>`) | `request`, `workspace`, `input`, `why`, `mine`, `progress`, `openSheet`, etc. | `effectView` with `openSheet` wired via `onEmit` or `Command` |
| `CodingRailSections` / `HomeParts` / `PiSettings` | Slot-specific props | `effectView` with `useId()` mount `key` |
| Custom registries (e.g. `GitHubPrActions`) | Custom props (`workspace`, `pr`, `onRefreshPr`) | `effectView` with `onRefreshPr` wired via `onEmit` or `Command` |
| `TitleBarTitle`, `TitleBarItem`, `useCommand` (⌘K) | Declared in React tree | Thin React shell subscribes to `onEmit` / declarative config from Effect UI to mount Pi Roam's React tokens |
| `useNarrowViewport()`, `usePaneShown()` | Reactive booleans | Bridged via `PiViewport` / `PiPaneVisibility` `UiAtom`s or props |

---

## 7. Key Risks & Mitigations

1. **Accidental `"effect"` root import breaks Chord build** -> Enforce via Biome `noRestrictedImports` + automated Chord `buildFacet` check in CI/tests.
2. **Element ID collisions across multiple islands** -> `effectView` wrapper always generates a unique `key` via React `useId()` (optionally suffixed with domain ID) and passes it to `BrowserHost.mountEffect`.
3. **Leaked Chord holds or Effect fibers on plugin reload** -> One per-plugin `PluginRuntime` subscribes to `reloadState(host)` and disposes cleanly; each island closes its child `Scope` in `useEffect` cleanup.
4. **Silent Effect UI crashes invisible to Pi Roam** -> Custom `MessageLog` layer forwards `Failed` / `LayerFailed` to Pi Roam's `reportError(what, error)`.
5. **CSS CSP violations** -> Strictly static `.css` / `.module.css` files; no runtime `<style>` insertion; verified with Playwright/browser test under Pi Roam's actual CSP headers.
6. **Stale React closures on prop updates** -> Forward latest React callbacks (`onEmit`, `onState`, `route`, `links`) through stable refs inside the thin React wrapper so the Effect UI island never remounts unnecessarily when parent callbacks re-allocate.
