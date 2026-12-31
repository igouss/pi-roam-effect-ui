// Round 4 architectural boundary suite:
// 1. Single `CurrentThingCall` identity + `@alchemy.run/domain/RequestContext` capture/restore round-trip
// 2. Zero `.dispose()` on any consumer-facing service yielded from `LiveHostTier` / `IslandServices` / `makeTestPiLayer`
// 3. Declarative `SetThemeMode`, `SetPageSlot`, `RemovePageSlot` `Command.Service`s & `IslandExtraLayer` over `IslandServices`
// 4. Server & worker ambient services (`PiServer`, `ChordSelf`, `CurrentChordCtx`, `makeChordJob`, `PiWorkerTool`, `defineEffectTool`)

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { capture, restore } from "@alchemy.run/domain/RequestContext";
import {
	BACKGROUND_CONTEXT,
	createHost,
	editor,
	type Facet,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	str,
	type ThingId,
	viewer,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as CommandUi from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as Locator from "effect/ui/testing/Locator";
import { executeDomainCommand } from "../src/domain/execute.ts";
import {
	Aggregate,
	Command,
	CurrentThingCall,
	defineDomainThing,
	Event,
	ThingCallMiddleware,
	View,
} from "../src/domain/index.ts";
import { createHostTier, type IslandExtraLayer } from "../src/platform.ts";
import {
	ChordSelf,
	ChordSelfLayer,
	CurrentChordCtx,
	CurrentChordJob,
	getOneThingEffect,
	makeChordJob,
	PiServerLayer,
	runChordTx,
} from "../src/server/index.ts";
import { PiConnection } from "../src/services/connection.ts";
import { PiPaneVisibility, PiViewport } from "../src/services/environment.ts";
import { PiI18n } from "../src/services/i18n.ts";
import { PiLinks } from "../src/services/links.ts";
import { DebugSinkHub } from "../src/services/logging.ts";
import { PiRoute } from "../src/services/route.ts";
import { PiSlots, RemovePageSlot, SetPageSlot } from "../src/services/slots.ts";
import { PiTheme, SetThemeMode } from "../src/services/theme.ts";
import { HtmlLocator, HtmlScene, makeTestPiLayer } from "../src/testing/index.ts";
import { defineEffectTool, PiWorkerTool, PiWorkerToolLayer, raiseAgentRequestEffect } from "../src/worker/index.ts";

const p = plugin("igouss.round4-test");
const label = (text: string) => ({ namespace: "igouss.round4-test", key: text, params: [] });

describe("Round 4 — Unified CurrentThingCall & RequestContext round-trip", () => {
	it("exposes a single CurrentThingCall tag captured and restored by @alchemy.run/domain/RequestContext", async () => {
		const DocId = Schema.String.pipe(Schema.brand("Round4DocId"));
		class Observed extends Event("Observed", { thing: Schema.String, workspace: Schema.String }) {}
		class Observe extends Command("Observe", {
			input: { docId: DocId },
			middleware: [ThingCallMiddleware],
			events: [Observed],
			reply: { capturedThing: Schema.String },
		}) {}
		class DocAgg extends Aggregate("Round4Doc", {
			id: DocId,
			state: Schema.Struct({ lastThing: Schema.String }),
			initial: { lastThing: "" },
			commands: [Observe],
			keyOf: (c) => c.docId,
			decide: {
				Observe: () =>
					Effect.gen(function* () {
						const info = yield* CurrentThingCall;
						const encoded = yield* capture;
						const restored = yield* restore(encoded);
						const roundTripped = Context.get(restored as Context.Context<CurrentThingCall>, CurrentThingCall);
						assert.equal(roundTripped.thing, info.thing);
						assert.equal(roundTripped.workspace, info.workspace);
						return [new Observed({ thing: roundTripped.thing, workspace: roundTripped.workspace })];
					}),
			},
			evolve: { Observed: (_s, e) => ({ lastThing: e.thing }) },
			reply: { Observe: (s) => ({ capturedThing: s.lastThing }) },
		}) {}
		class DocView extends View("Round4DocView", {
			from: [DocAgg],
			key: DocAgg,
			state: Schema.Struct({ lastThing: Schema.String }),
			initial: { lastThing: "" },
			evolve: { Observed: (_v, e) => ({ lastThing: e.thing }) },
		}) {}

		const DocThing = defineDomainThing(p, {
			name: "round4-doc",
			aggregate: DocAgg,
			idField: "docId",
			views: { overview: DocView },
			ticks: {
				read: { label: label("read"), atLeast: viewer },
				edit: { label: label("edit"), atLeast: editor },
			},
		});

		const executed = await Effect.runPromise(
			executeDomainCommand(
				DocThing,
				DocThing.makeEmptyRecord(),
				"d-99",
				"Observe",
				{},
				{
					thing: "d-99" as ThingId,
					workspace: "ws-42" as WorkspaceId,
					caller: { kind: "person", name: "Alice" },
					granted: ["read", "edit"],
				},
			),
		);
		assert.equal(executed.outcome._tag, "Accepted");
		if (executed.outcome._tag === "Accepted") {
			assert.deepEqual(executed.outcome.reply, { capturedThing: "d-99" });
		}
	});
});

describe("Round 4 — Zero .dispose() on web services, IslandServices & declarative Commands", () => {
	it("omits .dispose() from every consumer-facing service in LiveHostTier and makeTestPiLayer", () => {
		const fakeHost = {
			hold: () => {
				throw new Error("unused");
			},
		};
		const tier = createHostTier(fakeHost as never);
		for (const svc of [tier.i18n, tier.slots, tier.viewport, tier.connection, tier.theme, tier.debugHub]) {
			assert.equal("dispose" in svc, false);
		}

		const testPi = makeTestPiLayer({ initialRoute: "inbox", initialThemeMode: "light" });
		Effect.runSync(
			Effect.gen(function* () {
				for (const tag of [
					PiI18n,
					PiSlots,
					PiViewport,
					PiPaneVisibility,
					PiConnection,
					PiTheme,
					PiRoute,
					PiLinks,
					DebugSinkHub,
				] as const) {
					const service = yield* tag;
					assert.equal("dispose" in (service as object), false);
				}
			}).pipe(Effect.provide(testPi.layer)),
		);

		// IslandExtraLayer accepts layers depending on per-island services (PiRoute + PiLinks).
		class IslandSummary extends Context.Service<IslandSummary, string>()("round4/IslandSummary") {}
		const extra: IslandExtraLayer = Layer.effect(
			IslandSummary,
			Effect.gen(function* () {
				const route = yield* PiRoute;
				const links = yield* PiLinks;
				return `${String(route.value())}:${links.href({ kind: "workspace", workspace: "ws-1" as WorkspaceId })}`;
			}),
		);
		const summary = Effect.runSync(IslandSummary.pipe(Effect.provide(Layer.provideMerge(extra, testPi.layer))));
		assert.equal(summary, "inbox:#/workspace/ws-1");

		tier.dispose();
		testPi.dispose();
	});

	it("executes SetThemeMode, SetPageSlot, and RemovePageSlot commands cleanly", async () => {
		const testPi = makeTestPiLayer({ initialThemeMode: "light" });
		const DemoSlot = { name: "round4.pref", initial: "off" } as const;

		const ControlPanel = Html.component({
			name: "Round4Controls",
			model: Schema.Struct({ status: Schema.String }),
			message: Schema.Union([
				Schema.Struct({ _tag: Schema.Literal("Dark") }),
				Schema.Struct({ _tag: Schema.Literal("SetOn") }),
				Schema.Struct({ _tag: Schema.Literal("Reset") }),
				Schema.Struct({ _tag: Schema.Literal("Done"), label: Schema.String }),
			]),
		}).make({
			init: () => ({ status: "idle" }),
			update: ($, message) => {
				if (message._tag === "Dark") {
					return $.evolve({ status: "dark" }).run(
						SetThemeMode.make({ mode: "dark" }).pipe(
							CommandUi.map(() => ({ _tag: "Done" as const, label: "dark-done" })),
						),
					);
				}
				if (message._tag === "SetOn") {
					return $.evolve({ status: "on" }).run(
						SetPageSlot.make({ slot: DemoSlot as never, value: "on" }).pipe(
							CommandUi.map(() => ({ _tag: "Done" as const, label: "on-done" })),
						),
					);
				}
				if (message._tag === "Reset") {
					return $.evolve({ status: "reset" }).run(
						RemovePageSlot.make({ slot: DemoSlot as never }).pipe(
							CommandUi.map(() => ({ _tag: "Done" as const, label: "reset-done" })),
						),
					);
				}
				return $.evolve({ status: message.label });
			},
			view: (h, model) =>
				h.div(
					h.span(model.status),
					h.button("Dark").on("click", () => ({ _tag: "Dark" as const })),
					h.button("On").on("click", () => ({ _tag: "SetOn" as const })),
					h.button("Reset").on("click", () => ({ _tag: "Reset" as const })),
				),
		});

		await Effect.runPromise(
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(ControlPanel, {});
				scene
					.click(HtmlLocator.role("button", { name: "Dark" }))
					.resolve(SetThemeMode, Component.noop)
					.expect(Locator.text("dark-done"))
					.toExist()
					.click(HtmlLocator.role("button", { name: "On" }))
					.resolve(SetPageSlot, Component.noop)
					.expect(Locator.text("on-done"))
					.toExist()
					.click(HtmlLocator.role("button", { name: "Reset" }))
					.resolve(RemovePageSlot, Component.noop)
					.expect(Locator.text("reset-done"))
					.toExist();
			}).pipe(Effect.scoped),
		);

		// Also run the real Command.Service implementations against testPi.layer.
		await Effect.runPromise(
			Effect.gen(function* () {
				const setTheme = yield* SetThemeMode;
				const setSlot = yield* SetPageSlot;
				const removeSlot = yield* RemovePageSlot;
				yield* (setTheme as unknown as (args: { readonly mode: "light" | "dark" }) => Effect.Effect<void>)({
					mode: "dark",
				});
				yield* (
					setSlot as unknown as (args: { readonly slot: never; readonly value: unknown }) => Effect.Effect<void>
				)({
					slot: DemoSlot as never,
					value: "enabled",
				});
				assert.equal(testPi.theme.service.mode(), "dark");
				assert.equal(testPi.slots.service.read(DemoSlot as never), "enabled");
				yield* (removeSlot as unknown as (args: { readonly slot: never }) => Effect.Effect<void>)({
					slot: DemoSlot as never,
				});
				assert.equal(testPi.slots.service.read(DemoSlot as never), "off");
			}).pipe(Effect.provide(testPi.layer), Effect.scoped),
		);
		testPi.dispose();
	});
});

describe("Round 4 — Ambient server & worker services (PiServer, ChordSelf, PiWorkerTool)", () => {
	it("runs getOneThingEffect via PiServer, runChordTx & makeChordJob via ChordSelf", async () => {
		const FakeKind = { name: "igouss.round4/singleton" } as const;
		const PingJob = p.job("round4-ping", { version: 1, args: obj({ who: str() }), result: str() });
		const Svc = p.local("round4-svc", {
			version: 1,
			params: {},
			members: {
				runAll: method(obj({}), str()),
			},
		});

		const serverLayer = PiServerLayer({
			oneThing: (Kind) => Effect.succeed(`one:${Kind.name}` as never),
			raiseRequest: () => Effect.die("unused"),
		});

		const host = createHost<PiRoamPrincipal>({ onError: () => {} });
		const facet: Facet<PiRoamPrincipal> = {
			setup: (h) => {
				h.serve(Svc, (_params, self) => {
					const jobHandle = Effect.runSync(
						makeChordJob(PingJob, {
							run: ({ who }) =>
								Effect.gen(function* () {
									const job = yield* CurrentChordJob;
									const ctx = yield* CurrentChordCtx;
									return `${who}:${job.jobId}:${ctx.abortSignal !== undefined}`;
								}),
						}).pipe(Effect.provide(ChordSelfLayer(self))),
					);

					return {
						runAll: async (_args, ctx) =>
							await Effect.runPromise(
								Effect.gen(function* () {
									const oneId = yield* getOneThingEffect(FakeKind as never);
									const txResult = yield* runChordTx(() => "tx-ok");
									const started = yield* jobHandle.startEffect({ who: "agent" });
									const out = yield* started.outcome();
									const jobVal = out.kind === "done" ? out.result : "failed";
									return `${String(oneId)}|${txResult}|${jobVal}`;
								}).pipe(
									Effect.provide(serverLayer),
									Effect.provideService(ChordSelf, self),
									Effect.provideService(CurrentChordCtx, ctx),
								),
							),
					};
				});
			},
		};

		await host.load([{ name: "round4", facet }], BACKGROUND_CONTEXT);
		try {
			const ref = await host.get(Svc, {}, BACKGROUND_CONTEXT);
			const result = await ref.runAll({}, BACKGROUND_CONTEXT);
			assert.match(result, /^one:igouss\.round4\/singleton\|tx-ok\|agent:[^:]+:true$/);
			ref.release();
		} finally {
			await host.close(BACKGROUND_CONTEXT);
		}
	});

	it("wires PiWorkerTool inside defineEffectTool and raiseAgentRequestEffect", async () => {
		let raisedWith: string | undefined;
		const reqResult = await Effect.runPromise(
			raiseAgentRequestEffect(
				{ name: "igouss.round4/ask", input: obj({}) } as never,
				{
					input: {},
					why: "test",
				} as never,
			).pipe(
				Effect.provide(
					Layer.succeed(PiWorkerTool, {
						session: undefined,
						api: {} as never,
						chord: (fn) =>
							Effect.tryPromise({ try: () => fn(BACKGROUND_CONTEXT as never), catch: (e) => e as never }),
						raiseRequest: (type) =>
							Effect.sync(() => {
								raisedWith = type.name;
								return { request: "req-1", status: "open" } as never;
							}),
					}),
				),
			),
		);
		assert.equal(raisedWith, "igouss.round4/ask");
		assert.deepEqual(reqResult, { request: "req-1", status: "open" });

		const tool = defineEffectTool({
			name: "round4-echo",
			description: "Echo using PiWorkerTool",
			parameters: obj({ msg: str() }),
			structuredOutputSchema: obj({ echoed: str() }),
			replay: "safe",
			execute: ({ msg }) =>
				Effect.gen(function* () {
					const workerTool = yield* PiWorkerTool;
					assert.ok(workerTool !== undefined);
					return { echoed: msg };
				}),
		});
		assert.equal(tool.name, "round4-echo");

		const toolLayerCheck = PiWorkerToolLayer({} as never);
		assert.ok(toolLayerCheck !== undefined);
	});
});
