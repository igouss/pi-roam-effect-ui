// End-to-end Web verification:
// 1. Headless Effect UI `HtmlScene` + `HtmlLocator` (zero React, zero DOM!)
// 2. Real 3-tier React 19 `<StrictMode>` + JSDOM + SQLite `kindServer` +
//    `pageHost` + `workerHost`: SmokeDoc cross-island sync, `reactPortal(BoltIcon)`,
//    domain rejection, DevTools WireEntry streaming (`inspect: false` isolation),
//    event-driven time-travel `show-entry` / `resume`, and remote worker `dispatch`.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import type { PiRoamPrincipal, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
// @ts-expect-error -- jsdom has no bundled .d.ts
import { JSDOM } from "jsdom";
import { SmokeDocSettings, smokeWeb } from "../examples/smoke-consumer/web.ts";
import { TitleEmpty } from "../examples/smoke-consumer/domain.ts";
import { domainRejected } from "../src/domain/types.ts";
import { HtmlLocator, HtmlScene } from "../src/testing/index.ts";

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
	maxTicks = 60,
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

describe("Headless Effect UI HtmlScene (zero React, zero DOM)", () => {
	it("drives SmokeDocSettings deterministically and surfaces typed TitleEmpty rejections", async () => {
		const ws = "ws-1" as WorkspaceId;
		const thing = "t-1" as ThingId;

		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const s = yield* HtmlScene.make(SmokeDocSettings, { workspace: ws, thing });
					s.given((m) => m, {
						doc: {
							data: { title: "Headless Title", enabled: true, notes: "Fast unit test" },
							can: { read: true, edit: true },
						},
					});
					s.expect(HtmlLocator.role("heading")).toHaveText("Document Settings");

					s.type(HtmlLocator.label("Title"), "   ")
						.click(HtmlLocator.role("button", { name: "Save" }))
						.fail(
							smokeWeb.commands.ConfigureSmokeDoc,
							domainRejected("ConfigureSmokeDoc", new TitleEmpty()),
						)
						.expect(HtmlLocator.role("alert"))
						.toHaveText("Title cannot be empty.");
				}),
			),
		);
	});
});

describe("Real 3-Tier E2E — React 19 StrictMode + SQLite + Portals + DevTools", () => {
	it("runs SmokeDoc cross-island sync, reactPortal(BoltIcon), DevTools streaming, time-travel, and remote dispatch", async (t) => {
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
			memoryLinkPair,
			Session,
			themesFacet,
			translationsFacet,
			Workspace,
		} = await import("@earendil-works/pi-roam/v1");
		const { kindServer, runTool } = await import("@earendil-works/pi-roam/v1/testing");
		const { CommandScope, useRegistry } = await import("@earendil-works/pi-roam/v1/web");
		const { ThingPages } = await import("@earendil-works/pi-roam/v1/web/kit");
		const { withChordHost } = await import("@earendil-works/pi-roam/v1/worker");
		const { KindTools } = await import("@earendil-works/pi-roam/v1/worker/harness");
		const { servePageRegistries } = await import(
			"../node_modules/@earendil-works/pi-roam/dist/src/things/page-registries.js"
		);

		const { SmokeDoc, SmokeDocView } = await import("../examples/smoke-consumer/contract.ts");
		const { default: smokeServer } = await import("../examples/smoke-consumer/server.ts");
		const { default: smokeWebFacet } = await import("../examples/smoke-consumer/web.ts");
		const { default: effectUiWeb } = await import("../plugins/effect-ui/web.ts");
		const { EffectUiInspector, InspectorView } = await import("../plugins/effect-ui-devtools/contract.ts");
		const { default: devtoolsServer } = await import("../plugins/effect-ui-devtools/server.ts");
		const { default: devtoolsWorker } = await import("../plugins/effect-ui-devtools/worker.ts");
		const { default: devtoolsWeb } = await import("../plugins/effect-ui-devtools/web.ts");

		const n = await kindServer(
			{ name: "igouss.smoke-consumer", root: ".", server: smokeServer },
			SmokeDoc,
			BACKGROUND_CONTEXT,
			[{ name: "igouss.effect-ui-devtools", facet: devtoolsServer }],
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b22" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});
		const leo = await n.person("Leo");
		const pageHost = createHost<PiRoamPrincipal>({ principal: leo, onError: () => {} });
		const container = dom.window.document.getElementById("app")!;
		const root = createRoot(container);

		t.after(async () => {
			try {
				await act(async () => {
					root.unmount();
				});
			} finally {
				try {
					await pageHost.close(BACKGROUND_CONTEXT);
				} finally {
					try {
						await workerHost.close(BACKGROUND_CONTEXT);
					} finally {
						try {
							await n.close();
						} finally {
							for (const k of savedKeys) (globalThis as Record<string, unknown>)[k] = saved[k];
							dom.window.close();
						}
					}
				}
			}
		});

		const ws = await n.workspace(session);
		await n.role(ws, ws, { kind: "person", person: leo.person }, "editor");
		const docId = await n.thingIn(ws, "Strict Doc", { title: "Live React 19", notes: "Unbraided!" });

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
			))) as ThingId;
		await n.role(n.pi, n.pi, { kind: "person", person: leo.person }, "editor");
		await n.role(n.pi, n.pi, { kind: "agent", session }, "admin");

		// Enable DevTools streaming + dispatch on the server before mounting!
		const inspRef = await n.host.get(
			EffectUiInspector.contract,
			{ workspace: n.pi, thing: inspectorId },
			BACKGROUND_CONTEXT,
		);
		try {
			await (inspRef as any).configure(
				{ recordingEnabled: true, streamingEnabled: true, dispatchAllowed: true },
				BACKGROUND_CONTEXT,
			);
		} finally {
			inspRef.release();
		}

		// Connect pageHost & workerHost to SQLite kindServer
		const [pageUp, pageDown] = memoryLinkPair();
		pageHost.connect(pageUp, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
		n.host.accept(pageDown, { principal: leo, trusted: true }, BACKGROUND_CONTEXT);

		const [workerUp, workerDown] = memoryLinkPair();
		workerHost.connect(workerUp, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
		n.host.accept(workerDown, { principal: { kind: "worker", session }, trusted: true }, BACKGROUND_CONTEXT);

		const pageLoad = await pageHost.load(
			[
				{ name: "pi.base", facet: defineFacet(servePageRegistries) },
				{ name: "pi.translations", facet: translationsFacet() },
				{ name: "pi.themes", facet: themesFacet() },
				{ name: "igouss.effect-ui", facet: effectUiWeb },
				{ name: "igouss.effect-ui-devtools", facet: devtoolsWeb },
				{ name: "igouss.smoke-consumer", facet: smokeWebFacet },
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(pageLoad.failed, []);

		const workerLoad = await workerHost.load(
			[
				{
					name: "pi.harness",
					facet: defineFacet((host) => {
						host.serve(KindTools, {
							compose: (table) =>
								new Map(table.flatMap((entry) => entry.value.map((item) => [item.kind, { ...entry, value: item }]))),
						});
					}),
				},
				{ name: "igouss.effect-ui-devtools", facet: devtoolsWorker },
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(workerLoad.failed, []);

		function TestApp() {
			const pages = useRegistry(ThingPages);
			const smokeEntry = pages?.get(SmokeDoc.name)?.value;
			const inspEntry = pages?.get(EffectUiInspector.name)?.value;
			const ScreenComp = smokeEntry?.views.find((v) => v.id === SmokeDocView)?.component;
			const SettingsComp = smokeEntry?.settings;
			const StatusComp = smokeEntry?.status;
			const InspComp = inspEntry?.views.find((v) => v.id === InspectorView)?.component;
			return createElement(
				"div",
				null,
				ScreenComp ? createElement(ScreenComp as any, { workspace: ws, thing: docId }) : null,
				SettingsComp ? createElement(SettingsComp as any, { workspace: ws, thing: docId, readOnly: false }) : null,
				StatusComp ? createElement(StatusComp as any, { workspace: ws, thing: docId }) : null,
				InspComp ? createElement(InspComp as any, { workspace: n.pi, thing: inspectorId }) : null,
			);
		}

		await act(async () => {
			root.render(
				createElement(
					StrictMode,
					null,
					createElement(
						HostProvider as any,
						{ host: pageHost },
						createElement(CommandScope as any, null, createElement(TestApp)),
					),
				),
			);
		});

		// 1. All 3 sibling SmokeDoc islands hydrate via shared HostTier & render live SQLite data!
		await waitForText(act, container, (txt) => txt.includes("Live React 19") && txt.includes("Unbraided!"), "initial SmokeDoc");

		// 1b. Verify `snap.can.control === true` actually renders interactive control buttons in EffectUiInspector!
		await waitForText(
			act,
			container,
			(txt) => txt.includes("Streaming: ON") && txt.includes("Dispatch: Allowed"),
			"EffectUiInspector interactive control buttons (can.control === true)",
		);

		// 2. Verify inline `reactPortal(BoltIcon)` rendered an SVG inside the pure-.ts Effect UI island!
		assert.ok(container.querySelector("[data-eui-portal] svg") !== null, "Expected BoltIcon SVG inside [data-eui-portal]");

		// 3. Edit title in Settings island -> empty title triggers typed `TitleEmpty` rejection!
		const titleInput = container.querySelector(`#smoke-title-${docId}`) as HTMLInputElement;
		assert.ok(titleInput !== null);
		await act(async () => {
			setNativeInputValue(titleInput, "   ");
		});
		const saveBtn = [...container.querySelectorAll("button")].find((b) => b.textContent === "Save") as HTMLButtonElement;
		assert.ok(saveBtn !== undefined);
		await act(async () => {
			saveBtn.click();
		});
		await waitForText(act, container, (txt) => txt.includes("Title cannot be empty."), "TitleEmpty rejection");

		// 4. Save valid title in Settings -> updates BOTH Screen & Status islands live!
		await act(async () => {
			setNativeInputValue(titleInput, "Thin & Unbraided");
		});
		const saveBtn2 = [...container.querySelectorAll("button")].find((b) => b.textContent === "Save") as HTMLButtonElement;
		assert.ok(saveBtn2 !== undefined && !saveBtn2.disabled, `Save button missing or disabled: ${saveBtn2?.disabled}`);
		await act(async () => {
			saveBtn2.click();
		});
		await waitForText(act, container, (txt) => txt.includes("Thin & Unbraided"), "updated SmokeDoc title");

		// 5. DevTools streamed real SmokeDoc WireEntries over /chord & NEVER recorded `inspect: false` Inspector views!
		const hereRef = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
		try {
			const toolsReg = await workerHost.registry(KindTools, BACKGROUND_CONTEXT);
			const dtPart = { tools: toolsReg.value.get(EffectUiInspector.name)!.value.tools({ here: hereRef } as any) };
			const toolCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);

			let sessions: Array<{ id: string; app: string | null; entryCount: number; connected: boolean }> = [];
			for (let i = 0; i < 40; i += 1) {
				sessions = JSON.parse(await runTool(dtPart, "list-sessions", {}, toolCtx));
				const connectedApps = new Set(sessions.filter((s) => s.connected && s.entryCount > 0).map((s) => s.app));
				if (
					connectedApps.has("SmokeDocScreen") &&
					connectedApps.has("SmokeDocSettings") &&
					connectedApps.has("SmokeDocStatus")
				) {
					break;
				}
				await act(async () => {
					await new Promise<void>((r) => setTimeout(r, 25));
				});
			}

			// Every sibling island gets its own isolated DevTools session (zero seq/instance collisions)!
			assert.equal(
				sessions.some((s) => (s.app ?? "").includes("Inspector")),
				false,
				"inspect: false DevTools views must NEVER create DevTools sessions!",
			);
			const screenSession = sessions.find((s) => s.connected && s.app === "SmokeDocScreen" && s.entryCount > 0);
			const settingsSession = sessions.find((s) => s.connected && s.app === "SmokeDocSettings" && s.entryCount > 0);
			const statusSession = sessions.find((s) => s.connected && s.app === "SmokeDocStatus" && s.entryCount > 0);
			assert.ok(screenSession !== undefined, `Expected SmokeDocScreen session, got ${JSON.stringify(sessions)}`);
			assert.ok(settingsSession !== undefined, `Expected SmokeDocSettings session, got ${JSON.stringify(sessions)}`);
			assert.ok(statusSession !== undefined, `Expected SmokeDocStatus session, got ${JSON.stringify(sessions)}`);
			assert.notEqual(screenSession.id, settingsSession.id);
			assert.notEqual(screenSession.id, statusSession.id);

			const instances = JSON.parse(
				await runTool(dtPart, "list-instances", { session: screenSession.id }, toolCtx),
			) as Array<{ instance: number; component: string }>;
			assert.ok(instances.some((inst) => inst.component === "SmokeDocScreen"));
			assert.equal(
				instances.some((inst) => inst.component.includes("Inspector")),
				false,
				"inspect: false DevTools views must NEVER record themselves!",
			);

			// 6. Event-driven time-travel `show-entry` & `resume` over Chord `events.controlRequested`
			const entries = JSON.parse(
				await runTool(dtPart, "list-entries", { session: screenSession.id, filter: "messages" }, toolCtx),
			) as Array<{ seq: number }>;
			assert.ok(entries.length > 0);
			const targetSeq = entries[0]!.seq;

			const pauseRes = JSON.parse(
				await runTool(dtPart, "show-entry", { session: screenSession.id, seq: targetSeq }, toolCtx),
			);
			assert.equal(pauseRes.ok, true, `show-entry failed: ${JSON.stringify(pauseRes)}`);

			const resumeRes = JSON.parse(await runTool(dtPart, "resume", { session: screenSession.id }, toolCtx));
			assert.equal(resumeRes.ok, true, `resume failed: ${JSON.stringify(resumeRes)}`);

			// 7. Remote `dispatch` from worker tool -> updates live SmokeDocScreen filter!
			const screenInst = instances.find((inst) => inst.component === "SmokeDocScreen")!;
			const dispatchRes = JSON.parse(
				await runTool(
					dtPart,
					"dispatch",
					{
						session: screenSession.id,
						instance: screenInst.instance,
						messages: [{ _tag: "FilterChanged", query: "nomatch-xyz" }],
					},
					toolCtx,
				),
			);
			assert.equal(dispatchRes.ok, true, `dispatch failed: ${JSON.stringify(dispatchRes)}`);
			await waitForText(act, container, (txt) => txt.includes("No matching notes."), "remote dispatch filter");
		} finally {
			hereRef.release();
		}
	});

	it("fails closed for a Viewer principal (can.edit === false, can.control === false)", async (t) => {
		const dom = new JSDOM("<!doctype html><html><body><div id='viewer-app'></div></body></html>", {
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

		const { act, createElement, StrictMode } = await import("react");
		const { createRoot } = await import("react-dom/client");
		const { HostProvider } = await import("@earendil-works/chord/react");
		const {
			BACKGROUND_CONTEXT,
			createHost,
			defineFacet,
			memoryLinkPair,
			themesFacet,
			translationsFacet,
		} = await import("@earendil-works/pi-roam/v1");
		const { kindServer } = await import("@earendil-works/pi-roam/v1/testing");
		const { CommandScope, useRegistry } = await import("@earendil-works/pi-roam/v1/web");
		const { ThingPages } = await import("@earendil-works/pi-roam/v1/web/kit");
		const { servePageRegistries } = await import(
			"../node_modules/@earendil-works/pi-roam/dist/src/things/page-registries.js"
		);
		const { SmokeDoc, SmokeDocView } = await import("../examples/smoke-consumer/contract.ts");
		const { default: smokeServer } = await import("../examples/smoke-consumer/server.ts");
		const { default: smokeWebFacet } = await import("../examples/smoke-consumer/web.ts");
		const { default: effectUiWeb } = await import("../plugins/effect-ui/web.ts");
		const { EffectUiInspector, InspectorView } = await import("../plugins/effect-ui-devtools/contract.ts");
		const { default: devtoolsServer } = await import("../plugins/effect-ui-devtools/server.ts");
		const { default: devtoolsWeb } = await import("../plugins/effect-ui-devtools/web.ts");

		const n = await kindServer(
			{ name: "igouss.smoke-consumer", root: ".", server: smokeServer },
			SmokeDoc,
			BACKGROUND_CONTEXT,
			[{ name: "igouss.effect-ui-devtools", facet: devtoolsServer }],
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b33" as SessionId;
		const ws = await n.workspace(session);
		const docId = await n.thingIn(ws, "Viewer Doc", { title: "Read Only Doc", notes: "Visible to viewer" });
		const inspectorId = await n.things.make(
			{
				kind: EffectUiInspector.name,
				name: "Effect UI Inspector",
				workspace: n.pi,
				input: {},
				by: { kind: "plugin", plugin: "igouss.effect-ui-devtools" as never },
			},
			BACKGROUND_CONTEXT,
		);
		// Grant `sam` viewer-only on both `docId` and `n.pi` (cannot edit SmokeDoc, cannot control Inspector).
		const sam = await n.person("Sam", ws);
		await n.role(ws, docId, { kind: "person", person: sam.person }, "viewer");
		await n.role(n.pi, n.pi, { kind: "person", person: sam.person }, "viewer");

		const pageHost = createHost<PiRoamPrincipal>({
			principal: { kind: "person", person: sam.person, name: "Sam" },
			onError: () => {},
		});
		const container = dom.window.document.getElementById("viewer-app")!;
		const root = createRoot(container);
		t.after(async () => {
			try {
				await act(async () => {
					root.unmount();
				});
			} finally {
				try {
					await pageHost.close(BACKGROUND_CONTEXT);
				} finally {
					try {
						await n.close();
					} finally {
						for (const [k, desc] of saved.entries()) {
							if (desc === undefined) delete (globalThis as Record<string, unknown>)[k];
							else Object.defineProperty(globalThis, k, desc);
						}
						dom.window.close();
					}
				}
			}
		});

		const [up, down] = memoryLinkPair();
		pageHost.connect(up, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
		n.host.accept(down, { principal: sam, trusted: true }, BACKGROUND_CONTEXT);

		const loadRep = await pageHost.load(
			[
				{ name: "pi.translations", facet: translationsFacet() },
				{ name: "pi.themes", facet: themesFacet() },
				{ name: "pi.base", facet: defineFacet(servePageRegistries) },
				{ name: "igouss.effect-ui", facet: effectUiWeb },
				{ name: "igouss.effect-ui-devtools", facet: devtoolsWeb },
				{ name: "igouss.smoke-consumer", facet: smokeWebFacet },
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(loadRep.failed, []);

		function ViewerApp() {
			const pages = useRegistry(ThingPages);
			const smokeEntry = pages?.get(SmokeDoc.name)?.value;
			const inspEntry = pages?.get(EffectUiInspector.name)?.value;
			const ScreenComp = smokeEntry?.views.find((v) => v.id === SmokeDocView)?.component;
			const SettingsComp = smokeEntry?.settings;
			const InspComp = inspEntry?.views.find((v) => v.id === InspectorView)?.component;
			return createElement(
				"div",
				null,
				ScreenComp ? createElement(ScreenComp as any, { workspace: ws, thing: docId }) : null,
				SettingsComp ? createElement(SettingsComp as any, { workspace: ws, thing: docId, readOnly: false }) : null,
				InspComp ? createElement(InspComp as any, { workspace: n.pi, thing: inspectorId }) : null,
			);
		}

		await act(async () => {
			root.render(
				createElement(
					StrictMode,
					null,
					createElement(
						HostProvider as any,
						{ host: pageHost },
						createElement(CommandScope as any, null, createElement(ViewerApp)),
					),
				),
			);
		});

		await waitForText(
			act,
			container,
			(txt) => txt.includes("Read Only Doc") && txt.includes("Streaming: OFF"),
			"Viewer renders readable data",
		);

		// SmokeDoc edit controls must be disabled (`can.edit === false`), even though `readOnly: false` prop was passed.
		const disableBtn = [...container.querySelectorAll("button")].find(
			(b) => b.textContent === "Disable",
		) as HTMLButtonElement | undefined;
		assert.ok(disableBtn !== undefined, "Disable button should render");
		assert.equal(disableBtn.disabled, true, "Disable button must be disabled for a Viewer");

		const titleInput = container.querySelector(`#smoke-title-${docId}`) as HTMLInputElement | null;
		assert.ok(titleInput !== null && titleInput.disabled === true, "Title input must be disabled for a Viewer");

		// EffectUiInspector must NOT render clickable control buttons (`can.control === false`).
		const allButtonTexts = [...container.querySelectorAll("button")].map((b) => b.textContent ?? "");
		assert.equal(allButtonTexts.includes("Enable Streaming"), false, "Viewer must not get Enable Streaming button");
		assert.equal(allButtonTexts.includes("Dispatch: Off"), false, "Viewer must not get Dispatch toggle button");
	});
});
