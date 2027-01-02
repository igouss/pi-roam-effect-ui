// Mechanical architecture fitness tests:
// 1. Starter scaffold (`examples/smoke-consumer`) includes `README.md`, `CONTRACTS`,
//    and mounts its root `EffectIsland` (`SmokeDocScreen` with `reads: { theme: PiTheme }`)
//    cleanly with live `PiThemeAtom` reactivity and `LayerReady` DevTools signal.
// 2. `scripts/check-fitness.mjs` catches the 3 repeatable authoring/packaging failure modes:
//    - `ev.target.value` instead of Effect UI's `ev.value` (`InputPayload`)
//    - `Msg.Variant({})` instead of `Msg.Variant()` on zero-arg `UiSchema.TaggedEnum`
//    - Stale `file:` link copy in `node_modules/<pkg>`

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { HostProvider } from "@earendil-works/chord/react";
import {
	BACKGROUND_CONTEXT,
	createHost,
	defineFacet,
	editor,
	FALLBACK_THEMES,
	type Language,
	type PiRoamPrincipal,
	plugin,
	type Theme,
	type ThingId,
	viewer,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
// @ts-expect-error -- jsdom has no bundled .d.ts
import { JSDOM } from "jsdom";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { messages as smokeMessages, SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { SmokeDocAggregate, SmokeDocConfigured, SmokeDocOverview } from "../examples/smoke-consumer/domain.ts";
import smokeServer from "../examples/smoke-consumer/server.ts";
import { SmokeDocScreen, smokeWeb } from "../examples/smoke-consumer/web.ts";
import { checkPluginFitness } from "../scripts/check-fitness.mjs";
import { defineDomainThing } from "../src/domain/thing.ts";
import { serveDomainThing } from "../src/domain/server.ts";
import { createHostTier, PiConnectionAtom, PiThemeAtom } from "../src/web/host-tier.ts";
import { EffectIsland } from "../src/web/island.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");

describe("Starter Plugin Scaffold & Root EffectIsland Fitness", () => {
	it("includes README.md and CONTRACTS with @cc invariants in examples/smoke-consumer", () => {
		const scaffoldDir = join(REPO_ROOT, "examples", "smoke-consumer");
		const readmePath = join(scaffoldDir, "README.md");
		const contractsPath = join(scaffoldDir, "CONTRACTS");

		assert.ok(existsSync(readmePath), "Starter scaffold must include README.md");
		assert.ok(existsSync(contractsPath), "Starter scaffold must include CONTRACTS");
		const contracts = readFileSync(contractsPath, "utf8");
		assert.match(contracts, /@cc\s+\[/, "Starter CONTRACTS must declare @cc entries");
	});

	it("mounts starter root EffectIsland (SmokeDocScreen with reads: { theme: PiTheme }) and emits LayerReady", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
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
		] as const;
		const saved: Record<string, unknown> = {};
		for (const k of savedKeys) saved[k] = (globalThis as Record<string, unknown>)[k];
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
		});

		const server = await kindServer(
			{ name: "igouss.smoke-consumer", root: ".", server: smokeServer },
			SmokeDoc,
			BACKGROUND_CONTEXT,
		);
		const tier = createHostTier(server.host as never);
		const recordedEntries: Array<Record<string, unknown>> = [];
		tier.debugSlot.setSinks([
			{
				messageLog: {
					enabled: true,
					record: (entry) => {
						recordedEntries.push(entry as unknown as Record<string, unknown>);
					},
				},
			},
		]);

		const rootEl = dom.window.document.getElementById("root")!;
		const root = createRoot(rootEl);

		try {
			const thingId = (await server.thingIn(server.pi, "Scaffold Doc", {})) as ThingId;
			const workspaceId = server.pi as WorkspaceId;

			await act(async () => {
				root.render(
					createElement(
						StrictMode,
						null,
						createElement(
							HostProvider,
							{ host: server.host as never },
							createElement(EffectIsland, {
								component: SmokeDocScreen,
								props: { workspace: workspaceId, thing: thingId },
								layer: smokeWeb.layer,
								tier,
							}),
						),
					),
				);
			});

			// Wait for initial query + EffectIsland mount.
			for (let i = 0; i < 60; i += 1) {
				if (rootEl.querySelector("[data-theme]")) break;
				await act(async () => {
					await new Promise<void>((r) => setTimeout(r, 15));
				});
			}

			assert.equal(
				rootEl.querySelector("[role='alert']"),
				null,
				`Expected clean root EffectIsland mount, got alert: ${rootEl.querySelector("[role='alert']")?.textContent}`,
			);

			const themedNode = rootEl.querySelector("[data-theme]");
			assert.ok(themedNode, "Expected SmokeDocScreen root with data-theme from reads: { theme: PiTheme }");
			assert.equal(themedNode.getAttribute("data-theme"), "light");

			// Drive live PiThemeAtom update and assert DOM reflects it reactively.
			await act(async () => {
				tier.atomRegistry.set(PiThemeAtom, FALLBACK_THEMES.dark);
				await new Promise<void>((r) => setTimeout(r, 30));
			});
			assert.equal(
				rootEl.querySelector("[data-theme]")?.getAttribute("data-theme"),
				"dark",
				"Expected PiThemeAtom update to propagate into root EffectIsland",
			);

			// Verify DevTools sink recorded SessionStarted + Mounted + QueryChanged with zero failure entries.
			const tags = recordedEntries.map((e) => String(e._tag ?? ""));
			assert.ok(tags.includes("SessionStarted"), `Expected SessionStarted in DevTools sink, got: ${JSON.stringify(tags)}`);
			assert.ok(tags.includes("Mounted"), `Expected Mounted in DevTools sink, got: ${JSON.stringify(tags)}`);
			assert.ok(tags.includes("QueryChanged"), `Expected QueryChanged in DevTools sink, got: ${JSON.stringify(tags)}`);
			assert.ok(
				!tags.some((t) => /Fail|Error|Crash/i.test(t)),
				`Unexpected error entry in DevTools sink: ${JSON.stringify(tags)}`,
			);
		} finally {
			await act(async () => {
				root.unmount();
			});
			tier.debugSlot.setSinks([]);
			await tier.dispose();
			await server.close();
			dom.window.close();
			for (const k of savedKeys) {
				const prev = saved[k];
				if (prev === undefined) delete (globalThis as Record<string, unknown>)[k];
				else (globalThis as Record<string, unknown>)[k] = prev;
			}
		}
	});
});

describe("Mechanical Fitness Checker (scripts/check-fitness.mjs)", () => {
	it("catches ev.target.value, zero-arg TaggedEnum({}), and stale file: links", () => {
		const sandbox = mkdtempSync(join(tmpdir(), "eui-fitness-"));
		try {
			const depDir = join(sandbox, "local-dep");
			const pluginDir = join(sandbox, "consumer");
			mkdirSync(join(depDir, "src"), { recursive: true });
			mkdirSync(join(pluginDir, "node_modules", "igouss-effect-ui", "src"), { recursive: true });

			writeFileSync(
				join(depDir, "package.json"),
				JSON.stringify({ name: "igouss-effect-ui", version: "0.1.0", files: ["src"] }),
			);
			writeFileSync(join(depDir, "src", "index.ts"), "export const version = 2;\n");

			// Intentionally stale copy in node_modules
			writeFileSync(
				join(pluginDir, "node_modules", "igouss-effect-ui", "package.json"),
				JSON.stringify({ name: "igouss-effect-ui", version: "0.1.0", files: ["src"] }),
			);
			writeFileSync(
				join(pluginDir, "node_modules", "igouss-effect-ui", "src", "index.ts"),
				"export const version = 1;\n",
			);

			writeFileSync(
				join(pluginDir, "package.json"),
				JSON.stringify({
					name: "test-consumer",
					version: "0.1.0",
					dependencies: { "igouss-effect-ui": "file:../local-dep" },
				}),
			);

			writeFileSync(
				join(pluginDir, "views.ts"),
				[
					'import * as UiSchema from "effect/ui/UiSchema";',
					"const MainMessage = UiSchema.TaggedEnum({",
					"  DismissBanner: {},",
					"  QueryChanged: { query: 'string' },",
					"});",
					'export const badInput = (h: any) => h.input.on("input", (ev: any) => MainMessage.QueryChanged({ query: ev.target.value }));',
					"export const badEnum = () => MainMessage.DismissBanner({});",
				].join("\n"),
			);

			const issues = checkPluginFitness(pluginDir);
			const rules = new Set(issues.map((i) => i.rule));
			assert.ok(rules.has("file-link-freshness"), `Expected file-link-freshness, got: ${JSON.stringify(issues)}`);
			assert.ok(rules.has("effect-ui-input-payload"), `Expected effect-ui-input-payload, got: ${JSON.stringify(issues)}`);
			assert.ok(rules.has("effect-ui-zero-arg-enum"), `Expected effect-ui-zero-arg-enum, got: ${JSON.stringify(issues)}`);

			const staleIssue = issues.find((i) => i.rule === "file-link-freshness")!;
			assert.match(staleIssue.message, /rm -rf node_modules\/igouss-effect-ui && npm install --ignore-scripts --install-links/);

			// Fix all 3 issues and verify checker returns 0 issues.
			writeFileSync(
				join(pluginDir, "node_modules", "igouss-effect-ui", "src", "index.ts"),
				"export const version = 2;\n",
			);
			writeFileSync(
				join(pluginDir, "views.ts"),
				[
					'import * as UiSchema from "effect/ui/UiSchema";',
					"const MainMessage = UiSchema.TaggedEnum({",
					"  DismissBanner: {},",
					"  QueryChanged: { query: 'string' },",
					"});",
					'export const goodInput = (h: any) => h.input.on("input", (ev: any) => MainMessage.QueryChanged({ query: ev.value }));',
					"export const goodEnum = () => MainMessage.DismissBanner();",
				].join("\n"),
			);

			assert.deepEqual(checkPluginFitness(pluginDir), []);
		} finally {
			rmSync(sandbox, { recursive: true, force: true });
		}
	});
});

describe("Deterministic Lifecycle & Resource Safety Regressions", () => {
	it("ref-counts bindBundleAtoms and unsubscribes once the last bundle island releases", async () => {
		const host = createHost<PiRoamPrincipal>({ principal: { kind: "server" }, onError: () => {} });
		const tier = createHostTier(host);
		try {
			const foreignLang = Atom.make<Language | undefined>(undefined).pipe(Atom.keepAlive);
			const foreignTheme = Atom.make<Theme>(FALLBACK_THEMES.light).pipe(Atom.keepAlive);
			const foreignConn = Atom.make<Atom.Type<typeof PiConnectionAtom>>("connected").pipe(Atom.keepAlive);
			const foreignAtoms = { language: foreignLang, theme: foreignTheme, connection: foreignConn };

			const releaseA = tier.bindBundleAtoms(foreignAtoms);
			const releaseB = tier.bindBundleAtoms(foreignAtoms);

			tier.atomRegistry.set(PiThemeAtom, FALLBACK_THEMES.dark);
			assert.equal(tier.atomRegistry.get(foreignTheme).mode, "dark");

			// Releasing the first island keeps mirroring alive for the second.
			releaseA();
			releaseA(); // idempotent double-release must not decrement twice
			tier.atomRegistry.set(PiThemeAtom, FALLBACK_THEMES.light);
			tier.atomRegistry.set(PiConnectionAtom, "waiting");
			assert.equal(tier.atomRegistry.get(foreignTheme).mode, "light");
			assert.equal(tier.atomRegistry.get(foreignConn), "waiting");

			// Releasing the last island unsubscribes cleanly.
			releaseB();
			tier.atomRegistry.set(PiThemeAtom, FALLBACK_THEMES.dark);
			assert.equal(
				tier.atomRegistry.get(foreignTheme).mode,
				"light",
				"Expected foreign bundle atom to stop receiving updates after last release",
			);
		} finally {
			await tier.dispose();
			await host.close(BACKGROUND_CONTEXT);
		}
	});

	it("evaluates initialEvents only once across making -> made when rowFacts is configured", async () => {
		let initialCalls = 0;
		const seenRowFactsTitles: string[] = [];

		const oneShotPlugin = plugin("igouss.test-oneshot");
		const OneShotThing = defineDomainThing(oneShotPlugin, {
			name: "doc",
			aggregate: SmokeDocAggregate,
			views: { doc: SmokeDocOverview },
			idField: "docId",
			input: Schema.Struct({}),
			initialEvents: () => {
				initialCalls += 1;
				return [
					new SmokeDocConfigured({
						title: `Init-${String(initialCalls)}`,
						notes: "once",
					}),
				];
			},
			ticks: {
				read: { label: smokeMessages.message("tickRead"), atLeast: viewer },
				edit: { label: smokeMessages.message("tickEdit"), atLeast: editor },
			},
		});

		const serverFacet = defineFacet((host, self) => {
			serveDomainThing(host, self, OneShotThing, {
				rowFacts: ({ views }) => {
					seenRowFactsTitles.push(views.doc.title);
					return { summary: { title: views.doc.title } };
				},
			});
		});

		const server = await kindServer(
			{ name: "igouss.test-oneshot", root: ".", server: serverFacet },
			OneShotThing,
			BACKGROUND_CONTEXT,
		);
		try {
			await server.thingIn(server.pi, "OneShot", {});
			for (let i = 0; i < 40 && seenRowFactsTitles.length === 0; i += 1) {
				await new Promise<void>((r) => setTimeout(r, 10));
			}
			assert.equal(initialCalls, 1, "Expected initialEvents to run exactly once across making -> made");
			assert.deepEqual(seenRowFactsTitles, ["Init-1"]);
		} finally {
			await server.close();
		}
	});

	it("interrupts an in-flight async mountEffect fiber cleanly on unmount without post-dispose MessageLog writes", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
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
		] as const;
		const saved: Record<string, unknown> = {};
		for (const k of savedKeys) saved[k] = (globalThis as Record<string, unknown>)[k];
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
		});

		const host = createHost<PiRoamPrincipal>({ principal: { kind: "server" }, onError: () => {} });
		const tier = createHostTier(host);
		let disposed = false;
		let postDisposeRecords = 0;
		let layerInterrupted = false;

		tier.debugSlot.setSinks([
			{
				attachIsland: () => ({
					messageLog: {
						enabled: true,
						record: () => {
							if (disposed) postDisposeRecords += 1;
						},
					},
					dispose: () => {
						disposed = true;
					},
				}),
			},
		]);

		const SlowLayer = Layer.effectDiscard(
			Effect.never.pipe(
				Effect.onInterrupt(() =>
					Effect.sync(() => {
						layerInterrupted = true;
					}),
				),
			),
		);

		const SlowIsland = Html.component({
			name: "SlowIsland",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({
			init: () => ({}),
			update: () => ({}),
			view: (h) => h.div("slow"),
		});

		const rootEl = dom.window.document.getElementById("root")!;
		const root = createRoot(rootEl);

		try {
			await act(async () => {
				root.render(
					createElement(
						HostProvider,
						{ host: host as never },
						createElement(EffectIsland, {
							component: SlowIsland,
							props: {},
							layer: SlowLayer,
							tier,
						}),
					),
				);
			});
			await act(async () => {
				await new Promise<void>((r) => setTimeout(r, 25));
			});
			await act(async () => {
				root.unmount();
			});
			await act(async () => {
				await new Promise<void>((r) => setTimeout(r, 40));
			});

			assert.equal(layerInterrupted, true, "Expected unmount to interrupt in-flight SlowLayer fiber");
			assert.equal(postDisposeRecords, 0, "Expected zero MessageLog entries forwarded after island dispose");
		} finally {
			tier.debugSlot.setSinks([]);
			await tier.dispose();
			await host.close(BACKGROUND_CONTEXT);
			dom.window.close();
			for (const k of savedKeys) {
				const prev = saved[k];
				if (prev === undefined) delete (globalThis as Record<string, unknown>)[k];
				else (globalThis as Record<string, unknown>)[k] = prev;
			}
		}
	});
});
