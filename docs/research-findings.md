# Research Findings: Integrating Effect UI (`effect@4.2`) with Pi Roam & Chord

**Status:** Living document (verified against live source on this Pi)
**Versions verified:**
- `@earendil-works/pi-roam`: `1.12.0`
- `@earendil-works/chord`: `1.12.0`
- `@earendil-works/pi-schema`: bundled with Pi Roam `1.12.0`
- `@earendil-works/design-tokens`: `0.2.3`
- `effect`: `4.2.3` (`effect/ui`, `effect/ui/html`, `effect/ui/kit`, `effect/ui/testing`, `effect/ui/html/testing`)
- `@effect/ui-devtools`: `4.2.3` (`@effect/ui-devtools/Inspector`, `@effect/ui-devtools/DevTools`, `@effect/ui-devtools/DevToolsHeadless`, `@effect/ui-devtools/node`)

**Target scope:** Authoring custom user plugins (e.g. `igouss.*` plugins) idiomatically in Effect UI while integrating natively into Pi Roam's built-in web UI with zero Pi Roam fork and zero bundle duplication across plugins.

---

## 1. Executive Summary

Pi Roam's web frontend is **React 19 + Elanor (`@base-ui/react`)** hosted on **Chord** (Earendil's distributed state/sync/plugin runtime). However, Pi Roam's data, sync, storage, i18n, and navigation foundations live **outside React**:

1. **Chord's client runtime is framework-agnostic**: `Host`, `Reference`, `followMembers`, `RefState`, `reloadState`, `followActiveLanguage`, and all Pi Roam things-layer contracts (`Workspace`, `ThingsList`, `ManagedThingsList`, `SelectionList`, `ShareList`, `Locate`, `TargetNames`, `Me`, `Pi`, `PublicBase`, `MyMarks`) work directly from plain TypeScript / Effect without React hooks.
2. **Shared Runtime Plugin (`igouss.effect-ui`) eliminates N× bundle duplication**: Because Chord only externalizes `KINDS.web.hostPackages`, bundling `effect/ui` into each plugin would duplicate ~229–379 KB gz per plugin. Instead, making `igouss.effect-ui` a **Pi Roam plugin** that bundles `effect/ui` + `theme.css` **once** and exposes it via a **Chord Web Registry (`EffectUiPlatform`)** + `pageHold` reduces every consumer plugin's web bundle to **~2–10 KB gz**, shares one `PiChord` wire-hold cache & `AtomRegistry` across all consumer plugins, and eliminates consumer-side bundler pitfalls.
3. **Effect UI (`effect@4.2.3`) has first-class embedded island support**: `BrowserHost.mountEffect` accepts `head: false`, `key: string`, `onEmit`, and `fallback`, returns a `Renderer.Root` with `setProps(nextProps)`, and ties all DOM nodes, event listeners, subscriptions, and fibers to an Effect `Scope`.
4. **`Query.StreamService` is an almost 1-to-1 match for Pi Roam's `HeldStore`**: keyed deduplication, `idleTimeToLive: "30 seconds"` (matching `HELD_LINGER_MS`), `prefetch` (matching `usePreHold`), `patch` optimistic updates over live streams (matching `useOptimistic`), and `reconnecting` semantics.
5. **Critical build constraint verified empirically**: Chord compiles plugin facets with esbuild `format: "cjs"` and `logOverride: { "empty-import-meta": "error" }`. Importing from the root `"effect"` barrel **fails the build** (`ConfigProvider.js:745` uses `import.meta?.env`), whereas **subpath imports** (`effect/Effect`, `effect/Layer`, `effect/Schema`, `effect/Scope`, `effect/Stream`, `effect/ui`, `effect/ui/html`, `effect/ui/kit`) **pass with 0 errors and 0 warnings**. Under the Shared Runtime Plugin pattern, consumer plugins never import `effect` at runtime at all (type-only imports).
6. **Bidirectional bridging is clean**: React mounts Effect UI via a thin `<EffectIsland />` wrapper; Effect UI can embed Pi Roam React components (`<HostedView>`, `<Settings>`, `<TextEditor>`, `<CodeText>`, or third-party contributed components like `GitHubPrActions`) via `Mount.make` + `react-dom`'s `createPortal`, preserving all React ancestor contexts.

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
- **Cross-plugin sharing**: Every web plugin runs in the same browser JS realm (`window` / `document`). Plugins share live runtime values across bundles via **Chord Web Registries** (`host.serve(Registry)` + `self.contribute(Registry, value)` + `useRegistry(Registry)` — used by `pi.commands`, `pi.chrome`, and `igouss.github`), `Components` tokens, and `namedContext(name, fallback)`.
- **Facet setup vs lifecycle (`chord/dist/host/facet.d.ts`)**: `defineFacet((host, self) => ...)` is purely declarative (`host.serve`, `self.contribute` — `FacetSelf` has no `onDispose`). Page-wide runtime lifecycles with mount/unmount teardown belong in a **`pageHold(self, Component)`** (mounted by `pi.chrome` inside `RemountAtApplies`), whose React `useEffect` cleanup runs cleanly on plugin disable, reload, or page teardown.

### 2.2 State, Holds, Slots, and Hot Reload
- **`HeldStore` (`src/api/v1/web/held-store.ts`)**: maintains one Chord `Reference` per `(Contract, paramsKey)` with reference counting, a 30s linger (`HELD_LINGER_MS = 30_000`, `HELD_LINGER_CAP = 256`), `keep(ref)` so in-flight RPCs never lose their hold on navigation, and `reloads.subscribe(() => this.drain())` on plugin apply. Note: `heldStoreOf` is internal to the base and **not** exported from `/v1/web`—Effect UI implements its own equivalent in `PiChord` over `host.hold`.
- **`PageSlot` (`src/api/v1/web/page-slot.ts`)**: `slotOf(host, MySlot, part)` is exported from `/v1/web` and is **100% React-free** (`read()`, `set(v)`, `subscribe(fn)`, `remove()`, `ready()`). Survives component unmount and plugin reload, with optional per-person `localStorage` persistence and schema versioning.
- **Hot Reload (`RemountAtApplies`, `src/api/v1/web/remount.ts`)**: whenever a plugin apply changes web scripts (`reloadState(host)` moves from `applying: true` to `applying: false`), Pi Roam unmounts and remounts the entire React tree under `HostProvider` (including every `pageHold`). Anything stored inside React state/refs is discarded; anything tied to React unmount cleanup runs cleanly.
- **Navigation & Links (`src/api/v1/web/links.ts`, `route.ts`)**: Pi Roam owns the browser's Navigation API. A top-level `followLinks` listener intercepts plain clicks on `<a href="...">` pointing to own addresses (respecting `LinkBase` for proxied/Radius hosts). Programmatic navigation goes through `useLinks()` (`href`, `open`, `replace`) and view sub-routes via `ViewRoute<P>` (`value`, `go`, `replace`).
- **Global Key Dispatcher (`src/api/v1/web/key-dispatch.ts`)**: listens for `keydown` on `window` in the **bubbling phase**. It leaves a key press alone if `event.defaultPrevented` is true, focus is inside an input/text field, or an IME composition is active.
- **Error Reporting (`src/web/page.tsx`, `src/web/page-errors.ts`)**: uncaught errors, unhandled rejections, React `onCaughtError`, and calls to `reportError(what, error)` / `reportWarning(...)` (exported from `/v1`) are forwarded to the server and attributed to the plugin that threw them (surfaced in the Plugins UI and `pi__control__plugins__errors`).
- **CSP, Selection & CSS Layers (`src/web/page.css`, `src/web/reset.css`)**:
  - Page CSP enforces `style-src 'self'`: **runtime-injected `<style>` elements are blocked**. All styles must be static `.css` / `.module.css` files bundled by Chord.
  - `page.css` declares `@layer reset, elanor, katex;`. Unlayered plugin CSS automatically takes precedence over reset and Elanor styles.
  - `reset.css` sets `body { -webkit-user-select: none; user-select: none; }` without a global `[data-selectable]` CSS rule, while `plugins/layout/pane-commands.tsx` scopes **Cmd+A** to `[data-selectable]`. Adding `[data-selectable] { -webkit-user-select: text; user-select: text; }` in `igouss.effect-ui`'s `theme.css` ensures both mouse text selection (including Safari) and Cmd+A work automatically on read-only panes.
  - `@earendil-works/design-tokens/dist/pi/tokens.css` defines **491 `--semantic-*` CSS custom properties** on `:root` supporting both `prefers-color-scheme` and Pi Roam's manual Preferences override (`[data-color-scheme="dark"]` / `[data-color-scheme="light"]`) with zero JS theme wiring or remounts.
- **Host package install guard (`dist/src/host-packages.js`)**: `hostDependencyIn` (run by `pi-roam plugin check` and plugin installation) forbids placing `@earendil-works/pi-roam`, `react`, `react-dom`, `@earendil-works/elanor-react`, `marked`, or `@base-ui/react` in `dependencies` or `optionalDependencies`—they must appear only in `peerDependencies` / `devDependencies`.
- **Wire-hold deduplication (`chord/dist/host/host.js:1081`, `members.d.ts:66`)**: Chord's transport layer **already shares one WebSocket wire hold** across different plugins' bundled copies of the same contract (*decision: "References share one wire hold"*—a shared remote object keeps no consumer's `Contract` object). Therefore `PiChord` must key its cache by **`WeakMap<Contract, Map<paramsKey, Entry>>`** (by contract object identity, matching Pi Roam's `HeldStore`), avoiding cross-generation pinning and fingerprint mismatches while still sharing a single wire hold across all plugins.
- **Web script evaluation order (`chord/dist/web/scripts.js`)**: Chord evaluates plugin web scripts in plugin-path order (e.g. `igouss.arbiter` evaluates before `igouss.effect-ui`). Consumer plugins therefore cannot safely perform eager top-level calls into `igouss.effect-ui`; lazy factory evaluation (`defineEffectFeature((eui) => ...)`) is required for load-order independence.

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
   - `igouss.github` already consumes `igouss.webhooks` via `igouss-webhooks/contract.web`, and `igouss.pr-arch-review` already consumes `igouss.github` via `igouss-github/contract.web` with `"requires": ["igouss.github", "igouss.webhooks"]`—making the Shared Runtime Plugin pattern (`igouss.effect-ui`) completely native to this ecosystem.

---

## 4. Empirical Build, Bundle Size, & TypeScript Verification

### 4.1 Chord Bundler Test (`esbuild` with Chord's exact flags)
Tested directly against `effect@4.2.3` using the exact esbuild configuration from `chord/dist/node/plugins/build.js`:
- `bundle: true`, `format: "cjs"`, `platform: "browser"`, `target: "es2022"`, `minify: true`
- `define: { __dirname: "__chord_plugin_dirname", __filename: "__chord_plugin_filename" }`
- `logOverride: { "empty-import-meta": "error" }`
- `supported: { "dynamic-import": false }`

**Compatibility results:**

| Import style | Result | Notes |
| --- | --- | --- |
| `import { Effect, Layer, Schema } from "effect"` | **FAIL** | Pulls in `effect/dist/ConfigProvider.js:745` (`...import.meta?.env`), rejected by `empty-import-meta: "error"` |
| Subpath imports: `effect/Effect`, `effect/Layer`, `effect/Schema`, `effect/Scope`, `effect/Stream`, `effect/ui`, `effect/ui/html`, `effect/ui/kit` | **PASS (0 errors, 0 warnings)** | Zero `__dirname`/`__filename` markers, zero `import.meta`, zero dynamic `import()` |

**Measured bundle sizes (real esbuild measurements):**

| Bundle contents | Chord default (`devOn`/`hotOn`) | `--conditions=production` | Dev delta |
| --- | --- | --- | --- |
| Minimal sample (`Effect`+`Layer`+`Schema`+`Scope`+`ui`+`html` + 3 kit components) | 441.3 KB min / **155.9 KB gz** | — | — |
| Full core (`Effect`, `Layer`, `Schema`, `Scope`, `Stream`, `ui`, `ui/html`) | 677.2 KB min / **228.7 KB gz** | 653.2 KB min / **219.8 KB gz** | **+8.9 KB gz** |
| Core + **ALL** 45+ components of `effect/ui/kit` | 1113.0 KB min / **378.6 KB gz** | 1089.1 KB min / **369.7 KB gz** | **+8.9 KB gz** |

**Key conclusions from measurements:**
1. **Dev-mode overhead is tiny (~8.9 KB gz)** and brings useful duplicate-key/path checks and `MessageLog` diagnostics—no urgent need to strip `devOn`/`hotOn`.
2. **Tree-shaking `effect/ui/kit` matters**: Exporting a curated set of ~15–20 primitives in `igouss.effect-ui` keeps the single shared runtime plugin around **~250–270 KB gz** instead of ~379 KB gz (saving ~110 KB gz by omitting Calendar/DatePicker/RangeCalendar/VirtualGrid/Sortable/OTPField until needed).
3. **Deduplicating across plugins matters most**: Without a shared runtime plugin, 8 plugins would ship `8 × 250–380 KB = 2–3 MB gz`. With the **Shared Runtime Plugin (`igouss.effect-ui`)**, total Effect UI weight across *all* plugins combined is **1× (~250–270 KB gz)** cached by `/sw.js`, and every consumer plugin's web facet drops to **~2–10 KB gz**.

### 4.2 TypeScript & Biome Plugin Kit Compatibility
Checked `@earendil-works/pi-roam/config/tsconfig.plugin.json` and `biome.plugin.json`:
- `strict: true`, `target: "ES2024"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`
- `verbatimModuleSyntax: true` -> requires `import type` for type-only imports (ideal for `igouss-effect-ui/contract.web.ts` to guarantee zero runtime `effect` imports leak into consumer bundles!).
- `erasableSyntaxOnly: true` -> prohibits TS `enum`, `namespace`, and constructor parameter properties. Effect 4.2's `UiSchema.TaggedEnum`, `Schema.TaggedErrorClass`, `Command.Service`, `Query.StreamService`, and `Context.Service` all use standard erasable JS syntax and comply cleanly.
- `exactOptionalPropertyTypes` is not enabled in `tsconfig.plugin.json`, so both Effect's explicit `| undefined` optional types and Pi Roam's optional properties interoperate cleanly.
- Existing `igouss.*` plugin repos (`pi-roam-github`, `pi-roam-pr-arch-review`) use **TypeScript 7.1 (`tsgo`, `typescript@^7.1.2`)** and Node `>=26.15.1` (`--import @earendil-works/pi-roam/v1/testing/register`). Phase 0 must verify `effect@4.2.3` type-checking under `tsgo` + `erasableSyntaxOnly: true` + `verbatimModuleSyntax: true`.
- Biome's `noRestrictedImports` rule should forbid importing from `"effect"` or `"effect/ConfigProvider"` inside `igouss.effect-ui` (and forbid runtime `effect/*` imports in consumer plugins' web facets!).

---

## 5. Deep-Dive on Shared Runtime Plugin & Effect UI Integration Points

### 5.1 Shared Runtime Plugin (`igouss.effect-ui`) & Two-Tier Reload Hygiene
How `igouss.effect-ui` and consumer plugins avoid both bundle duplication AND cross-generation memory leaks:

1. **Static library export (`EffectUiLibrary` Chord Web Registry)**:
   - `igouss.effect-ui/web.tsx` calls `host.serve(EffectUiLibrary, { compose: (t) => t[0]?.value })` and contributes the stateless Effect UI library + bridge factories (`Effect`, `Layer`, `Schema`, `Scope`, `Stream`, `Ui`, `Html`, `Kit`, `fromPiSchema`, `Pi`, etc.).
   - `igouss-effect-ui/contract.web.ts` exports ONLY `import type` definitions + the tiny `EffectUiLibrary` registry token + thin React wrapper factories (`effectThingView`, `effectView`, etc.).
2. **Page-wide live runtime (lazy `LiveHostTier` + `pageHold` teardown)**:
   - `EffectUiPlatform.getOrCreateHostTier(host)` creates **one shared `LiveHostTier`** lazily on first access (cached in a `WeakMap<Host, LiveHostTier>`), avoiding any mount-order race if a consumer `<EffectIsland />` renders before `pageHold`'s `useEffect` fires.
   - `igouss.effect-ui/web.tsx` registers one `pageHold(self, EffectUiHostLifecycle)` component that attaches `reloadState(host)` drain & teardown hooks (and pre-warms `PiI18n`), disposing cleanly in `useEffect` cleanup on `RemountAtApplies` or plugin disable.
   - `LiveHostTier` holds **one shared `PiChord`** (keyed by `WeakMap<Contract, Map<paramsKey, Entry>>` so retired consumer contracts GC cleanly while Chord's transport deduplicates wire holds across plugins), **one shared `AtomRegistry`** (for `PageSlot`s and `PiI18n`), **one shared `PiI18n` follower**, **one `PiMessageLog`**, and **one `theme.css`**.
3. **Per-consumer-plugin / per-island tier**:
   - Consumer plugins define components via **`defineEffectFeature((eui) => ...)`** (memoized in a `WeakMap<EffectUi, T>` so features compose cleanly across modules via `otherFeature.get(eui)`, are built once per platform generation, never per render, and are completely load-order independent).
   - Pure view helpers (`(h: Html.H<Msg>, ...) => ...`), `Model` types, and domain helpers stay normal top-level functions outside `defineEffectFeature`.
   - Each consumer plugin's own `Query.Cache`, `Command.Service` layers, and island `Scope`s live within the consumer's own mounted subtree/generation and are disposed completely when that consumer plugin unmounts or reloads—so `igouss.effect-ui` **never retains retired consumer closures or Schemas**.
   - To eliminate React 19 StrictMode double-mount races, `<EffectIsland />` creates its child `Scope` **synchronously** (`Effect.runSync(Scope.make())`), forks `BrowserHost.mountEffect` inside it, and runs `Scope.close(scope, Exit.void)` in `useEffect` cleanup so in-flight mounts are atomically interrupted with zero zombie DOM subtrees.
4. **Alternative (if ever maintaining a custom Pi Roam build / upstream PR)**:
   - Adding `effect/*` to `KINDS.web.hostPackages` (or plugin-provided browser Import Maps) would allow top-level `import` syntax in consumer plugins without `(eui) => ...` injection. The Shared Runtime Plugin achieves the same 1× bundle & shared runtime benefits **today on stock Pi Roam**.

### 5.2 Embedded Island Mounting (`BrowserHost.mountEffect`)
Verified in `packages/effect/src/ui/html/BrowserHost.ts` and `Renderer.ts`:
- `BrowserHost.mountEffect(component, props, container, options)` returns `Effect<Renderer.Root<Model, Msg, Props>, never, R | Scope>`.
- **`MountOptions` directly supports embedded islands**:
  - `head: false`: **mandatory for Pi Roam**. Disables writing `document.title`, `<html lang>`, and `<head>` tags so Pi Roam's `chrome` plugin stays sole owner.
  - `key: string`: **mandatory for multi-instance mounts** (`toolCard`, split panes, repeated rows, `GitHubPrActions`). `hotOn.ts` warns if two mounted roots share a path in one document because `effect/ui/kit` derives accessibility element IDs (`aria-controls`, `aria-labelledby`, `htmlFor`) from the root path. Use React's `useId()` (or a stable domain ID like `thing` / `toolCallId`) as `key`.
  - `onEmit: (event: Events) => void`: typed push channel from the Effect UI root back to the React wrapper (for `MakeProps.onState`, `TitleBarTitle`, `useChrome`, closing a sheet, `onRefreshPr`, etc.).
  - `fallback`: root-level error boundary view.
- **`Renderer.Root` handle**:
  - `root.setProps(nextProps)`: updates props without remounting the component tree.
  - `root.send(msg)`: pushes external messages if needed.
  - Closing the mount's `Scope` (`Scope.close(scope, Exit.void)`) unmounts the DOM, removes listeners, stops subscriptions, and interrupts all running Effect fibers.

### 5.3 DOM, Events, Overlays, and Keyboard Isolation
Verified in `packages/effect/src/ui/html/internal/dom.ts` and `BrowserHost.ts`:
- **Container-scoped event delegation (`dom.ts:942`)**: `dom.makeHost(container)` attaches delegated capture listeners to the **mount `container` element**, NOT `document`. Effect UI islands do not collide with React's root or other plugins.
- **Strict CSP (`style-src 'self'`) CSSOM compliance (`dom.ts:1052`, `kit/Positioning.ts`)**: Verified directly in `dom.ts`—Effect UI explicitly writes inline styles via **CSSOM (`element.style`)** specifically to work under `style-src-attr 'none'`, and never injects `<style>` elements. `Positioning.ts` (`Popover`, `Tooltip`, `Select`, `Combobox`, `Menu`) likewise writes `left`, `top`, and CSS variables (`--anchor-width`, `--available-height`) via CSSOM and preserves them across re-renders.
- **Native Top-Layer Overlays**: `effect/ui/kit` (`Dialog`, `AlertDialog`, `Drawer`, `Popover`, `ContextMenu`, `Menu`, `Combobox`, `Select`, `Tooltip`) uses native browser `<dialog>.showModal()` and `showPopover()`. Overlays render in the browser top layer—escaping Pi Roam's `overflow: hidden` panes without React portals or z-index battles.
- **Keyboard interoperability with Pi Roam `key-dispatch.ts`**: Pi Roam listens for `keydown` on `window` in the bubbling phase and skips events with `defaultPrevented === true` or focused inputs. Effect UI handlers marked `{ preventDefault: true }` cleanly consume handled keys without triggering Pi Roam global shortcuts.
- **Controlled inputs & IME**: Effect UI natively preserves caret/selection positions on controlled `input`/`textarea` updates and defers writes during IME composition.
- **Drag & Drop**: Effect UI's `draggable(data)` and `dropTarget({ accepts })` operate on standard `DataTransfer` MIME types and can interoperate with Pi Roam's drag-and-drop mention links.

### 5.4 `Query.StreamService` + `Command.Service` ↔ Chord Sync Mapping
Verified in `packages/effect/src/ui/Query.ts`, `Command.ts`, and `chord/dist/host/reference.d.ts`, `ref-state.d.ts`:

| Pi Roam / Chord concept | Idiomatic Effect UI counterpart |
| --- | --- |
| `HeldStore` reference deduplication | Shared `PiChord` + `Query.Cache` deduplication per `(StreamService, args)` |
| 30s linger (`HELD_LINGER_MS`) | `PiChord` 30s linger + `idleTimeToLive: "30 seconds"` on `Query.StreamService` |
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

### 5.5 Pi Roam Things-Layer Contracts Usable Directly from Effect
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

### 5.6 Bidirectional Bridging: Rendering React Inside Effect UI (`Mount.make` + `createPortal`)
Verified in `packages/effect/src/ui/Mount.ts` and `@earendil-works/pi-roam/v1/web`:
- `Mount.make(name, { args }, (el, args, changes) => Effect)` attaches a scoped Effect lifecycle directly to a DOM element inside an Effect UI view.
- `createPortal` is exported directly from `@earendil-works/pi-roam/v1/web`.
- By keeping a portal registry inside the outer `<EffectIsland />` React shell, an Effect UI view can render a `ReactSlot` mount onto any `<div>`, and the React shell portals any React node into that DOM element—**preserving all React ancestor contexts** (`HostProvider`, `ViewHostProvider`, `MarkdownEnginesProvider`, `CodeTokenizerContext`, `PageCommandScope`).
- This enables Effect UI views to natively host:
  - Foreign plugin registries (`GitHubPrActions`)
  - Pi Roam base components (`<HostedView>`, `<Settings>`, `<AddThing>`, `<Share>`)
  - Pi Roam's `WorkingMark` (`@earendil-works/pi-roam/v1/web/transcript`, a React `ComponentToken` backed by `working-light.png` / `working-dark.png` sprite strips) with a pure-CSS 6-dot fallback if `pi.transcript` is disabled
  - Heavy shared Pi Roam components without re-bundling their libraries (`<TextEditor>` CodeMirror 6 in shadow root, `<CodeText>` lazy Shiki, `<Markdown>` KaTeX/Pele/Shiki).

### 5.7 Schema Sharing (`@earendil-works/pi-schema` ↔ `effect/Schema`)
Verified in `@earendil-works/pi-schema/dist/index.d.ts`:
- Chord contracts (`contract.ts`) must use `@earendil-works/pi-schema` (`obj`, `str`, `bool`, `int`, `arr`, `opt`, `union`, etc.).
- `pi-schema` exports `compile(schema)` (fast runtime validator) and `equal` (structural deep equality).
- A thin `fromPiSchema<S extends PiSchema>(schema: S)` helper built on `Schema.declare<Static<S>>` (`R = never`, satisfying `Query.StreamService`'s `Service.NoServices` constraint, with `compile(schema).check` as guard, `equal` as equivalence, and JSON pass-through encoding) lets `contract.ts` remain the **single source of truth** without duplicating every DTO in `effect/Schema`.

### 5.8 Unstyled UI Kit Available Out of the Box (`effect/ui/kit`)
`effect@4.2.3` ships 45+ unstyled accessible primitives in `effect/ui/kit`:
- Controls & Forms: `Button`, `Input`, `NumberField`, `Checkbox`, `CheckboxGroup`, `RadioGroup`, `Switch`, `Slider`, `Select`, `Combobox`, `Autocomplete`, `Toggle`, `ToggleGroup`, `Field`, `Fieldset`, `Form`, `FileDrop`, `DateField`, `DatePicker`, `TimeField`, `Calendar`, `RangeCalendar`, `OTPField`
- Overlays & Navigation: `Dialog`, `AlertDialog`, `Drawer`, `Popover`, `Tooltip`, `PreviewCard`, `Menu`, `ContextMenu`, `Menubar`, `Tabs`, `Accordion`, `Collapsible`, `Toolbar`, `NavigationMenu`, `NavigationLinks`, `Toast`, `Toaster`
- Layout & Virtualization: `ScrollArea`, `Separator`, `Avatar`, `Progress`, `Meter`, `VirtualList`, `VirtualGrid`, `SortableList`, `SortableGroup`

### 5.9 Testing Capabilities (`effect/ui/testing` & `effect/ui/html/testing`)
- `effect/ui/testing`: `Story` (pure `init`/`update`/`Command` verification without DOM), `Scene` (component integration with mock layers), `TestQuery` (deterministic `Query.StreamService` + `TestClock` testing), `TestHost`, `Play`, `Case`.
- `effect/ui/html/testing`: `HtmlScene`, `HtmlLocator`, `HtmlPlay`, `BrowserCase`, `TestHtmlHost`, `TestGlobalEvents`, `TestMediaQueries`, `TestAnimationFrames`.
- Runs cleanly under Node's built-in test runner (`node --test`) alongside Pi Roam's `@earendil-works/pi-roam/v1/testing` server/worker tests. Consumer plugins pass `createTestEffectUi()` from `igouss-effect-ui/testing` (devDependency) directly into their `makeXxxView(eui)` factories.

### 5.10 `@effect/ui-devtools@4.2.3` Integration & CSP Analysis

Verified against `@effect/ui-devtools@4.2.3` (`src/DevTools.ts`, `src/DevToolsHeadless.ts`, `src/Inspector.ts`, `src/internal/layer.ts`, `src/internal/tools.ts`, and `README.md`) plus an empirical Chord esbuild probe:

**What `@effect/ui-devtools` provides:**
- **`Inspector` (`@effect/ui-devtools/Inspector`)**: Pure headless core (zero DOM, zero iframe, zero `<style>`) that ingests `MessageLog.Wire` frames (`MessageLog.makeEncoded`) and maintains timeline entries, causal chains (`#n`), instance trees, current/historical Model & Query state, Model diffs, and `Schema.Redacted` placeholder safety.
- **Browser Overlay (`DevTools.layer`)**: Floating corner button/panel with Timeline, Instance tree, Causal chain, Model diff (`CHANGED` badge), **Pick** (click element -> owning instance), **Time travel** (pause root & render `inert` copy at entry `#n`), **Stop recording** filters, and optional **WebMCP** (`document.modelContext`).
- **Agent / MCP Tools (`internal/tools.ts`, `@effect/ui-devtools/node`)**: 16 structured inspection & control tools (`list_sessions`, `list_instances`, `list_entries`, `count_entries`, `get_entry`, `get_chain`, `get_state`, `diff_state`, `show_entry`, `resume`, `set_recording`, `get_message_schema`, `find_instances`, `get_picked`, `dispatch`, `wait`).

**Empirical Chord esbuild & CSP audit (critical blockers found in `internal/layer.ts`):**
- **Bundler check**: Both `@effect/ui-devtools/Inspector` (**41.7 KB gz** standalone; much less marginal overlap with `effect`) and `@effect/ui-devtools/DevTools` (**178.5 KB gz** standalone) compile under Chord's exact esbuild flags with **0 errors**.
- **CSP Blocker 1 — Stock overlay iframe (`internal/layer.ts:430-442`, `110-118`)**: `DevTools.layer({ panel: true })` creates an `iframe.srcdoc` containing an inline `<style>` tag AND sets `frame.setAttribute("style", ...)` and `box.setAttribute("style", ...)`. Under Pi Roam's strict `style-src 'self'` CSP (`chord/dist/node/surfaces/web.js:35`), **the stock `panel: true` overlay is blocked by CSP** (an `iframe.srcdoc` inherits its parent document's CSP).
- **CSP Blocker 2 — Loopback server (`127.0.0.1:4774`)**: Pi Roam sets `connect-src 'self' ws(s)://<origin>` (`chord/dist/node/http/headers.js:113`), which **blocks** connecting from the browser page to `ws://127.0.0.1:4774` (and loopback port 4774 would not work over Tailscale/remote Pi Roam anyway).

**Clean Pi Roam-native solution (zero CSP violations, works remotely over Tailscale, zero extra ports):**
1. **Extension hook in `igouss.effect-ui` (tiny, ~0 KB overhead when off)**:
   - Expose a Chord Web Registry `EffectUiDebugSinks` in `igouss.effect-ui` so an optional companion plugin (**`igouss.effect-ui-devtools`**, toggleable on/off in Pi Roam's Plugins tab without restart) can fan into the shared `MessageLog` (`MessageLog.fanoutAll`) and `BrowserHost.Controllables` (`controllablesAll`) without adding DevTools weight to `igouss.effect-ui` when disabled.
2. **Native Pi Roam Agent Tools via Chord (replaces loopback MCP port 4774)**:
   - When `igouss.effect-ui-devtools` is enabled (and recording is toggled on per person/tab), the browser streams `MessageLog.Wire` batches over a Chord remote contract on the **existing authenticated `/chord` WebSocket** (`connect-src 'self'`, works remotely/over Tailscale, enforces Pi Roam auth/permissions!).
   - `igouss.effect-ui-devtools/server.ts` feeds frames into `@effect/ui-devtools/Inspector` in Node (zero browser overhead for history/querying!).
   - `igouss.effect-ui-devtools/worker.ts` exposes the `@effect/ui-devtools` tools (`list_sessions`, `list_instances`, `list_entries`, `count_entries`, `get_entry`, `get_chain`, `get_state`, `diff_state`, `find_instances`, `get_picked`, plus explicit opt-in `show_entry` / `resume` / `dispatch`) directly as **Pi Roam Code Mode agent tools** (`igouss__effect_ui_devtools__*`) — no `.mcp.json`, no Vite, no unauthenticated loopback port.
3. **CSP-safe Human Inspector UI (two clean options)**:
   - **Native Pi Roam Inspector pane/modal (preferred)**: Built with Effect UI + static `theme.css` (mounted with `MessageLog.noop` so it never logs itself), registered as a `modalRouteView` (opened via ⌘K **"Open Effect UI Inspector"**) or session `sidePart`, powered by `@effect/ui-devtools/Inspector` + `BrowserHost.Controllables` (Timeline, Causal Chains, Model Diffs, Pick via CSSOM highlight, Time Travel pause/resume). 100% `style-src 'self'` compliant and Elanor-themed.
   - **Stock `viewer.html` on a plugin HTTP route (optional quick win)**: Serve `@effect/ui-devtools/dist/viewer.html` (589 KB, ships inside the npm package) from `igouss.effect-ui-devtools/server.ts` at `/x/igouss.effect-ui-devtools/viewer` with its own route `Http` CSP, fed via same-origin WebSocket (`/x/igouss.effect-ui-devtools/ws`, allowed by `connect-src 'self'`).
4. **First-Class WebMCP (`internal/webmcp.ts`, verified CSP-safe & hot-reload-safe)**:
   - When the browser exposes `document.modelContext.registerTool`, `DevTools.layer({ panel: false, webMcp: true | { dispatch: true } })` registers all 15 read/control tools (plus `effect_ui_dispatch` when `dispatch: true` is opted in) prefixed with `effect_ui_` and annotated `{ debugging: true, readOnlyHint, consequentialHint }` for automatic discovery by `chrome-devtools-mcp --categoryExperimentalThirdParty` and WebMCP-capable browsers.
   - Verified in `internal/webmcp.ts:45,87`: passing `panel: false` skips the CSP-blocked `srcdoc` iframe entirely, and tool registration passes `{ signal: closed }` (`Effect.abortSignal`), so closing the DevTools `Layer` on plugin disable or `RemountAtApplies` **atomically unregisters every `effect_ui_*` WebMCP tool** with zero stale registrations.
   - Both WebMCP and the `/chord`-backed server agent tools share the same pause/resume state and `Schema.Redacted` placeholder guarantees.
5. **Multi-plugin repository packaging (Layout C)**:
   - Placing `plugins/effect-ui` (`"default": "on"`, icon `"layers"`) and `plugins/effect-ui-devtools` (`"default": "off"`, icon `"monitoring"`) in the same repo (`"chord": { "plugins": ["plugins/effect-ui", "plugins/effect-ui-devtools"] }`) guarantees strict version lockstep between `effect` and `@effect/ui-devtools` (explicitly required by `@effect/ui-devtools`) while keeping DevTools independently toggleable in Pi Roam's Plugins tab.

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

## 7. Complete Risk & Mitigation Matrix

| Risk / Issue | Mitigation |
| --- | --- |
| **Bundle duplication across N plugins (~230–380 KB gz × N)** | **Shared Runtime Plugin (`igouss.effect-ui`)**: bundles `effect/ui` + curated `kit` + `theme.css` **once**; consumer plugins import only tiny type-only `contract.web.ts` (~2–10 KB gz each). |
| **Accidental `"effect"` root import breaks Chord build (`ConfigProvider.js` `import.meta`)** | Consumer plugins never import `effect` at runtime. Inside `igouss.effect-ui`, enforce subpath imports via Biome `noRestrictedImports` + automated `test/bundler.test.ts` calling Chord's `buildFacet`. |
| **Cross-plugin duplicate Chord holds / generation pinning** | Key `PiChord` by `WeakMap<Contract, Map<paramsKey, Entry>>` (Chord's transport already shares one wire hold across plugins via *"References share one wire hold"*). Retired contracts GC automatically with zero cross-generation pinning or fingerprint mismatch. |
| **StrictMode async mount race & `pageHold` ordering race** | Create child `Scope` synchronously (`Effect.runSync(Scope.make())`) and close atomically in `useEffect` cleanup; initialize `LiveHostTier` lazily via `WeakMap<Host, LiveHostTier>` so mount order vs `pageHold` never matters. |
| **Cross-generation memory leaks on consumer plugin hot-reload** | Two-tier scoping: shared `PiChord` drains lingering entries on `reloadState`; each consumer plugin's `Query.Cache` / `Command` layers & `Scope`s dispose on unmount / `RemountAtApplies`; `defineEffectFeature` caches via `WeakMap<EffectUi, T>`. |
| **Plugin web script evaluation order (`igouss.arbiter` before `igouss.effect-ui`)** | Lazy factory evaluation via `defineEffectFeature((eui) => ...)` invoked only after `EffectUiPlatform` registry resolves—100% load-order independent. |
| **Host package dependency violation (`hostDependencyIn`)** | Keep `@earendil-works/pi-roam`, `react`, `react-dom`, `@earendil-works/elanor-react`, `marked`, and `@base-ui/react` strictly in `peerDependencies`/`devDependencies` of `igouss-effect-ui`. |
| **Element ID collisions across multiple islands** | `<EffectIsland />` always generates a unique `key` via React `useId()` and passes `{ head: false, key }` to `BrowserHost.mountEffect`. |
| **Keyboard shortcut clashes (`key-dispatch.ts`), selection (`reset.css`) & overlay clipping** | Native top-layer `<dialog>` / `popover` in `effect/ui/kit` (verified CSSOM CSP-safe in `dom.ts:1052`), `{ preventDefault: true }` on handled keys, and `[data-selectable] { -webkit-user-select: text; user-select: text; }` in `theme.css`. |
| **Silent Effect UI defects invisible to Pi Roam** | `PiMessageLogLayer` forwards `Failed` / `LayerFailed` to Pi Roam's `reportError(what, error)`. |
| **CSS CSP violations (`style-src 'self'`)** | Single static `theme.css` bundled by `igouss.effect-ui` using `--semantic-*` tokens (verified Effect UI inline styles use CSSOM, zero `<style>` tags). |
| **Missing runtime plugin (if `igouss.effect-ui` is disabled)** | Consumer plugins declare `"requires": ["igouss.effect-ui"]` in `plugin.json`; `<EffectIsland />` gracefully renders a clear non-crashing notice (`NotAvailable` / waiting state) if `useRegistry(EffectUiPlatform)` is `undefined`. |
| **Stale React closures on prop updates** | Forward latest React callbacks (`onEmit`, `onState`, `route`, `links`) through stable refs inside `<EffectIsland />` so parent re-renders never remount Effect UI trees. |
| **TypeScript 7 (`tsgo`) compatibility** | Verify `effect@4.2.3` + `fromPiSchema` under `typescript@^7.1.2` + `erasableSyntaxOnly` + `verbatimModuleSyntax` in Phase 0. |
| **`@effect/ui-devtools` stock overlay & port 4774 blocked by Pi Roam CSP (`style-src 'self'`, `connect-src 'self'`)** | Expose `EffectUiDebugSinks` registry hook in `igouss.effect-ui` and build optional `igouss.effect-ui-devtools` plugin using headless `@effect/ui-devtools/Inspector`: stream Wire frames over `/chord` to server-side `Inspector` + native Pi Roam agent tools, and render a CSP-safe native Pi Roam inspector modal/pane (or serve `viewer.html` at `/x/igouss.effect-ui-devtools/viewer` with its own route CSP). |
