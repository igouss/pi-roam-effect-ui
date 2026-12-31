// Round 7 Architectural Elevation verification suite:
// - `*Effect` methods & idiomatic static companion helpers across all services
// - Deduplicated Effect UI `Subscription` bindings (`onPiLanguageChange`, `onPiThemeChange`,
//   `onPiConnectionChange`, `onPiNarrowViewportChange`, `onPiPaneVisibilityChange`,
//   `onPiRouteChange`, `onPageSlotChange`, `onHostRegistryChange`, `defineRegistrySubscription`,
//   `defineChordStateSubscription`, and tuple-`deps` `domainThingWeb(...).subscriptions`)
// - Synchronous `Rejection` fast-path vs async `Effect.fail(new Rejection())`
// - Pre-compiled `WeakMap` codec memoization & hot-path throughput budget

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { plugin, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { PageSlot } from "@earendil-works/pi-roam/v1/web";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { SmokeDocAggregate, SmokeDocOverview, TitleEmpty } from "../examples/smoke-consumer/domain.ts";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import { defineRegistrySubscription, onHostRegistryChange } from "../src/chord/registry.ts";
import { PiChord } from "../src/chord.ts";
import { getCommandCodecs, getThingCodecs } from "../src/domain/codecs.ts";
import {
	Aggregate,
	Command,
	DomainTexts,
	defineDomainThing,
	Event,
	executeDomainCommand,
	predictDomainCommand,
	predictDomainViewState,
	Rejection,
	View,
} from "../src/domain/index.ts";
import { tryExecuteDomainCommandSync } from "../src/domain/predict.ts";
import { CurrentChordJob, DomainEvents, PiServer } from "../src/server/index.ts";
import { OpenLink, ReplaceLink } from "../src/services/links.ts";
import { DebugSinkHub } from "../src/services/logging.ts";
import { defineChordStateSubscription, defineChordSubscription } from "../src/subscription.ts";
import { makeTestPiLayer } from "../src/testing/index.ts";
import {
	onPageSlotChange,
	onPiConnectionChange,
	onPiLanguageChange,
	onPiNarrowViewportChange,
	onPiPaneVisibilityChange,
	onPiRouteChange,
	onPiThemeChange,
	PiConnection,
	PiI18n,
	PiLinks,
	PiPaneVisibility,
	PiRoute,
	PiSlots,
	PiTheme,
	PiViewport,
	PortalRegistry,
	SetThemeMode,
} from "../src/web/index.ts";
import { PiWorkerTool } from "../src/worker/index.ts";

const testPlugin = plugin("igouss.round7-test");

describe("Round 7 — *Effect methods & static Context.Service companion helpers", () => {
	it("exposes working *Effect methods and static helpers across all web, domain, server, and worker services", async () => {
		const pi = makeTestPiLayer({
			initialLanguage: "en",
			initialThemeMode: "light",
			initialConnection: "connected",
			initialNarrow: false,
			initialPaneShown: true,
			initialRoute: "overview",
		});
		const slot = { name: "round7.slot", initial: "initial", stored: false } as unknown as PageSlot<string>;

		try {
			const res = await Effect.runPromise(
				Effect.gen(function* () {
					const lang = yield* PiI18n.language;
					const rendered = yield* PiI18n.render({ namespace: "t", key: "hello", params: [] });
					const themeMode = yield* PiTheme.mode;
					const vars = yield* PiTheme.variables;
					yield* PiTheme.setMode("dark");
					const nextMode = yield* PiTheme.mode;
					const connState = yield* PiConnection.state;
					const connected = yield* PiConnection.isConnected;
					const narrow = yield* PiViewport.isNarrow;
					yield* PiViewport.setNarrow(true);
					const nextNarrow = yield* PiViewport.isNarrow;
					const shown = yield* PiPaneVisibility.isShown;
					yield* PiPaneVisibility.setShown(false);
					const nextShown = yield* PiPaneVisibility.isShown;

					const target = { kind: "workspace" as const, workspace: "ws-1" as WorkspaceId };
					const href = yield* PiLinks.href(target);
					yield* PiLinks.open(target);
					yield* PiLinks.replace(target);
					const openCmd = OpenLink.to(target);
					const replaceCmd = ReplaceLink.to(target);
					const themeCmd = SetThemeMode.to("light");

					const routeVal = yield* PiRoute.value<string>();
					const routeSnap = yield* PiRoute.snapshot<string>();
					yield* PiRoute.go("detail");
					yield* PiRoute.replace("settings");

					const slotReady = yield* PiSlots.ready(slot);
					const beforeSlot = yield* PiSlots.read(slot);
					const changed = yield* PiSlots.set(slot, "updated");
					const afterSlot = yield* PiSlots.read(slot);
					yield* PiSlots.remove(slot);
					const resetSlot = yield* PiSlots.read(slot);

					const fakeNode = {} as HTMLElement;
					yield* PortalRegistry.mountScoped(fakeNode, () => "node", "r7-portal");
					const snapDuring = yield* PortalRegistry.snapshot;

					yield* DebugSinkHub.attachScoped({ id: "r7-sink" });
					const sinksDuring = yield* DebugSinkHub.attachedSinkIds;
					const rootsCount = yield* DebugSinkHub.mountedRootCount;

					yield* PiChord.pinHydratedScoped(
						EffectUiInspector.contract,
						{ workspace: "ws-1" as WorkspaceId, thing: "t-1" as ThingId },
						{ data: { pausedAtSeq: null }, can: {} },
					);
					const chordStats = yield* PiChord.stats;

					return {
						langDefined: lang !== undefined,
						rendered,
						themeMode,
						varsCount: Object.keys(vars).length,
						nextMode,
						connState,
						connected,
						narrow,
						nextNarrow,
						shown,
						nextShown,
						href,
						openCmdName: (openCmd.args as { readonly target: { readonly kind: string } }).target.kind,
						replaceCmdName: (replaceCmd.args as { readonly target: { readonly kind: string } }).target.kind,
						themeCmdMode: (themeCmd.args as { readonly mode: string }).mode,
						routeVal,
						routeSnap,
						slotReady,
						beforeSlot,
						changed,
						afterSlot,
						resetSlot,
						portalSizeDuring: snapDuring.size,
						sinksDuring,
						rootsCount,
						chordStats,
					};
				}).pipe(Effect.provide(pi.layer), Effect.scoped),
			);

			assert.equal(res.langDefined, true);
			assert.equal(res.rendered, "hello");
			assert.equal(res.themeMode, "light");
			assert.ok(res.varsCount > 0);
			assert.equal(res.nextMode, "dark");
			assert.equal(res.connState, "connected");
			assert.equal(res.connected, true);
			assert.equal(res.narrow, false);
			assert.equal(res.nextNarrow, true);
			assert.equal(res.shown, true);
			assert.equal(res.nextShown, false);
			assert.equal(res.href, "#/workspace/ws-1");
			assert.equal(res.openCmdName, "workspace");
			assert.equal(res.replaceCmdName, "workspace");
			assert.equal(res.themeCmdMode, "light");
			assert.equal(res.routeVal, "overview");
			assert.deepEqual(res.routeSnap, { value: "overview", inner: [] });
			assert.equal(res.slotReady, true);
			assert.equal(res.beforeSlot, "initial");
			assert.equal(res.changed, true);
			assert.equal(res.afterSlot, "updated");
			assert.equal(res.resetSlot, "initial");
			assert.equal(res.portalSizeDuring, 1);
			assert.deepEqual(res.sinksDuring, ["r7-sink"]);
			assert.equal(res.rootsCount, 0);
			assert.deepEqual(res.chordStats, { active: 0, lingering: 0 });
			assert.equal(pi.portals.snapshot().size, 0);
			assert.deepEqual(pi.logging.hub.attachedSinkIds(), []);
			assert.equal(pi.links.calls().length, 2);
			assert.equal(pi.route.history().length, 2);

			// Domain, Server, and Worker static companion helpers
			const emitted: Array<readonly [string, unknown]> = [];
			const readText = await Effect.runPromise(
				DomainTexts.read("body").pipe(
					Effect.provideService(DomainTexts, {
						read: (short) => Effect.succeed({ counter: 1, text: `text:${short}` }),
						setText: () => Effect.succeed({ counter: 2, text: "" }),
						replace: () => Effect.succeed({ counter: 3, text: "" }),
						quote: () => Effect.succeed([]),
					}),
				),
			);
			assert.deepEqual(readText, { counter: 1, text: "text:body" });

			await Effect.runPromise(
				DomainEvents.emitUntyped("changed", { ok: true }).pipe(
					Effect.provideService(DomainEvents, {
						emit: (name, payload) => emitted.push([name, payload]),
						emitEffect: (name, payload) => Effect.sync(() => emitted.push([name, payload])),
					}),
				),
			);
			assert.deepEqual(emitted, [["changed", { ok: true }]]);

			const jobState = await Effect.runPromise(
				CurrentChordJob.getState<{ readonly step: number }>().pipe(
					Effect.provideService(CurrentChordJob, {
						jobId: "j-1",
						principal: undefined,
						ctx: {} as never,
						getState: () => Effect.succeed({ step: 42 }),
						updateState: () => Effect.succeed(undefined as never),
					}),
				),
			);
			assert.deepEqual(jobState, { step: 42 });

			const oneId = await Effect.runPromise(
				PiServer.oneThing(EffectUiInspector).pipe(
					Effect.provideService(PiServer, {
						oneThing: () => Effect.succeed("insp-1" as never),
						raiseRequest: () => Effect.succeed({} as never),
					}),
				),
			);
			assert.equal(oneId, "insp-1");

			const workerResult = await Effect.runPromise(
				PiWorkerTool.chord(async () => "from-worker").pipe(
					Effect.provideService(PiWorkerTool, {
						session: undefined,
						api: {} as never,
						chord: (fn) => Effect.tryPromise(() => fn({} as never)) as never,
						raiseRequest: () => Effect.succeed({} as never),
					}),
				),
			);
			assert.equal(workerResult, "from-worker");
		} finally {
			pi.dispose();
		}
	});
});

describe("Round 7 — Deduplicated Effect UI Subscriptions", () => {
	it("streams deduplicated host, island, slot, registry, and Chord subscriptions with emitInitial support", async () => {
		const pi = makeTestPiLayer({
			initialLanguage: "en",
			initialThemeMode: "light",
			initialConnection: "connected",
			initialNarrow: false,
			initialPaneShown: true,
			initialRoute: "a",
		});
		const slot = { name: "round7.sub-slot", initial: "s0", stored: false } as unknown as PageSlot<string>;
		const Reg = testPlugin.registry<string, string>("r7-reg", { version: 1 });
		pi.host.setRegistry(Reg, "r0");

		try {
			await Effect.runPromise(
				Effect.gen(function* () {
					// emitInitial: false skips initial "light" and emits only "dark"
					const themeFiber = yield* onPiThemeChange((t) => t.mode, { emitInitial: false }).stream.pipe(
						Stream.take(1),
						Stream.runCollect,
						Effect.forkChild,
					);
					const langFiber = yield* onPiLanguageChange((l) => l?.locale ?? "none").stream.pipe(
						Stream.take(2),
						Stream.runCollect,
						Effect.forkChild,
					);
					const connFiber = yield* onPiConnectionChange((s) => s).stream.pipe(
						Stream.take(2),
						Stream.runCollect,
						Effect.forkChild,
					);
					const narrowFiber = yield* onPiNarrowViewportChange((n) => n).stream.pipe(
						Stream.take(2),
						Stream.runCollect,
						Effect.forkChild,
					);
					const paneFiber = yield* onPiPaneVisibilityChange((s) => s).stream.pipe(
						Stream.take(2),
						Stream.runCollect,
						Effect.forkChild,
					);
					const routeFiber = yield* onPiRouteChange<string, string>((r) => r.value).stream.pipe(
						Stream.take(2),
						Stream.runCollect,
						Effect.forkChild,
					);
					const slotSub = onPageSlotChange(slot, (v) => v, { part: "p1" });
					assert.equal(slotSub.name, "pi.slot");
					assert.deepEqual(slotSub.deps, ["round7.sub-slot", "p1"]);
					const slotFiber = yield* slotSub.stream.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);

					const regFiber = yield* onHostRegistryChange(Reg, (v) => v).stream.pipe(
						Stream.take(2),
						Stream.runCollect,
						Effect.forkChild,
					);
					const regFactory = defineRegistrySubscription({
						name: "r7/reg",
						registry: Reg,
						schema: Schema.String,
						onValue: (v) => v.toUpperCase(),
						emitInitial: false,
					});
					const regDefFiber = yield* regFactory().stream.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);

					const stateSub = defineChordStateSubscription({
						name: "r7/state",
						contract: EffectUiInspector.contract,
						read: ["pausedAtSeq"],
						params: ([ws, th]: readonly [string, string]) => ({
							workspace: ws as WorkspaceId,
							thing: th as ThingId,
						}),
						onSnapshot: (snap) => snap.data.pausedAtSeq,
					})(["ws-1", "t-1"] as const);
					pi.chord.controls.setSnapshot(
						EffectUiInspector.contract,
						{ workspace: "ws-1" as WorkspaceId, thing: "t-1" as ThingId },
						{ data: { pausedAtSeq: 7 }, can: { read: true } },
					);
					const stateFiber = yield* stateSub.stream.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);

					const eventSub = defineChordSubscription({
						name: "r7/event",
						contract: EffectUiInspector.contract,
						event: "controlRequested",
						params: ([ws, th]: readonly [string, string]) => ({
							workspace: ws as WorkspaceId,
							thing: th as ThingId,
						}),
						onEvent: (req) => req.kind,
					})(["ws-1", "t-1"] as const);
					assert.deepEqual(eventSub.deps, ["ws-1", "t-1"]);
					const eventFiber = yield* eventSub.stream.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);

					yield* Effect.sleep("15 millis");
					// Trigger duplicate + real updates
					pi.theme.setMode("light");
					pi.theme.setMode("dark");
					pi.i18n.setLanguage("fr");
					pi.connection.setState("connected");
					pi.connection.setState("waiting");
					pi.viewport.setNarrow(false);
					pi.viewport.setNarrow(true);
					pi.paneVisibility.setShown(true);
					pi.paneVisibility.setShown(false);
					pi.route.set("a");
					pi.route.set("b");
					yield* PiSlots.set(slot, "s1", "p1");
					pi.host.setRegistry(Reg, "r1");
					pi.chord.controls.emitEvent(
						EffectUiInspector.contract,
						{ workspace: "ws-1" as WorkspaceId, thing: "t-1" as ThingId },
						"controlRequested",
						{ id: "c1", kind: "resume" },
					);

					assert.deepEqual([...(yield* Fiber.join(themeFiber))], ["dark"]);
					assert.deepEqual([...(yield* Fiber.join(langFiber))], ["en", "fr"]);
					assert.deepEqual([...(yield* Fiber.join(connFiber))], ["connected", "waiting"]);
					assert.deepEqual([...(yield* Fiber.join(narrowFiber))], [false, true]);
					assert.deepEqual([...(yield* Fiber.join(paneFiber))], [true, false]);
					assert.deepEqual([...(yield* Fiber.join(routeFiber))], ["a", "b"]);
					assert.deepEqual([...(yield* Fiber.join(slotFiber))], ["s0", "s1"]);
					assert.deepEqual([...(yield* Fiber.join(regFiber))], ["r0", "r1"]);
					assert.deepEqual([...(yield* Fiber.join(regDefFiber))], ["R1"]);
					assert.deepEqual([...(yield* Fiber.join(stateFiber))], [7]);
					assert.deepEqual([...(yield* Fiber.join(eventFiber))], ["resume"]);
				}).pipe(Effect.provide(pi.layer), Effect.scoped),
			);
		} finally {
			pi.dispose();
		}
	});
});

describe("Round 7 — Sync Rejection Fast-Path & Codec Memoization Performance", () => {
	it("handles direct Rejection synchronously while keeping Effect.fail(Rejection) async", async () => {
		const base = SmokeDoc.makeEmptyRecord();
		const syncRes = tryExecuteDomainCommandSync(SmokeDoc, base, "doc-1", "ConfigureSmokeDoc", {
			title: "   ",
			notes: "",
		});
		assert.equal(syncRes._tag, "Sync");
		if (syncRes._tag === "Sync") {
			assert.equal(syncRes.executed.outcome._tag, "Rejected");
			if (syncRes.executed.outcome._tag === "Rejected") {
				assert.equal((syncRes.executed.outcome.rejection as { readonly _tag: string })._tag, "TitleEmpty");
			}
		}

		const predicted = predictDomainCommand(SmokeDoc, base, "doc-1", "ConfigureSmokeDoc", { title: "   ", notes: "" });
		assert.equal(predicted._tag, "Rejected");

		// Effect.fail(new Rejection()) must remain on the Async slow path and map to Rejected in executeDomainCommand.
		const ItemId = Schema.String.pipe(Schema.brand("R7ItemId"));
		class ItemBad extends Rejection("ItemBad", {}) {}
		class ItemEvt extends Event("ItemEvt", { v: Schema.Int }) {}
		class ItemCmd extends Command("ItemCmd", { input: { id: ItemId }, events: [ItemEvt], rejects: [ItemBad] }) {}
		const ItemAgg = Aggregate("R7ItemAgg", {
			id: ItemId,
			state: Schema.Struct({ v: Schema.Int }),
			initial: { v: 0 },
			commands: [ItemCmd],
			keyOf: (c) => c.id,
			decide: { ItemCmd: () => Effect.fail(new ItemBad()) },
			evolve: { ItemEvt: (_s, e) => ({ v: e.v }) },
		});
		const ItemView = View("R7ItemView", {
			from: [ItemAgg],
			key: ItemAgg,
			state: Schema.Struct({ v: Schema.Int }),
			initial: { v: 0 },
			evolve: { ItemEvt: (_s, e) => ({ v: e.v }) },
		});
		const ItemThing = defineDomainThing(testPlugin, {
			name: "r7-item",
			aggregate: ItemAgg,
			idField: "id",
			views: { main: ItemView },
			ticks: { edit: { label: { namespace: "t", key: "edit", params: [] } } },
		});

		const asyncTry = tryExecuteDomainCommandSync(ItemThing, ItemThing.makeEmptyRecord(), "i-1", "ItemCmd", {});
		assert.equal(asyncTry._tag, "Async");
		const asyncExec = await Effect.runPromise(
			executeDomainCommand(
				ItemThing,
				ItemThing.makeEmptyRecord(),
				"i-1",
				"ItemCmd",
				{},
				{
					thing: "i-1" as ThingId,
					workspace: "ws-1" as WorkspaceId,
					caller: { kind: "person", name: "T" },
					granted: ["edit"],
				},
			),
		);
		assert.equal(asyncExec.outcome._tag, "Rejected");
		if (asyncExec.outcome._tag === "Rejected") {
			assert.equal((asyncExec.outcome.rejection as { readonly _tag: string })._tag, "ItemBad");
		}
		void SmokeDocAggregate;
		void SmokeDocOverview;
		void TitleEmpty;
		void Layer.empty;
		void Exit.void;
	});

	it("memoizes compiled codecs via WeakMap and executes 1,000 sync predictions well under 250ms", () => {
		const cmdSpec = SmokeDoc.commands.ToggleSmokeDoc!;
		assert.equal(getCommandCodecs(cmdSpec), getCommandCodecs(cmdSpec));
		assert.equal(getThingCodecs(SmokeDoc), getThingCodecs(SmokeDoc));

		const base = SmokeDoc.makeEmptyRecord();
		const snap = { title: "Doc", enabled: true, notes: "" };
		const started = performance.now();
		for (let i = 0; i < 1_000; i += 1) {
			const res = tryExecuteDomainCommandSync(SmokeDoc, base, "doc-1", "ToggleSmokeDoc", { enabled: i % 2 === 0 });
			assert.equal(res._tag, "Sync");
			predictDomainViewState(SmokeDoc, "doc", snap, "doc-1", "ToggleSmokeDoc", { enabled: i % 2 === 0 });
		}
		const elapsedMs = performance.now() - started;
		assert.ok(elapsedMs < 250, `Expected 1,000 sync predictions in < 250ms, took ${elapsedMs.toFixed(1)}ms`);
	});
});
