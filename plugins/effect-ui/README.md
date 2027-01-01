# Effect UI

Shared host-tier runtime plugin (`igouss.effect-ui`, default `on`, icon `layers`) for authoring standalone Pi Roam v1 plugins with **Effect 4.2** and **Effect UI** (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) in pure `.ts` files with zero JSX and zero React application code.

## What igouss.effect-ui Owns

`igouss.effect-ui` serves `EffectUiHost` (`HostTierProvider`) and `EffectUiDebugSinks` on Chord Web Registries and owns only the genuinely page-wide singletons:

- Shared `AtomRegistry` with reactive Pi Roam atoms (`PiLanguage`, `PiTheme`, `PiConnection`)
- Shared `Query.Cache` (`30 seconds` `idleTimeToLive`, `Reactivity`, `Query.Connectivity` wired to `PageConnection`, `Query.Problems` wired to `reportWarning`)
- Dynamic `DebugSinkSlot` allowing companion plugins such as `igouss.effect-ui-devtools` to attach and detach live without restarting mounted islands
- Static Elanor-tokenized stylesheets (`theme.css` and `theme-overlays.css`) using Pi Roam's `--semantic-*` tokens

## Authoring Pure-.ts Plugins

- Import `effect/*`, `effect/ui/*`, `igouss-effect-ui/*`, and Pi Roam's native `thingPage` / `workspaceView` / `appView` / `BoltIcon` directly at top level.
- Wrap Effect UI components with `effectView(MyComponent, { layer })` to plug directly into any Pi Roam extension point.
- Embed any host Pi Roam or Elanor React widget inline inside pure `.ts` views using `reactPortal(Component)` (mounts via `createPortal`, preserving React ancestor contexts with zero JSX).
- Optionally layer `@alchemy.run/domain` on top via `igouss-effect-ui/domain`, `domain/server`, `domain/worker`, and `domain/web` (see `examples/smoke-consumer/`).
