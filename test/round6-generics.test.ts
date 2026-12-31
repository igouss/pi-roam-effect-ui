// Round 6 generics & zero-duplication optimistic prediction verification suite:
// - End-to-end generics with `@ts-expect-error` compile-time rejection proofs
// - Zero-duplication `optimistic: "predict"` powered by pure `decide` + `ViewClass.evolve`
// - Live `HtmlScene` optimistic UI update while `ToggleSmokeDoc` RPC is gated by `Deferred`

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type FacetSelf,
	type RequestType,
	type ThingId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MakeState } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
// @ts-expect-error -- jsdom has no bundled .d.ts in devDependencies
import { JSDOM } from "jsdom";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { SmokeDocScreen, smokeWeb } from "../examples/smoke-consumer/web.ts";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import { PiChord } from "../src/chord.ts";
import {
	Aggregate,
	Command,
	DomainTexts,
	defineDomainThing,
	Event,
	predictDomainCommand,
	predictDomainViewState,
	View,
} from "../src/domain/index.ts";
import { CurrentChordJob } from "../src/server/index.ts";
import { defineChordSubscription } from "../src/subscription.ts";
import { makeDomainTestHarness, makeTestPiLayer } from "../src/testing/index.ts";
import { defineChordHoldQuery } from "../src/web/index.ts";
import { type RequestFormAction, registerRequestForm, registerThingPage } from "../src/web/register.ts";

describe("Round 6 — End-to-end generics & @ts-expect-error compile-time proofs", () => {
	it("enforces Chord state keys, event keys, typed component slots, request forms, and harness commands", async () => {
		const fakeSelf = { contribute: () => {} } as unknown as FacetSelf;

		// 1. Chord state key checking
		defineChordHoldQuery({
			name: "round6/WorkspaceValid",
			contract: Workspace,
			args: { workspace: Schema.String },
			params: ({ workspace }) => ({ workspace: workspace as WorkspaceId }),
			read: ["info"],
			dataSchema: Schema.Struct({ info: Schema.Unknown }),
		});
		const checkInvalidReadKey = () =>
			defineChordHoldQuery({
				name: "round6/WorkspaceInvalid",
				contract: Workspace,
				args: { workspace: Schema.String },
				params: ({ workspace }) => ({ workspace: workspace as WorkspaceId }),
				// @ts-expect-error "nonexistent" is not a state member of Workspace
				read: ["nonexistent"],
				dataSchema: Schema.Struct({ info: Schema.Unknown }),
			});
		assert.equal(typeof checkInvalidReadKey, "function");

		// 2. Chord event key & payload inference
		const subFactory = defineChordSubscription({
			name: "round6/ControlEvent",
			contract: EffectUiInspector.contract,
			event: "controlRequested",
			params: (key: string) => ({ workspace: key as WorkspaceId, thing: key as ThingId }),
			onEvent: (req) => req.kind,
		});
		assert.equal(typeof subFactory, "function");
		const checkInvalidEventKey = () =>
			defineChordSubscription({
				name: "round6/BadEvent",
				contract: EffectUiInspector.contract,
				// @ts-expect-error "missingEvent" is not declared on EffectUiInspector.contract
				event: "missingEvent",
				params: () => ({ workspace: "ws" as WorkspaceId, thing: "t" as ThingId }),
				onEvent: () => undefined,
			});
		assert.equal(typeof checkInvalidEventKey, "function");

		// 3. registerThingPage prop & event checking
		const ValidView = Html.component({
			name: "Round6ValidView",
			props: Schema.Struct({ workspace: Schema.String, thing: Schema.String }),
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("ok") });

		const BadPropView = Html.component({
			name: "Round6BadPropView",
			props: Schema.Struct({ workspace: Schema.String, requiredMissing: Schema.Number }),
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("bad") });

		const BadMakeForm = Html.component({
			name: "Round6BadMakeForm",
			props: Schema.Struct({ workspace: Schema.String }),
			model: Schema.Struct({}),
			message: Schema.Never,
			events: Schema.Struct({ wrong: Schema.Boolean }),
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("bad-make") });

		const ValidMakeForm = Html.component({
			name: "Round6ValidMakeForm",
			props: Schema.Struct({ workspace: Schema.String }),
			model: Schema.Struct({}),
			message: Schema.Never,
			events: Schema.Unknown as Schema.Codec<MakeState<Record<string, never>>, unknown>,
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("ok-make") });

		registerThingPage(fakeSelf, SmokeDoc, {
			title: { namespace: "t", key: "k", params: [] },
			icon: "bolt",
			views: [{ id: "t.v" as never, title: { namespace: "t", key: "k", params: [] }, component: ValidView }],
			make: { component: ValidMakeForm },
		});

		const checkBadThingView = () =>
			// @ts-expect-error requiredMissing prop is not provided by ThingViewIslandProps
			registerThingPage(fakeSelf, SmokeDoc, {
				title: { namespace: "t", key: "k", params: [] },
				icon: "bolt",
				views: [{ id: "t.bad" as never, title: { namespace: "t", key: "k", params: [] }, component: BadPropView }],
			});
		const checkBadThingMake = () =>
			// @ts-expect-error emitted event { wrong: boolean } does not match MakeState
			registerThingPage(fakeSelf, SmokeDoc, {
				title: { namespace: "t", key: "k", params: [] },
				icon: "bolt",
				make: { component: BadMakeForm },
			});
		assert.equal(typeof checkBadThingView, "function");
		assert.equal(typeof checkBadThingMake, "function");

		// 4. registerRequestForm end-to-end RequestType<I, A> typing
		type MyReqInput = { readonly prompt: string };
		type MyReqAnswer = { readonly approved: boolean };
		const myReqType = { name: "test.approve" } as unknown as RequestType<MyReqInput, MyReqAnswer>;

		const GoodReqForm = Html.component({
			name: "Round6GoodReqForm",
			props: Schema.Struct({
				input: Schema.Struct({ prompt: Schema.String }),
				draft: Schema.optional(Schema.Struct({ approved: Schema.Boolean })),
			}),
			model: Schema.Struct({}),
			message: Schema.Never,
			events: Schema.Unknown as Schema.Codec<RequestFormAction<MyReqAnswer>, unknown>,
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div(h.props.input.prompt) });

		const BadReqForm = Html.component({
			name: "Round6BadReqForm",
			props: Schema.Struct({ input: Schema.Struct({ prompt: Schema.String }) }),
			model: Schema.Struct({}),
			message: Schema.Never,
			events: Schema.Unknown as Schema.Codec<RequestFormAction<{ readonly wrong: string }>, unknown>,
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("bad") });

		registerRequestForm(fakeSelf, myReqType, { component: GoodReqForm });
		const checkBadReqForm = () =>
			// @ts-expect-error RequestFormAction<{ wrong: string }> does not match RequestFormAction<MyReqAnswer>
			registerRequestForm(fakeSelf, myReqType, { component: BadReqForm });
		assert.equal(typeof checkBadReqForm, "function");

		// 5. Typed makeDomainTestHarness.invokeCommand
		const harness = makeDomainTestHarness(SmokeDoc);
		const okRes = await Effect.runPromise(
			harness.invokeCommand("doc-1", "ConfigureSmokeDoc", { title: "Hello", notes: "World" }),
		);
		assert.equal(okRes.outcome._tag, "Accepted");
		if (okRes.outcome._tag === "Accepted") {
			const updated: number = okRes.outcome.reply.updatedVersion;
			assert.equal(updated, 1);
		}
		const checkBadHarnessCall = () =>
			// @ts-expect-error unknown command tag is rejected at compile time
			harness.invokeCommand("doc-1", "DoesNotExist", {});
		assert.equal(typeof checkBadHarnessCall, "function");

		// 6. DomainTexts.forThing & CurrentChordJob.typed<S>() compile-time shape
		const typedTexts = Effect.flatMap(DomainTexts.forThing(SmokeDoc), (texts) => Effect.succeed(texts));
		const typedJobEffect = Effect.flatMap(CurrentChordJob.typed<{ readonly count: number }>(), (job) =>
			job.getState().pipe(Effect.map((s) => s.count)),
		);
		assert.ok(Effect.isEffect(typedTexts));
		assert.ok(Effect.isEffect(typedJobEffect));
	});
});

describe("Round 6 — Zero-duplication optimistic: 'predict'", () => {
	it("predicts Accepted, Rejected, and Unpredictable cleanly without throwing", () => {
		const AsyncId = Schema.String.pipe(Schema.brand("AsyncId"));
		class AsyncEvt extends Event("AsyncEvt", { v: Schema.Int }) {}
		class AsyncCmd extends Command("AsyncCmd", { input: { id: AsyncId }, events: [AsyncEvt], rejects: [] }) {}
		const AsyncAgg = Aggregate("AsyncAgg", {
			id: AsyncId,
			state: Schema.Struct({ v: Schema.Int }),
			initial: { v: 0 },
			commands: [AsyncCmd],
			keyOf: (c) => c.id,
			decide: { AsyncCmd: () => Effect.succeed([new AsyncEvt({ v: 1 })]) },
			evolve: { AsyncEvt: (_s, e) => ({ v: e.v }) },
		});
		const AsyncView = View("AsyncView", {
			from: [AsyncAgg],
			key: AsyncAgg,
			state: Schema.Struct({ v: Schema.Int }),
			initial: { v: 0 },
			evolve: { AsyncEvt: (_s, e) => ({ v: e.v }) },
		});
		const mockPlugin = {
			name: "igouss.round6",
			thing: (name: string) => ({ name, contract: { kind: "remote", name, version: 1, fingerprint: "fp" } }),
		};
		const AsyncThing = defineDomainThing(mockPlugin as never, {
			name: "async-item",
			aggregate: AsyncAgg,
			idField: "id",
			views: { main: AsyncView },
			ticks: { edit: { label: { namespace: "t", key: "edit", params: [] } } },
		});

		const base = SmokeDoc.makeEmptyRecord();
		const accepted = predictDomainCommand(SmokeDoc, base, "doc-1", "ToggleSmokeDoc", { enabled: false });
		assert.equal(accepted._tag, "Accepted");
		if (accepted._tag === "Accepted") {
			assert.equal((accepted.views.doc as { readonly enabled: boolean }).enabled, false);
		}

		const rejected = predictDomainCommand(SmokeDoc, base, "doc-1", "ConfigureSmokeDoc", { title: "   ", notes: "" });
		assert.equal(rejected._tag, "Rejected");
		if (rejected._tag === "Rejected") {
			assert.equal((rejected.rejection as { readonly _tag: string })._tag, "TitleEmpty");
		}

		const unpredictable = predictDomainCommand(AsyncThing, AsyncThing.makeEmptyRecord(), "a-1", "AsyncCmd", {});
		assert.equal(unpredictable._tag, "Unpredictable");

		const snap = { title: "Doc", enabled: true, notes: "" };
		assert.deepEqual(predictDomainViewState(SmokeDoc, "doc", snap, "doc-1", "ToggleSmokeDoc", { enabled: false }), {
			title: "Doc",
			enabled: false,
			notes: "",
		});
		assert.deepEqual(
			predictDomainViewState(SmokeDoc, "doc", snap, "doc-1", "ConfigureSmokeDoc", { title: "", notes: "nope" }),
			snap,
		);
	});

	it("optimistically updates SmokeDocScreen immediately while ToggleSmokeDoc RPC is in flight", async () => {
		const pi = makeTestPiLayer();
		const harness = makeDomainTestHarness(SmokeDoc, { workspace: "ws-opt", thingId: "doc-opt" });
		const gate = Deferred.makeUnsafe<void>();
		const dom = new JSDOM("<!doctype html><html><body></body></html>");
		const prevDoc = globalThis.document;
		const prevWin = globalThis.window;
		const prevEvent = globalThis.Event;
		const prevCustomEvent = globalThis.CustomEvent;
		Object.assign(globalThis, {
			document: dom.window.document,
			window: dom.window,
			Event: dom.window.Event,
			CustomEvent: dom.window.CustomEvent,
		});

		const scope = Effect.runSync(Scope.make());
		try {
			const harnessCtx = await Effect.runPromise(Layer.buildWithScope(harness.layer, scope));
			const realChord = Context.get(harnessCtx, PiChord);
			const gatedChord = {
				...realChord,
				call: (
					Type: unknown,
					params: unknown,
					opts: { readonly run: (r: unknown, c: unknown) => Promise<unknown> },
				) =>
					Effect.gen(function* () {
						yield* Deferred.await(gate);
						return yield* realChord.call(Type as never, params as never, opts as never);
					}),
			};

			const clientLayer = smokeWeb.layer.pipe(Layer.provide(Layer.succeed(PiChord, gatedChord as never)));
			const env = Layer.mergeAll(pi.layer, clientLayer, Query.layer({ idleTimeToLive: "30 seconds" }));
			const container = dom.window.document.createElement("div");
			dom.window.document.body.appendChild(container);

			await Effect.runPromise(
				Effect.gen(function* () {
					yield* BrowserHost.mountEffect(SmokeDocScreen, { workspace: "ws-opt", thing: "doc-opt" }, container, {
						head: false,
					});
					yield* Effect.sleep("30 millis");

					assert.ok(container.textContent?.includes("Disable"), `Expected Disable, got: ${container.textContent}`);
					const button = container.querySelector("button");
					assert.ok(button !== null);

					// Click Disable — ToggleSmokeDoc RPC is blocked on `gate`!
					button.click();
					yield* Effect.sleep("25 millis");

					// Because `smokeWeb` uses `optimistic: "predict"`, pure SmokeDocAggregate.decide +
					// SmokeDocOverview.evolve flipped the view to "Enable" BEFORE `gate` resolved!
					assert.ok(
						container.textContent?.includes("Enable"),
						`Expected optimistic "Enable" button while RPC in flight, got: ${container.textContent}`,
					);
					assert.equal(harness.getRecord("doc-opt").views.doc.enabled, true);

					Deferred.doneUnsafe(gate, Exit.void);
					yield* Effect.sleep("30 millis");
					assert.equal(harness.getRecord("doc-opt").views.doc.enabled, false);
					assert.ok(container.textContent?.includes("Enable"));
				}).pipe(Effect.provide(env), Effect.scoped),
			);
		} finally {
			Deferred.doneUnsafe(gate, Exit.void);
			await Effect.runPromise(Scope.close(scope, Exit.void));
			Object.assign(globalThis, {
				document: prevDoc,
				window: prevWin,
				Event: prevEvent,
				CustomEvent: prevCustomEvent,
			});
			dom.window.close();
			pi.dispose();
		}
	});
});
