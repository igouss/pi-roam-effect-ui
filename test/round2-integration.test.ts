import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type Contract,
	checkValue,
	defineFacet,
	editor,
	type Host,
	invalid,
	obj,
	type Principal,
	plugin,
	str,
} from "@earendil-works/pi-roam/v1";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as Locator from "effect/ui/testing/Locator";
import {
	InspectorQuery,
	InspectorScreen,
	ListSessionEntriesQuery,
	RequestInspectorControlCommand,
} from "../plugins/effect-ui-devtools/inspector-views.ts";
import { createFollowProbe, createHydratedPinTable } from "../src/chord/follow-probe.ts";
import { Aggregate, Command, defineDomainThing, Event, View } from "../src/domain/index.ts";
import { createHostTier } from "../src/platform.ts";
import { fromPiSchema, toPiSchema } from "../src/schema.ts";
import { onPiPaneVisibilityChange, PiNarrowViewportShared } from "../src/services/environment.ts";
import { PiLanguageShared } from "../src/services/i18n.ts";
import { onPiRouteChange } from "../src/services/route.ts";
import { pageSlotShared } from "../src/services/slots.ts";
import { defineChordSubscription } from "../src/subscription.ts";
import { HtmlLocator, HtmlScene, makeDomainTestHarness, makeTestPiLayer } from "../src/testing/index.ts";
import { WorkingMarkMount } from "../src/web/pi-ui.ts";
import { registerPiSettings, registerRequestForm, registerThingPage } from "../src/web/register.ts";
import { domainThingTools } from "../src/worker/index.ts";

describe("Round 2 architectural & integration improvements", () => {
	it("toPiSchema preserves Schema.optional exact semantics (omitted ok, null rejected) and round-trips fromPiSchema", () => {
		const WireStruct = Schema.Struct({
			title: Schema.String,
			count: Schema.optional(Schema.Int),
			note: Schema.optional(Schema.NullOr(Schema.String)),
		});
		const pi = toPiSchema(WireStruct);
		assert.equal(checkValue(pi, { title: "ok" }), undefined);
		assert.equal(checkValue(pi, { title: "ok", count: 3 }), undefined);
		assert.equal(checkValue(pi, { title: "ok", note: null }), undefined);
		assert.notEqual(
			checkValue(pi, { title: "ok", count: null }),
			undefined,
			"Schema.optional(Schema.Int) must reject null on the wire",
		);

		const original = obj({ host: str(), port: str() });
		const wrapped = Schema.Struct({ target: fromPiSchema(original, { identifier: "HostTarget" }) });
		const roundTripped = toPiSchema(wrapped);
		assert.equal(checkValue(roundTripped, { target: { host: "a", port: "443" } }), undefined);
		assert.notEqual(checkValue(roundTripped, { target: { host: "a" } }), undefined);
		assert.notEqual(checkValue(roundTripped, { target: "wrong" }), undefined);
	});

	it("HydratedPinTable supports concurrent sibling pins, partial unpin, and ReadTracker-safe checks", async () => {
		const DocContract = { name: "round2.Doc" } as unknown as Contract;
		const table = createHydratedPinTable();
		const params = { workspace: "ws-1", thing: "t-1" };

		const untouchedReads: string[] = [];
		const proxiedData = new Proxy(
			{ title: "Hello", secretUnused: "x" },
			{
				get(target, prop, receiver) {
					if (prop === "secretUnused") untouchedReads.push(String(prop));
					return Reflect.get(target, prop, receiver);
				},
			},
		);

		const pinA = table.pin(DocContract, params as never, { data: proxiedData, can: { read: { a: 1 } } });
		const pinB = table.pin(DocContract, params as never, { data: { status: "Ready" }, can: { edit: { b: 2 } } });

		const stream = table.watch(DocContract, params as never, ["title", "status"], ["read", "edit"]);
		assert.ok(stream !== undefined, "merged sibling pins should satisfy combined read set");
		assert.deepEqual(untouchedReads, [], "checking hydrated pins must not touch unread ReadTracker Proxy properties");

		const first = await Effect.runPromise(stream!.pipe(Stream.take(1), Stream.runCollect));
		assert.deepEqual(first[0], {
			data: { title: "Hello", status: "Ready" },
			can: { read: true, edit: true },
		});

		pinB.unpin();
		const afterUnpinB = table.watch(DocContract, params as never, ["title"], ["read", "edit"]);
		assert.ok(afterUnpinB !== undefined, "unpinning sibling B must leave pin A active");
		const fallbackForStatus = table.watch(DocContract, params as never, ["status"], ["read", "edit"]);
		assert.equal(fallbackForStatus, undefined);
		pinA.unpin();
	});

	it("holdWithFollowProbe eliminates multiple non-followable members in one loop", () => {
		const ProbeContract = { name: "round2.Probe" } as unknown as Contract;
		const attempts: Array<ReadonlyArray<string> | undefined> = [];
		const fakeHost = {
			hold: (_Type: Contract, _params: unknown, _ctx: unknown, options?: { readonly follow?: unknown }) => {
				const follow = Array.isArray(options?.follow) ? (options.follow as string[]) : undefined;
				attempts.push(follow);
				if (follow?.includes("bad1")) throw invalid("member", 'Member "bad1" is not followed');
				if (follow?.includes("bad2")) throw invalid("member", 'Member "bad2" is not followed');
				return { state: { value: { kind: "live" } }, release: () => {}, retry: () => {} } as never;
			},
		};
		const probe = createFollowProbe(fakeHost);
		const res = probe.holdWithFollowProbe(ProbeContract, {} as never, ["bad1", "bad2", "good"]);
		assert.deepEqual([...res.followed], ["good"]);
		assert.equal(attempts.length, 3);
	});

	it("shares Query.Cache across LiveHostTier and exposes static UiAtom.Shared keys plus isolated Subscriptions", async () => {
		const fakeHost = {
			hold: () => {
				throw new Error("unused");
			},
		} as unknown as Host<Principal>;
		const tier = createHostTier(fakeHost);

		class CounterQuery extends Query.Service<CounterQuery>()("round2/Counter", {
			args: { id: Schema.String },
			success: Schema.Int,
			error: Schema.Never,
			staleTime: "1 minute",
		}) {}

		let fetches = 0;
		const fetcherLayer = CounterQuery.toLayer(() =>
			Effect.sync(() => {
				fetches += 1;
				return 42;
			}),
		);

		await Effect.runPromise(
			Effect.gen(function* () {
				const cache = yield* Query.Cache;
				const first = yield* CounterQuery.get({ id: "shared" });
				const second = yield* CounterQuery.get({ id: "shared" });
				assert.ok(cache !== undefined);
				assert.equal(first, 42);
				assert.equal(second, 42);
				assert.equal(fetches, 1, "shared tier Query.Cache must deduplicate reads across consumers");
			}).pipe(Effect.provide(fetcherLayer), Effect.provide(tier.layer)),
		);
		tier.dispose();

		const testPi = makeTestPiLayer({ initialNarrow: true, initialPaneShown: true, initialRoute: "alpha" });
		const FakeSlot = { name: "round2.slot", initial: "hello" } as const;
		const slotDesc = pageSlotShared(FakeSlot as never);
		testPi.slots.service.set(FakeSlot as never, "world");

		const SharedReader = Html.component({
			name: "SharedReader",
			model: Schema.Struct({}),
			message: Schema.Never,
			reads: {
				lang: PiLanguageShared,
				narrow: PiNarrowViewportShared,
				slotVal: slotDesc.shared,
			},
		}).make({
			init: () => ({}),
			update: ($) => $.model,
			view: (h) => h.div(`${h.reads.lang?.locale ?? "none"}:${String(h.reads.narrow)}:${String(h.reads.slotVal)}`),
		});

		await Effect.runPromise(
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(SharedReader, {});
				scene
					.shared(PiLanguageShared, testPi.i18n.service.language())
					.shared(PiNarrowViewportShared, true)
					.shared(slotDesc.shared, "world")
					.expect(Locator.text("en:true:world"))
					.toExist();
			}).pipe(Effect.scoped),
		);

		const routeEvents: string[] = [];
		const paneEvents: boolean[] = [];
		const routeSub = onPiRouteChange<string, string>(({ value, inner }) => `${value}:${inner.join("/")}`);
		const paneSub = onPiPaneVisibilityChange((shown) => shown);

		await Effect.runPromise(
			Effect.gen(function* () {
				const scope = yield* Scope.make();
				const f1 = yield* routeSub.stream.pipe(
					Stream.take(2),
					Stream.runForEach((v) => Effect.sync(() => routeEvents.push(v))),
					Effect.provideService(Scope.Scope, scope),
					Effect.forkChild,
				);
				const f2 = yield* paneSub.stream.pipe(
					Stream.take(2),
					Stream.runForEach((v) => Effect.sync(() => paneEvents.push(v))),
					Effect.provideService(Scope.Scope, scope),
					Effect.forkChild,
				);
				yield* Effect.yieldNow;
				testPi.route.service.setRoute({ value: "alpha", inner: ["tab"], go: () => {}, replace: () => {} });
				testPi.paneVisibility.setShown(false);
				yield* Fiber.join(f1);
				yield* Fiber.join(f2);
				yield* Scope.close(scope, { _tag: "Success", value: undefined } as never);
			}).pipe(Effect.provide(testPi.layer)),
		);
		assert.deepEqual(routeEvents, ["alpha:", "alpha:tab"]);
		assert.deepEqual(paneEvents, [true, false]);
		void AtomRegistry;
		testPi.dispose();
	});

	it("emits committed domain events to Chord events / defineChordSubscription and preserves worker schemas", async () => {
		const p = plugin("igouss.round2");
		class Pinged extends Event("Pinged", { count: Schema.Int }) {}
		class SendPing extends Command("SendPing", {
			input: { docId: Schema.String, count: Schema.Int },
			events: [Pinged],
			reply: { ok: Schema.Boolean },
		}) {}
		class PingAgg extends Aggregate("PingAgg", {
			id: Schema.String,
			state: Schema.Struct({ count: Schema.Int }),
			initial: { count: 0 },
			commands: [SendPing],
			keyOf: (cmd) => cmd.docId,
			decide: {
				SendPing: (_s, cmd) => [new Pinged({ count: cmd.count })],
			},
			evolve: {
				Pinged: (_s, ev) => ({ count: ev.count }),
			},
			reply: {
				SendPing: () => ({ ok: true }),
			},
		}) {}
		class PingView extends View("PingView", {
			from: [PingAgg],
			key: PingAgg,
			state: Schema.Struct({ count: Schema.Int }),
			initial: { count: 0 },
			evolve: {
				Pinged: (_v, ev) => ({ count: ev.count }),
			},
		}) {}

		const PingThing = defineDomainThing(p, {
			name: "ping",
			aggregate: PingAgg,
			idField: "docId",
			views: { ping: PingView },
			storeVersion: 2,
			migrateStore: (old) => old,
			events: {
				pinged: { schema: Pinged, tick: "read" },
			},
			ticks: {
				read: { label: { namespace: "igouss.round2", key: "r", params: [] } },
				edit: { label: { namespace: "igouss.round2", key: "e", params: [] } },
			},
			readTick: "read",
			writeTick: "edit",
		});

		assert.equal(PingThing.storeVersion, 2);
		assert.equal(typeof PingThing.migrateStore, "function");

		const harness = makeDomainTestHarness(PingThing, { workspace: "ws-r2", thingId: "p-1" });
		const sub = defineChordSubscription({
			name: "round2/pinged",
			contract: PingThing.contract,
			event: "pinged",
			tick: "read" as never,
			params: (id: string) => ({ workspace: "ws-r2", thing: id }) as never,
			onEvent: (ev) => ev as { readonly count: number },
		})("p-1");

		const received: Array<{ readonly count: number }> = [];
		await Effect.runPromise(
			Effect.gen(function* () {
				const ready = yield* Deferred.make<void>();
				const fiber = yield* sub.stream.pipe(
					Stream.take(1),
					Stream.runForEach((ev) => Effect.sync(() => received.push(ev))),
					Effect.forkChild,
				);
				yield* Effect.yieldNow;
				yield* Deferred.succeed(ready, undefined);
				yield* harness.invokeCommand("p-1", "SendPing", { count: 9 });
				yield* Fiber.join(fiber);
			}).pipe(Effect.provide(harness.layer), Effect.scoped),
		);
		assert.deepEqual(received, [new Pinged({ count: 9 })]);

		// Verify worker tool registration uses structured output schemas without throwing.
		const registeredTools: Array<{ readonly name: string; readonly structuredOutputSchema: unknown }> = [];
		const fakeSelf = {
			contribute: (_reg: unknown, entries: ReadonlyArray<{ readonly tools: (s: unknown) => unknown[] }>) => {
				for (const entry of entries) {
					const built = entry.tools({ here: {} }) as Array<{
						readonly name: string;
						readonly structuredOutputSchema: unknown;
					}>;
					registeredTools.push(...built);
				}
			},
		};
		domainThingTools(fakeSelf as never, PingThing);
		const viewTool = registeredTools.find((t) => t.name === "get-ping");
		const cmdTool = registeredTools.find((t) => t.name === "send-ping");
		assert.ok(viewTool !== undefined);
		assert.ok(cmdTool !== undefined);
		assert.deepEqual(
			(viewTool!.structuredOutputSchema as { readonly properties?: Record<string, unknown> }).properties !==
				undefined,
			true,
		);
		assert.deepEqual(
			(cmdTool!.structuredOutputSchema as { readonly required?: string[] }).required?.includes("version"),
			true,
		);
	});

	it("registerThingPage works with omitted views and registerRequestForm / registerPiSettings contribute cleanly", () => {
		const p = plugin("igouss.round2-reg");
		const EmptyKind = p.thing("empty", {
			version: 1,
			input: obj({}),
			state: { ok: str() },
			methods: {},
			ticks: { read: { label: { namespace: "igouss.round2-reg", key: "r", params: [] } } },
		});
		const Req = p.request("approve", {
			version: 1,
			input: obj({ reason: str() }),
			answer: obj({ approved: str() }),
			answeredBy: { atLeast: editor },
		});
		const Dummy = Html.component({
			name: "Dummy",
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.div("ok") });

		const contributions: Array<unknown> = [];
		const facet = defineFacet((_host, self) => {
			registerThingPage(self, EmptyKind, {
				title: { namespace: "igouss.round2-reg", key: "t", params: [] },
				icon: "bolt",
				configuration: true,
			});
			registerPiSettings(self, [{ slot: "this-pi", part: "igouss.round2-reg.row", order: 99, component: Dummy }]);
			registerRequestForm(self, Req, {
				component: Dummy,
				title: { namespace: "igouss.round2-reg", key: "req", params: [] },
			});
		});
		facet.setup({} as never, {
			contribute: (_r: unknown, v: unknown) => {
				contributions.push(v);
			},
		});
		assert.equal(contributions.length, 3);
	});

	it("renders interactive InspectorScreen with session selection, entry filtering, and Show/Resume controls", async () => {
		await Effect.runPromise(
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(InspectorScreen, {
					workspace: "ws-1",
					thing: "insp-1",
				});
				scene
					.expectMount(WorkingMarkMount({ working: true }))
					.loaded("inspector", {
						data: {
							config: { recordingEnabled: true, streamingEnabled: true, dispatchAllowed: false },
							sessions: [
								{
									id: "sess-a",
									app: "smoke-app",
									instanceCount: 1,
									entryCount: 2,
									lastIngestedSeq: 5,
									connected: true,
									pausedAtSeq: 5,
									webMcpRegistered: false,
								},
							],
							pausedAtSeq: 5,
							lastIngestedSeq: 5,
						},
						can: { read: true, stream: true, control: true },
					})
					.expectMount(WorkingMarkMount({ working: true }))
					.loaded("entries", [
						{ seq: 5, at: 1000, _tag: "Update", component: "SmokeDocScreen", messageTag: "TogglePressed" },
					])
					.expect(Locator.text("smoke-app"))
					.toExist()
					.expect(HtmlLocator.role("button", { name: "Resume" }))
					.toExist()
					.expect(HtmlLocator.role("button", { name: "Show" }))
					.toExist()
					.click(HtmlLocator.role("button", { name: "Show" }))
					.resolve(RequestInspectorControlCommand, Component.noop)
					.click(HtmlLocator.role("button", { name: "Messages" }))
					.loaded("entries", [
						{ seq: 5, at: 1000, _tag: "Update", component: "SmokeDocScreen", messageTag: "TogglePressed" },
					]);
			}).pipe(Effect.scoped),
		);
		void InspectorQuery;
		void ListSessionEntriesQuery;
	});
});
