# Changelog

All notable changes to `igouss.effect-ui` will be documented in this file.

## 0.1.0

- Initial release of the shared runtime plugin (`igouss.effect-ui`) bundling Effect 4.2, Effect UI, curated `effect/ui/kit` primitives, and static Elanor-tokenized `theme.css`.
- Added `EffectUiPlatform` and `EffectUiDebugSinks` Chord Web Registries with `defineEffectFeature` (`WeakMap` generation caching) and zero-effect `igouss-effect-ui/contract.web`.
- Added lazy per-host `LiveHostTier` (`getOrCreateHostTier`), `PiChord` reference manager (deduplication, `WeakMap<Contract, ...>` generation isolation, 30s linger + cap, `drain()`, `markReload()`, dynamic `followMembers` probing and union-lease merging, `keep` semantics, `AbortSignal` bridging, tick enforcement, `Query.reconnecting`, and `Query.clearSuccess`).
- Added `fromPiSchema`, `piSchemaStruct`, `contractReadSnapshotSchema`, and tagged Chord error codecs (`ChordUnavailableError`, `ChordFailedError`, `ChordRefusedError`, `ChordInvalidParamsError`).
- Added `defineChordHoldQuery`, `defineThingQuery`, the 8 standard things-layer queries (`StandardQueriesLayer`), `matchQueryResult`, and `defineChordCommand`.
- Added `<EffectIsland />`, typed view adapters (`effectView`, `effectThingView`, `effectSettingsView`, `effectStatusView`, `effectMakeForm`, `effectWorkspaceView`, `effectAppView`, `effectSidePart`), and token-guarded `ReactSlot` portals.
- Added `UiPrimitives` Elanor-tokenized component helpers and the `igouss-effect-ui/testing` headless testing harness (`createTestEffectUi`, `makeTestPiLayer`, `makeTestPiChord`).
