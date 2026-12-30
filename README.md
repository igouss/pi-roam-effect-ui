# pi-roam-effect-ui

Shared runtime Pi Roam plugin (**`igouss.effect-ui`**) and idiomatic **Effect 4.2 + Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) integration platform for authoring [Pi Roam](https://github.com/earendil-works/pi) plugins with zero React application logic and zero bundle duplication across consumer plugins.

> **Status:** Living research & technical specification. Implementation pending.

## Architecture at a Glance

Single multi-plugin repository (`chord.plugins`: `plugins/effect-ui`, `plugins/effect-ui-devtools`) keeping `effect` and `@effect/ui-devtools` versions in strict lockstep:

- **`igouss.effect-ui` (Shared Runtime Plugin, default: `on`, icon: `layers`)**: Installed once on Pi Roam. Bundles `effect/*`, `effect/ui`, `effect/ui/html`, curated `effect/ui/kit` primitives, Elanor-tokenized `theme.css`, and the Chord/Pi Roam bridge **once** (~250–270 KB gz total), serving it to consumer plugins via a Chord Web Registry (`EffectUiPlatform`) and managing shared page-wide holds via lazy `LiveHostTier` + `pageHold`.
- **`igouss.effect-ui-devtools` (Companion DevTools Plugin, default: `off`, icon: `monitoring`)**: Toggleable live in Pi Roam's Plugins tab without restart. Plugs into `igouss.effect-ui`'s `EffectUiDebugSinks` registry to stream `MessageLog.Wire` frames over `/chord` to a server-side `@effect/ui-devtools/Inspector`, exposing native Pi Roam Code Mode agent tools and a CSP-safe inspector UI (zero DevTools weight when off).
- **Consumer Plugins (`igouss.*`)**: Depend only on the tiny `igouss-effect-ui/contract.web` contract (~1 KB gz, type-only `effect/*` imports) and declare `"requires": ["igouss.effect-ui"]` in `plugin.json`. Consumer web facets stay **~2–10 KB gz** and share one `PiChord` wire-hold cache, one `AtomRegistry`, one `PiI18n` follower, and one stylesheet.

## Documentation

- [Research Findings — Effect UI & Pi Roam Integration](docs/research-findings.md)
- [Requirements & Technical Specification](docs/requirements.md)
