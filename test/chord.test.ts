import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Contract, invalid, type RefState } from "@earendil-works/pi-roam/v1";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { type HoldingHost, makePiChord, PiChord, paramsKey } from "../src/chord.ts";
import { defineChordSubscription } from "../src/subscription.ts";

type FakeWatchListener = (
	call: { readonly kind: "value"; readonly value: unknown } | { readonly kind: "failed"; readonly error: unknown },
) => Promise<void>;

function makeWatchable<T>(initial: T) {
	let current = initial;
	const listeners = new Set<FakeWatchListener>();
	let closeFn: (() => void) | undefined;
	return {
		get value() {
			return current;
		},
		set(next: T) {
			current = next;
			for (const listener of [...listeners]) {
				void listener({ kind: "value", value: next });
			}
		},
		close() {
			closeFn?.();
		},
		async watch() {
			let resolveClosed!: () => void;
			const closed = new Promise<void>((resolve) => {
				resolveClosed = resolve;
			});
			closeFn = resolveClosed;
			let active: FakeWatchListener | undefined;
			return {
				get value() {
					return current;
				},
				start(listener: FakeWatchListener) {
					active = listener;
					listeners.add(listener);
				},
				async stop() {
					if (active) listeners.delete(active);
					resolveClosed();
				},
				closed,
			};
		},
	};
}

function makeFakeHost(options?: { readonly nonFollowable?: ReadonlySet<string> }) {
	let holdCalls = 0;
	let releaseCalls = 0;
	const refs: Array<{
		readonly state: ReturnType<typeof makeWatchable<RefState>>;
		readonly title: ReturnType<typeof makeWatchable<string>>;
		readonly feed: ReturnType<typeof makeWatchable<string>>;
		readonly granted: Set<string>;
		released: boolean;
		release: () => void;
		retry: () => void;
	}> = [];

	return {
		host: {
			hold: (_Type: Contract, _params: unknown, _ctx: unknown, holdOptions?: { readonly follow?: unknown }) => {
				const follow = Array.isArray(holdOptions?.follow) ? (holdOptions.follow as readonly string[]) : undefined;
				if (follow !== undefined && options?.nonFollowable !== undefined) {
					for (const name of follow) {
						if (options.nonFollowable.has(name)) {
							throw invalid("member", `Member "${name}" cannot be followed`);
						}
					}
				}
				holdCalls += 1;
				const state = makeWatchable<RefState>({ kind: "live" });
				const title = makeWatchable("hello");
				const feed = makeWatchable("item-1");
				const entry = {
					state,
					title,
					feed,
					granted: new Set(["read", "edit"]),
					released: false,
					release() {
						if (!entry.released) {
							entry.released = true;
							releaseCalls += 1;
						}
					},
					retry() {},
				};
				refs.push(entry);
				return entry as never;
			},
		} as HoldingHost,
		refs,
		get holdCalls() {
			return holdCalls;
		},
		get releaseCalls() {
			return releaseCalls;
		},
	};
}

const FakeContract = { name: "fake.Doc" } as unknown as Contract;

describe("PiChord explicit Ref state machine", () => {
	it("canonicalizes params keys deterministically", () => {
		assert.equal(paramsKey({ b: 2, a: 1 }), paramsKey({ a: 1, b: 2 }));
		assert.notEqual(paramsKey({ a: 1 }), paramsKey({ a: 2 }));
	});

	it("deduplicates concurrent watchers on the same (Contract, paramsKey) and lingers until drained", async () => {
		const fake = makeFakeHost();
		const chord = makePiChord(fake.host, { lingerMs: 60_000 });

		const scope1 = Effect.runSync(Scope.make());
		const scope2 = Effect.runSync(Scope.make());

		const f1 = Effect.runFork(
			chord
				.watch(FakeContract, { id: "1" } as never, ["title"])
				.pipe(Stream.take(1), Stream.runCollect, Effect.provideService(Scope.Scope, scope1)),
		);
		const f2 = Effect.runFork(
			chord
				.watch(FakeContract, { id: "1" } as never, ["title"])
				.pipe(Stream.take(1), Stream.runCollect, Effect.provideService(Scope.Scope, scope2)),
		);

		const [r1, r2] = await Effect.runPromise(Effect.all([Fiber.join(f1), Fiber.join(f2)]));
		assert.equal(fake.holdCalls, 1);
		assert.equal(r1[0]?.data.title, "hello");
		assert.equal(r2[0]?.data.title, "hello");

		// After both streams finish, entry should linger (not released yet).
		const statsBeforeDrain = await Effect.runPromise(chord.stats());
		assert.equal(statsBeforeDrain.active, 0);
		assert.equal(statsBeforeDrain.lingering, 1);
		assert.equal(fake.releaseCalls, 0);

		await Effect.runPromise(chord.drain());
		const statsAfterDrain = await Effect.runPromise(chord.stats());
		assert.equal(statsAfterDrain.lingering, 0);
		assert.equal(fake.releaseCalls, 1);
	});

	it("probes non-followable members without failing the hold", async () => {
		const fake = makeFakeHost({ nonFollowable: new Set(["title"]) });
		const chord = makePiChord(fake.host, { lingerMs: 0 });
		const result = await Effect.runPromise(
			chord.watch(FakeContract, { id: "probe" } as never, ["title", "feed"]).pipe(Stream.take(1), Stream.runCollect),
		);
		assert.equal(result[0]?.data.title, "hello");
		assert.equal(result[0]?.data.feed, "item-1");
		assert.equal(fake.holdCalls, 1);
	});

	it("isolates state completely between two separate makePiChord instances", async () => {
		const hostA = makeFakeHost();
		const hostB = makeFakeHost();
		const chordA = makePiChord(hostA.host, { lingerMs: 60_000 });
		const chordB = makePiChord(hostB.host, { lingerMs: 60_000 });

		await Effect.runPromise(
			chordA.watch(FakeContract, { id: "shared" } as never, ["title"]).pipe(Stream.take(1), Stream.runCollect),
		);
		const statsA = await Effect.runPromise(chordA.stats());
		const statsB = await Effect.runPromise(chordB.stats());
		assert.equal(statsA.lingering, 1);
		assert.equal(statsB.lingering, 0);
		assert.equal(hostA.holdCalls, 1);
		assert.equal(hostB.holdCalls, 0);

		await Effect.runPromise(chordA.drain());
		assert.equal((await Effect.runPromise(chordA.stats())).lingering, 0);
	});

	it("markReload drains lingering entries without releasing active call keeps", async () => {
		const fake = makeFakeHost();
		const chord = makePiChord(fake.host, { lingerMs: 60_000 });

		let resolveCall!: () => void;
		const callStarted = new Promise<void>((resolve) => {
			setTimeout(resolve, 10);
		});
		const callFiber = Effect.runFork(
			chord.call(FakeContract, { id: "busy" } as never, {
				run: async () => {
					await new Promise<void>((resolve) => {
						resolveCall = resolve;
					});
					return "done";
				},
			}),
		);
		await callStarted;
		await Effect.runPromise(chord.markReload());
		assert.equal(fake.releaseCalls, 0);
		assert.equal((await Effect.runPromise(chord.stats())).active, 1);

		resolveCall();
		assert.equal(await Effect.runPromise(Fiber.join(callFiber)), "done");
		// After reload generation advanced, settling releases on microtask instead of lingering.
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(fake.releaseCalls, 1);
		assert.equal((await Effect.runPromise(chord.stats())).lingering, 0);
	});

	it("pinHydrated emits immediately, updates live, and invokes methods with ZERO extra host.hold calls", async () => {
		const fake = makeFakeHost();
		const chord = makePiChord(fake.host, { lingerMs: 500 });
		let invoked = 0;

		const saveHandler = async () => {
			invoked += 1;
			return { ok: true };
		};

		const pin = chord.pinHydrated(FakeContract, { id: "hydrated-1" } as never, {
			data: { title: "from-page" },
			can: {
				read: { save: saveHandler },
			},
		});

		const collected: Array<{ readonly data: Record<string, unknown>; readonly can: Record<string, boolean> }> = [];
		await Effect.runPromise(
			Effect.gen(function* () {
				const firstEmitted = yield* Deferred.make<void>();
				const fiber = yield* chord
					.watch(FakeContract, { id: "hydrated-1" } as never, ["title"], { ticks: ["read"] })
					.pipe(
						Stream.take(2),
						Stream.tap((snap) =>
							Effect.gen(function* () {
								collected.push(snap);
								if (collected.length === 1) {
									yield* Deferred.succeed(firstEmitted, undefined);
								}
							}),
						),
						Stream.runDrain,
						Effect.forkChild,
					);

				yield* Deferred.await(firstEmitted);
				pin.update({
					data: { title: "updated-from-page" },
					can: { read: { save: saveHandler } },
				});

				yield* Fiber.join(fiber);
			}).pipe(Effect.scoped),
		);
		assert.equal(fake.holdCalls, 0);
		assert.equal(collected[0]?.data.title, "from-page");
		assert.equal(collected[0]?.can.read, true);
		assert.equal(collected[1]?.data.title, "updated-from-page");

		const res = await Effect.runPromise(
			chord.call(FakeContract, { id: "hydrated-1" } as never, {
				tick: "read" as never,
				run: async (ref) => await (ref as unknown as { save: () => Promise<{ ok: boolean }> }).save(),
			}),
		);
		assert.deepEqual(res, { ok: true });
		assert.equal(fake.holdCalls, 0);
		assert.equal(invoked, 1);
		pin.unpin();
	});

	it("falls back to host.hold when hydrated pin is missing a requested read member", async () => {
		const fake = makeFakeHost();
		const chord = makePiChord(fake.host, { lingerMs: 0 });
		const pin = chord.pinHydrated(FakeContract, { id: "partial" } as never, {
			data: { title: "only-title" },
			can: { read: {} },
		});

		const result = await Effect.runPromise(
			chord
				.watch(FakeContract, { id: "partial" } as never, ["title", "feed"])
				.pipe(Stream.take(1), Stream.runCollect),
		);
		assert.equal(fake.holdCalls, 1);
		assert.equal(result[0]?.data.feed, "item-1");
		pin.unpin();
	});

	it("streams push EventMembers via PiChord.events and defineChordSubscription", async () => {
		const fake = makeFakeHost();
		const chord = makePiChord(fake.host, { lingerMs: 0 });
		let emitValue: ((v: { readonly value: unknown }) => void) | undefined;
		const pin = chord.pinHydrated(FakeContract, { id: "ev-1" } as never, {
			data: { title: "doc" },
			can: {
				read: {
					ping: {
						on: async (listener: (call: { readonly value: unknown }) => void) => {
							emitValue = listener;
							return { stop: async () => {} };
						},
					},
				},
			},
		});

		const PingSub = defineChordSubscription({
			name: "fake/ping",
			contract: FakeContract,
			event: "ping",
			tick: "read" as never,
			params: (id: string) => ({ id }) as never,
			schema: Schema.Struct({ n: Schema.Number }),
			onEvent: (val) => ({ _tag: "Ping" as const, n: val.n }),
		});

		const sub = PingSub("ev-1");
		const received: Array<{ readonly _tag: "Ping"; readonly n: number }> = [];
		await Effect.runPromise(
			Effect.gen(function* () {
				const ready = yield* Deferred.make<void>();
				const fiber = yield* sub.stream.pipe(
					Stream.take(2),
					Stream.runForEach((msg) =>
						Effect.sync(() => {
							received.push(msg);
						}),
					),
					Effect.forkChild,
				);
				yield* Effect.yieldNow;
				yield* Deferred.succeed(ready, undefined);
				emitValue?.({ value: { n: 1 } });
				emitValue?.({ value: { n: 2 } });
				yield* Fiber.join(fiber);
			}).pipe(Effect.provide(Layer.succeed(PiChord, chord)), Effect.scoped),
		);
		assert.deepEqual(received, [
			{ _tag: "Ping", n: 1 },
			{ _tag: "Ping", n: 2 },
		]);
		pin.unpin();
	});
});
