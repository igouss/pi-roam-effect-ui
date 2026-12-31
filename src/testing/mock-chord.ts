// In-memory `PiChord` test double using immutable `Ref` state.

import {
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	type Contract,
	invalid,
	type ParamsOf,
	type Reference,
	type TickName,
	type WithTicks,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { validateHydratedHoldSource } from "../chord/follow-probe.ts";
import {
	type CallOptions,
	PiChord,
	type PiChordService,
	type PiChordStats,
	paramsKey,
	type WatchOptions,
} from "../chord.ts";
import {
	type ChordCommandError,
	ChordFailedError,
	type ChordQueryError,
	ChordUnavailableError,
	classifyChordError,
} from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import { getState, makeState, modifyState, type StateRef, updateState } from "../state.ts";

/** Mock method handler registered via `controls.setMethodHandler`. */
// biome-ignore lint/suspicious/noExplicitAny: test double accepts arbitrary contract method args
export type TestMethodHandler = (...args: readonly any[]) => unknown | Promise<unknown>;

/** Snapshot payload accepted by `controls.setSnapshot`. */
export interface TestSnapshotInput {
	readonly data: Readonly<Record<string, unknown>>;
	readonly can?: Readonly<Record<string, boolean>> | undefined;
}

type StreamEvent =
	| {
			readonly _tag: "snapshot";
			readonly data: Readonly<Record<string, unknown>>;
			readonly can: Readonly<Record<string, boolean>>;
	  }
	| { readonly _tag: "reconnecting" }
	| { readonly _tag: "unavailable"; readonly error: ChordUnavailableError }
	| { readonly _tag: "failed"; readonly error: ChordQueryError };

interface EntryData {
	readonly snapshot:
		| { readonly data: Readonly<Record<string, unknown>>; readonly can: Readonly<Record<string, boolean>> }
		| undefined;
	readonly terminalError: ChordQueryError | undefined;
	readonly reconnecting: boolean;
	readonly listeners: ReadonlySet<(event: StreamEvent) => void>;
	readonly activeWatchers: number;
	readonly lingering: boolean;
	readonly lingerAllowed: boolean;
	readonly takenGeneration: number;
	readonly retries: number;
	readonly methods: ReadonlyMap<string, TestMethodHandler>;
	readonly abortedCalls: number;
	readonly callCount: number;
}

interface MockEntry {
	readonly ref: StateRef<EntryData>;
}

interface MockCounters {
	readonly generation: number;
	readonly reloads: number;
	readonly drains: number;
	readonly allEntries: ReadonlySet<MockEntry>;
}

export interface TestPiChordControls {
	readonly setSnapshot: <C extends Contract>(Type: C, params: ParamsOf<C>, snapshot: TestSnapshotInput) => void;
	readonly setGrants: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		can: Readonly<Record<string, boolean>>,
	) => void;
	readonly setReconnecting: <C extends Contract>(Type: C, params: ParamsOf<C>) => void;
	readonly setUnavailable: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		error?: ChordUnavailableError | { readonly code?: string; readonly reason?: string; readonly why?: string },
	) => void;
	readonly setFailed: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		error?:
			| ChordFailedError
			| {
					readonly code?: string;
					readonly reason?: string;
					readonly message?: string;
					readonly retryable?: boolean;
			  },
	) => void;
	readonly setMethodHandler: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		methodName: string,
		handler: TestMethodHandler,
	) => void;
	readonly stats: () => PiChordStats;
	readonly retriesOf: <C extends Contract>(Type: C, params: ParamsOf<C>) => number;
	readonly emitEvent: <C extends Contract>(Type: C, params: ParamsOf<C>, event: string, payload: unknown) => void;
	readonly abortedCallsOf: <C extends Contract>(Type: C, params: ParamsOf<C>) => number;
	readonly callCountOf: <C extends Contract>(Type: C, params: ParamsOf<C>) => number;
	readonly reloadCount: () => number;
	readonly drainCount: () => number;
}

export interface TestPiChord {
	readonly service: PiChordService;
	readonly layer: Layer.Layer<PiChord>;
	readonly controls: TestPiChordControls;
}

function makeDefaultEntryData(generation: number): EntryData {
	return {
		snapshot: undefined,
		terminalError: undefined,
		reconnecting: false,
		listeners: new Set(),
		activeWatchers: 0,
		lingering: false,
		lingerAllowed: true,
		takenGeneration: generation,
		retries: 0,
		methods: new Map(),
		abortedCalls: 0,
		callCount: 0,
	};
}

/** Creates an in-memory `PiChord` test double with deterministic snapshot, grant, error, and abort controls. */
export function makeTestPiChord(): TestPiChord {
	const store = new WeakMap<Contract, Map<string, MockEntry>>();
	const countersRef = makeState<MockCounters>({
		generation: 0,
		reloads: 0,
		drains: 0,
		allEntries: new Set(),
	});

	const getOrCreate = (Type: Contract, params: object): MockEntry => {
		let byKey = store.get(Type);
		if (byKey === undefined) {
			byKey = new Map();
			store.set(Type, byKey);
		}
		const key = paramsKey(params);
		const existing = byKey.get(key);
		if (existing !== undefined) return existing;

		const created: MockEntry = {
			ref: makeState(makeDefaultEntryData(getState(countersRef).generation)),
		};
		byKey.set(key, created);
		updateState(countersRef, (c) => {
			const allEntries = new Set(c.allEntries);
			allEntries.add(created);
			return { ...c, allEntries };
		});
		return created;
	};

	const notify = (entry: MockEntry, event: StreamEvent) => {
		for (const listener of [...getState(entry.ref).listeners]) {
			listener(event);
		}
	};

	const computeStats = (): PiChordStats => {
		let active = 0;
		let lingering = 0;
		for (const entry of getState(countersRef).allEntries) {
			const data = getState(entry.ref);
			if (data.activeWatchers > 0) active += 1;
			else if (data.lingering) lingering += 1;
		}
		return { active, lingering };
	};

	const drainSync = () => {
		const all = modifyState(countersRef, (c): readonly [readonly MockEntry[], MockCounters] => [
			[...c.allEntries],
			{ ...c, drains: c.drains + 1 },
		]);
		for (const entry of all) {
			updateState(entry.ref, (d) => (d.activeWatchers === 0 && d.lingering ? { ...d, lingering: false } : d));
		}
	};

	const markReloadSync = () => {
		updateState(countersRef, (c) => ({
			...c,
			reloads: c.reloads + 1,
			generation: c.generation + 1,
		}));
		drainSync();
	};

	const projectSnapshot = <TData, TTick extends string>(
		data: EntryData,
		read: ReadonlyArray<string>,
	): ChordReadSnapshot<TData, TTick> => {
		const projected: Record<string, unknown> = {};
		const source = data.snapshot?.data ?? {};
		for (const name of read) {
			projected[name] = source[name];
		}
		return {
			data: projected as TData,
			can: { ...(data.snapshot?.can ?? {}) } as Readonly<Record<TTick, boolean>>,
		};
	};

	const eventListeners = new WeakMap<Contract, Map<string, Map<string, Set<(v: unknown) => void>>>>();
	const getEventSet = (Type: Contract, params: object, event: string) => {
		let byKey = eventListeners.get(Type);
		if (byKey === undefined) {
			byKey = new Map();
			eventListeners.set(Type, byKey);
		}
		const key = paramsKey(params);
		let byEvent = byKey.get(key);
		if (byEvent === undefined) {
			byEvent = new Map();
			byKey.set(key, byEvent);
		}
		let set = byEvent.get(event);
		if (set === undefined) {
			set = new Set();
			byEvent.set(event, set);
		}
		return set;
	};

	const pinHydrated: PiChordService["pinHydrated"] = (Type, params, initial) => {
		const entry = getOrCreate(Type, params as object);
		const apply = (source: {
			readonly data: Readonly<Record<string, unknown>>;
			readonly can: Readonly<Record<string, unknown>>;
		}) => {
			validateHydratedHoldSource(source, "pinHydrated");
			const can: Record<string, boolean> = {};
			for (const [k, v] of Object.entries(source.can)) can[k] = v !== undefined;
			const data = { ...source.data };
			updateState(entry.ref, (d) => ({ ...d, snapshot: { data, can } }));
			notify(entry, { _tag: "snapshot", data, can });
		};
		apply(initial);
		return { update: apply, unpin: () => {} };
	};

	const service: PiChordService = {
		pinHydrated,
		pinHydratedEffect: (Type, params, initial) =>
			Effect.acquireRelease(
				Effect.sync(() => pinHydrated(Type, params, initial)),
				(p) => Effect.sync(() => p.unpin()),
			),

		watch<C extends Contract, TData = Record<string, unknown>, TTick extends string = string>(
			Type: C,
			params: ParamsOf<C>,
			read: ReadonlyArray<string>,
			watchOptions?: WatchOptions,
		): Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> {
			const raw = Stream.callback<
				| { readonly _tag: "snapshot"; readonly snapshot: ChordReadSnapshot<TData, TTick> }
				| { readonly _tag: "reconnecting" }
				| { readonly _tag: "unavailable"; readonly error: ChordUnavailableError },
				ChordQueryError
			>((queue) =>
				Effect.gen(function* () {
					const entry = getOrCreate(Type, params as object);
					const generation = getState(countersRef).generation;

					const listener = (event: StreamEvent) => {
						switch (event._tag) {
							case "snapshot":
								Queue.offerUnsafe(queue, {
									_tag: "snapshot",
									snapshot: projectSnapshot<TData, TTick>(getState(entry.ref), read),
								});
								return;
							case "reconnecting":
								Queue.offerUnsafe(queue, { _tag: "reconnecting" });
								return;
							case "unavailable":
								Queue.offerUnsafe(queue, { _tag: "unavailable", error: event.error });
								return;
							case "failed":
								Queue.failCauseUnsafe(queue, Cause.fail(event.error));
								return;
						}
					};

					const current = modifyState(entry.ref, (d): readonly [EntryData, EntryData] => {
						const listeners = new Set(d.listeners);
						listeners.add(listener);
						const next: EntryData = {
							...d,
							listeners,
							activeWatchers: d.activeWatchers + 1,
							lingering: false,
							takenGeneration: generation,
							lingerAllowed: watchOptions?.linger === false ? false : d.lingerAllowed,
						};
						return [next, next];
					});

					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							const currentGen = getState(countersRef).generation;
							updateState(entry.ref, (d) => {
								const listeners = new Set(d.listeners);
								listeners.delete(listener);
								const activeWatchers = Math.max(0, d.activeWatchers - 1);
								return {
									...d,
									listeners,
									activeWatchers,
									lingering: activeWatchers === 0 && d.lingerAllowed && d.takenGeneration === currentGen,
								};
							});
						}),
					);

					if (current.terminalError !== undefined) {
						if (current.terminalError._tag === "ChordUnavailableError") {
							Queue.offerUnsafe(queue, { _tag: "unavailable", error: current.terminalError });
						} else {
							Queue.failCauseUnsafe(queue, Cause.fail(current.terminalError));
						}
						return;
					}
					if (current.snapshot !== undefined) {
						Queue.offerUnsafe(queue, {
							_tag: "snapshot",
							snapshot: projectSnapshot<TData, TTick>(current, read),
						});
						if (current.reconnecting) {
							Queue.offerUnsafe(queue, { _tag: "reconnecting" });
						}
					}
				}),
			);

			const eventToStream = (
				event:
					| { readonly _tag: "snapshot"; readonly snapshot: ChordReadSnapshot<TData, TTick> }
					| { readonly _tag: "reconnecting" }
					| { readonly _tag: "unavailable"; readonly error: ChordUnavailableError },
			) => {
				switch (event._tag) {
					case "snapshot":
						return Stream.succeed(event.snapshot);
					case "reconnecting":
						return Stream.fromEffect(Query.reconnecting).pipe(Stream.drain);
					case "unavailable":
						return Stream.fromEffect(Query.clearSuccess).pipe(Stream.flatMap(() => Stream.fail(event.error)));
				}
			};

			return raw.pipe(Stream.flatMap(eventToStream));
		},

		call<C extends Contract, A, TTick extends TickName<C> | undefined = undefined>(
			Type: C,
			params: ParamsOf<C>,
			callOptions: Omit<CallOptions<C, TTick, A>, "mapError">,
		): Effect.Effect<A, ChordCommandError> {
			return Effect.suspend(() => {
				const entry = getOrCreate(Type, params as object);
				const data = modifyState(entry.ref, (d): readonly [EntryData, EntryData] => {
					const next = { ...d, callCount: d.callCount + 1 };
					return [next, next];
				});

				if (data.terminalError !== undefined) {
					return Effect.fail(data.terminalError);
				}

				if (callOptions.tick !== undefined && data.snapshot?.can[String(callOptions.tick)] !== true) {
					const why = `Missing required tick "${String(callOptions.tick)}"`;
					return Effect.fail(
						new ChordUnavailableError({
							contract: Type.name,
							code: "forbidden",
							reason: "missing_grant",
							why,
							message: why,
						}),
					);
				}

				const fakeRef = new Proxy(
					{
						state: { value: { kind: "live" } },
						release: () => {},
						retry: () => {
							updateState(entry.ref, (d) => ({ ...d, retries: d.retries + 1 }));
						},
						granted: new Set(
							Object.entries(data.snapshot?.can ?? {})
								.filter(([, allowed]) => allowed)
								.map(([tick]) => tick),
						),
					},
					{
						get: (target, prop) => {
							if (typeof prop === "string" && prop in target) {
								return (target as Record<string, unknown>)[prop];
							}
							if (typeof prop === "string") {
								const handler = getState(entry.ref).methods.get(prop);
								if (handler !== undefined) {
									return handler;
								}
								return () => {
									throw invalid("member", `No mock handler registered for method "${prop}"`);
								};
							}
							return undefined;
						},
					},
				) as unknown as TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>;

				return Effect.tryPromise({
					try: (signal) => {
						const controller = new AbortController();
						const onAbort = () => {
							updateState(entry.ref, (d) => ({ ...d, abortedCalls: d.abortedCalls + 1 }));
							controller.abort(signal.reason);
						};
						if (signal.aborted) {
							onAbort();
						} else {
							signal.addEventListener("abort", onAbort, { once: true });
						}
						const ctx: ChordContext = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
						return Promise.resolve(callOptions.run(fakeRef, ctx)).finally(() => {
							signal.removeEventListener("abort", onAbort);
						});
					},
					catch: (err) => classifyChordError(err, { contract: Type.name, forCommand: true }),
				});
			});
		},

		events: <C extends Contract, A = unknown, TTick extends TickName<C> | undefined = undefined>(
			Type: C,
			params: ParamsOf<C>,
			opts: { readonly event: string; readonly tick?: TTick | undefined; readonly linger?: boolean | undefined },
		): Stream.Stream<A, ChordQueryError> =>
			Stream.callback<A, ChordQueryError>((queue) =>
				Effect.gen(function* () {
					const set = getEventSet(Type, params as object, opts.event);
					const listener = (value: unknown) => {
						Queue.offerUnsafe(queue, value as A);
					};
					set.add(listener);
					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							set.delete(listener);
						}),
					);
				}),
			),

		retry<C extends Contract>(Type: C, params: ParamsOf<C>): Effect.Effect<void> {
			return Effect.sync(() => {
				const entry = store.get(Type)?.get(paramsKey(params as object));
				if (entry !== undefined) {
					updateState(entry.ref, (d) => ({ ...d, retries: d.retries + 1 }));
				}
			});
		},

		drain: () => Effect.sync(drainSync),
		markReload: () => Effect.sync(markReloadSync),
		stats: () => Effect.sync(computeStats),
	};

	const controls: TestPiChordControls = {
		setSnapshot: (Type, params, input) => {
			const entry = getOrCreate(Type, params as object);
			const nextSnapshot = modifyState(entry.ref, (d) => {
				const snapshot = {
					data: { ...input.data },
					can: { ...(input.can ?? d.snapshot?.can ?? {}) },
				};
				return [snapshot, { ...d, terminalError: undefined, reconnecting: false, snapshot }];
			});
			notify(entry, { _tag: "snapshot", ...nextSnapshot });
		},
		setGrants: (Type, params, can) => {
			const entry = getOrCreate(Type, params as object);
			const nextSnapshot = modifyState(entry.ref, (d) => {
				const snapshot = {
					data: { ...(d.snapshot?.data ?? {}) },
					can: { ...can },
				};
				return [snapshot, { ...d, snapshot }];
			});
			notify(entry, { _tag: "snapshot", ...nextSnapshot });
		},
		setReconnecting: (Type, params) => {
			const entry = getOrCreate(Type, params as object);
			updateState(entry.ref, (d) => ({ ...d, reconnecting: true }));
			notify(entry, { _tag: "reconnecting" });
		},
		setUnavailable: (Type, params, error) => {
			const entry = getOrCreate(Type, params as object);
			const tagged =
				error instanceof ChordUnavailableError
					? error
					: new ChordUnavailableError({
							contract: Type.name,
							code: error?.code ?? "forbidden",
							reason: error?.reason ?? "denied",
							why: error?.why,
							message:
								error?.why ??
								`Chord target unavailable (${error?.code ?? "forbidden"}/${error?.reason ?? "denied"})`,
						});
			updateState(entry.ref, (d) => ({ ...d, snapshot: undefined, terminalError: tagged }));
			notify(entry, { _tag: "unavailable", error: tagged });
		},
		setFailed: (Type, params, error) => {
			const entry = getOrCreate(Type, params as object);
			const tagged =
				error instanceof ChordFailedError
					? error
					: new ChordFailedError({
							contract: Type.name,
							code: error?.code ?? "unavailable",
							reason: error?.reason ?? "broken",
							message: error?.message ?? "Mock Chord failure",
							retryable: error?.retryable ?? true,
						});
			updateState(entry.ref, (d) => ({ ...d, terminalError: tagged }));
			notify(entry, { _tag: "failed", error: tagged });
		},
		setMethodHandler: (Type, params, methodName, handler) => {
			const entry = getOrCreate(Type, params as object);
			updateState(entry.ref, (d) => {
				const methods = new Map(d.methods);
				methods.set(methodName, handler);
				return { ...d, methods };
			});
		},
		stats: computeStats,
		emitEvent: (Type, params, event, payload) => {
			for (const listener of [...getEventSet(Type, params as object, event)]) {
				listener(payload);
			}
		},
		retriesOf: (Type, params) => {
			const entry = store.get(Type)?.get(paramsKey(params as object));
			return entry !== undefined ? getState(entry.ref).retries : 0;
		},
		abortedCallsOf: (Type, params) => {
			const entry = store.get(Type)?.get(paramsKey(params as object));
			return entry !== undefined ? getState(entry.ref).abortedCalls : 0;
		},
		callCountOf: (Type, params) => {
			const entry = store.get(Type)?.get(paramsKey(params as object));
			return entry !== undefined ? getState(entry.ref).callCount : 0;
		},
		reloadCount: () => getState(countersRef).reloads,
		drainCount: () => getState(countersRef).drains,
	};

	return {
		service,
		layer: Layer.succeed(PiChord, service),
		controls,
	};
}
