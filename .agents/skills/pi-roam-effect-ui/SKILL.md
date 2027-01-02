---
name: pi-roam-effect-ui
description: Mechanical authoring, linking, and verification rules for Pi Roam v1 plugins built on Effect 4.2 UI and igouss-effect-ui.
---

# Pi Roam Effect UI — Authoring & Verification Harness

## 3 Non-Negotiable Authoring & Linking Rules

1. **Effect UI `InputPayload`:** In `.on("input", (ev) => ...)` and `.on("change", (ev) => ...)`, read `ev.value` directly — **never** `ev.target.value`.
2. **Zero-arg `UiSchema.TaggedEnum` variants:** Call empty variants with zero arguments (`MainMessage.DismissBanner()`), **never** `MainMessage.DismissBanner({})`.
3. **Local `file:` re-link after editing `igouss-effect-ui`:** `npm install --ignore-scripts --install-links` skips re-copying unchanged `0.1.0` versions and causes cross-bundle `EffectUiHost` skew. Always purge first:
   ```bash
   rm -rf node_modules/igouss-effect-ui && npm install --ignore-scripts --install-links
   ```

## Pre-Landing Mechanical Gate (`static` + `mocked-unit`)

Run before landing or calling `pi__control__plugins__apply`:

```bash
/var/lib/pi-roam/dev/pi-roam-effect-ui/scripts/verify-plugin.sh .
```

This enforces:
- `scripts/check-fitness.mjs`: fresh `file:` dependency hashes, zero `.tsx`, `ev.value` on `InputPayload`, zero-arg `UiSchema.TaggedEnum()`, fail-closed `.can.<tick>`, and no forbidden barrel imports.
- `tsc -p .` (TypeScript 7 typecheck).
- `npm test` (including a root `EffectIsland` mount test with `reads: { theme: PiTheme }`).
- `pi-roam plugin check .` (Chord bundle & contract validation).

## Post-Apply Live Gate (`live-env`)

Static and headless `HtmlScene` checks do **not** prove live browser mount. After `pi__control__plugins__apply`, run in Code Mode:

1. `pi__control__plugins__errors` — assert **0** new plugin errors.
2. `igouss__effect_ui_devtools__inspector__list_entries` — assert `LayerReady` for the mounted root island(s).
