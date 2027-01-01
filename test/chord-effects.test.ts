// End-to-end verification that plugins built on `igouss-effect-ui` (`src/chord/` + Effect 4.2)
// can compose every major "Chord Effect" pattern directly on real Chord multi-host links
// with zero custom mocks and zero new runtime abstractions:
//
//  1. Dynamic object-graph follower (`watchHold` + `Stream.switchMap` + `Scope` hold cleanup)
//  2. Ordered cursor pagination + live tailing (`Stream.paginate` + `subscribeEvent` + `Stream.buffer`)
//  3. Incremental delta / rolling aggregation stream (`watchHold` + `Stream.mapAccum`)
//  4. Scoped presence & soft-lock lease (`Effect.acquireRelease` + `Schedule.spaced` heartbeat)
//  5. Multi-thing compensating saga (`Effect.acquireRelease` across 2 Chord RemoteObjects)
//  6. Offline-resilient command outbox (`PiConnectionAtom` + `Queue` + `Schedule.exponential`)
//  7. Multi-RemoteObject race & N-of-M quorum (`Effect.race` + `Stream.filter` + `Deferred`)
//  8. Throttled ephemeral co-presence channel (`subscribeEvent` + `PubSub` + `Stream.debounce`)
//  9. Debounced reactive trigger with single-flight guard (`watchHold` + `Stream.debounce` + `Semaphore`)
// 10. End-to-end Effect span tracing (`Effect.withSpan` + `Tracer.NativeSpan`)
// 11. Record & deterministic time-travel replay (`Schema` event tape + `TestClock`)
// 12. Live reactive capability / admission degradation (`ticks` + dynamic `admit` -> `ChordUnavailableError`)

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
	allow,
	arr,
	BACKGROUND_CONTEXT,
	createHost,
	defineFacet,
	deny,
	int,
	memoryLinkPair,
	method,
	obj,
	PluginError,
	type PiRoamPrincipal,
	plugin,
	Server,
	str,
} from "@earendil-works/pi-roam/v1";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import {
	ChordFailedError,
	ChordUnavailableError,
	callHold,
	PiHost,
	subscribeEvent,
	watchHold,
} from "../src/chord/index.ts";
import { PiConnectionAtom } from "../src/web/host-tier.ts";

const effectsPlugin = plugin("igouss.chord-effects-test");
const TestClientKind = effectsPlugin.hostKind("client");

const makePair = async (
	t: TestContext,
	registerServer: (
		host: Parameters<Parameters<typeof defineFacet>[0]>[0],
		facetSelf: Parameters<Parameters<typeof defineFacet>[0]>[1],
	) => void,
) => {
	const serverPrincipal: PiRoamPrincipal = { kind: "server" };
	const clientPrincipal: PiRoamPrincipal = {
		kind: "person",
		person: "p-effects" as never,
		name: "Effects Tester",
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
	const report = await server.load(
		[
			{
				name: "igouss.chord-effects-test",
				facet: defineFacet((host, facetSelf) => {
					registerServer(host, facetSelf);
				}),
			},
		],
		BACKGROUND_CONTEXT,
	);
	assert.deepEqual(report.failed, []);
	await client.load([], BACKGROUND_CONTEXT);
	server.accept(serverLink, { principal: clientPrincipal }, BACKGROUND_CONTEXT);
	client.connect(clientLink, { principal: serverPrincipal }, BACKGROUND_CONTEXT);

	return {
		server,
		client,
		hostLayer: Layer.succeed(PiHost, client),
	};
};

describe("Chord Effects — real Chord multi-host verification", () => {
	// 1. Dynamic object-graph follower
	it("1. follows dynamic parent -> child RemoteObjects and releases removed child holds", async (t) => {
		const IndexContract = effectsPlugin.remote("graph-index", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { childIds: arr(str()) },
			methods: {
				setChildren: method(arr(str()), int()),
			},
		});
		const ChildContract = effectsPlugin.remote("graph-child", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { label: str() },
		});

		const activeChildren = new Set<string>();
		const labels = new Map<string, string>([
			["a", "Alpha"],
			["b", "Beta"],
			["c", "Gamma"],
		]);
		let setIds: ((next: string[]) => void) | undefined;

		const pair = await makePair(t, (host) => {
			host.serve(IndexContract, (_params, _caller, self) => {
				const idsW = self.writable<string[]>(["a", "b"]);
				setIds = (next) => idsW.set(next);
				return {
					childIds: self.derive([idsW], ([ids]) => ids),
					setChildren: async (next: string[]) => {
						idsW.set(next);
						return next.length;
					},
				};
			});
			host.serve(ChildContract, (params, _caller, self) => {
				self.open(
					async () => {
						activeChildren.add(params.id);
						return undefined;
					},
					() => {
						activeChildren.delete(params.id);
					},
				);
				const labelW = self.writable(labels.get(params.id) ?? params.id);
				return {
					label: self.derive([labelW], ([v]) => v),
				};
			});
		});

		const observed: Array<Array<string>> = [];
		const gotInitial = await Effect.runPromise(Deferred.make<void>());
		const gotUpdated = await Effect.runPromise(Deferred.make<void>());

		// Parent `watchHold` switches the set of child `watchHold` streams automatically.
		const followerStream = watchHold(IndexContract, { id: "root" }, { read: ["childIds"] }).pipe(
			Stream.switchMap((parentSnap) => {
				const ids = parentSnap.data.childIds;
				if (ids.length === 0) return Stream.succeed([] as Array<string>);
				const childStreams = ids.map((id) =>
					watchHold(ChildContract, { id }, { read: ["label"] }).pipe(
						Stream.map((s) => `${id}:${s.data.label}`),
					),
				);
				return Stream.mergeAll(childStreams, { concurrency: "unbounded" }).pipe(
					Stream.mapAccum(
						() => new Map<string, string>(),
						(acc, entry) => {
							const [id = "", label = ""] = entry.split(":");
							const next = new Map(acc);
							next.set(id, label);
							const snapshot = ids
								.map((k) => next.get(k))
								.filter((v): v is string => v !== undefined);
							return [next, snapshot.length === ids.length ? [snapshot] : []] as const;
						},
					),
				);
			}),
		);

		const fiber = Effect.runFork(
			followerStream.pipe(
				Stream.runForEach((items) =>
					Effect.gen(function* () {
						observed.push(items);
						if (items.join(",") === "Alpha,Beta") {
							yield* Deferred.succeed(gotInitial, undefined);
						}
						if (items.join(",") === "Beta,Gamma") {
							yield* Deferred.succeed(gotUpdated, undefined);
						}
					}),
				),
				Effect.provide(pair.hostLayer),
			),
		);

		await Effect.runPromise(Deferred.await(gotInitial));
		assert.deepEqual([...activeChildren].sort(), ["a", "b"]);

		// Mutate parent to drop "a" and add "c" -> `switchMap` interrupts child "a"'s hold!
		setIds?.(["b", "c"]);
		await Effect.runPromise(Deferred.await(gotUpdated));

		// Give Chord's wire release a tick to reach the server.
		await new Promise((r) => setTimeout(r, 30));
		assert.equal(activeChildren.has("a"), false);
		assert.equal(activeChildren.has("b"), true);
		assert.equal(activeChildren.has("c"), true);

		// Interrupting the follower releases all remaining child holds cleanly.
		await Effect.runPromise(Fiber.interrupt(fiber));
		await new Promise((r) => setTimeout(r, 30));
		assert.equal(activeChildren.size, 0);
		assert.ok(observed.some((x) => x.join(",") === "Alpha,Beta"));
		assert.ok(observed.some((x) => x.join(",") === "Beta,Gamma"));
	});

	// 2. Ordered cursor pagination + live tailing with backpressure
	it("2. streams historical cursor pages into live `subscribeEvent` tail without duplicates", async (t) => {
		const LogEntry = obj({ seq: int(), text: str() });
		const PageResult = obj({
			entries: arr(LogEntry),
			nextCursor: int(),
			hasMore: int(),
		});
		const LogContract = effectsPlugin.remote("ordered-log", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			methods: {
				fetchPage: method(obj({ after: int(), limit: int() }), PageResult),
				append: method(str(), LogEntry),
			},
			events: {
				appended: LogEntry,
			},
		});

		const log: Array<{ seq: number; text: string }> = [
			{ seq: 1, text: "boot" },
			{ seq: 2, text: "init" },
			{ seq: 3, text: "ready" },
		];
		const listeners = new Set<(entry: { seq: number; text: string }) => void>();

		const pair = await makePair(t, (host) => {
			host.serve(LogContract, (_params, _caller, self) => {
				const appended = self.events<{ seq: number; text: string }>();
				const emit = (entry: { seq: number; text: string }) => appended.emit(entry);
				self.open(
					async () => {
						listeners.add(emit);
						return undefined;
					},
					() => {
						listeners.delete(emit);
					},
				);
				return {
					appended,
					fetchPage: async (args: { after: number; limit: number }) => {
						const slice = log.filter((e) => e.seq > args.after).slice(0, args.limit);
						const last = slice.at(-1);
						const hasMore = last !== undefined && log.some((e) => e.seq > last.seq) ? 1 : 0;
						return {
							entries: slice,
							nextCursor: last?.seq ?? args.after,
							hasMore,
						};
					},
					append: async (text: string) => {
						const entry = { seq: log.length + 1, text };
						log.push(entry);
						for (const fn of listeners) fn(entry);
						return entry;
					},
				};
			});
		});

		// Subscribe to live events first (buffered), then drain historical pages via `Stream.paginate`,
		// and deduplicate by `seq` as the stream transitions from history -> live tail.
		const historyStream = Stream.paginate(0, (cursor) =>
			callHold<
				typeof LogContract,
				"fetchPage",
				{ entries: Array<{ seq: number; text: string }>; nextCursor: number; hasMore: number }
			>(LogContract, { id: "main" }, "fetchPage", { after: cursor, limit: 2 }).pipe(
				Effect.map((page) => [
					page.entries,
					page.hasMore === 1 ? Option.some(page.nextCursor) : Option.none(),
				]),
			),
		);

		const liveTail = subscribeEvent(LogContract, { id: "main" }, "appended").pipe(
			Stream.buffer({ capacity: 16 }),
		);

		const combined = Stream.concat(historyStream, liveTail).pipe(
			Stream.mapAccum(
				() => 0,
				(lastSeq, entry) =>
					entry.seq > lastSeq ? ([entry.seq, [entry]] as const) : ([lastSeq, []] as const),
			),
			Stream.take(5),
		);

		const collectPromise = Effect.runPromise(
			combined.pipe(Stream.runCollect, Effect.provide(pair.hostLayer)),
		);

		await new Promise((r) => setTimeout(r, 40));
		await Effect.runPromise(
			Effect.gen(function* () {
				yield* callHold(LogContract, { id: "main" }, "append", "live-1");
				yield* callHold(LogContract, { id: "main" }, "append", "live-2");
			}).pipe(Effect.provide(pair.hostLayer)),
		);

		const collected = await collectPromise;
		assert.deepEqual(
			collected.map((e) => `${e.seq}:${e.text}`),
			["1:boot", "2:init", "3:ready", "4:live-1", "5:live-2"],
		);
	});

	// 3. Incremental delta / rolling aggregation stream
	it("3. folds live `watchHold` updates into incremental deltas and rolling metrics via `Stream.mapAccum`", async (t) => {
		const MetricContract = effectsPlugin.remote("metric", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { total: int() },
			methods: {
				setTotal: method(int(), int()),
			},
		});

		const pair = await makePair(t, (host) => {
			host.serve(MetricContract, (_params, _caller, self) => {
				const totalW = self.writable(10);
				return {
					total: self.derive([totalW], ([v]) => v),
					setTotal: async (v: number) => {
						totalW.set(v);
						return v;
					},
				};
			});
		});

		const deltaPromise = Effect.runPromise(
			watchHold(MetricContract, { id: "m1" }, { read: ["total"] }).pipe(
				Stream.map((s) => s.data.total),
				Stream.mapAccum(
					() => ({ prev: Option.none<number>(), maxDelta: 0 }),
					(acc, current) => {
						const delta = Option.isSome(acc.prev) ? current - acc.prev.value : 0;
						const maxDelta = Math.max(acc.maxDelta, delta);
						return [
							{ prev: Option.some(current), maxDelta },
							[{ current, delta, maxDelta }],
						] as const;
					},
				),
				Stream.take(4),
				Stream.runCollect,
				Effect.provide(pair.hostLayer),
			),
		);

		await new Promise((r) => setTimeout(r, 30));
		for (const next of [14, 29, 31]) {
			await Effect.runPromise(
				callHold(MetricContract, { id: "m1" }, "setTotal", next).pipe(
					Effect.provide(pair.hostLayer),
				),
			);
			await new Promise((r) => setTimeout(r, 15));
		}

		const deltas = await deltaPromise;
		assert.deepEqual(deltas, [
			{ current: 10, delta: 0, maxDelta: 0 },
			{ current: 14, delta: 4, maxDelta: 4 },
			{ current: 29, delta: 15, maxDelta: 15 },
			{ current: 31, delta: 2, maxDelta: 15 },
		]);
	});

	// 4. Scoped presence & soft-lock lease with heartbeat + interrupt release
	it("4. manages a scoped Chord lease with `Schedule.spaced` heartbeats and guaranteed release on interrupt", async (t) => {
		const LeaseContract = effectsPlugin.remote("lease", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			methods: {
				acquire: method(str(), str()),
				renew: method(str(), int()),
				unlock: method(str(), int()),
			},
		});

		let holder: string | null = null;
		let renewals = 0;
		let releases = 0;

		const pair = await makePair(t, (host) => {
			host.serve(LeaseContract, () => ({
				acquire: async (owner: string) => {
					holder = owner;
					return owner;
				},
				renew: async (owner: string) => {
					if (holder === owner) renewals += 1;
					return renewals;
				},
				unlock: async (owner: string) => {
					if (holder === owner) {
						holder = null;
						releases += 1;
					}
					return releases;
				},
			}));
		});

		const renewedAtLeastTwice = await Effect.runPromise(Deferred.make<void>());

		const withChordLease = (owner: string) =>
			Effect.acquireRelease(
				Effect.gen(function* () {
					yield* callHold(LeaseContract, { id: "doc-1" }, "acquire", owner);
					const heartbeat = yield* Effect.forkScoped(
						callHold<typeof LeaseContract, "renew", number>(
							LeaseContract,
							{ id: "doc-1" },
							"renew",
							owner,
						).pipe(
							Effect.tap((count) =>
								count >= 2 ? Deferred.succeed(renewedAtLeastTwice, undefined) : Effect.void,
							),
							Effect.repeat(Schedule.spaced("15 millis")),
						),
					);
					return { owner, heartbeat };
				}),
				({ owner: leaseOwner, heartbeat }) =>
					Fiber.interrupt(heartbeat).pipe(
						Effect.andThen(
							callHold(LeaseContract, { id: "doc-1" }, "unlock", leaseOwner).pipe(
								Effect.ignore,
							),
						),
					),
			);

		const leaseFiber = Effect.runFork(
			Effect.scoped(
				Effect.gen(function* () {
					yield* withChordLease("agent-42");
					yield* Deferred.await(renewedAtLeastTwice);
					// Hold lease open until interrupted by caller.
					yield* Effect.never;
				}),
			).pipe(Effect.provide(pair.hostLayer)),
		);

		await Effect.runPromise(Deferred.await(renewedAtLeastTwice));
		assert.equal(holder, "agent-42");
		assert.ok(renewals >= 2);

		// Interrupting the fiber stops heartbeats and executes the release finalizer.
		await Effect.runPromise(Fiber.interrupt(leaseFiber));
		const renewalsAfterInterrupt = renewals;
		await new Promise((r) => setTimeout(r, 40));

		assert.equal(holder, null);
		assert.equal(releases, 1);
		assert.equal(renewals, renewalsAfterInterrupt);
	});

	// 5. Multi-thing compensating saga across 2 distinct Chord RemoteObjects
	it("5. compensates step 1 on Chord Object A when step 2 fails on Chord Object B", async (t) => {
		const AccountContract = effectsPlugin.remote("saga-account", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { balance: int() },
			methods: {
				debit: method(int(), int()),
				refund: method(int(), int()),
			},
		});
		const LedgerContract = effectsPlugin.remote("saga-ledger", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			methods: {
				record: method(int(), int()),
			},
		});

		let balance = 100;
		const pair = await makePair(t, (host) => {
			host.serve(AccountContract, (_params, _caller, self) => {
				const balanceW = self.writable(balance);
				return {
					balance: self.derive([balanceW], ([v]) => v),
					debit: async (amount: number) => {
						balance -= amount;
						balanceW.set(balance);
						return balance;
					},
					refund: async (amount: number) => {
						balance += amount;
						balanceW.set(balance);
						return balance;
					},
				};
			});
			host.serve(LedgerContract, () => ({
				record: async (amount: number) => {
					if (amount > 50) {
						throw new PluginError("ledger_limit", "Amount exceeds ledger cap");
					}
					return amount;
				},
			}));
		});

		const transferSaga = (amount: number) =>
			Effect.scoped(
				Effect.gen(function* () {
					// Step 1 with automatic compensation on failure exit
					yield* Effect.acquireRelease(
						callHold(AccountContract, { id: "acct-1" }, "debit", amount),
						(_debited, exit) =>
							exit._tag === "Failure"
								? callHold(AccountContract, { id: "acct-1" }, "refund", amount).pipe(
										Effect.ignore,
									)
								: Effect.void,
					);
					// Step 2 on a second Chord RemoteObject (will fail for amount > 50)
					return yield* callHold(LedgerContract, { id: "ledger-1" }, "record", amount);
				}),
			);

		const exit = await Effect.runPromiseExit(
			transferSaga(75).pipe(Effect.provide(pair.hostLayer)),
		);
		assert.equal(exit._tag, "Failure");
		const reason = exit.cause.reasons[0];
		assert.ok(reason !== undefined && reason._tag === "Fail");
		assert.ok(reason.error instanceof ChordFailedError);
		assert.equal(reason.error.code, "ledger_limit");

		// Step 1 was compensated cleanly!
		assert.equal(balance, 100);
	});

	// 6. Offline-resilient command outbox gated on PiConnectionAtom
	it("6. queues commands while `PiConnectionAtom` is disconnected and drains with retry on reconnect", async (t) => {
		const NoteContract = effectsPlugin.remote("outbox-note", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			methods: {
				append: method(str(), int()),
			},
		});

		const committed: Array<string> = [];
		let transientFailuresRemaining = 1;

		const pair = await makePair(t, (host) => {
			host.serve(NoteContract, () => ({
				append: async (line: string) => {
					if (transientFailuresRemaining > 0) {
						transientFailuresRemaining -= 1;
						throw new PluginError("transient_busy", "try again");
					}
					committed.push(line);
					return committed.length;
				},
			}));
		});

		const registry = AtomRegistry.make();
		registry.set(PiConnectionAtom, "waiting");

		const outbox = await Effect.runPromise(Queue.unbounded<string>());
		const drained = await Effect.runPromise(Deferred.make<void>());
		const onlineGate = await Effect.runPromise(Deferred.make<void>());

		const unsubscribe = registry.subscribe(PiConnectionAtom, (state) => {
			if (state === "connected") {
				Effect.runSync(Deferred.succeed(onlineGate, undefined));
			}
		});
		t.after(unsubscribe);

		const worker = Effect.runFork(
			Effect.gen(function* () {
				for (let i = 0; i < 2; i += 1) {
					const line = yield* Queue.take(outbox);
					if (registry.get(PiConnectionAtom) !== "connected") {
						yield* Deferred.await(onlineGate);
					}
					yield* callHold(NoteContract, { id: "n1" }, "append", line).pipe(
						Effect.retry({
							times: 3,
							schedule: Schedule.exponential("10 millis"),
						}),
					);
				}
				yield* Deferred.succeed(drained, undefined);
			}).pipe(Effect.provide(pair.hostLayer)),
		);

		// Enqueue two commands while offline.
		await Effect.runPromise(Queue.offer(outbox, "offline-1"));
		await Effect.runPromise(Queue.offer(outbox, "offline-2"));
		await new Promise((r) => setTimeout(r, 30));
		assert.deepEqual(committed, []);

		// Reconnect -> worker drains in order and recovers from the transient error.
		registry.set(PiConnectionAtom, "connected");
		await Effect.runPromise(Deferred.await(drained));
		await Effect.runPromise(Fiber.join(worker));
		assert.deepEqual(committed, ["offline-1", "offline-2"]);
	});

	// 7. Multi-RemoteObject race & 2-of-3 quorum
	it("7. supports `Effect.race` and N-of-M quorum across multiple concurrent Chord RemoteObjects", async (t) => {
		const NodeContract = effectsPlugin.remote("quorum-node", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { status: str() },
			methods: {
				setStatus: method(str(), str()),
			},
		});

		const setters = new Map<string, (s: string) => void>();
		const pair = await makePair(t, (host) => {
			host.serve(NodeContract, (params, _caller, self) => {
				const statusW = self.writable("booting");
				setters.set(params.id, (s) => statusW.set(s));
				return {
					status: self.derive([statusW], ([v]) => v),
					setStatus: async (s: string) => {
						statusW.set(s);
						return s;
					},
				};
			});
		});

		const waitReady = (id: string) =>
			watchHold(NodeContract, { id }, { read: ["status"] }).pipe(
				Stream.filter((s) => s.data.status === "ready"),
				Stream.runHead,
				Effect.map(() => id),
			);

		// Race 3 nodes -> fastest ready node wins.
		const raceFiber = Effect.runFork(
			Effect.race(waitReady("node-1"), Effect.race(waitReady("node-2"), waitReady("node-3"))).pipe(
				Effect.provide(pair.hostLayer),
			),
		);

		// 2-of-3 quorum -> resolves as soon as 2 distinct nodes become ready.
		const quorumReady = await Effect.runPromise(Ref.make<Array<string>>([]));
		const quorumDone = await Effect.runPromise(Deferred.make<Array<string>>());
		const quorumFiber = Effect.runFork(
			Effect.forEach(
				["node-1", "node-2", "node-3"],
				(id) =>
					waitReady(id).pipe(
						Effect.tap((readyId) =>
							Effect.gen(function* () {
								const next = yield* Ref.updateAndGet(quorumReady, (xs) => [...xs, readyId]);
								if (next.length >= 2) {
									yield* Deferred.succeed(quorumDone, next);
								}
							}),
						),
					),
				{ concurrency: "unbounded" },
			).pipe(Effect.provide(pair.hostLayer)),
		);

		await new Promise((r) => setTimeout(r, 40));
		setters.get("node-2")?.("ready");
		const winner = await Effect.runPromise(Fiber.join(raceFiber));
		assert.equal(winner, "node-2");

		setters.get("node-3")?.("ready");
		const quorum = await Effect.runPromise(Deferred.await(quorumDone));
		await Effect.runPromise(Fiber.interrupt(quorumFiber));
		assert.deepEqual(quorum.sort(), ["node-2", "node-3"]);
	});

	// 8. Throttled ephemeral co-presence channel (PubSub + debounce)
	it("8. fans out bursty ephemeral `subscribeEvent` cursors through `PubSub` + `Stream.debounce`", async (t) => {
		const CursorEvent = obj({ x: int(), y: int() });
		const CanvasContract = effectsPlugin.remote("ephemeral-canvas", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			events: { cursor: CursorEvent },
		});

		let emitCursor: ((pos: { x: number; y: number }) => void) | undefined;
		const pair = await makePair(t, (host) => {
			host.serve(CanvasContract, (_params, _caller, self) => {
				const cursor = self.events<{ x: number; y: number }>();
				emitCursor = (pos) => cursor.emit(pos);
				return { cursor };
			});
		});

		const bus = await Effect.runPromise(PubSub.unbounded<{ x: number; y: number }>());
		const pump = Effect.runFork(
			subscribeEvent(CanvasContract, { id: "board-1" }, "cursor").pipe(
				Stream.runForEach((pos) => PubSub.publish(bus, pos)),
				Effect.provide(pair.hostLayer),
			),
		);

		const subscriberPromise = Effect.runPromise(
			Stream.fromPubSub(bus).pipe(
				Stream.debounce("25 millis"),
				Stream.take(1),
				Stream.runCollect,
			),
		);

		await new Promise((r) => setTimeout(r, 40));
		// Burst 20 ephemeral cursor updates in <5ms -> debounced to the final coordinate.
		for (let i = 1; i <= 20; i += 1) {
			emitCursor?.({ x: i * 10, y: i * 5 });
		}

		const received = await subscriberPromise;
		await Effect.runPromise(Fiber.interrupt(pump));
		assert.deepEqual(received, [{ x: 200, y: 100 }]);
	});

	// 9. Debounced reactive trigger with Semaphore(1) single-flight guard
	it("9. runs a debounced, single-flight (`Semaphore(1)`) reactive trigger on `watchHold` transitions", async (t) => {
		const PrContract = effectsPlugin.remote("pr-trigger", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { phase: str() },
		});

		let setPhase: ((phase: string) => void) | undefined;
		const pair = await makePair(t, (host) => {
			host.serve(PrContract, (_params, _caller, self) => {
				const phaseW = self.writable("draft");
				setPhase = (p) => phaseW.set(p);
				return {
					phase: self.derive([phaseW], ([v]) => v),
				};
			});
		});

		const sem = await Effect.runPromise(Semaphore.make(1));
		const triggered = await Effect.runPromise(Deferred.make<number>());
		let runs = 0;
		let inFlight = 0;
		let maxOverlap = 0;

		const triggerFiber = Effect.runFork(
			watchHold(PrContract, { id: "pr-99" }, { read: ["phase"] }).pipe(
				Stream.map((s) => s.data.phase),
				Stream.debounce("30 millis"),
				Stream.filter((p) => p === "ready"),
				Stream.runForEach(() =>
					sem.withPermit(
						Effect.gen(function* () {
							inFlight += 1;
							maxOverlap = Math.max(maxOverlap, inFlight);
							runs += 1;
							yield* Effect.sleep("10 millis");
							inFlight -= 1;
							yield* Deferred.succeed(triggered, runs);
						}),
					),
				),
				Effect.provide(pair.hostLayer),
			),
		);

		await new Promise((r) => setTimeout(r, 30));
		// Rapidly flap state within the debounce window -> should fire exactly once.
		setPhase?.("ready");
		setPhase?.("draft");
		setPhase?.("ready");

		const runCount = await Effect.runPromise(Deferred.await(triggered));
		await new Promise((r) => setTimeout(r, 50));
		await Effect.runPromise(Fiber.interrupt(triggerFiber));

		assert.equal(runCount, 1);
		assert.equal(runs, 1);
		assert.equal(maxOverlap, 1);
	});

	// 10. End-to-end Effect span tracing across Chord calls
	it("10. captures parent/child Effect spans with attributes across Chord `callHold`", async (t) => {
		const EchoContract = effectsPlugin.remote("traced-echo", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			methods: {
				echo: method(str(), str()),
			},
		});

		const pair = await makePair(t, (host) => {
			host.serve(EchoContract, () => ({
				echo: async (msg: string) => `echo:${msg}`,
			}));
		});

		const recordedSpans: Array<Tracer.NativeSpan> = [];
		const capturingTracer = Tracer.make({
			span(options) {
				const span = new Tracer.NativeSpan(options);
				recordedSpans.push(span);
				return span;
			},
		});

		const result = await Effect.runPromise(
			Effect.gen(function* () {
				return yield* callHold<typeof EchoContract, "echo", string>(
					EchoContract,
					{ id: "e1" },
					"echo",
					"hello",
				).pipe(Effect.withSpan("chord.call", { attributes: { method: "echo", id: "e1" } }));
			}).pipe(
				Effect.withSpan("chord.workflow", { attributes: { feature: "trace-test" } }),
				Effect.withTracer(capturingTracer),
				Effect.provide(pair.hostLayer),
			),
		);

		assert.equal(result, "echo:hello");
		const workflowSpan = recordedSpans.find((s) => s.name === "chord.workflow");
		const callSpan = recordedSpans.find((s) => s.name === "chord.call");
		assert.ok(workflowSpan !== undefined);
		assert.ok(callSpan !== undefined);
		assert.equal(callSpan.attributes.get("method"), "echo");
		assert.equal(callSpan.status._tag, "Ended");
		assert.ok(Option.isSome(callSpan.parent));
		assert.equal((callSpan.parent.value as Tracer.Span).spanId, workflowSpan.spanId);
	});

	// 11. Record & deterministic time-travel replay (`Schema` event tape + `TestClock`)
	it("11. records a live Chord session into a `Schema` tape and replays it deterministically under `TestClock`", async (t) => {
		const TickContract = effectsPlugin.remote("tape-counter", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			events: { tick: int() },
		});

		let emitTick: ((n: number) => void) | undefined;
		const pair = await makePair(t, (host) => {
			host.serve(TickContract, (_params, _caller, self) => {
				const tick = self.events<number>();
				emitTick = (n) => tick.emit(n);
				return { tick };
			});
		});

		const TapeEntrySchema = Schema.Struct({
			delayMs: Schema.Number,
			value: Schema.Number,
		});
		const TapeSchema = Schema.Array(TapeEntrySchema);

		// Record 3 live events from Chord.
		const recordPromise = Effect.runPromise(
			subscribeEvent(TickContract, { id: "t1" }, "tick").pipe(
				Stream.take(3),
				Stream.runCollect,
				Effect.provide(pair.hostLayer),
			),
		);
		await new Promise((r) => setTimeout(r, 30));
		emitTick?.(10);
		emitTick?.(20);
		emitTick?.(30);
		const liveValues = await recordPromise;

		// Encode to JSON tape & decode back via Effect Schema.
		const rawTape = liveValues.map((value, idx) => ({ delayMs: (idx + 1) * 1_000, value }));
		const decodedTape = Schema.decodeUnknownSync(TapeSchema)(JSON.parse(JSON.stringify(rawTape)));

		// Replay 6 seconds of virtual time in ~1ms of real wall-clock time via `TestClock`!
		const replayed: Array<number> = [];
		await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* Effect.forkChild(
					Effect.forEach(decodedTape, (entry) =>
						Effect.sleep(`${entry.delayMs} millis`).pipe(
							Effect.tap(() => Effect.sync(() => replayed.push(entry.value))),
						),
					),
				);
				yield* TestClock.adjust("1 seconds");
				assert.deepEqual(replayed, [10]);
				yield* TestClock.adjust("2 seconds");
				assert.deepEqual(replayed, [10, 20]);
				yield* TestClock.adjust("3 seconds");
				yield* Fiber.join(fiber);
				assert.deepEqual(replayed, [10, 20, 30]);
			}).pipe(Effect.provide(TestClock.layer())),
		);
	});

	// 12. Live reactive capability / admission degradation
	it("12. reactively degrades capabilities (`can.edit`) and fails closed on revocation", async (t) => {
		const PolicyContract = effectsPlugin.remote("admit-policy", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { mode: str() },
		});
		const DocContract = effectsPlugin.remote("admit-doc", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			admission: obj({}),
			ticks: {
				edit: { gives: ["writeTitle"] as const },
			},
			state: { title: str() },
			methods: {
				writeTitle: method(str(), str()),
			},
		});

		let setMode: ((mode: "editor" | "viewer" | "revoked") => void) | undefined;

		const pair = await makePair(t, (host) => {
			host.serve(PolicyContract, (_params, _caller, self) => {
				const modeW = self.writable<"editor" | "viewer" | "revoked">("editor");
				setMode = (m) => modeW.set(m);
				return {
					mode: self.derive([modeW], ([m]) => m),
				};
			});

			host.serve(
				DocContract,
				(_params, _caller, _admission, self) => {
					const titleW = self.writable("Shared Spec");
					return {
						title: self.derive([titleW], ([v]) => v),
						writeTitle: async (next: string) => {
							titleW.set(next);
							return next;
						},
					};
				},
				{
					admit: (_params, _caller, self) => {
						const policy = self.get(PolicyContract, { id: "global" });
						return self.derive([policy.mode], ([mode]) =>
							mode === "editor"
								? allow({ granted: ["edit"] })
								: mode === "viewer"
									? allow({ granted: [] })
									: deny("access revoked"),
						);
					},
				},
			);
		});

		const seenCanEdit: Array<boolean> = [];
		const gotEditor = await Effect.runPromise(Deferred.make<void>());
		const gotViewer = await Effect.runPromise(Deferred.make<void>());

		const exitPromise = Effect.runPromiseExit(
			watchHold(DocContract, { id: "d1" }, { read: ["title"] }).pipe(
				Stream.runForEach((snap) =>
					Effect.gen(function* () {
						const canEdit = snap.can.edit === true;
						seenCanEdit.push(canEdit);
						if (canEdit === true) {
							yield* Deferred.succeed(gotEditor, undefined);
						} else {
							yield* Deferred.succeed(gotViewer, undefined);
						}
					}),
				),
				Effect.provide(pair.hostLayer),
			),
		);

		// Initially Editor (can.edit === true)
		await Effect.runPromise(Deferred.await(gotEditor));
		// Downgrade live to Viewer (can.edit === false)
		setMode?.("viewer");
		await Effect.runPromise(Deferred.await(gotViewer));
		// Finally revoke access completely -> stream fails with ChordUnavailableError
		setMode?.("revoked");

		const exit = await exitPromise;
		assert.deepEqual(seenCanEdit, [true, false]);
		assert.equal(exit._tag, "Failure");
		const reason = exit.cause.reasons[0];
		assert.ok(reason !== undefined && reason._tag === "Fail");
		assert.ok(reason.error instanceof ChordUnavailableError);
	});
});
