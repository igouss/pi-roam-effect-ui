import assert from "node:assert/strict";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { buildFacet, discoverPlugins } from "@earendil-works/chord/plugins";
import { BACKGROUND_CONTEXT, changelogSince } from "@earendil-works/pi-roam/v1";

/** Exact `KINDS.*.hostPackages` lists from `@earendil-works/pi-roam` `dist/src/app.d.ts`. */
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

const FORBIDDEN_HOST_DEP_PREFIXES = [
	"@earendil-works/pi-roam",
	"react",
	"react-dom",
	"@earendil-works/elanor-react",
	"marked",
	"@base-ui/react",
];

function findTsxFiles(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			found.push(...findTsxFiles(full));
		} else if (entry.name.endsWith(".tsx")) {
			found.push(full);
		}
	}
	return found;
}

describe("Zero-legacy pure-.ts & Chord production buildFacet conformance", () => {
	it("contains ZERO .tsx files across plugins, examples, src, and test", () => {
		const tsxFiles = ["plugins", "examples", "src", "test"].flatMap((dir) => findTsxFiles(dir));
		assert.deepEqual(tsxFiles, [], `Unexpected .tsx files remain: ${tsxFiles.join(", ")}`);
	});

	it("keeps host packages out of package.json dependencies and keeps plugin READMEs pure CommonMark", () => {
		const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
			readonly dependencies?: Record<string, string>;
			readonly optionalDependencies?: Record<string, string>;
			readonly exports?: Record<string, string>;
		};
		const runtimeDeps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})];
		for (const dep of runtimeDeps) {
			for (const forbidden of FORBIDDEN_HOST_DEP_PREFIXES) {
				assert.notEqual(dep, forbidden, `Host package "${dep}" must not appear in runtime dependencies`);
			}
		}

		// Verify tsconfig.json extends Pi Roam's plugin base config.
		const tsconfig = JSON.parse(readFileSync("tsconfig.json", "utf8")) as { readonly extends?: string };
		assert.equal(tsconfig.extends, "@earendil-works/pi-roam/tsconfig.plugin.json");

		// Verify every plugins/*/contract*.ts file is exposed in package.json exports.
		const exportedTargets = new Set(Object.values(pkg.exports ?? {}));
		for (const pluginDir of ["plugins/effect-ui", "plugins/effect-ui-devtools"]) {
			for (const entry of readdirSync(pluginDir, { withFileTypes: true })) {
				if (entry.isFile() && /^contract(\.[a-z]+)?\.ts$/.test(entry.name)) {
					const target = `./${pluginDir}/${entry.name}`;
					assert.equal(exportedTargets.has(target), true, `${target} must be listed in package.json exports`);
				}
			}
		}

		const runtimeManifest = JSON.parse(readFileSync("plugins/effect-ui/plugin.json", "utf8")) as Record<
			string,
			unknown
		>;
		assert.equal(runtimeManifest.name, "igouss.effect-ui");
		assert.equal(runtimeManifest.icon, "layers");
		assert.equal(runtimeManifest.default, "on");

		const devtoolsManifest = JSON.parse(readFileSync("plugins/effect-ui-devtools/plugin.json", "utf8")) as Record<
			string,
			unknown
		>;
		assert.equal(devtoolsManifest.name, "igouss.effect-ui-devtools");
		assert.equal(devtoolsManifest.icon, "monitoring");
		assert.equal(devtoolsManifest.default, "off");
		assert.deepEqual(devtoolsManifest.requires, ["igouss.effect-ui"]);

		for (const [pluginDir, manifest] of [
			["plugins/effect-ui", runtimeManifest],
			["plugins/effect-ui-devtools", devtoolsManifest],
		] as const) {
			const readme = readFileSync(`${pluginDir}/README.md`, "utf8");
			const changelog = readFileSync(`${pluginDir}/CHANGELOG.md`, "utf8");
			const firstLine = readme.split(/\r?\n/)[0] ?? "";
			assert.equal(
				firstLine,
				`# ${String(manifest.title)}`,
				`${pluginDir}/README.md heading must match plugin.json title`,
			);
			assert.notEqual(
				changelogSince(changelog, String(manifest.version)),
				null,
				`${pluginDir}/CHANGELOG.md must contain a "## [${String(manifest.version)}]" heading`,
			);
			assert.ok(changelog.trim().length > 0, `${pluginDir}/CHANGELOG.md must be non-empty`);
			assert.equal(
				/<(div|span|img|table|script)\b/i.test(readme),
				false,
				`${pluginDir}/README.md must use pure CommonMark (no raw HTML tags)`,
			);
			assert.equal(
				/!\[[^\]]*\]\(https?:\/\//i.test(readme),
				false,
				`${pluginDir}/README.md must not embed external http(s) images`,
			);
		}
	});

	it("discovers and compiles ALL facets of effect-ui, effect-ui-devtools, and smoke-consumer via Chord buildFacet", async () => {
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
			assert.deepEqual(
				discovery.problems,
				[],
				`Unexpected discovery problems: ${JSON.stringify(discovery.problems)}`,
			);

			// Also discover smoke-consumer as a standalone plugin inside the same repository root.
			const smokeDiscovery = await discoverPlugins(
				[resolve("examples/smoke-consumer")],
				{ kinds: ["server", "worker", "web"] },
				BACKGROUND_CONTEXT,
			);
			assert.deepEqual(
				smokeDiscovery.problems,
				[],
				`Unexpected smoke-consumer discovery problems: ${JSON.stringify(smokeDiscovery.problems)}`,
			);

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
					assert.ok(cfg !== undefined, `Unexpected facet kind "${kind}" on plugin "${plugin.name}"`);
					const built = await buildFacet(
						plugin,
						kind,
						{
							...cfg,
							api,
							plugins: allPlugins,
						},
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
						assert.equal(
							built.source.includes("127.0.0.1:4774"),
							false,
							`Forbidden loopback DevTools port found in ${plugin.name}/web`,
						);
					}
				}
			}
		} finally {
			await rm(fakeHostDir, { recursive: true, force: true });
			await rm(scratchRoot, { recursive: true, force: true });
		}
	});
});
