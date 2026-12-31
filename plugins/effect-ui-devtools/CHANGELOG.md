# Changelog

## [0.1.0]

- Initial release of `igouss.effect-ui-devtools`.
- Added seeded Global `EffectUiInspector` Thing with single-source `effect/Schema` contract, durable `InspectorConfigValue` (`thingValue`), `InspectorHostLive` `Scope`-managed server runtime, and `Deferred`-backed control timeouts.
- Added real CSP-safe browser sink (`browser-sink.ts`) streaming encoded `MessageLog.WireEntry` frames over `/chord`, push-based `events.controlRequested` time-travel/resume/dispatch execution, and `Scope`-managed WebMCP (`webmcp.ts`) registering `effect_ui_*` tools on `document.modelContext`.
- Added 13 `kebab-case` Pi Roam Code Mode tools and live hydrated pure `.ts` Inspector views (`InspectorScreen`, `InspectorSettings`, `InspectorStatus`) wrapped in `MessageLog.noop`.
- Reused single-source `InspectorConfigSchema` / `InspectorSessionSummarySchema`, `ChordCommandErrorSchema`, `defineEffectTool`, and `resolveWorkerThingEffect` across Inspector UI and worker tools, with explicit tagged `StateRef` lifecycles in `webmcp.ts`, `browser-sink.ts`, and `server.ts`, plus `WeakMap`-memoized `dispatch` message decoders in `browser-sink.ts`.
