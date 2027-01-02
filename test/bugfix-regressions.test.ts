// Regression tests for 5 real bugs found during full codebase audit:
//  1. `serveDomainThing` cross-caller push-event fanout (`src/domain/server.ts`)
//  2. `watchHold` clearing `Query.reconnecting` after transient drop with unchanged state (`src/chord/bridge.ts`)
//  3. `effectRuntime` eager Layer materialization during Chord `self.open(...)` (`src/server/index.ts`)
//  4. `subscribeEvent` preserving live subscription across unrelated tick transitions (`src/chord/bridge.ts`)
//  5. `EffectUiInspector.ingestWireBatch` binding entries strictly to the request's `session` (`plugins/effect-ui-devtools/server.ts`)

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	allow,
	BACKGROUND_CONTEXT,
	createHost,
	defineFacet,
	editor,
	int,
	memoryLinkPair,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	Server,
	type SessionId,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import devtoolsServer from "../plugins/effect-ui-devtools/server.ts";
import { callHold, PiHost, subscribeEvent, watchHold } from "../src/chord/index.ts";
import {
	Aggregate,
	Command as DomainCmd,
	defineDomainThing,
	Event,
	Rejection,
	View,
} from "../src/domain/index.ts";
import { serveDomainThing } from "../src/domain/server.ts";
import { effectRuntime } from "../src/server/index.ts";

const regPlugin = plugin("igouss.regression-test");
const ClientKind = regPlugin.hostKind("client");
const msg = (key: string) => ({ namespace: "igouss.regression-test", key, params: [] });

describe("Codebase audit regression tests", () => {
	// 1. Cross-caller DomainThing push events
	it("1. fans out `serveDomainThing` push events across distinct callers (Alice -> Bob)", async (t) => {
		const BoardId = Schema.String.pipe(Schema.brand("RegBoardId"));
		class EmptyText extends Rejection("EmptyText", {}) {}
		class CardAdded extends Event("CardAdded", { text: Schema.String }) {}
		class AddCard extends DomainCmd("AddCard", {
			input: { boardId: BoardId, text: Schema.String },
			events: [CardAdded],
			rejects: [EmptyText],
			reply: { count: Schema.Int },
		}) {}

		class BoardAgg extends Aggregate("RegBoard", {
			id: BoardId,
			state: Schema.Struct({ cards: Schema.Array(Schema.String) }),
			initial: { cards: [] },
			commands: [AddCard],
			keyOf: (c) => c.boardId,
			decide: {
				AddCard: (_state, cmd) => {
					if (cmd.text.trim().length === 0) return new EmptyText();
					return [new CardAdded({ text: cmd.text.trim() })];
				},
			},
			evolve: {
				CardAdded: (state, ev) => ({ cards: [...state.cards, ev.text] }),
			},
			reply: {
				AddCard: (state) => ({ count: state.cards.length }),
			},
		}) {}

		class BoardView extends View("RegBoardView", {
			from: [BoardAgg],
			key: BoardAgg,
			state: Schema.Struct({ cards: Schema.Array(Schema.String) }),
			initial: { cards: [] },
			evolve: {
				CardAdded: (v, ev) => ({ cards: [...v.cards, ev.text] }),
			},
		}) {}

		const BoardThing = defineDomainThing(regPlugin, {
			name: "reg-board",
			aggregate: BoardAgg,
			idField: "boardId",
			views: { board: BoardView },
			input: Schema.Struct({}),
			ticks: {
				read: { label: msg("read"), atLeast: viewer },
				edit: { label: msg("edit"), atLeast: editor },
			},
			events: {
				CardAdded: Schema.Struct({ _tag: Schema.Literal("CardAdded"), text: Schema.String }),
			},
		});

		const boardServer = defineFacet((host, self) => {
			serveDomainThing(host, self, BoardThing);
		});

		const n = await kindServer(
			{ name: "igouss.regression-test", root: ".", server: boardServer },
			BoardThing,
			BACKGROUND_CONTEXT,
		);
		const aliceHost = createHost<PiRoamPrincipal>({
			address: ClientKind(),
			principal: { kind: "person", person: "p-alice" as never, name: "Alice" },
			onError: () => {},
		});
		const bobHost = createHost<PiRoamPrincipal>({
			address: ClientKind(),
			principal: { kind: "person", person: "p-bob" as never, name: "Bob" },
			onError: () => {},
		});
		t.after(async () => {
			try {
				await aliceHost.close(BACKGROUND_CONTEXT);
			} finally {
				try {
					await bobHost.close(BACKGROUND_CONTEXT);
				} finally {
					await n.close();
				}
			}
		});

		const ws = await n.workspace("01a2ca69-c182-70d2-a0ac-86c2d27d8c01" as SessionId);
		const boardId = await n.thingIn(ws, "Board 1", {});
		await n.role(ws, boardId, { kind: "person", person: "p-alice" as never }, "editor");
		await n.role(ws, boardId, { kind: "person", person: "p-bob" as never }, "viewer");

		await aliceHost.load([], BACKGROUND_CONTEXT);
		await bobHost.load([], BACKGROUND_CONTEXT);

		const [sa, ca] = memoryLinkPair();
		n.host.accept(
			sa,
			{ principal: { kind: "person", person: "p-alice" as never, name: "Alice" } },
			BACKGROUND_CONTEXT,
		);
		aliceHost.connect(ca, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		const [sb, cb] = memoryLinkPair();
		n.host.accept(
			sb,
			{ principal: { kind: "person", person: "p-bob" as never, name: "Bob" } },
			BACKGROUND_CONTEXT,
		);
		bobHost.connect(cb, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		// Bob subscribes to push events while Alice executes AddCard.
		const bobEventsPromise = Effect.runPromise(
			subscribeEvent(BoardThing.contract, { workspace: ws, thing: boardId }, "CardAdded" as never).pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provide(Layer.succeed(PiHost, bobHost)),
			),
		);

		await new Promise((r) => setTimeout(r, 40));

		const aliceOutcome = await Effect.runPromise(
			callHold(
				BoardThing.contract,
				{ workspace: ws, thing: boardId },
				"addCard" as never,
				{ text: "From Alice" },
			).pipe(Effect.provide(Layer.succeed(PiHost, aliceHost))),
		);
		assert.deepEqual(aliceOutcome, { _tag: "Accepted", version: 1, reply: { count: 1 } });

		const bobEvents = await bobEventsPromise;
		assert.equal(bobEvents.length, 1);
		assert.equal((bobEvents[0] as { readonly text?: string }).text, "From Alice");
	});

	// 2. `watchHold` re-emits snapshot after transient drop even when state value is unchanged
	it("2. re-emits `watchHold` snapshot after transient link drop so `Query.reconnecting` clears even if value is unchanged", async (t) => {
		const SteadyContract = regPlugin.remote("steady-state", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { value: str() },
		});

		const server = createHost<PiRoamPrincipal>({
			principal: { kind: "server" },
			address: Server(),
			onError: () => {},
		});
		const client = createHost<PiRoamPrincipal>({
			principal: { kind: "person", person: "p-rc" as never, name: "Reconnect User" },
			address: ClientKind(),
			onError: () => {},
		});
		t.after(async () => {
			try {
				await client.close(BACKGROUND_CONTEXT);
			} finally {
				await server.close(BACKGROUND_CONTEXT);
			}
		});

		const rep = await server.load(
			[
				{
					name: "igouss.regression-test",
					facet: defineFacet((host) => {
						host.serve(SteadyContract, (_params, _caller, self) => {
							const vW = self.writable("steady");
							return { value: self.derive([vW], ([v]) => v) };
						});
					}),
				},
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(rep.failed, []);
		await client.load([], BACKGROUND_CONTEXT);

		const [s1, c1] = memoryLinkPair();
		const clientPrincipal: PiRoamPrincipal = {
			kind: "person",
			person: "p-rc" as never,
			name: "Reconnect User",
		};
		server.accept(s1, { principal: clientPrincipal }, BACKGROUND_CONTEXT);
		client.connect(c1, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		const firstReceived = await Effect.runPromise(Deferred.make<void>());
		const secondReceived = await Effect.runPromise(Deferred.make<void>());
		const seen: Array<string> = [];

		const watchFiber = Effect.runFork(
			watchHold(SteadyContract, { id: "s1" }, { read: ["value"] }).pipe(
				Stream.runForEach((snap) =>
					Effect.gen(function* () {
						seen.push(snap.data.value);
						if (seen.length === 1) yield* Deferred.succeed(firstReceived, undefined);
						if (seen.length === 2) yield* Deferred.succeed(secondReceived, undefined);
					}),
				),
				Effect.provide(Layer.succeed(PiHost, client)),
			),
		);

		await Effect.runPromise(Deferred.await(firstReceived));
		assert.deepEqual(seen, ["steady"]);

		// Simulate transient link drop & reconnect while server value remains identical ("steady").
		await s1.close();
		await new Promise((r) => setTimeout(r, 40));

		const [s2, c2] = memoryLinkPair();
		server.accept(s2, { principal: clientPrincipal }, BACKGROUND_CONTEXT);
		client.connect(c2, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		await Effect.runPromise(Deferred.await(secondReceived));
		await Effect.runPromise(Fiber.interrupt(watchFiber));
		assert.deepEqual(seen, ["steady", "steady"]);
	});

	// 3. `effectRuntime` eagerly materializes its Layer in `self.open(...)`
	it("3. eagerly materializes `effectRuntime` Layer during `self.open` before any RPC runs", async (t) => {
		const PingKind = regPlugin.thing("eager-ping", {
			version: 1,
			input: obj({}),
			state: { ok: str() },
			ticks: {
				read: { label: msg("read"), atLeast: viewer, gives: ["ok"] as const },
			},
		});

		let layerOpened = 0;
		let layerClosed = 0;

		const srv = defineFacet((host) => {
			effectRuntime(
				host,
				"eager-rt",
				Layer.effectDiscard(
					Effect.acquireRelease(
						Effect.sync(() => {
							layerOpened += 1;
						}),
						() =>
							Effect.sync(() => {
								layerClosed += 1;
							}),
					),
				),
			);

			thingServer(host, PingKind, {
				implement: ({ self }) => ({
					ok: () => self.derive([], () => "yes"),
				}),
			});
		});

		const n = await kindServer(
			{ name: "igouss.regression-test", root: ".", server: srv },
			PingKind,
			BACKGROUND_CONTEXT,
		);
		t.after(async () => {
			await n.close();
		});

		// Layer already materialized on server boot with ZERO RPC calls!
		assert.equal(layerOpened, 1);
		assert.equal(layerClosed, 0);

		await n.close();
		assert.equal(layerClosed, 1);
	});

	// 4. `subscribeEvent` does not tear down on unrelated tick transitions
	it("4. keeps `subscribeEvent` attached without dropping events across unrelated tick changes", async (t) => {
		const Policy = regPlugin.remote("tick-policy", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { canEdit: int() },
		});
		const StreamThing = regPlugin.remote("tick-events", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			admission: obj({}),
			ticks: {
				edit: { gives: ["noop"] as const },
			},
			methods: {
				noop: method(int(), int()),
			},
			events: {
				ping: int(),
			},
		});

		let setCanEdit: ((v: number) => void) | undefined;
		let openSeq = 0;

		const server = createHost<PiRoamPrincipal>({
			principal: { kind: "server" },
			address: Server(),
			onError: () => {},
		});
		const client = createHost<PiRoamPrincipal>({
			principal: { kind: "person", person: "p-ev" as never, name: "Event User" },
			address: ClientKind(),
			onError: () => {},
		});
		t.after(async () => {
			try {
				await client.close(BACKGROUND_CONTEXT);
			} finally {
				await server.close(BACKGROUND_CONTEXT);
			}
		});

		const emitters = new Set<(n: number) => void>();
		const rep = await server.load(
			[
				{
					name: "igouss.regression-test",
					facet: defineFacet((host) => {
						host.serve(Policy, (_params, _caller, self) => {
							const w = self.writable(1);
							setCanEdit = (v) => w.set(v);
							return { canEdit: self.derive([w], ([v]) => v) };
						});
						host.serve(
							StreamThing,
							(_params, _caller, _admission, self) => {
								const ping = self.events<number>();
								const fn = (n: number) => ping.emit(n);
								self.open(
									async () => {
										openSeq += 1;
										const seq = openSeq;
										emitters.add(fn);
										// Emit right after rebuild settles on the server —
										// would be dropped if `subscribeEvent` tore down & re-attached on `loading`!
										if (seq > 1) {
											setTimeout(() => {
												if (emitters.has(fn)) fn(seq * 10);
											}, 5);
										}
										return true;
									},
									() => {
										emitters.delete(fn);
									},
								);
								return {
									ping,
									noop: async (x: number) => x,
								};
							},
							{
								admit: (_params, _caller, self) => {
									const p = self.get(Policy, { id: "p" });
									return self.derive([p.canEdit], ([canEdit]) =>
										allow({
											granted: canEdit === 1 ? (["edit"] as const) : ([] as const),
										}),
									);
								},
							},
						);
					}),
				},
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(rep.failed, []);
		await client.load([], BACKGROUND_CONTEXT);
		const [sl, cl] = memoryLinkPair();
		server.accept(
			sl,
			{ principal: { kind: "person", person: "p-ev" as never, name: "Event User" } },
			BACKGROUND_CONTEXT,
		);
		client.connect(cl, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		const collectedPromise = Effect.runPromise(
			subscribeEvent(StreamThing, { id: "e1" }, "ping").pipe(
				Stream.take(3),
				Stream.runCollect,
				Effect.provide(Layer.succeed(PiHost, client)),
			),
		);

		await new Promise((r) => setTimeout(r, 40));
		for (const e of emitters) e(1);
		await new Promise((r) => setTimeout(r, 15));
		// Trigger two admission rebuilds -> server emits 20 and 30 immediately upon open!
		setCanEdit?.(0);
		await new Promise((r) => setTimeout(r, 40));
		setCanEdit?.(1);

		const collected = await collectedPromise;
		assert.deepEqual(collected, [1, 20, 30]);
	});

	// 5. `ingestWireBatch` binds every entry strictly to the request's `session`
	it("5. binds `ingestWireBatch` entries strictly to the request `session` id", async (t) => {
		const n = await kindServer(
			{ name: "igouss.effect-ui-devtools", root: ".", server: devtoolsServer },
			EffectUiInspector,
			BACKGROUND_CONTEXT,
		);
		t.after(async () => {
			await n.close();
		});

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
		const owner = await n.person("Owner", n.pi);

		await n.holding(owner, n.pi, inspectorId, async (ref, ctx) => {
			const res = await ref.ingestWireBatch!(
				{
					session: "trusted-session",
					app: "MyApp",
					batch: [
						{
							_tag: "SessionStarted",
							seq: 1,
							at: 100,
							session: "spoofed-session",
							app: "MyApp",
						},
						{
							_tag: "Mounted",
							seq: 2,
							at: 101,
							session: "spoofed-session",
							path: "/MyApp[0]",
							instance: 0,
							component: "MyApp",
							props: {},
							model: {},
							queries: {},
							commands: [],
							events: [],
							adopted: false,
							boundary: 0,
						},
					],
				},
				ctx,
			);
			assert.equal(res.acceptedCount, 2);

			const sessions = await ref.listSessions!({}, ctx);
			assert.equal(sessions.length, 1);
			assert.equal(sessions[0]?.id, "trusted-session");
			assert.equal(sessions[0]?.entryCount, 2);
		});
	});
});
