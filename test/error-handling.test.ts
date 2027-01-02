// Focused error-handling & fault-isolation regression suite across all tiers:
// - Cross-bundle tagged error matching & PluginError code preservation
// - Defect surfacing in `matchChordQuery` & `onError` in `chordEventSubscription`
// - Synchronous throw handling in `callHold`
// - `effectRuntime` `not_ready` ChordError & `defineEffectTool` abort rethrow
// - `serveDomainThing` post-commit hook fault isolation (`rowFacts`, `onCommittedEvents`)
// - `HostTier` per-sink fault isolation (`factory`, `attachIsland`, `record`, `dispose`)
// - `<EffectIsland />` visible errorFallback on mount failure & clean unmount
// - `EffectUiInspector` `requestControl` failing immediately on server close

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HostProvider } from "@earendil-works/chord/react";
import {
	BACKGROUND_CONTEXT,
	ChordError,
	constant,
	createHost,
	defineFacet,
	deny,
	forbidden,
	isChordError,
	memoryLinkPair,
	method,
	obj,
	type PiRoamPrincipal,
	PluginError,
	plugin,
	Server,
	Session,
	type SessionId,
	str,
	themesFacet,
	translationsFacet,
	Workspace,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { PageConnection } from "@earendil-works/pi-roam/v1/web";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { KindTools } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Cause from "effect/Cause";
import * as ContextTag from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
// @ts-expect-error jsdom has no bundled types
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { EffectUiInspector, selectPausedSession } from "../plugins/effect-ui-devtools/contract.ts";
import devtoolsServer from "../plugins/effect-ui-devtools/server.ts";
import devtoolsWorker from "../plugins/effect-ui-devtools/worker.ts";
import {
	ChordFailedError,
	ChordUnavailableError,
	callHold,
	chordEventSubscription,
	formatChordError,
	isChordFailedError,
	isChordUnavailableError,
	isExpectedTeardownError,
	matchChordQuery,
	PiHost,
	subscribeEvent,
	toChordError,
	toChordUnavailable,
} from "../src/chord/index.ts";
import { serveDomainThing } from "../src/domain/server.ts";
import { effectRuntime } from "../src/server/index.ts";
import { createHostTier, PiConnection, PiTheme } from "../src/web/host-tier.ts";
import { EffectIsland } from "../src/web/island.ts";
import { defineEffectTool } from "../src/worker/index.ts";

const testPlugin = plugin("igouss.test-errors");
const TestClientKind = testPlugin.hostKind("client");

const SyncThrowContract = testPlugin.remote("sync-throw", {
	version: 1,
	hostAddress: () => Server(),
	params: { id: str() },
	admission: obj({}),
	state: { value: str() },
	methods: { explode: method(obj({}), obj({})) },
	events: { ping: str() },
});

describe("Error handling & fault isolation across Chord, Server, Worker, Domain, and Web", () => {
	it("recognizes cross-bundle tagged Chord errors, preserves PluginError.code, and surfaces defects in matchChordQuery", () => {
		const foreignUnavailable = {
			_tag: "ChordUnavailableError" as const,
			message: "Revoked in another bundle",
		};
		const foreignFailed = {
			_tag: "ChordFailedError" as const,
			message: "Broken in another bundle",
			code: "unavailable",
		};

		assert.equal(isChordUnavailableError(foreignUnavailable), true);
		assert.equal(isChordFailedError(foreignFailed), true);
		assert.equal(formatChordError(foreignUnavailable), "Revoked in another bundle");
		assert.equal(formatChordError(foreignFailed), "Broken in another bundle");

		const coercedUnavail = toChordError(foreignUnavailable);
		assert.ok(coercedUnavail instanceof ChordUnavailableError);
		assert.equal(coercedUnavail.message, "Revoked in another bundle");

		const coercedFailed = toChordError(foreignFailed);
		assert.ok(coercedFailed instanceof ChordFailedError);
		assert.equal(coercedFailed.code, "unavailable");

		const coercedToUnavail = toChordUnavailable(foreignUnavailable);
		assert.ok(coercedToUnavail instanceof ChordUnavailableError);

		// PluginError preserves its custom code through toChordError.
		const pluginErr = new PluginError("QUOTA_EXCEEDED", "Quota reached", { limit: 10 });
		const mappedPlugin = toChordError(pluginErr);
		assert.ok(mappedPlugin instanceof ChordFailedError);
		assert.equal(mappedPlugin.code, "QUOTA_EXCEEDED");
		assert.equal(mappedPlugin.message, "Quota reached");

		// Chord forbidden & gone map to ChordUnavailableError.
		assert.ok(toChordError(forbidden("Access denied")) instanceof ChordUnavailableError);
		assert.ok(
			toChordError(new ChordError({ code: "gone", message: "Deleted" })) instanceof ChordUnavailableError,
		);

		// isExpectedTeardownError classifies teardown vs real failures accurately.
		const ac = new AbortController();
		assert.equal(isExpectedTeardownError(new Error("boom"), ac.signal), false);
		assert.equal(isExpectedTeardownError(forbidden("denied"), ac.signal), false);
		assert.equal(
			isExpectedTeardownError(new ChordError({ code: "aborted", message: "aborted" })),
			true,
		);
		assert.equal(
			isExpectedTeardownError(new ChordError({ code: "released", reason: "closed", message: "closed" })),
			true,
		);
		ac.abort();
		assert.equal(isExpectedTeardownError(new Error("anything after abort"), ac.signal), true);

		// matchChordQuery routes cross-bundle ChordUnavailableError to `unavailable` and surfaces Die defects.
		const unavailOut = matchChordQuery(
			AsyncResult.failure(Cause.fail(foreignUnavailable as unknown as ChordUnavailableError)),
			{
				loading: () => "loading",
				unavailable: (e) => `unavail:${e.message}`,
				failed: (e) => `failed:${e.message}`,
				ready: () => "ready",
			},
		);
		assert.equal(unavailOut, "unavail:Revoked in another bundle");

		const defectOut = matchChordQuery(
			AsyncResult.failure(Cause.die(new Error("Unexpected invariant crash"))),
			{
				loading: () => "loading",
				unavailable: () => "unavail",
				failed: (e) => `defect:${e.message}`,
				ready: () => "ready",
			},
		);
		assert.equal(defectOut, "defect:Unexpected invariant crash");
	});

	it("catches synchronous throws inside callHold as typed ChordFailedError and surfaces subscription errors via onError", async () => {
		const fakeHost = {
			hold: () => ({
				state: {
					value: { kind: "live" },
					watch: async () => {
						throw new Error("unused");
					},
				},
				explode: () => {
					throw new Error("Synchronous chord validation throw");
				},
				ping: undefined,
				release: () => {},
			}),
		};

		const exit = await Effect.runPromiseExit(
			callHold(SyncThrowContract, { id: "1" }, "explode", {}).pipe(
				Effect.provideService(PiHost, fakeHost as never),
			),
		);
		assert.equal(Exit.isFailure(exit), true);
		if (Exit.isFailure(exit)) {
			// Must be a typed Failure (`ChordFailedError`), NOT a Defect (`Die`)!
			const first = exit.cause.reasons[0];
			assert.equal(first?._tag, "Fail");
			if (first?._tag === "Fail") {
				assert.ok(first.error instanceof ChordFailedError);
				assert.match(first.error.message, /Synchronous chord validation throw/);
			}
		}

		// `chordEventSubscription` with `onError` delivers a component message when the subscription is denied!
		const SubMsg = UiSchema.TaggedEnum({
			Ping: { v: Schema.String },
			SubError: { message: Schema.String },
		});

		const SubComp = Html.component({
			name: "SubErrorProbe",
			props: Schema.Struct({ id: Schema.String }),
			model: Schema.Struct({ lastError: Schema.NullOr(Schema.String) }),
			message: SubMsg,
		}).make({
			init: () => ({ lastError: null }),
			subscriptions: ({ props }) => [
				chordEventSubscription({
					name: "test/ping",
					deps: [props.id],
					contract: SyncThrowContract,
					params: { id: props.id },
					event: "ping",
					onEvent: (v) => SubMsg.Ping({ v }),
					onError: (err) => SubMsg.SubError({ message: err.message }),
				}),
			],
			update: ($, msg) =>
				SubMsg.match(msg, {
					Ping: () => $,
					SubError: ({ message }) => $.evolve({ lastError: message }),
				}),
			view: (h, model) => h.div(model.lastError ?? "waiting"),
		});

		const serverHost = createHost<PiRoamPrincipal>({
			principal: { kind: "server" },
			address: Server(),
			onError: () => {},
		});
		const clientHost = createHost<PiRoamPrincipal>({
			principal: { kind: "person", person: "p-test" as never, name: "Tester" },
			address: TestClientKind("c1"),
			onError: () => {},
		});
		const [up, down] = memoryLinkPair();
		await serverHost.load(
			[
				{
					name: "igouss.test-errors",
					facet: defineFacet((h) => {
						h.serve(
							SyncThrowContract,
							(_params, _caller, _admitted, self) => ({
								value: self.derive([self.writable("ok")], ([v]) => v),
								explode: async () => ({}),
								ping: self.events<string>(),
							}),
							{ admit: () => constant(deny("No event access")) },
						);
					}),
				},
			],
			BACKGROUND_CONTEXT,
		);
		await clientHost.load(
			[
				{ name: "pi.translations", facet: translationsFacet() },
				{ name: "pi.themes", facet: themesFacet() },
				{
					name: "pi.page-connection",
					facet: defineFacet((h) => h.serve(PageConnection, { compose: () => "connected" })),
				},
			],
			BACKGROUND_CONTEXT,
		);
		clientHost.connect(up, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
		serverHost.accept(
			down,
			{ principal: { kind: "person", person: "p-test" as never, name: "Tester" }, trusted: true },
			BACKGROUND_CONTEXT,
		);

		const dom = new JSDOM("<!doctype html><html><body><div id='sub-root'></div></body></html>", {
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
		const saved = new Map<string, unknown>();
		for (const k of savedKeys) saved.set(k, (globalThis as Record<string, unknown>)[k]);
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

		const tier = createHostTier(clientHost);
		const root = createRoot(dom.window.document.getElementById("sub-root")!);
		try {
			await act(async () => {
				root.render(
					createElement(
						HostProvider,
						{ host: clientHost as never },
						createElement(EffectIsland, {
							component: SubComp,
							props: { id: "1" },
							tier,
							inspect: false,
						}),
					),
				);
			});
			for (let i = 0; i < 25; i++) {
				await act(async () => {
					await new Promise((r) => setTimeout(r, 20));
				});
				if (dom.window.document.body.textContent?.includes("No event access")) break;
			}
			assert.match(dom.window.document.body.textContent ?? "", /No event access/);
		} finally {
			await act(async () => {
				root.unmount();
			});
			await tier.dispose();
			await clientHost.close(BACKGROUND_CONTEXT);
			await serverHost.close(BACKGROUND_CONTEXT);
			dom.window.close();
			for (const k of savedKeys) {
				const prev = saved.get(k);
				if (prev === undefined) delete (globalThis as Record<string, unknown>)[k];
				else (globalThis as Record<string, unknown>)[k] = prev;
			}
		}
	});

	it("throws ChordError('not_ready') from unopened effectRuntime and rethrows aborts in defineEffectTool", async () => {
		const dummyHost = {
			serve: () => {},
		};
		const rt = effectRuntime(dummyHost as never, "unopened-test", Layer.empty);
		assert.throws(
			() => rt.get(),
			(err) => isChordError(err, "not_ready") && err.message.includes("unopened-test"),
		);

		// defineEffectTool: normal failure -> { isError: true }, abort -> rethrows!
		const slowTool = defineEffectTool({
			name: "slow-op",
			description: "Sleeps or fails",
			input: Schema.Struct({ mode: Schema.Literals(["fail", "abort"]) }),
			output: Schema.Struct({ ok: Schema.Boolean }),
			run: ({ mode }) =>
				mode === "fail"
					? Effect.fail(new Error("Expected tool failure"))
					: Effect.never.pipe(Effect.as({ ok: true })),
		});

		const failRes = await slowTool.execute(
			{ mode: "fail" },
			{} as never,
			BACKGROUND_CONTEXT,
		);
		assert.equal("isError" in failRes && failRes.isError, true);
		assert.match(
			(failRes as { readonly output: ReadonlyArray<{ readonly text?: string }> }).output[0]?.text ?? "",
			/Expected tool failure/,
		);

		const ac = new AbortController();
		const abortCtx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
		const pending = slowTool.execute({ mode: "abort" }, {} as never, abortCtx);
		setTimeout(() => ac.abort(new Error("User cancelled tool")), 10);
		await assert.rejects(pending, /User cancelled tool/);
	});

	it("isolates throwing post-commit rowFacts and onCommittedEvents hooks in serveDomainThing", async () => {
		const origConsoleError = console.error;
		const loggedErrors: string[] = [];
		console.error = (...args: unknown[]) => {
			loggedErrors.push(args.map(String).join(" "));
		};

		const serverFacet = defineFacet((host, self) => {
			serveDomainThing(host, self, SmokeDoc, {
				rowFacts: () => {
					throw new Error("Simulated rowFacts crash");
				},
				onCommittedEvents: () => {
					throw new Error("Simulated onCommittedEvents crash");
				},
			});
		});

		const n = await kindServer(
			{ name: "igouss.test-domain-isolation", root: ".", server: serverFacet },
			SmokeDoc,
			BACKGROUND_CONTEXT,
		);
		try {
			const ws = await n.workspace("01a2ca69-c182-70d2-a0ac-86c2d27d8b79" as SessionId);
			const thingId = await n.thingIn(ws, "Isolation Doc", { title: "Before", notes: "Initial" });
			const ref = (await n.host.get(
				SmokeDoc.contract,
				{ workspace: ws, thing: thingId },
				BACKGROUND_CONTEXT,
			)) as unknown as {
				readonly doc: { readonly value: { readonly title: string } };
				readonly configureSmokeDoc: (
					a: { readonly title: string; readonly notes: string },
					ctx: typeof BACKGROUND_CONTEXT,
				) => Promise<{ readonly _tag: string }>;
				release(): void;
			};
			try {
				// Command MUST succeed even though both post-commit hooks threw!
				const outcome = await ref.configureSmokeDoc(
					{ title: "After", notes: "Persisted" },
					BACKGROUND_CONTEXT,
				);
				assert.equal(outcome._tag, "Accepted");
				assert.equal(ref.doc.value.title, "After");
				assert.ok(
					loggedErrors.some((line) => line.includes("onCommittedEvents failed")),
					`Expected onCommittedEvents reportError, got: ${loggedErrors.join(" | ")}`,
				);
				assert.ok(
					loggedErrors.some((line) => line.includes("setRowFacts failed")),
					`Expected setRowFacts reportError, got: ${loggedErrors.join(" | ")}`,
				);
			} finally {
				ref.release();
			}
		} finally {
			console.error = origConsoleError;
			await n.close();
		}
	});

	it("isolates broken debug sinks in HostTier and renders visible errorFallback when EffectIsland mount fails", async () => {
		const dom = new JSDOM("<!doctype html><html><body><div id='err-root'></div></body></html>", {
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
		const saved = new Map<string, unknown>();
		for (const k of savedKeys) saved.set(k, (globalThis as Record<string, unknown>)[k]);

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

		const origConsoleError = console.error;
		const loggedErrors: string[] = [];
		console.error = (...args: unknown[]) => {
			loggedErrors.push(args.map(String).join(" "));
		};

		const pageHost = createHost<PiRoamPrincipal>({ principal: { kind: "server" }, onError: () => {} });
		await pageHost.load(
			[
				{ name: "pi.translations", facet: translationsFacet() },
				{ name: "pi.themes", facet: themesFacet() },
				{
					name: "pi.page-connection",
					facet: defineFacet((h) => h.serve(PageConnection, { compose: () => "connected" })),
				},
			],
			BACKGROUND_CONTEXT,
		);

		const tier = createHostTier(pageHost);
		const root = createRoot(dom.window.document.getElementById("err-root")!);

		try {
			// 1. A broken debug sink factory and broken sink callbacks must not break a healthy sibling sink!
			const healthyEvents: string[] = [];
			let healthyDisposed = false;

			tier.setDebugSinkFactories([
				() => {
					throw new Error("Factory boom");
				},
				() => ({
					sink: {
						attachIsland: () => {
							throw new Error("attachIsland boom");
						},
						messageLog: {
							enabled: true,
							record: () => {
								throw new Error("record boom");
							},
						},
					},
					dispose: async () => {
						throw new Error("dispose boom");
					},
				}),
				() => ({
					sink: {
						attachIsland: (_id, name) => ({
							messageLog: {
								enabled: true,
								record: (entry) => healthyEvents.push(`${name}:${entry._tag}`),
							},
							dispose: () => {},
						}),
					},
					dispose: async () => {
						healthyDisposed = true;
					},
				}),
			]);

			const ch = tier.debugSlot.attachIsland("island-1", "HealthyWidget");
			ch.messageLog.record({ _tag: "Mounted", seq: 1 } as never);
			assert.deepEqual(healthyEvents, ["HealthyWidget:Mounted"]);
			ch.dispose();

			// 2. EffectIsland renders a visible errorFallback (not a blank div) when root init fails!
			const BrokenIsland = Html.component({
				name: "BrokenIsland",
				props: Schema.Struct({}),
				model: Schema.Struct({}),
				message: Schema.Never,
			}).make({
				init: () => {
					throw new Error("Simulated init failure");
				},
				update: () => ({}),
				view: (h) => h.div("never"),
			});

			await act(async () => {
				root.render(
					createElement(
						HostProvider,
						{ host: pageHost as never },
						createElement(EffectIsland, {
							component: BrokenIsland,
							props: {},
							tier,
							inspect: false,
						}),
					),
				);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 40));
			});

			const alert = dom.window.document.querySelector("[role='alert']");
			assert.ok(alert, "Expected EffectIsland to render an error alert when root init fails");
			assert.match(alert.textContent ?? "", /Failed to mount BrokenIsland.*Simulated init failure/);

			// 3. Root EffectIsland declaring `reads: { theme: PiTheme, connection: PiConnection }`
			// must find AtomRegistry ready above it on mount (never "no AtomRegistry is provided above it").
			const ThemeReaderIsland = Html.component({
				name: "ThemeReaderIsland",
				props: Schema.Struct({}),
				model: Schema.Struct({}),
				message: Schema.Never,
				reads: {
					theme: PiTheme,
					connection: PiConnection,
				},
			}).make({
				init: () => ({}),
				update: () => ({}),
				view: (h) =>
					h.div.attr("data-testid", "theme-reader").children(
						`${h.reads.theme.mode}:${h.reads.connection}`,
					),
			});

			await act(async () => {
				root.render(
					createElement(
						HostProvider,
						{ host: pageHost as never },
						createElement(EffectIsland, {
							component: ThemeReaderIsland,
							props: {},
							tier,
							inspect: false,
						}),
					),
				);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 40));
			});
			const themeNode = dom.window.document.querySelector("[data-testid='theme-reader']");
			assert.ok(themeNode, "Expected root island with reads: { theme, connection } to mount cleanly");
			assert.match(themeNode.textContent ?? "", /^(light|dark):/);

			// Unmount cleanly and dispose tier (must also dispose healthy sibling despite broken sink's throwing dispose).
			await act(async () => {
				root.unmount();
			});
			await tier.dispose();
			assert.equal(healthyDisposed, true);
			assert.ok(loggedErrors.some((l) => l.includes("Factory boom")));
			assert.ok(loggedErrors.some((l) => l.includes("dispose boom")));
			assert.ok(
				loggedErrors.some((l) => l.includes("BrokenIsland")),
				`Expected BrokenIsland in loggedErrors, got: ${JSON.stringify(loggedErrors)}`,
			);
		} finally {
			console.error = origConsoleError;
			await tier.dispose();
			await pageHost.close(BACKGROUND_CONTEXT);
			dom.window.close();
			for (const k of savedKeys) {
				const prev = saved.get(k);
				if (prev === undefined) delete (globalThis as Record<string, unknown>)[k];
				else (globalThis as Record<string, unknown>)[k] = prev;
			}
		}
	});

	it("fails pending EffectUiInspector control requests cleanly on server close instead of hanging 5s", async () => {
		const n = await kindServer(
			{ name: "igouss.effect-ui-devtools", root: ".", server: devtoolsServer },
			EffectUiInspector,
			BACKGROUND_CONTEXT,
		);
		try {
			const inspId = await n.thingIn(n.pi, "Closing Inspector", {});
			const ref = await n.host.get(
				EffectUiInspector.contract,
				{ workspace: n.pi, thing: inspId },
				BACKGROUND_CONTEXT,
			);
			await ref.reportSessionMeta!(
				{ session: "page-closing:1:Test", app: "Test", connected: true },
				BACKGROUND_CONTEXT,
			);
			const t0 = Date.now();
			const pending = ref.requestControl!(
				{ session: "page-closing:1:Test", kind: "resume" },
				BACKGROUND_CONTEXT,
			);
			// Close server immediately while requestControl is pending.
			setTimeout(() => {
				ref.release();
				void n.close();
			}, 30);
			// Must resolve with `{ ok: false }` or reject with ChordError quickly (< 1500ms, never waiting full 5000ms!).
			try {
				const res = (await pending) as { readonly ok?: boolean; readonly error?: string };
				assert.equal(res.ok, false);
			} catch (err) {
				assert.ok(isChordError(err) || err instanceof Error);
			}
			const elapsed = Date.now() - t0;
			assert.ok(elapsed < 1_500, `Expected quick resolution on close, took ${String(elapsed)}ms`);
		} catch (err) {
			await n.close();
			throw err;
		}
	});

	it("resolves instance-scoped historical getState, validates diffState bounds/tags, and resumes the paused session", async () => {
		const n = await kindServer(
			{ name: "igouss.effect-ui-devtools", root: ".", server: devtoolsServer },
			EffectUiInspector,
			BACKGROUND_CONTEXT,
		);
		try {
			const inspId = await n.thingIn(n.pi, "State & Diff Inspector", {});
			const ref = await n.host.get(
				EffectUiInspector.contract,
				{ workspace: n.pi, thing: inspId },
				BACKGROUND_CONTEXT,
			);
			try {
				await ref.ingestWireBatch!(
					{
						session: "page-s:1:App",
						app: "App",
						batch: [
							{ _tag: "SessionStarted", seq: 1, at: 100, session: "page-s:1:App", app: "App" },
							{
								_tag: "Mounted",
								seq: 2,
								at: 101,
								session: "page-s:1:App",
								path: "/App[0]",
								instance: 0,
								component: "App",
								props: {},
								model: { count: 0, label: "init" },
								queries: {},
								commands: [],
								events: [],
								adopted: false,
								boundary: 0,
							},
							{
								_tag: "Mounted",
								seq: 3,
								at: 102,
								session: "page-s:1:App",
								path: "/App[0]/Child[0]",
								instance: 1,
								component: "Child",
								props: {},
								model: { childFlag: true },
								queries: {},
								commands: [],
								events: [],
								adopted: false,
								boundary: 0,
							},
							{
								_tag: "QueryChanged",
								seq: 4,
								at: 103,
								session: "page-s:1:App",
								path: "/App[0]",
								instance: 0,
								component: "App",
								name: "board",
								result: [],
							},
							{
								_tag: "Update",
								seq: 5,
								at: 104,
								session: "page-s:1:App",
								path: "/App[0]",
								instance: 0,
								component: "App",
								source: { _tag: "Dispatch" },
								message: { _tag: "Inc" },
								model: { count: 1, label: "init" },
								commands: [],
								events: [],
							},
						],
					},
					BACKGROUND_CONTEXT,
				);

				// getState({ instance: 0, at: 3 }) must return instance 0's model (NOT instance 1's!).
				const inst0At3 = await ref.getState!(
					{ session: "page-s:1:App", instance: 0, at: 3 },
					BACKGROUND_CONTEXT,
				);
				assert.deepEqual(inst0At3, { count: 0, label: "init" });

				// getState({ instance: 0, at: 4 }) on a non-Model QueryChanged entry resolves instance 0's model as of seq 4.
				const inst0At4 = await ref.getState!(
					{ session: "page-s:1:App", instance: 0, at: 4 },
					BACKGROUND_CONTEXT,
				);
				assert.deepEqual(inst0At4, { count: 0, label: "init" });

				// getState({ instance: 1, at: 2 }) rejects clearly because instance 1 wasn't mounted yet.
				await assert.rejects(
					() => ref.getState!({ session: "page-s:1:App", instance: 1, at: 2 }, BACKGROUND_CONTEXT),
					/No recorded Model state for Effect UI instance 1 at or before entry #2/,
				);

				// diffState on a non-Model entry (QueryChanged) rejects clearly instead of diffing against null.
				await assert.rejects(
					() => ref.diffState!({ session: "page-s:1:App", seq: 4 }, BACKGROUND_CONTEXT),
					/does not carry a Model state/,
				);
				await assert.rejects(
					() => ref.diffState!({ session: "page-s:1:App", seq: 5, from: 4 }, BACKGROUND_CONTEXT),
					/does not carry a Model state/,
				);
				await assert.rejects(
					() => ref.diffState!({ session: "page-s:1:App", seq: 5, from: 999 }, BACKGROUND_CONTEXT),
					/outside the buffer/,
				);

				// Valid diffState between seq 2 and seq 5 reports only `count: 0 -> 1`.
				const diff = await ref.diffState!(
					{ session: "page-s:1:App", seq: 5, from: 2 },
					BACKGROUND_CONTEXT,
				);
				assert.deepEqual(diff, [{ kind: "changed", path: ["count"], before: 0, after: 1 }]);

				// When session A is paused and session B connects later, `resume` without `session` targets session A.
				await ref.reportSessionMeta!(
					{ session: "page-s:1:App", app: "App", connected: true, pausedAtSeq: 2 },
					BACKGROUND_CONTEXT,
				);
				await ref.reportSessionMeta!(
					{ session: "page-s:2:Other", app: "Other", connected: true, pausedAtSeq: null },
					BACKGROUND_CONTEXT,
				);

				const seenControlSessions: string[] = [];
				const subFiber = Effect.runFork(
					subscribeEvent(EffectUiInspector.contract, { workspace: n.pi, thing: inspId }, "controlRequested").pipe(
						Stream.runForEach((ev) =>
							Effect.promise(async () => {
								seenControlSessions.push(ev.session);
								await ref.replyControlResult!(
									{ id: ev.id, ok: true, result: { resumedRoots: 1 } },
									BACKGROUND_CONTEXT,
								);
							}),
						),
						Effect.provideService(PiHost, n.host),
					),
				);
				await new Promise((r) => setTimeout(r, 30));
				try {
					const reply = (await ref.requestControl!(
						{ kind: "resume" },
						BACKGROUND_CONTEXT,
					)) as { readonly ok: boolean };
					assert.equal(reply.ok, true);
					assert.deepEqual(seenControlSessions, ["page-s:1:App"]);
				} finally {
					await Effect.runPromise(Fiber.interrupt(subFiber));
				}
			} finally {
				ref.release();
			}
		} finally {
			await n.close();
		}
	});

	it("returns a clear control-permission error from devtools worker tools instead of TypeError when requestControl is omitted", async () => {
		const n = await kindServer(
			{ name: "igouss.effect-ui-devtools", root: ".", server: devtoolsServer },
			EffectUiInspector,
			BACKGROUND_CONTEXT,
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b99" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});
		try {
			await n.thingIn(n.pi, "ReadOnly Inspector", {});
			const ws = await n.workspace(session);
			const [workerUp, workerDown] = memoryLinkPair();
			workerHost.connect(workerUp, { principal: { kind: "server" }, trusted: true }, BACKGROUND_CONTEXT);
			n.host.accept(workerDown, { principal: { kind: "worker", session }, trusted: true }, BACKGROUND_CONTEXT);
			await workerHost.load(
				[
					{
						name: "pi.harness",
						facet: defineFacet((host) => {
							host.serve(KindTools, {
								compose: (table) =>
									new Map(
										table.flatMap((entry) => entry.value.map((item) => [item.kind, { ...entry, value: item }])),
									),
							});
						}),
					},
					{ name: "igouss.effect-ui-devtools", facet: devtoolsWorker },
				],
				BACKGROUND_CONTEXT,
			);

			const hereRef = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
			try {
				const toolsReg = await workerHost.registry(KindTools, BACKGROUND_CONTEXT);
				const dtDecl = toolsReg.value.get(EffectUiInspector.name)?.value;
				assert.ok(dtDecl !== undefined);
				const tools = dtDecl.tools({ here: hereRef } as never);
				const toolCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);

				for (const [name, args] of [
					["show-entry", { seq: 1 }],
					["resume", {}],
					["dispatch", { instance: 0, messages: [{ _tag: "Ping" }] }],
				] as const) {
					const tool = tools.find((t) => t.name === name);
					assert.ok(tool !== undefined, `Expected tool ${name}`);
					const res = await tool.execute(args as never, {} as never, toolCtx);
					assert.equal(res.isError, true, `Expected ${name} to fail cleanly without control tick`);
					const text = (res.output ?? []).map((p) => (p.type === "text" ? p.text : "")).join("");
					assert.match(text, /requires the "control" permission/);
					assert.doesNotMatch(text, /is not a function/);
				}
			} finally {
				hereRef.release();
			}
		} finally {
			await workerHost.close(BACKGROUND_CONTEXT);
			await n.close();
		}
	});

	it("selectPausedSession couples session id and pausedAtSeq across preferred, fallback, and connectedOnly cases", () => {
		const sessions = [
			{ id: "s1", connected: false, pausedAtSeq: 3 },
			{ id: "s2", connected: true, pausedAtSeq: 7 },
			{ id: "s3", connected: true, pausedAtSeq: null },
			{ id: "s4", connected: true, pausedAtSeq: 12 },
		];
		assert.deepEqual(selectPausedSession(sessions, { preferredSessionId: "s2" }), { id: "s2", pausedAtSeq: 7 });
		assert.deepEqual(selectPausedSession(sessions, { preferredSessionId: "s3" }), { id: "s4", pausedAtSeq: 12 });
		assert.deepEqual(
			selectPausedSession(
				[
					{ id: "s1", connected: false, pausedAtSeq: 3 },
					{ id: "s2", connected: true, pausedAtSeq: null },
				],
				{ connectedOnly: true },
			),
			null,
		);
		assert.deepEqual(
			selectPausedSession([{ id: "s1", connected: true, pausedAtSeq: null }]),
			null,
		);
	});
});
