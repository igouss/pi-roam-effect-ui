# Effect UI DevTools

Companion Pi Roam plugin (`igouss.effect-ui-devtools`, default `off`, icon `monitoring`) providing CSP-safe Effect UI inspection, first-class WebMCP tool registration, and native Pi Roam Code Mode tools backed by `@effect/ui-devtools/Inspector`.

## Highlights (v2)

- Single-source contract: `EffectUiInspector` (`contract.ts`) compiles request, result, and configuration schemas directly from `effect/Schema` via `toPiSchema(...)`.
- Event-driven control push: Control requests are pushed immediately over Chord remote `events.controlRequested` (`self.events()`), eliminating client polling (`pollControlRequests`).
- Pure `.ts` Inspector UI: `web.ts` registers native Effect UI Inspector views wrapped in `MessageLog.noop` via `registerThingPage` with zero `.tsx` files and zero React UI logic.
- Zero runtime weight when off: Attaches to `igouss.effect-ui` through the `EffectUiDebugSinks` Chord Web Registry (`MessageLog` + `BrowserHost.Controllables` fanout) only while enabled.
- First-class WebMCP: Runs `DevTools.layer({ panel: false, webMcp })`, exposing `effect_ui_*` tools to `document.modelContext` and automatically unregistering them via `Effect.abortSignal` on plugin disable or reload.

## Security and CSP

- Runs with `panel: false`: zero `srcdoc` overlay iframes and zero inline `style` attributes.
- Opens zero loopback DevTools ports or WebSockets (`127.0.0.1:4774` is never used).
- Streams `MessageLog.WireEntry` frames strictly over Pi Roam's authenticated `/chord` transport when streaming is enabled in Inspector settings.
- Preserves `Schema.Redacted` placeholders verbatim (`{ "~redacted": true }`).
- Gates `dispatch` off by default for both WebMCP and agent tools until explicitly enabled in Inspector settings.

## Agent Tools

All 13 Code Mode tools use `kebab-case` verbs on `EffectUiInspector`:

- `list-sessions`
- `list-instances`
- `list-entries`
- `count-entries`
- `get-entry`
- `get-chain`
- `get-state`
- `diff-state`
- `find-instances`
- `get-picked`
- `show-entry`
- `resume`
- `dispatch`
