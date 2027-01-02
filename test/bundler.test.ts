// Real Chord production bundler (`discoverPlugins` + `buildFacet`), static
// architectural unrepresentability invariants, and a real 3-compiled-minified-
// bundle runtime interop test (`effect-ui` + `effect-ui-devtools` + `smoke-consumer`).

import assert from "node:assert/strict";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { buildFacet, discoverPlugins } from "@earendil-works/chord/plugins";
import { HostProvider } from "@earendil-works/chord/react";
import * as piRoamV1 from "@earendil-works/pi-roam/v1";
import { BACKGROUND_CONTEXT, createHost, defineFacet, memoryLinkPair, type PiRoamPrincipal, type SessionId, themesFacet, translationsFacet } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import * as piRoamWeb from "@earendil-works/pi-roam/v1/web";
// @ts-expect-error jsdom has no bundled @types/jsdom in devDependencies
import { JSDOM } from "jsdom";
import * as react from "react";
import { act, createElement } from "react";
import * as reactDom from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import { SmokeDoc, SmokeDocView } from "../examples/smoke-consumer/contract.ts";
import smokeServer from "../examples/smoke-consumer/server.ts";
import { EffectUiInspector, InspectorView } from "../plugins/effect-ui-devtools/contract.ts";
import devtoolsServer from "../plugins/effect-ui-devtools/server.ts";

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

	it("enforces compile-time & runtime unrepresentability invariants across src, plugins, and examples", () => {
		const allSource = ["src", "plugins", "examples"].flatMap((d) =>
			collectFiles(d, (n) => n.endsWith(".ts")),
		);
		for (const f of allSource) {
			const content = readFileSync(f, "utf8");
			const codeOnly = content.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

			// 1. Raw `host.hold(` is centralized exclusively in `src/chord/bridge.ts`.
			if (f !== "src/chord/bridge.ts") {
				assert.equal(
					/\bhost\.hold\s*\(/.test(codeOnly),
					false,
					`${f}: raw host.hold(...) is forbidden outside src/chord/bridge.ts; use watchHold, callHold, subscribeEvent, or host.get`,
				);
			}

			// 2. Fail-open / negative tick capability checks (`.can.x !== false` / `.can.x === false`) are forbidden.
			assert.equal(
				/\.can\.[a-zA-Z0-9_]+\s*[!=]==\s*false\b/.test(codeOnly),
				false,
				`${f}: fail-open capability check (.can.<tick> !== false / === false) is forbidden; check === true or !== true`,
			);

			// 3. Never call `Object.keys(ticksOf(...))` (`ticksOf` returns `TickInfo[]`, not a record).
			assert.equal(
				/Object\.keys\s*\(\s*ticksOf\s*\(/.test(codeOnly),
				false,
				`${f}: Object.keys(ticksOf(...)) iterates numeric array indices; iterate info.name directly`,
			);

			// 4. Never erase `ThingKind` variance with `ThingKind<any` or `ThingKind<Contract, any` in `src/`.
			if (f.startsWith("src/")) {
				assert.equal(
					codeOnly.includes("ThingKind<any") || codeOnly.includes("ThingKind<Contract, any"),
					false,
					`${f}: ThingKind<any,...> / ThingKind<Contract, any,...> breaks Pi Roam ThingKind typing; use ThingKind or AnyKind`,
				);
			}

			// 4b. Never pollute Effect service/layer graphs with `Layer.Layer<any`,
			//     `Query.StreamService<any`, `Command.Service<any`, or `FunctionComponent<unknown>`.
			assert.equal(
				/\bLayer\.Layer\s*<\s*any\b/.test(codeOnly),
				false,
				`${f}: Layer.Layer<any, ...> erases Effect service requirements; use nominal service tags and IslandExtraLayer/IslandLayerFor`,
			);
			assert.equal(
				/\bQuery\.StreamService\s*<\s*any\b/.test(codeOnly),
				false,
				`${f}: Query.StreamService<any> erases query service identity; use a nominal service tag`,
			);
			assert.equal(
				/\bCommand\.Service\s*<\s*any\b/.test(codeOnly),
				false,
				`${f}: Command.Service<any> erases command service identity; use a nominal service tag`,
			);
			if (f === "src/web/island.ts") {
				assert.equal(
					/\bFunctionComponent\s*<\s*unknown\s*>/.test(codeOnly),
					false,
					`${f}: effectView must return FunctionComponent<ComponentPropsOf<Comp>>, not FunctionComponent<unknown>`,
				);
			}

			// 4c. Zero `Scope.makeUnsafe` / `DateTime.makeUnsafe` / `globalThis[Symbol.for(...)]` anywhere;
			//     the only allowed Effect `*Unsafe` calls are the 3 Stream.callback Queue sink primitives in `src/chord/bridge.ts`.
			assert.equal(
				/\b(?:Scope|DateTime)\.makeUnsafe\s*\(/.test(codeOnly),
				false,
				`${f}: Scope.makeUnsafe / DateTime.makeUnsafe is forbidden; use Scope.make / ManagedRuntime / DateTime.make`,
			);
			assert.equal(
				/\bglobalThis\s*(?:\[|as\s+Record)/.test(codeOnly),
				false,
				`${f}: globalThis mutable singleton storage is forbidden; use HostTier.bindBundleAtoms`,
			);
			if (f !== "src/chord/bridge.ts") {
				assert.equal(
					/\b[A-Za-z0-9_]+Unsafe\s*\(/.test(codeOnly),
					false,
					`${f}: Effect *Unsafe(...) calls are forbidden outside src/chord/bridge.ts's Stream.callback sink`,
				);
			} else {
				const unsafeMatches = codeOnly.match(/\b[A-Za-z0-9_]+Unsafe\s*\(/g) ?? [];
				assert.deepEqual(
					unsafeMatches.map((m) => m.replace(/\s*\($/, "")),
					["offerUnsafe", "failCauseUnsafe", "endUnsafe"],
					`${f}: only makeQueueSink's 3 Queue.*Unsafe primitives may appear in src/chord/bridge.ts`,
				);
			}

			// 5. No silent error swallowing (`catch {}`, `.catch(() => {})`, `.catch(() => undefined)`,
			//    `Effect.catchCause(() => Effect.void)`) in `src/` or `plugins/`.
			if (f.startsWith("src/") || f.startsWith("plugins/")) {
				assert.equal(
					/catch\s*\{\s*\}/.test(codeOnly),
					false,
					`${f}: bare empty catch {} block hides runtime failures; handle or reportError/reportWarning`,
				);
				assert.equal(
					/\.catch\s*\(\s*\(\s*\)\s*=>\s*(?:\{\s*\}|undefined)\s*\)/.test(codeOnly),
					false,
					`${f}: silent .catch(() => {} / undefined) hides failures; check isExpectedTeardownError and report unexpected errors`,
				);
				assert.equal(
					/Effect\.catchCause\s*\(\s*\(\s*\)\s*=>\s*Effect\.void\s*\)/.test(codeOnly),
					false,
					`${f}: silent Effect.catchCause(() => Effect.void) swallows errors and defects; inspect Cause and report unexpected failures`,
				);
			}

			// 6. Never erase Chord optional tick-gated reference methods via `ref: any` in plugins/examples.
			if (f.startsWith("plugins/") || f.startsWith("examples/")) {
				assert.equal(
					/\bref\s*:\s*any\b/.test(codeOnly),
					false,
					`${f}: typing Chord Reference as \`ref: any\` erases tick-gated optional methods; use callWorkerThingMethod / readWorkerThingState or typed Reference<C>`,
				);
			}

			// 7. Never cast arbitrary WireEntry values with `as { readonly model?: ... }` in plugins;
			//    narrow via `isStateWireEntry` / `StateWireEntry`.
			if (f.startsWith("plugins/")) {
				assert.equal(
					/as\s*\{\s*readonly\s+model\s*\?:/.test(codeOnly),
					false,
					`${f}: unchecked \`as { readonly model?: ... }\` cast on WireEntry is forbidden; narrow via StateWireEntry / isStateWireEntry`,
				);
			}

			// 8. Browser sink must never mutate `.pausedAtSeq =` directly; use atomic pauseIslandAt / resumeIsland.
			if (f === "plugins/effect-ui-devtools/browser-sink.ts") {
				assert.equal(
					/\.pausedAtSeq\s*=/.test(codeOnly),
					false,
					`${f}: direct .pausedAtSeq assignment can desync local pause state from reportMeta; use atomic pauseIslandAt / resumeIsland`,
				);
			}

			// 9. Inspector web view must derive pause UI from coupled `selectPausedSession` rather than detached `snap.data.pausedAtSeq`.
			if (f === "plugins/effect-ui-devtools/web.ts") {
				assert.equal(
					/\bpausedAtSeq\s*(?:,|})/.test(codeOnly),
					false,
					`${f}: destructuring detached global pausedAtSeq risks resuming the wrong session; use selectPausedSession(sessions, ...)`,
				);
			}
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

	it("discovers, compiles, and runs igouss.effect-ui + igouss.effect-ui-devtools + igouss.smoke-consumer as 3 separate minified CJS web bundles", async (t) => {
		const fakeHostDir = await mkdtemp(join(tmpdir(), "pi-roam-host-pkg-"));
		const scratchRoot = await mkdtemp(join(tmpdir(), "pi-roam-repo-root-"));
		const dom = new JSDOM("<!doctype html><html><body><div id='bundle-app'></div></body></html>", {
			url: "http://localhost/",
		});
		const savedKeys = [
			"window",
			"document",
			"HTMLElement",
			"SVGElement",
			"Element",
			"Node",
			"MutationObserver",
			"CustomEvent",
			"Event",
			"IS_REACT_ACT_ENVIRONMENT",
			"requestAnimationFrame",
			"cancelAnimationFrame",
		] as const;
		const saved = new Map<string, PropertyDescriptor | undefined>();
		for (const k of savedKeys) saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
		Object.assign(globalThis, {
			window: dom.window,
			document: dom.window.document,
			HTMLElement: dom.window.HTMLElement,
			SVGElement: dom.window.SVGElement,
			Element: dom.window.Element,
			Node: dom.window.Node,
			MutationObserver: dom.window.MutationObserver,
			CustomEvent: dom.window.CustomEvent,
			Event: dom.window.Event,
			IS_REACT_ACT_ENVIRONMENT: true,
			requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
			cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
		});

		let root: Root | undefined;
		let pageHost: ReturnType<typeof createHost<PiRoamPrincipal>> | undefined;
		let n: Awaited<ReturnType<typeof kindServer<typeof SmokeDoc>>> | undefined;
		let inspRef: { release(): void } | undefined;

		t.after(async () => {
			try {
				if (root !== undefined) {
					await act(async () => {
						root!.unmount();
					});
				}
			} finally {
				inspRef?.release();
				try {
					if (pageHost !== undefined) await pageHost.close(BACKGROUND_CONTEXT);
				} finally {
					try {
						if (n !== undefined) await n.close();
					} finally {
						for (const [k, desc] of saved.entries()) {
							if (desc === undefined) delete (globalThis as Record<string, unknown>)[k];
							else Object.defineProperty(globalThis, k, desc);
						}
						dom.window.close();
						await rm(fakeHostDir, { recursive: true, force: true });
						await rm(scratchRoot, { recursive: true, force: true });
					}
				}
			}
		});

		const roamSrc = realpathSync(resolve("node_modules/@earendil-works/pi-roam"));
		await cp(join(roamSrc, "package.json"), join(fakeHostDir, "package.json"));
		await cp(join(roamSrc, "plugins"), join(fakeHostDir, "plugins"), { recursive: true });

		// Create a temporary repo view inside `scratchRoot` with `examples/smoke-consumer` added
		// to `chord.plugins` so Chord discovers & compiles ALL 3 plugins (`effect-ui`, `effect-ui-devtools`,
		// and `smoke-consumer`) cleanly with zero skipped facets!
		const repoView = join(scratchRoot, "pi-roam-effect-ui");
		const { mkdir, writeFile } = await import("node:fs/promises");
		await mkdir(repoView, { recursive: true });
		for (const dir of ["src", "plugins", "examples"]) {
			await cp(resolve(dir), join(repoView, dir), { recursive: true });
		}
		await mkdir(join(repoView, "node_modules"), { recursive: true });
		for (const dep of ["effect", "@effect", "@alchemy.run", "alchemy"]) {
			await cp(resolve("node_modules", dep), join(repoView, "node_modules", dep), { recursive: true });
		}
		const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as Record<string, any>;
		pkg.dependencies = {
			...pkg.dependencies,
			"@alchemy.run/domain": pkg.devDependencies["@alchemy.run/domain"],
		};
		pkg.chord = {
			plugins: ["plugins/effect-ui", "plugins/effect-ui-devtools", "examples/smoke-consumer"],
		};
		await writeFile(join(repoView, "package.json"), JSON.stringify(pkg, null, 2));

		const discovery = await discoverPlugins(
			[scratchRoot],
			{ kinds: ["server", "worker", "web"] },
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(discovery.problems, []);
		assert.equal(discovery.plugins.length, 3, `Expected 3 discovered plugins, got ${discovery.plugins.map((p) => p.name)}`);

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

		const capturedPages = new Map<string, any>();
		const reportedErrors: string[] = [];
		const wrappedPiRoamWeb = {
			...piRoamWeb,
			thingPage: (self: any, kind: any, spec: any) => {
				capturedPages.set(kind.name, spec);
				return piRoamWeb.thingPage(self, kind, spec);
			},
		};
		const wrappedPiRoamV1 = {
			...piRoamV1,
			reportError: (msg: string, err: unknown, ctx: any) => {
				reportedErrors.push(`ERR ${msg}: ${String(err)}`);
				return piRoamV1.reportError(msg, err, ctx);
			},
			reportWarning: (msg: string, ctx: any) => {
				reportedErrors.push(`WARN ${msg}`);
				return piRoamV1.reportWarning(msg, ctx);
			},
		};

		const evalWebBundle = (source: string) => {
			const mod: { exports: { default?: any } } = { exports: {} };
			const req = (id: string) => {
				if (id === "@earendil-works/pi-roam/v1") return wrappedPiRoamV1;
				if (id === "@earendil-works/pi-roam/v1/web") return wrappedPiRoamWeb;
				if (id === "react") return react;
				if (id === "react-dom") return reactDom;
				if (id === "react/jsx-runtime") return jsxRuntime;
				throw new Error(`Unexpected web bundle require: ${id}`);
			};
			// biome-ignore lint/security/noGlobalEval: evaluating real Chord-compiled CJS web bundles in test
			(0, eval)(source)(req, mod, mod.exports);
			return mod.exports.default;
		};

		const compiledWebFacets = new Map<string, any>();
		const allPlugins = discovery.plugins;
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
					assert.equal(
						built.source.includes("127.0.0.1:4774"),
						false,
						`Forbidden loopback 4774 in ${plugin.name}/web`,
					);
					const short = plugin.name.includes("devtools")
						? "igouss.effect-ui-devtools"
						: plugin.name.includes("smoke")
							? "igouss.smoke-consumer"
							: "igouss.effect-ui";
					compiledWebFacets.set(short, evalWebBundle(built.source));
				}
			}
		}

		// Execute all 3 separately compiled & minified CJS web bundles together on ONE pageHost!
		n = await kindServer(
			{ name: "igouss.smoke-consumer", root: ".", server: smokeServer },
			SmokeDoc,
			BACKGROUND_CONTEXT,
			[{ name: "igouss.effect-ui-devtools", facet: devtoolsServer }],
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b77" as SessionId;
		const ws = await n.workspace(session);
		const docId = await n.thingIn(ws, "Bundled Doc", {
			title: "Minified 3-Bundle Doc",
			notes: "Cross-bundle verified",
		});
		// Use the auto-seeded EffectUiInspector if already present in `n.pi` (otherwise make one).
		const existingList = await n.host.get(
			piRoamV1.ThingsList,
			{ workspace: n.pi, kind: EffectUiInspector.name, from: "" },
			BACKGROUND_CONTEXT,
		);
		const existingHandle = await existingList.list.watch(BACKGROUND_CONTEXT);
		const seededInspId = existingHandle.value.rows[0]?.thing;
		await existingHandle.stop();
		existingList.release();
		const inspId =
			seededInspId ??
			(await n.things.make(
				{
					kind: EffectUiInspector.name,
					name: "Effect UI Inspector",
					workspace: n.pi,
					input: {},
					by: { kind: "plugin", plugin: "igouss.effect-ui-devtools" as never },
				},
				BACKGROUND_CONTEXT,
			));
		const alice = await n.person("Alice", ws);
		await n.role(n.pi, n.pi, { kind: "person", person: alice.person }, "editor");

		const serverInsp = await n.host.get(
			EffectUiInspector.contract,
			{ workspace: n.pi, thing: inspId },
			BACKGROUND_CONTEXT,
		);
		inspRef = serverInsp;
		await serverInsp.configure?.({ streamingEnabled: true, dispatchAllowed: true }, BACKGROUND_CONTEXT);

		const [up, down] = memoryLinkPair();
		pageHost = createHost<PiRoamPrincipal>({
			principal: { kind: "person", person: alice.person, name: "Alice" },
			onError: () => {},
		});
		pageHost.connect(up, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
		n.host.accept(
			down,
			{
				principal: { kind: "person", person: alice.person, name: "Alice" },
				trusted: true,
			},
			BACKGROUND_CONTEXT,
		);

		const loadRep = await pageHost.load(
			[
				{ name: "pi.translations", facet: translationsFacet() },
				{ name: "pi.themes", facet: themesFacet() },
				{
					name: "pi.page-connection",
					facet: defineFacet((h) => h.serve(piRoamWeb.PageConnection, { compose: () => "connected" })),
				},
				{ name: "igouss.effect-ui", facet: compiledWebFacets.get("igouss.effect-ui") },
				{ name: "igouss.effect-ui-devtools", facet: compiledWebFacets.get("igouss.effect-ui-devtools") },
				{ name: "igouss.smoke-consumer", facet: compiledWebFacets.get("igouss.smoke-consumer") },
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(loadRep.failed, []);

		const smokeSpec = capturedPages.get(SmokeDoc.name);
		const inspSpec = capturedPages.get(EffectUiInspector.name);
		assert.ok(smokeSpec !== undefined && inspSpec !== undefined);

		const ScreenComp = smokeSpec.views.find((v: any) => v.id === SmokeDocView).component;
		const SettingsComp = smokeSpec.settings.component;
		const StatusComp = smokeSpec.status.component;
		const InspComp = inspSpec.views.find((v: any) => v.id === InspectorView).component;

		const container = dom.window.document.getElementById("bundle-app")!;
		root = createRoot(container);
		await act(async () => {
			root!.render(
				createElement(
					HostProvider as any,
					{ host: pageHost },
					createElement(ScreenComp, { workspace: ws, thing: docId }),
					createElement(SettingsComp, { workspace: ws, thing: docId, readOnly: false }),
					createElement(StatusComp, { workspace: ws, thing: docId }),
					createElement(InspComp, { workspace: n.pi, thing: inspId }),
				),
			);
		});

		for (let i = 0; i < 60; i += 1) {
			await act(async () => {
				await new Promise<void>((r) => setTimeout(r, 25));
			});
			const sess = serverInsp.sessions?.value ?? [];
			const liveApps = new Set(sess.filter((s) => s.connected && s.entryCount > 0).map((s) => s.app));
			if (
				container.textContent?.includes("Minified 3-Bundle Doc") &&
				container.textContent?.includes("Streaming: ON") &&
				liveApps.has("SmokeDocScreen") &&
				liveApps.has("SmokeDocSettings") &&
				liveApps.has("SmokeDocStatus")
			) {
				break;
			}
		}

		assert.ok(container.textContent?.includes("Minified 3-Bundle Doc"));
		assert.ok(container.textContent?.includes("Streaming: ON"));
		assert.ok(container.textContent?.includes("Dispatch: Allowed"));

		const allSessions = (await serverInsp.listSessions?.({}, BACKGROUND_CONTEXT)) ?? [];
		const liveSessions = allSessions.filter((s) => s.connected && s.entryCount > 0);
		assert.equal(
			liveSessions.length,
			3,
			`Expected 3 isolated island sessions, got live=${JSON.stringify(liveSessions)} all=${JSON.stringify(allSessions)} errors=${JSON.stringify(reportedErrors)}`,
		);
		// Verify session IDs keep real unminified `definition.name`, NEVER minified `Function.name` ("n")!
		assert.ok(liveSessions.some((s) => s.id.endsWith(":SmokeDocScreen")));
		assert.ok(liveSessions.some((s) => s.id.endsWith(":SmokeDocSettings")));
		assert.ok(liveSessions.some((s) => s.id.endsWith(":SmokeDocStatus")));
		assert.equal(liveSessions.some((s) => (s.app ?? "").includes("Inspector")), false);
		assert.deepEqual(reportedErrors, []);
	});
});
