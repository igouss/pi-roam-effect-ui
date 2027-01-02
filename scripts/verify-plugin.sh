#!/usr/bin/env bash
# Pre-landing harness verification for Pi Roam Effect UI plugins.
# Usage: scripts/verify-plugin.sh [plugin-dir]
#
# Runs the deterministic static + mocked-unit fitness gate:
#   1. Mechanical fitness checks (stale `file:` links, Effect UI InputPayload,
#      zero-arg UiSchema.TaggedEnum, fail-closed capabilities, forbidden imports)
#   2. Biome / GritQL lint (when runnable on host OS)
#   3. TypeScript typecheck (`tsc -p .`)
#   4. Test suite (`npm test`, including root EffectIsland + PiTheme mount test)
#   5. Pi Roam plugin bundle & contract check (`pi-roam plugin check .`)
#
# After `pi__control__plugins__apply`, complete the `live-env` gate via Code Mode:
#   - `pi__control__plugins__errors`: assert 0 new errors
#   - `igouss__effect_ui_devtools__inspector__list_entries`: assert `LayerReady`

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="$(cd "${1:-.}" && pwd)"

echo "==> [1/5] Architecture fitness & file: link freshness ($PLUGIN_DIR)"
node "$SCRIPT_DIR/check-fitness.mjs" "$PLUGIN_DIR"

cd "$PLUGIN_DIR"

echo "==> [2/5] Biome / GritQL lint"
if node -e 'const p = JSON.parse(require("node:fs").readFileSync("package.json","utf8")); process.exit(p.scripts && p.scripts.lint ? 0 : 1);' 2>/dev/null; then
	if command -v biome >/dev/null 2>&1 || (./node_modules/.bin/biome --version >/dev/null 2>&1); then
		npm run lint
	else
		echo "    (skipped: biome native binary unavailable on this host; pure-Node fitness checks passed in step 1)"
	fi
else
	echo "    (skipped: no lint script in package.json)"
fi

echo "==> [3/5] TypeScript typecheck"
if node -e 'const p = JSON.parse(require("node:fs").readFileSync("package.json","utf8")); process.exit(p.scripts && p.scripts.typecheck ? 0 : 1);' 2>/dev/null; then
	npm run typecheck
else
	./node_modules/.bin/tsc -p .
fi

echo "==> [4/5] Test suite"
if command -v timeout >/dev/null 2>&1; then
	timeout 120s npm test
else
	npm test
fi

echo "==> [5/5] Pi Roam plugin check"
pi-roam plugin check .

echo ""
echo "PASS [proof-scope: static + mocked-unit] — $PLUGIN_DIR"
echo "NEXT [proof-scope: live-env] — after pi__control__plugins__apply:"
echo "  1. pi__control__plugins__errors -> assert 0 new errors"
echo "  2. igouss__effect_ui_devtools__inspector__list_entries -> assert LayerReady"
