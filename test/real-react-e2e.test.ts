// 3-tier E2E: SQLite `kindServer` + `workerHost` + `pageHost` in React 19 `<StrictMode>`.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import type { PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
// @ts-expect-error -- jsdom has no bundled .d.ts in devDependencies
import { JSDOM } from "jsdom";

registerHooks({
	load(url, ctx, next) {
		if (url.endsWith(".css")) return { format: "module", shortCircuit: true, source: "" };
		return next(url, ctx);
	},
});

const waitForText = async (
	act: (fn: () => Promise<void> | void) => Promise<void>,
	el: Element,
	predicate: (text: string) => boolean,
	label: string,
	maxTicks = 45,
): Promise<void> => {
	for (let i = 0; i < maxTicks; i += 1) {
		if (predicate(el.textContent ?? "")) return;
		await act(async () => {
			await new Promise<void>((r) => setTimeout(r, 15));
		});
	}
	assert.ok(predicate(el.textContent ?? ""), `Timeout waiting for ${label}; got: ${JSON.stringify(el.textContent)}`);
};

const setNativeInputValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
	const proto =
		el.tagName === "TEXTAREA"
			? globalThis.window.HTMLTextAreaElement.prototype
			: globalThis.window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
	setter?.call(el, value);
	el.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
	el.dispatchEvent(new globalThis.Event("change", { bubbles: true }));
};

describe("Real 3-Tier E2E — React 19 StrictMode + SQLite + DevTools Streaming + Worker Dispatch", () => {
	it("runs SmokeDoc, DevTools streaming, time-travel show-entry/resume, remote dispatch, and web reload", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='app'></div></body></html>", {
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
			"matchMedia",
			"requestAnimationFrame",
			"cancelAnimationFrame",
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
			// Intentionally omit `matchMedia` to verify `useSafeNarrowViewport` works without it!
			matchMedia: undefined,
			requestAnimationFrame: (cb: (ts: number) => void) => setTimeout(() => cb(Date.now()), 0),
			cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
		});
		if (typeof dom.window.HTMLSlotElement?.prototype?.assign !== "function") {
			Object.defineProperty(dom.window.HTMLSlotElement.prototype, "assign", {
				configurable: true,
				value: () => {},
			});
		}

		const { createElement, StrictMode, act } = await import("react");
		const { createRoot } = await import("react-dom/client");
		const { HostProvider } = await import("@earendil-works/chord/react");
		const {
			BACKGROUND_CONTEXT,
			createHost,
			defineFacet,
			localeChoiceFacet,
			memoryLinkPair,
			Session,
			themeChoiceFacet,
			themesFacet,
			translationsFacet,
			Workspace,
		} = await import("@earendil-works/pi-roam/v1");
		const { kindServer, runTool } = await import("@earendil-works/pi-roam/v1/testing");
		const { CommandScope, useRegistry } = await import("@earendil-works/pi-roam/v1/web");
		const { PageHolds, ThingPages } = await import("@earendil-works/pi-roam/v1/web/kit");
		const { withChordHost } = await import("@earendil-works/pi-roam/v1/worker");
		const { KindTools } = await import("@earendil-works/pi-roam/v1/worker/harness");
		const { servePageRegistries } = await import(
			"../node_modules/@earendil-works/pi-roam/dist/src/things/page-registries.js"
		);

		const { SmokeDoc, SmokeDocView } = await import("../examples/smoke-consumer/contract.ts");
		const { default: smokeServer } = await import("../examples/smoke-consumer/server.ts");
		const { default: smokeWorker } = await import("../examples/smoke-consumer/worker.ts");
		const { default: smokeWeb } = await import("../examples/smoke-consumer/web.ts");
		const { EffectUiPlatform } = await import("../plugins/effect-ui/contract.web.ts");
		const { default: effectUiWeb } = await import("../plugins/effect-ui/web.ts");
		const { EffectUiInspector, InspectorView } = await import("../plugins/effect-ui-devtools/contract.ts");
		const { default: devtoolsServer } = await import("../plugins/effect-ui-devtools/server.ts");
		const { default: devtoolsWorker } = await import("../plugins/effect-ui-devtools/worker.ts");
		const { default: devtoolsWeb } = await import("../plugins/effect-ui-devtools/web.ts");

		const n = await kindServer(
			{ name: "igouss.smoke-consumer", root: ".", server: smokeServer },
			SmokeDoc.kind,
			BACKGROUND_CONTEXT,
			[{ name: "igouss.effect-ui-devtools", facet: devtoolsServer }],
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b02" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});
		const leo = await n.person("Leo");
		const pageHost = createHost<PiRoamPrincipal>({ principal: leo, onError: () => {} });
		const container = dom.window.document.getElementById("app")!;
		const root = createRoot(container);

		try {
			const ws = await n.workspace(session);
			await n.role(ws, ws, { kind: "person", person: leo.person }, "editor");
			const docId = await n.thingIn(ws, "Strict Doc", { title: "Live React 19", notes: "Zero Mocks!" });

			// Wire real pageHost & workerHost to SQLite kindServer over memoryLinkPair
			const [pageUp, pageDown] = memoryLinkPair();
			pageHost.connect(pageUp, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
			n.host.accept(pageDown, { principal: leo, trusted: true }, BACKGROUND_CONTEXT);

			const [workerUp, workerDown] = memoryLinkPair();
			workerHost.connect(workerUp, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
			n.host.accept(workerDown, { principal: { kind: "worker", session }, trusted: true }, BACKGROUND_CONTEXT);

			await pageHost.load(
				[
					{ name: "pi.translations", facet: translationsFacet },
					{ name: "pi.locale", facet: localeChoiceFacet() },
					{ name: "pi.themes", facet: themesFacet },
					{ name: "pi.theme-choice", facet: themeChoiceFacet() },
					{ name: "pi.page-core", facet: defineFacet(servePageRegistries) },
					{ name: "igouss.effect-ui", facet: effectUiWeb },
					{ name: "igouss.effect-ui-devtools", facet: devtoolsWeb },
					{ name: "igouss.smoke-consumer", facet: smokeWeb },
				] as never,
				BACKGROUND_CONTEXT,
			);

			await workerHost.load(
				[
					{
						name: "pi.harness",
						facet: defineFacet((h) => {
							h.serve(KindTools, { compose: (table) => table.flatMap((i) => i.value) as never });
						}),
					},
					{ name: "igouss.smoke-consumer", facet: smokeWorker },
					{ name: "igouss.effect-ui-devtools", facet: devtoolsWorker },
				],
				BACKGROUND_CONTEXT,
			);

			// Use the auto-seeded EffectUiInspector singleton (do not create a duplicate!)
			const worldRows = n.world as unknown as {
				readonly rows: (
					table: string,
				) => ReadonlyArray<{ readonly thing?: string; readonly id?: string; readonly kind?: string }>;
			};
			const seededRow = worldRows.rows("things").find((r) => r.kind === EffectUiInspector.name);
			const inspectorId = (seededRow?.thing ??
				seededRow?.id ??
				(await n.things.make(
					{
						kind: EffectUiInspector.name,
						name: "Effect UI Inspector",
						workspace: n.pi,
						input: {},
						by: { kind: "plugin", plugin: "igouss.effect-ui-devtools" as never },
					},
					BACKGROUND_CONTEXT,
				))) as import("../plugins/effect-ui-devtools/contract.ts").EffectUiInspectorId;
			await n.role(n.pi, n.pi, { kind: "agent", session }, "admin");
			await n.host.root(
				async (ctx) => {
					const inspRef = await ctx.get(EffectUiInspector.contract, {
						workspace: n.pi,
						thing: inspectorId,
					});
					await inspRef.configure?.(
						{ recordingEnabled: true, streamingEnabled: true, dispatchAllowed: true },
						ctx,
					);
				},
				BACKGROUND_CONTEXT,
				{ principal: leo },
			);

			const platReg = await pageHost.registry(EffectUiPlatform, BACKGROUND_CONTEXT);
			const platform = platReg.value!;
			const tierBefore = platform.hostTierFor(pageHost as never);
			const noRoute = { value: undefined, inner: [], go: () => {}, replace: () => {} };

			function PageShell() {
				const holds = useRegistry(PageHolds) ?? [];
				const pages = useRegistry(ThingPages);
				const smokePage = pages?.get(SmokeDoc.kind.name)?.value;
				const inspPage = pages?.get(EffectUiInspector.name)?.value;
				const MainView = smokePage?.views.find((v) => v.id === SmokeDocView)?.component;
				const SettingsView = smokePage?.settings;
				const StatusView = smokePage?.status;
				const InspectorMainView = inspPage?.views.find((v) => v.id === InspectorView)?.component;

				return createElement(
					CommandScope,
					null,
					...holds.map((h) => createElement(h.component, { key: h.key })),
					createElement(
						"section",
						{ id: "main-pane" },
						MainView !== undefined
							? createElement(MainView, { workspace: ws, thing: docId, route: noRoute })
							: null,
					),
					createElement(
						"section",
						{ id: "settings-pane" },
						SettingsView !== undefined
							? createElement(SettingsView, { workspace: ws, thing: docId, readOnly: false, kept: null })
							: null,
					),
					createElement(
						"section",
						{ id: "status-pane" },
						StatusView !== undefined
							? createElement(StatusView, { workspace: ws, thing: docId, readOnly: false, kept: null })
							: null,
					),
					createElement(
						"section",
						{ id: "inspector-pane" },
						InspectorMainView !== undefined
							? createElement(InspectorMainView, { workspace: n.pi, thing: inspectorId, route: noRoute })
							: null,
					),
				);
			}

			await act(async () => {
				root.render(
					createElement(
						StrictMode,
						null,
						createElement(HostProvider, { host: pageHost as never }, createElement(PageShell)),
					),
				);
			});

			const mainPane = dom.window.document.getElementById("main-pane")!;
			const settingsPane = dom.window.document.getElementById("settings-pane")!;
			const statusPane = dom.window.document.getElementById("status-pane")!;
			const inspectorPane = dom.window.document.getElementById("inspector-pane")!;

			await waitForText(act, mainPane, (t) => t.includes("Live React 19"), "SmokeDocScreen render");
			await waitForText(act, statusPane, (t) => t.includes("Live React 19"), "SmokeDocStatus render");
			await waitForText(act, inspectorPane, (t) => t.includes("Effect UI Inspector"), "InspectorScreen render");

			// 1. StrictMode kept the exact same LiveHostTier instance (never disposed during double-effect!)
			assert.equal(platform.hostTierFor(pageHost as never), tierBefore);
			assert.ok(mainPane.querySelector('[data-pi-icon="bolt"] svg') !== null, "PiUi.Icon BoltIcon SVG missing");
			assert.ok(mainPane.querySelector('[data-elanor="chip"]') !== null, "Elanor.Chip attribute missing");
			assert.equal(n.world.errors.length, 0, `Unexpected server errors: ${n.world.errors.map(String).join("; ")}`);

			// 2. Empty title rejection -> Elanor.Notice[data-semantic="negative"]
			const titleInput = settingsPane.querySelector("input") as HTMLInputElement;
			await act(async () => {
				setNativeInputValue(titleInput, "");
			});
			const findSaveBtn = () =>
				[...settingsPane.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")!;
			await act(async () => {
				findSaveBtn().click();
			});
			await waitForText(act, settingsPane, (t) => t.includes("Title cannot be empty."), "TitleEmpty rejection");
			assert.ok(settingsPane.querySelector('[data-elanor="notice"][data-semantic="negative"]') !== null);

			// 3. Valid Save updates SQLite and reactively updates SmokeDocScreen + SmokeDocStatus
			await act(async () => {
				setNativeInputValue(titleInput, "Updated Via React");
			});
			await act(async () => {
				findSaveBtn().click();
			});
			await waitForText(act, mainPane, (t) => t.includes("Updated Via React"), "SmokeDocScreen live update");
			await waitForText(act, statusPane, (t) => t.includes("Updated Via React"), "SmokeDocStatus live update");

			// 4. Click Enable in SmokeDocScreen (triggers toggle + WireEntry stream to DevTools server)
			const toggleBtn = [...mainPane.querySelectorAll("button")].find(
				(b) => b.textContent?.trim() === "Enable" || b.textContent?.trim() === "Disable",
			)!;
			const beforeLabel = toggleBtn.textContent?.trim();
			await act(async () => {
				toggleBtn.click();
			});
			const afterLabel = beforeLabel === "Enable" ? "Disable" : "Enable";
			await waitForText(act, mainPane, (t) => t.includes(afterLabel), "toggle button flip");

			// 5. Exercise real worker DevTools tools against streamed WireEntry frames!
			const ktReg = await workerHost.registry(KindTools, BACKGROUND_CONTEXT);
			const wCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);
			const here = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
			try {
				const ktEntries = ktReg.value as unknown as ReadonlyArray<{
					readonly kind: string;
					readonly tools: (s: unknown) => Parameters<typeof runTool>[0]["tools"];
				}>;
				const dtKt = ktEntries.find((e) => e.kind === EffectUiInspector.name)!;
				const dtPart = { tools: dtKt.tools({ here, agent: undefined, given: async () => undefined }) };

				type SessionRow = { readonly id: string; readonly connected: boolean; readonly entryCount: number };
				type InstanceRow = { readonly instance: number; readonly component?: { readonly name?: string } | string };
				const componentNameOf = (inst: InstanceRow): string =>
					typeof inst.component === "string" ? inst.component : (inst.component?.name ?? "");

				let sessions: Array<SessionRow> = [];
				let screenSession: SessionRow | undefined;
				let instances: ReadonlyArray<InstanceRow> = [];
				let smokeInst: InstanceRow | undefined;
				for (let i = 0; i < 40; i += 1) {
					sessions = JSON.parse(await runTool(dtPart, "list-sessions", { thing: inspectorId }, wCtx));
					for (const candidate of sessions.filter((s) => s.connected && s.entryCount > 0)) {
						const candidateInstances = JSON.parse(
							await runTool(dtPart, "list-instances", { thing: inspectorId, session: candidate.id }, wCtx),
						) as ReadonlyArray<InstanceRow>;
						assert.equal(
							candidateInstances.some((inst) => componentNameOf(inst).includes("EffectUiInspector")),
							false,
							`Unexpected self-recorded EffectUiInspector instance in session ${candidate.id}`,
						);
						const hit = candidateInstances.find((inst) => componentNameOf(inst).includes("SmokeDocScreen"));
						if (hit !== undefined) {
							screenSession = candidate;
							instances = candidateInstances;
							smokeInst = hit;
							break;
						}
					}
					if (screenSession !== undefined) break;
					await act(async () => {
						await new Promise<void>((r) => setTimeout(r, 15));
					});
				}
				assert.ok(
					screenSession !== undefined,
					`Expected connected SmokeDocScreen session with entries, got: ${JSON.stringify(sessions)}; sinks=${JSON.stringify(tierBefore.debugHub.attachedSinkIds())}; roots=${tierBefore.debugHub.mountedRootCount()}; errors=${JSON.stringify(n.world.errors.map(String))}`,
				);
				assert.ok(smokeInst !== undefined, "Expected SmokeDocScreen instance");
				assert.ok(instances.length > 0, "Expected mounted Effect UI instances");

				const entries = JSON.parse(
					await runTool(
						dtPart,
						"list-entries",
						{ thing: inspectorId, session: screenSession.id, filter: "all" },
						wCtx,
					),
				) as ReadonlyArray<{ readonly seq: number; readonly _tag: string }>;
				assert.ok(entries.length > 0, "Expected streamed WireEntry frames");
				// Ensure zero spurious PropsChanged entries fired right after initial mount
				const propsChanged = entries.filter((e) => e._tag === "PropsChanged");
				assert.equal(propsChanged.length, 0, `Unexpected PropsChanged entries: ${JSON.stringify(propsChanged)}`);

				// Verify InspectorScreen renders the connected session
				await waitForText(act, inspectorPane, (t) => t.includes("Connected"), "InspectorScreen live session");

				// 6. Remote time-travel `show-entry` & `resume` via pushed Chord `events.controlRequested`!
				const stateEntry = entries.find((e) => e._tag === "Mounted" || e._tag === "Update") ?? entries[0]!;
				const showRes = JSON.parse(
					await runTool(
						dtPart,
						"show-entry",
						{ thing: inspectorId, session: screenSession.id, seq: stateEntry.seq },
						wCtx,
					),
				);
				assert.ok(showRes !== undefined);
				const resumeRes = JSON.parse(
					await runTool(dtPart, "resume", { thing: inspectorId, session: screenSession.id }, wCtx),
				);
				assert.equal(resumeRes.resumed, true);

				// 7. Remote `dispatch` from worker tool onto SmokeDocScreen
				const dispRes = JSON.parse(
					await runTool(
						dtPart,
						"dispatch",
						{
							thing: inspectorId,
							session: screenSession.id,
							instance: smokeInst.instance,
							messages: [{ _tag: "TogglePressed", enabled: beforeLabel === "Disable" }],
						},
						wCtx,
					),
				);
				assert.ok(Array.isArray(dispRes.outcomes));
				await waitForText(act, mainPane, (t) => t.includes(beforeLabel!), "remote dispatch toggle");
			} finally {
				here.release();
			}

			// 8. Reload `igouss.effect-ui` web facet cleanly via Chord contributor close
			await act(async () => {
				root.unmount();
			});
			await pageHost.reload(
				[
					{ name: "pi.translations", facet: translationsFacet },
					{ name: "pi.locale", facet: localeChoiceFacet() },
					{ name: "pi.themes", facet: themesFacet },
					{ name: "pi.theme-choice", facet: themeChoiceFacet() },
					{ name: "pi.page-core", facet: defineFacet(servePageRegistries) },
					{ name: "igouss.effect-ui", facet: { ...effectUiWeb } },
					{ name: "igouss.effect-ui-devtools", facet: devtoolsWeb },
					{ name: "igouss.smoke-consumer", facet: smokeWeb },
				] as never,
				BACKGROUND_CONTEXT,
			);
			assert.equal(n.world.errors.length, 0);
		} finally {
			try {
				await act(async () => {
					root.unmount();
				});
			} catch {
				// Already unmounted in test body.
			}
			await pageHost.close(BACKGROUND_CONTEXT);
			await workerHost.close(BACKGROUND_CONTEXT);
			await n.close();
			for (const k of savedKeys) {
				if (saved[k] === undefined) {
					delete (globalThis as Record<string, unknown>)[k];
				} else {
					(globalThis as Record<string, unknown>)[k] = saved[k];
				}
			}
			dom.window.close();
		}
	});
});
