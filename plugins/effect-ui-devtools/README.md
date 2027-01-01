# Effect UI DevTools

Companion Pi Roam plugin (`igouss.effect-ui-devtools`, default `off`, icon `monitoring`, requires `igouss.effect-ui`) providing a thin, CSP-safe Chord transport over `@effect/ui-devtools/Inspector`, event-driven time-travel control, optional WebMCP registration, and 12 `kebab-case` Code Mode agent tools.

## Highlights

- **Single-source contract**: `EffectUiInspector` (`contract.ts`) compiles all schemas from `effect/Schema` via `toPiSchema(...)`.
- **Thin server over `@effect/ui-devtools/Inspector`**: `server.ts` delegates ring buffering, session/instance tracking, causal chains, and `Inspector.diff` directly to `Inspector.make()`, persists `InspectorConfig` in `thingValue`, and fans out `events.controlRequested` across callers with `Deferred`-backed timeouts (zero polling).
- **CSP-safe browser sink**: `browser-sink.ts` encodes wire frames via `MessageLog.makeEncoded` (preserving `Schema.Redacted` placeholders), hooks `BrowserHost.Controllables` for `show-entry`/`resume`/`dispatch`, and optionally registers `effect_ui_*` WebMCP tools on `document.modelContext`.
- **Zero self-recording**: Inspector and Settings views mount via `effectView(..., { inspect: false })`, providing `MessageLog.noop` and `NOOP_CONTROLLABLES`.
- **Zero runtime weight when off**: Contributes its sink factory to `EffectUiDebugSinks` only while enabled.

## Agent Tools

All 12 Code Mode tools use `kebab-case` verbs on `EffectUiInspector`:

- `list-sessions`
- `list-instances`
- `list-entries`
- `count-entries`
- `get-entry`
- `get-chain`
- `get-state`
- `diff-state`
- `find-instances`
- `show-entry`
- `resume`
- `dispatch`
