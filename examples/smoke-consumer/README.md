# `igouss.smoke-consumer` (Starter Effect UI Plugin Scaffold)

Minimal reference Pi Roam v1 plugin authored in pure TypeScript with Effect 4.2, Effect UI, and `igouss-effect-ui` (zero `.tsx`, zero React imports in `web.ts`).

## Structure

- `CONTRACTS` — Machine-walkable `@cc` architectural and verification invariants.
- `domain.ts` — Pure isomorphic `@alchemy.run/domain` Aggregate, Commands, Rejections, and Events.
- `contract.ts` — Single source of truth for Chord `ThingKind` + Schemas (`defineDomainThing`).
- `server.ts` — Chord server facet (`serveDomainThing`).
- `worker.ts` — Auto-derived Code Mode tools (`domainThingTools`).
- `web.ts` — Pure `.ts` Effect UI views (`SmokeDocScreen` with `reads: { theme: PiTheme }`, `SmokeDocSettings`, `SmokeDocStatus`) registered via `effectView` + `thingPage`.

## Verification

Before landing or applying:

```bash
../../scripts/verify-plugin.sh .
```

When updating a local `file:` dependency on `igouss-effect-ui`:

```bash
rm -rf node_modules/igouss-effect-ui && npm install --ignore-scripts --install-links
```

After `pi__control__plugins__apply`, confirm live mount in `live-env`:
1. `pi__control__plugins__errors` reports zero new errors.
2. `igouss__effect_ui_devtools__inspector__list_entries` includes `LayerReady` for the mounted root island.
