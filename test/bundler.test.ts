// Real Chord production bundler (`discoverPlugins` + `buildFacet`) + structural
// invariants suite (zero `.tsx`, strict facet isolation, flake.nix parity).

import assert from "node:assert/strict";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { buildFacet, discoverPlugins } from "@earendil-works/chord/plugins";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";

const WEB_HOST_EXTERNALS = [
	"@earendil-works/pi-roam/v1",
	"@earendil-works/pi-roam/v1/web",
	"@earendil-works/pi-roam/v1/web/kit",
	"react",
	"react/jsx-runtime",
	"react-dom",
	"react-dom/client",
	"@earendil-works/elanor-react",
	"marked",
	"@earendil-works/elanor-markdown/core",
	"@earendil-works/elanor-markdown/react",
	"@base-ui/react/accordion",
	"@base-ui/react/autocomplete",
	"@base-ui/react/button",
	"@base-ui/react/collapsible",
	"@base-ui/react/context-menu",
	"@base-ui/react/popover",
	"@base-ui/react/tooltip",
];

const SERVER_HOST_EXTERNALS = ["@earendil-works/pi-roam/v1", "@earendil-works/pi-roam/v1/server"];
const WORKER_HOST_EXTERNALS = ["@earendil-works/pi-roam/v1", "@earendil-works/pi-roam/v1/worker"];

function collectFiles(dir: string, predicate: (name: string) => boolean): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			found.push(...collectFiles(full, predicate));
		} else if (predicate(entry.name)) {
			found.push(full);
		}
	}
	return found;
}

describe("Production Chord bundler & unbraided architecture invariants", () => {
	it("contains ZERO .tsx files across src, plugins, examples, and test", () => {
		const tsx = ["src", "plugins", "examples", "test"].flatMap((d) =>
			collectFiles(d, (n) => n.endsWith(".tsx")),
		);
		assert.deepEqual(tsx, []);
	});

	it("keeps zero React imports in consumer web facets and zero @alchemy.run/domain imports in core runtime", () => {
		const consumerWeb = readFileSync("examples/smoke-consumer/web.ts", "utf8");
		assert.equal(/from\s+["']react(?:\/|["'])/.test(consumerWeb), false, "consumer web.ts must not import react");
		assert.equal(/from\s+["']react-dom/.test(consumerWeb), false, "consumer web.ts must not import react-dom");

		const coreFiles = [
			"src/schema.ts",
			...collectFiles("src/chord", (n) => n.endsWith(".ts")),
			...collectFiles("src/server", (n) => n.endsWith(".ts")),
			...collectFiles("src/worker", (n) => n.endsWith(".ts")),
			...collectFiles("src/web", (n) => n.endsWith(".ts")),
		];
		for (const f of coreFiles) {
			const content = readFileSync(f, "utf8");
			assert.equal(
				content.includes("@alchemy.run/domain"),
				false,
				`Core runtime file ${f} must not depend on @alchemy.run/domain`,
			);
		}
	});

	it("keeps flake.nix package-lock.json keys valid", () => {
		const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
			readonly packages: Record<string, { readonly resolved?: string; readonly integrity?: string }>;
		};
		for (const key of ["node_modules/effect", "node_modules/@effect/ui-devtools", "node_modules/@alchemy.run/domain"]) {
			const entry = lock.packages[key];
			assert.ok(entry?.resolved && entry?.integrity, `package-lock.json missing ${key}`);
		}
	});

	it("discovers and compiles plugins/effect-ui, plugins/effect-ui-devtools, and examples/smoke-consumer with real Chord buildFacet", async () => {
		const fakeHostDir = await mkdtemp(join(tmpdir(), "pi-roam-host-pkg-"));
		const scratchRoot = await mkdtemp(join(tmpdir(), "pi-roam-repo-root-"));
		try {
			const roamSrc = realpathSync(resolve("node_modules/@earendil-works/pi-roam"));
			await cp(join(roamSrc, "package.json"), join(fakeHostDir, "package.json"));
			await cp(join(roamSrc, "plugins"), join(fakeHostDir, "plugins"), { recursive: true });

			await symlink(resolve("."), join(scratchRoot, "pi-roam-effect-ui"), "dir");
			const discovery = await discoverPlugins(
				[scratchRoot],
				{ kinds: ["server", "worker", "web"] },
				BACKGROUND_CONTEXT,
			);
			assert.deepEqual(discovery.problems, []);
			assert.equal(discovery.plugins.length, 2);

			const smokeDiscovery = await discoverPlugins(
				[resolve("examples/smoke-consumer")],
				{ kinds: ["server", "worker", "web"] },
				BACKGROUND_CONTEXT,
			);
			assert.deepEqual(smokeDiscovery.problems, []);

			const api = {
				name: "@earendil-works/pi-roam",
				versions: ["v1"] as const,
				files: {
					dir: realpathSync(fakeHostDir),
					modules: ["server", "worker", "web", "web/kit", "testing", "testing/component", "testing/register"],
					conditions: ["source"],
				},
			};
			const kindConfigs = {
				web: { hostPackages: WEB_HOST_EXTERNALS, platform: "browser" as const },
				server: { hostPackages: SERVER_HOST_EXTERNALS, platform: "node" as const },
				worker: { hostPackages: WORKER_HOST_EXTERNALS, platform: "node" as const },
			};

			const allPlugins = [...discovery.plugins, ...smokeDiscovery.plugins];
			for (const plugin of allPlugins) {
				for (const kind of Object.keys(plugin.facets)) {
					const cfg = kindConfigs[kind as keyof typeof kindConfigs];
					assert.ok(cfg !== undefined, `Unexpected facet kind "${kind}" on "${plugin.name}"`);
					const built = await buildFacet(
						plugin,
						kind,
						{ ...cfg, api, plugins: allPlugins },
						BACKGROUND_CONTEXT,
					);
					assert.equal(
						built.kind,
						"script",
						built.kind === "failed"
							? `Chord buildFacet failed for ${plugin.name}/${kind}: ${built.errors.join("; ")}`
							: "",
					);
					if (built.kind === "script" && kind === "web") {
						assert.equal(built.source.includes("srcdoc"), false, `Forbidden srcdoc in ${plugin.name}/web`);
						assert.equal(built.source.includes("127.0.0.1:4774"), false, `Forbidden loopback 4774 in ${plugin.name}/web`);
					}
				}
			}
		} finally {
			await rm(fakeHostDir, { recursive: true, force: true });
			await rm(scratchRoot, { recursive: true, force: true });
		}
	});
});
