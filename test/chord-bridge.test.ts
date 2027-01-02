// Real Chord multi-host verification of the thin `src/chord/` bridge:
// - `runChordEffect` abortSignal -> Fiber.interrupt
// - `watchHold` live state, identity dedup, denial/revocation (`Query.clearSuccess`)
// - `callHold` RPC + shared `RemoteObject`
// - `subscribeEvent` push events
// - `makeChordQuery` + `makeChordCommand` sharing one `Query.Cache`

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
	BACKGROUND_CONTEXT,
	constant,
	createHost,
	defineFacet,
	deny,
	int,
	memoryLinkPair,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	Server,
	str,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Query from "effect/ui/Query";
import * as TestHost from "effect/ui/testing/TestHost";
import * as UiSchema from "effect/ui/UiSchema";
import {
	ChordUnavailableError,
	callHold,
	makeChordCommand,
	makeChordQuery,
	PiHost,
	runChordEffect,
	subscribeEvent,
	watchHold,
} from "../src/chord/index.ts";

const testPlugin = plugin("igouss.chord-bridge-test");
const TestClientKind = testPlugin.hostKind("client");
const CounterContract = testPlugin.remote("counter", {
	version: 1,
	hostAddress: () => Server(),
	params: { id: str() },
	state: { count: int() },
	methods: {
		add: method(int(), int()),
	},
	events: {
		bumped: int(),
	},
});

const makeLinkedPair = async (t: TestContext) => {
	const serverPrincipal: PiRoamPrincipal = { kind: "server" };
	const clientPrincipal: PiRoamPrincipal = {
		kind: "person",
		person: "p-test" as never,
		name: "Tester",
	};
	const server = createHost<PiRoamPrincipal>({
		principal: serverPrincipal,
		address: Server(),
		onError: () => {},
	});
	const client = createHost<PiRoamPrincipal>({
		principal: clientPrincipal,
		address: TestClientKind(),
		onError: () => {},
	});
	t.after(async () => {
		try {
			await client.close(BACKGROUND_CONTEXT);
		} finally {
			await server.close(BACKGROUND_CONTEXT);
		}
	});
	const [serverLink, clientLink] = memoryLinkPair();

	let currentCount = 0;
	let holdCount = 0;

	await server.load(
		[
			{
				name: "igouss.chord-bridge-test",
				facet: defineFacet((host) => {
					host.serve(CounterContract, (_params, _caller, self) => {
						holdCount += 1;
						const countW = self.writable(currentCount);
						const bumped = self.events<number>();
						return {
							count: self.derive([countW], ([v]) => v),
							bumped,
							add: async (delta: number) => {
								currentCount += delta;
								countW.set(currentCount);
								bumped.emit(currentCount);
								return currentCount;
							},
						};
					});
				}),
			},
		],
		BACKGROUND_CONTEXT,
	);
	await client.load([], BACKGROUND_CONTEXT);

	server.accept(serverLink, { principal: clientPrincipal }, BACKGROUND_CONTEXT);
	client.connect(clientLink, { principal: serverPrincipal }, BACKGROUND_CONTEXT);

	return {
		server,
		client,
		getHoldCount: () => holdCount,
	};
};

describe("Thin Chord <-> Effect bridge (`src/chord/`)", () => {
	it("bridges `ctx.abortSignal` directly to Effect fiber interruption in `runChordEffect`", async () => {
		const ac = new AbortController();
		let finalized = false;

		const promise = runChordEffect(
			withAbortSignal(ac.signal, BACKGROUND_CONTEXT),
			Effect.never.pipe(
				Effect.onInterrupt(() =>
					Effect.sync(() => {
						finalized = true;
					}),
				),
			),
		);

		setTimeout(() => ac.abort(new Error("cancelled-by-chord")), 15);
		await assert.rejects(promise, /cancelled-by-chord|Aborted/);
		assert.equal(finalized, true);
	});

	it("streams live state via `watchHold`, mutates via `callHold`, and receives `subscribeEvent`", async (t) => {
		const pair = await makeLinkedPair(t);
		const hostLayer = Layer.succeed(PiHost, pair.client);

		const eventPromise = Effect.runPromise(
			subscribeEvent(CounterContract, { id: "c1" }, "bumped").pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provide(hostLayer),
			),
		);

		const watchPromise = Effect.runPromise(
			watchHold(CounterContract, { id: "c1" }, { read: ["count"] }).pipe(
				Stream.take(2),
				Stream.runCollect,
				Effect.provide(hostLayer),
			),
		);

		await new Promise((r) => setTimeout(r, 40));
		const nextVal = await Effect.runPromise(
			callHold(CounterContract, { id: "c1" }, "add", 5).pipe(Effect.provide(hostLayer)),
		);
		assert.equal(nextVal, 5);

		const snapshots = await watchPromise;
		assert.equal(snapshots[0]?.data.count, 0);
		assert.equal(snapshots[1]?.data.count, 5);

		const events = await eventPromise;
		assert.deepEqual(events, [5]);

		// Chord shared ONE RemoteObject / provider object across watch + event + call!
		assert.equal(pair.getHoldCount(), 1);
	});

	it("wires `makeChordQuery` and `makeChordCommand` cleanly through Effect UI `Query.Cache`", async (t) => {
		const pair = await makeLinkedPair(t);
		const CounterQuery = makeChordQuery("test/counter-state", {
			contract: CounterContract,
			args: { id: Schema.String },
			params: ({ id }) => ({ id }),
			read: ["count"] as const,
			linger: false,
		});

		const AddCmd = makeChordCommand("test/counter-add", {
			contract: CounterContract,
			method: "add",
			args: { id: Schema.String, delta: Schema.Int },
			params: ({ id }) => ({ id }),
			payload: ({ delta }) => delta,
			success: Schema.Int,
		});

		const layer = Layer.mergeAll(CounterQuery.live, AddCmd.live).pipe(
			Layer.provideMerge(
				Query.layer({ idleTimeToLive: "0 millis" }).pipe(
					Layer.provideMerge(Reactivity.layer),
				),
			),
			Layer.provide(Layer.succeed(PiHost, pair.client)),
			Layer.provide(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler())),
		);

		const initial = await Effect.runPromise(
			CounterQuery.get({ id: "q1" }).pipe(Effect.provide(layer)),
		);
		assert.equal(initial.data.count, 0);

		const Msg = UiSchema.TaggedEnum({
			Add: { delta: Schema.Int },
			Added: { total: Schema.Int },
			Failed: { message: Schema.String },
		});
		const Probe = Component.define({
			name: "CounterBridgeProbe",
			props: Schema.Struct({ id: Schema.String }),
			model: Schema.Struct({ total: Schema.NullOr(Schema.Int) }),
			message: Msg,
		}).make({
			init: () => ({ total: null }),
			update: ($, m) =>
				Msg.match(m, {
					Add: ({ delta }) =>
						$.run(
							AddCmd.make({ id: $.props.id, delta }).pipe(
								Command.match({
									onSuccess: (total) => Msg.Added({ total }),
									onFailure: (err) => Msg.Failed({ message: err.message }),
								}),
							),
						),
					Added: ({ total }) => $.evolve({ total }),
					Failed: () => $,
				}),
			view: (h, model) => h.el("span", String(model.total ?? "")),
		});

		const added = await Effect.runPromise(
			Effect.gen(function* () {
				const root = yield* TestHost.mount(Probe, { id: "q1" });
				root.send(Msg.Add({ delta: 7 }));
				yield* TestHost.settle;
				yield* Effect.promise(() => new Promise((r) => setTimeout(r, 40)));
				yield* TestHost.settle;
				return root.model()?.total;
			}).pipe(
				Effect.scoped,
				Effect.provide(
					Layer.mergeAll(TestHost.layer(), AddCmd.live.pipe(Layer.provide(Layer.succeed(PiHost, pair.client)))),
				),
			),
		);
		assert.equal(added, 7);

		const after = await Effect.runPromise(
			CounterQuery.get({ id: "q1" }).pipe(Effect.provide(layer)),
		);
		assert.equal(after.data.count, 7);
	});

	it("fails with `ChordUnavailableError` when a remote object is denied", async (t) => {
		const serverPrincipal: PiRoamPrincipal = { kind: "server" };
		const clientPrincipal: PiRoamPrincipal = {
			kind: "person",
			person: "p-denied" as never,
			name: "Denied",
		};
		const server = createHost<PiRoamPrincipal>({
			principal: serverPrincipal,
			address: Server(),
			onError: () => {},
		});
		const client = createHost<PiRoamPrincipal>({
			principal: clientPrincipal,
			address: TestClientKind(),
			onError: () => {},
		});
		t.after(async () => {
			try {
				await client.close(BACKGROUND_CONTEXT);
			} finally {
				await server.close(BACKGROUND_CONTEXT);
			}
		});
		const [serverLink, clientLink] = memoryLinkPair();
		const SecretContract = testPlugin.remote("secret", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			admission: obj({}),
			state: { val: str() },
			events: { ping: str() },
		});
		const rep = await server.load(
			[
				{
					name: "igouss.chord-bridge-test",
					facet: defineFacet((host) => {
						host.serve(
							SecretContract,
							() => ({ val: undefined as never, ping: undefined as never }),
							{ admit: () => constant(deny("no access")) },
						);
					}),
				},
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(rep.failed, []);
		await client.load([], BACKGROUND_CONTEXT);
		server.accept(serverLink, { principal: clientPrincipal }, BACKGROUND_CONTEXT);
		client.connect(clientLink, { principal: serverPrincipal }, BACKGROUND_CONTEXT);

		const exit = await Effect.runPromiseExit(
			watchHold(SecretContract, { id: "s1" }, { read: ["val"] }).pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provide(Layer.succeed(PiHost, client)),
			),
		);
		assert.equal(exit._tag, "Failure");
		const err = exit.cause.reasons[0];
		assert.ok(err !== undefined && err._tag === "Fail");
		assert.ok(err.error instanceof ChordUnavailableError);

		// `subscribeEvent` also fails cleanly with `ChordUnavailableError` when denied.
		const evExit = await Effect.runPromiseExit(
			subscribeEvent(SecretContract, { id: "s1" }, "ping").pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provide(Layer.succeed(PiHost, client)),
			),
		);
		assert.equal(evExit._tag, "Failure");
		const evErr = evExit.cause.reasons[0];
		assert.ok(evErr !== undefined && evErr._tag === "Fail");
		assert.ok(evErr.error instanceof ChordUnavailableError);
	});
});
