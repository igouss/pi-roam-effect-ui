// Thin Chord <-> Effect runtime bridge.
// Delegates wire-hold sharing to Chord's host `RemoteObject` table and caching /
// 30s linger / reconnect / patching to Effect UI's `Query.Cache`.

import {
	BACKGROUND_CONTEXT,
	ChordError,
	type Context,
	type Contract,
	type EventMember,
	type FollowedName,
	type Host,
	isChordError,
	type NativeWatchable,
	type ParamsOf,
	type PiRoamPrincipal,
	type Reference,
	type RefState,
	type TickName,
	ticksOf,
	type Watchable,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as ContextTag from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import {
	type ChordErrorValue,
	ChordFailedError,
	ChordUnavailableError,
	toChordError,
	toChordUnavailable,
} from "./errors.ts";

/** Ambient Chord host service (page, server, or worker). */
export class PiHost extends ContextTag.Service<PiHost, Host<PiRoamPrincipal>>()(
	"igouss.effect-ui/PiHost",
) {}

/** Ambient Chord call `Context` preserved across `runChordEffect`. */
export class CurrentChordCtx extends ContextTag.Service<CurrentChordCtx, Context>()(
	"igouss.effect-ui/CurrentChordCtx",
) {}

type MembersOf<R> = Omit<R, "state" | "release" | "retry" | "granted">;

/** State member names of contract `C`. */
export type StateNameOf<C extends Contract> = string extends C["name"]
	? string
	: {
			[M in keyof MembersOf<Reference<C>>]-?: NonNullable<MembersOf<Reference<C>>[M]> extends Watchable<unknown>
				? M
				: never;
		}[keyof MembersOf<Reference<C>>] &
			string;

/** Value type of state member `M` on contract `C`. */
export type StateValueOf<C extends Contract, M extends StateNameOf<C>> = string extends C["name"]
	? unknown
	: NonNullable<MembersOf<Reference<C>>[M & keyof MembersOf<Reference<C>>]> extends Watchable<infer T>
		? T
		: never;

/** Method names of contract `C`. */
export type MethodNameOf<C extends Contract> = string extends C["name"]
	? string
	: {
			[M in keyof MembersOf<Reference<C>>]-?: NonNullable<MembersOf<Reference<C>>[M]> extends (
				...args: never[]
			) => unknown
				? M
				: never;
		}[keyof MembersOf<Reference<C>>] &
			string;

/** Input payload type of method `M` on contract `C` (`undefined` for nullary `nul()` methods). */
export type MethodArgsOf<C extends Contract, M extends MethodNameOf<C>> = [M] extends [never]
	? never
	: string extends C["name"]
		? unknown
		: NonNullable<MembersOf<Reference<C>>[M & keyof MembersOf<Reference<C>>]> extends (
					ctx: Context,
				) => Promise<unknown>
			? undefined
			: NonNullable<MembersOf<Reference<C>>[M & keyof MembersOf<Reference<C>>]> extends (
						args: infer A,
						ctx: Context,
					) => Promise<unknown>
				? A
				: never;

/** Resolved result type of method `M` on contract `C`. */
export type MethodResultOf<C extends Contract, M extends MethodNameOf<C>> = string extends C["name"]
	? unknown
	: NonNullable<MembersOf<Reference<C>>[M & keyof MembersOf<Reference<C>>]> extends (
				...args: never[]
			) => Promise<infer R>
		? R
		: unknown;

/** Event member names of contract `C`. */
export type EventNameOf<C extends Contract> = string extends C["name"]
	? string
	: {
			[M in keyof MembersOf<Reference<C>>]-?: NonNullable<MembersOf<Reference<C>>[M]> extends EventMember<unknown>
				? M
				: never;
		}[keyof MembersOf<Reference<C>>] &
			string;

/** Payload type of event member `E` on contract `C`. */
export type EventPayloadOf<C extends Contract, E extends EventNameOf<C>> = string extends C["name"]
	? unknown
	: NonNullable<MembersOf<Reference<C>>[E & keyof MembersOf<Reference<C>>]> extends EventMember<infer P>
		? P
		: never;

/** Serializable snapshot emitted by `watchHold`: read state values + granted tick booleans. */
export type ChordSnapshot<C extends Contract, R extends readonly StateNameOf<C>[]> = {
	readonly data: { readonly [M in R[number]]: StateValueOf<C, M> };
	readonly can: { readonly [T in TickName<C>]: boolean };
};

/**
 * Runs an `Effect` inside a Chord callback, bridging `ctx.abortSignal` directly
 * to `Fiber.interruptFork` and providing `CurrentChordCtx`.
 * Requires `runtime` at compile time whenever `R` includes services beyond `CurrentChordCtx`.
 */
export function runChordEffect<A, E>(
	ctx: Context,
	effect: Effect.Effect<A, E, CurrentChordCtx>,
	runtime?: ManagedRuntime.ManagedRuntime<never, never>,
): Promise<A>;
export function runChordEffect<A, E, R>(
	ctx: Context,
	effect: Effect.Effect<A, E, R>,
	runtime: ManagedRuntime.ManagedRuntime<Exclude<R, CurrentChordCtx>, never>,
): Promise<A>;
export function runChordEffect<A, E, R>(
	ctx: Context,
	effect: Effect.Effect<A, E, R>,
	runtime?: ManagedRuntime.ManagedRuntime<never, never>,
): Promise<A> {
	const signal = ctx.abortSignal;
	if (signal?.aborted) {
		return Promise.reject(
			signal.reason instanceof Error
				? signal.reason
				: new ChordError({ code: "aborted", message: "Chord context already aborted" }),
		);
	}
	const scoped = Effect.provideService(effect, CurrentChordCtx, ctx) as Effect.Effect<
		A,
		E,
		Exclude<R, CurrentChordCtx>
	>;
	const typedRuntime = runtime as ManagedRuntime.ManagedRuntime<Exclude<R, CurrentChordCtx>, never> | undefined;
	const fiber =
		typedRuntime !== undefined
			? typedRuntime.runFork(scoped)
			: Effect.runFork(scoped as Effect.Effect<A, E, never>);

	return new Promise<A>((resolve, reject) => {
		const onAbort = () => {
			Effect.runFork(Fiber.interrupt(fiber));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		fiber.addObserver((exit) => {
			signal?.removeEventListener("abort", onAbort);
			if (Exit.isSuccess(exit)) {
				resolve(exit.value);
				return;
			}
			const failure = Cause.findErrorOption(exit.cause);
			if (Option.isSome(failure)) {
				reject(failure.value);
				return;
			}
			if (Cause.hasInterruptsOnly(exit.cause)) {
				reject(
					signal?.reason instanceof Error
						? signal.reason
						: new ChordError({ code: "aborted", message: "Aborted" }),
				);
				return;
			}
			reject(Cause.squash(exit.cause));
		});
	});
}

/** Converts any Chord `Watchable<T>` or `NativeWatchable<T>` into an Effect `Stream`. */
export function watchWatchable<T>(
	source: Watchable<T> | NativeWatchable<T>,
): Stream.Stream<T, ChordErrorValue> {
	return Stream.callback<T, ChordErrorValue>((queue) =>
		Effect.gen(function* () {
			const ac = new AbortController();
			let activeHandle: { stop(): Promise<unknown> } | undefined;

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					ac.abort();
					void activeHandle?.stop();
				}),
			);

			const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
			void source
				.watch(ctx)
				.then((handle) => {
					if (ac.signal.aborted) {
						void handle.stop();
						return;
					}
					activeHandle = handle;
					Queue.offerUnsafe(queue, handle.value);
					void handle.closed.then((end) => {
						if (ac.signal.aborted) return;
						if (end.kind === "failed") {
							Queue.failCauseUnsafe(queue, Cause.fail(toChordError(end.error)));
						} else {
							Queue.endUnsafe(queue);
						}
					});
					handle.start(async (call) => {
						if (ac.signal.aborted) return;
						if (call.kind === "value") {
							Queue.offerUnsafe(queue, call.value);
						} else {
							Queue.failCauseUnsafe(queue, Cause.fail(toChordError(call.error)));
						}
					});
				})
				.catch((err) => {
					if (!ac.signal.aborted) Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
				});
		}),
	);
}

type WatchEvent<S> =
	| { readonly _tag: "Value"; readonly value: S }
	| { readonly _tag: "Reconnecting" }
	| { readonly _tag: "Revoked"; readonly error: ChordUnavailableError };

/**
 * Array-rejecting `Object.keys`: the `{ readonly length?: never }` constraint
 * makes passing an array (such as `ticksOf(contract)`) a compile-time error.
 */
export function recordKeys<T extends Record<string, unknown> & { readonly length?: never }>(
	obj: T,
): Array<keyof T & string> {
	return Object.keys(obj) as Array<keyof T & string>;
}

function buildCanMap<C extends Contract>(
	contract: C,
	granted: ReadonlySet<string> | undefined,
): { readonly [T in TickName<C>]: boolean } {
	const out: Record<string, boolean> = {};
	for (const info of ticksOf(contract)) {
		out[info.name] = granted?.has(info.name) === true;
	}
	return out as { readonly [T in TickName<C>]: boolean };
}

function sameGrantedSet(
	a: ReadonlySet<string> | undefined,
	b: ReadonlySet<string> | undefined,
): boolean {
	if (a === b) return true;
	if (a === undefined || b === undefined || a.size !== b.size) return false;
	for (const k of a) {
		if (!b.has(k)) return false;
	}
	return true;
}

/**
 * Watches a Chord object via `host.hold(...)` as a live Effect `Stream`.
 * Joins Chord's shared `RemoteObject` (zero duplicate wire holds), emits
 * `Query.reconnecting` on transient drops, and runs `Query.clearSuccess` on
 * revocation/denial so stale restricted data disappears immediately.
 */
export function watchHold<C extends Contract, const R extends readonly StateNameOf<C>[]>(
	contract: C,
	params: ParamsOf<C>,
	options: {
		readonly read: R;
		readonly follow?: readonly FollowedName<C>[] | undefined;
	},
): Stream.Stream<ChordSnapshot<C, R>, ChordErrorValue, PiHost> {
	const raw = Stream.callback<WatchEvent<ChordSnapshot<C, R>>, ChordErrorValue, PiHost>((queue) =>
		Effect.gen(function* () {
			const host = yield* PiHost;
			const ac = new AbortController();
			const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
			const follow = options.follow;

			let ref: Reference<C>;
			try {
				ref = host.hold(
					contract,
					params,
					ctx,
					follow !== undefined && follow.length > 0 ? { follow } : undefined,
				);
			} catch (err) {
				Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
				return;
			}

			const memberWatches = new Map<string, { readonly member: object; readonly stop: () => void }>();
			let stateStop: (() => void) | undefined;
			let closed = false;
			let wasLive = false;
			let isReconnecting = false;
			let lastGranted: ReadonlySet<string> | undefined;
			let lastValues: ReadonlyArray<unknown> | undefined;

			const cleanup = () => {
				if (closed) return;
				closed = true;
				ac.abort();
				stateStop?.();
				for (const w of memberWatches.values()) w.stop();
				memberWatches.clear();
				ref.release();
			};

			yield* Effect.addFinalizer(() => Effect.sync(cleanup));

			const members = ref as unknown as Readonly<Record<string, Watchable<unknown> | undefined>>;

			const syncMemberWatches = () => {
				if (closed) return;
				for (const name of options.read) {
					const m = members[name];
					const existing = memberWatches.get(name);
					if (existing?.member === m) continue;
					existing?.stop();
					memberWatches.delete(name);
					if (m === undefined) continue;

					const mac = new AbortController();
					let handle: { stop(): Promise<unknown> } | undefined;
					const stop = () => {
						mac.abort();
						void handle?.stop();
					};
					const entry = { member: m, stop };
					memberWatches.set(name, entry);
					void m
						.watch(withAbortSignal(mac.signal, BACKGROUND_CONTEXT))
						.then((h) => {
							if (mac.signal.aborted || closed) {
								void h.stop();
								return;
							}
							handle = h;
							evaluate();
							void h.closed.then((end) => {
								if (mac.signal.aborted || closed) return;
								if (memberWatches.get(name) === entry) memberWatches.delete(name);
								if (end.kind === "failed") {
									Queue.failCauseUnsafe(queue, Cause.fail(toChordError(end.error)));
								} else {
									evaluate();
								}
							});
							h.start(async (call) => {
								if (mac.signal.aborted || closed) return;
								if (call.kind === "failed") {
									if (memberWatches.get(name) === entry) memberWatches.delete(name);
									Queue.failCauseUnsafe(queue, Cause.fail(toChordError(call.error)));
								} else {
									evaluate();
								}
							});
						})
						.catch((err) => {
							if (memberWatches.get(name) === entry) memberWatches.delete(name);
							if (mac.signal.aborted || closed) return;
							if (isChordError(err) && err.code === "not_ready") return;
							Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
						});
				}
			};

			const evaluate = () => {
				if (closed) return;
				const state: RefState = ref.state.value;
				if (state.kind === "loading") {
					if (wasLive) {
						isReconnecting = true;
						Queue.offerUnsafe(queue, { _tag: "Reconnecting" });
					}
					return;
				}
				if (state.kind === "failed") {
					if (state.cause.kind === "transient" || state.cause.kind === "waiting") {
						if (wasLive) {
							isReconnecting = true;
							Queue.offerUnsafe(queue, { _tag: "Reconnecting" });
						}
						return;
					}
					if (state.cause.kind === "denied") {
						Queue.offerUnsafe(queue, {
							_tag: "Revoked",
							error: toChordUnavailable(state.cause.error),
						});
						return;
					}
					Queue.failCauseUnsafe(queue, Cause.fail(toChordError(state.cause.error)));
					return;
				}
				if (state.kind === "ended") {
					Queue.offerUnsafe(queue, { _tag: "Revoked", error: toChordUnavailable(state.error) });
					return;
				}

				syncMemberWatches();

				const values: unknown[] = [];
				const data: Record<string, unknown> = {};
				for (const name of options.read) {
					const m = members[name];
					if (m === undefined) {
						Queue.offerUnsafe(queue, {
							_tag: "Revoked",
							error: new ChordUnavailableError({ message: `Member "${name}" is not granted` }),
						});
						return;
					}
					try {
						const v = m.value;
						values.push(v);
						data[name] = v;
					} catch (err) {
						if (isChordError(err) && err.code === "not_ready") return;
						Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
						return;
					}
				}

				const granted = (ref as { readonly granted?: ReadonlySet<string> }).granted;
				if (
					wasLive &&
					!isReconnecting &&
					sameGrantedSet(lastGranted, granted) &&
					lastValues !== undefined &&
					lastValues.length === values.length &&
					values.every((v, i) => Object.is(v, lastValues![i]))
				) {
					return;
				}

				wasLive = true;
				isReconnecting = false;
				lastGranted = granted === undefined ? undefined : new Set(granted);
				lastValues = values;
				const snapshot: ChordSnapshot<C, R> = {
					data: data as ChordSnapshot<C, R>["data"],
					can: buildCanMap(contract, granted),
				};
				Queue.offerUnsafe(queue, { _tag: "Value", value: snapshot });
			};

			// Follow `ref.state` immediately.
			evaluate();
			void ref.state
				.watch(ctx)
				.then((h) => {
					if (closed) {
						void h.stop();
						return;
					}
					stateStop = () => void h.stop();
					evaluate();
					void h.closed.then((end) => {
						if (closed) return;
						if (end.kind === "failed") {
							const err = toChordError(end.error);
							if (err._tag === "ChordUnavailableError") {
								Queue.offerUnsafe(queue, { _tag: "Revoked", error: err });
							} else {
								Queue.failCauseUnsafe(queue, Cause.fail(err));
							}
						} else {
							Queue.endUnsafe(queue);
						}
					});
					h.start(async () => {
						if (!closed) evaluate();
					});
				})
				.catch((err) => {
					if (!closed) Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
				});
		}),
	);

	// Run `Query.reconnecting` / `Query.clearSuccess` directly on the stream's fiber.
	return raw.pipe(
		Stream.flatMap((ev): Stream.Stream<ChordSnapshot<C, R>, ChordErrorValue> => {
			if (ev._tag === "Value") return Stream.make(ev.value);
			if (ev._tag === "Reconnecting") return Stream.drain(Stream.fromEffect(Query.reconnecting));
			return Stream.fromEffect(Query.clearSuccess.pipe(Effect.andThen(Effect.fail(ev.error))));
		}),
	);
}

/** Waits until `ref` becomes live (instantaneous when already live on a shared `RemoteObject`). */
function waitLive<C extends Contract>(ref: Reference<C>): Effect.Effect<void, ChordErrorValue> {
	return Effect.callback<void, ChordErrorValue>((resume) => {
		const check = (state: RefState): boolean => {
			if (state.kind === "live") {
				resume(Effect.void);
				return true;
			}
			if (state.kind === "failed") {
				if (state.cause.kind === "denied") {
					resume(Effect.fail(toChordUnavailable(state.cause.error)));
					return true;
				}
				if (state.cause.kind === "broken") {
					resume(Effect.fail(toChordError(state.cause.error)));
					return true;
				}
			}
			if (state.kind === "ended") {
				resume(Effect.fail(toChordUnavailable(state.error)));
				return true;
			}
			return false;
		};

		if (check(ref.state.value)) return;

		const ac = new AbortController();
		let handle: { stop(): Promise<unknown> } | undefined;
		void ref.state
			.watch(withAbortSignal(ac.signal, BACKGROUND_CONTEXT))
			.then((h) => {
				if (ac.signal.aborted) {
					void h.stop();
					return;
				}
				handle = h;
				if (check(h.value)) {
					void h.stop();
					return;
				}
				h.start(async (call) => {
					if (ac.signal.aborted) return;
					if (call.kind === "value" && check(call.value)) {
						void h.stop();
					} else if (call.kind === "failed") {
						resume(Effect.fail(toChordError(call.error)));
						void h.stop();
					}
				});
			})
			.catch((err) => {
				if (!ac.signal.aborted) resume(Effect.fail(toChordError(err)));
			});

		return Effect.sync(() => {
			ac.abort();
			void handle?.stop();
		});
	});
}

/**
 * Calls method `methodName` on `contract(params)`.
 * Takes a short-lived binding on Chord's shared `RemoteObject` (0 wire cost when
 * already held, and keeps the object alive until the call settles) and bridges
 * Effect interruption directly to `ctx.abortSignal`.
 * Enforces `MethodArgsOf<C, M>` and returns `MethodResultOf<C, M>`.
 */
export function callHold<C extends Contract, M extends MethodNameOf<C>>(
	contract: C,
	params: ParamsOf<C>,
	methodName: M,
	...argsTuple: [MethodArgsOf<C, M>] extends [undefined]
		? [args?: undefined]
		: unknown extends MethodArgsOf<C, M>
			? [args?: unknown]
			: [args: MethodArgsOf<C, M>]
): Effect.Effect<MethodResultOf<C, M>, ChordErrorValue, PiHost> {
	const args = argsTuple[0];
	type Res = MethodResultOf<C, M>;
	return Effect.scoped(
		Effect.gen(function* () {
			const host = yield* PiHost;
			const ref = yield* Effect.acquireRelease(
				Effect.try({
					try: () => host.hold(contract, params, BACKGROUND_CONTEXT),
					catch: toChordError,
				}),
				(r) => Effect.sync(() => r.release()),
			);
			yield* waitLive(ref);

			const fn = (ref as unknown as Readonly<Record<string, unknown>>)[methodName];
			if (typeof fn !== "function") {
				return yield* new ChordUnavailableError({
					message: `Method "${methodName}" is not granted`,
				});
			}

			return yield* Effect.callback<Res, ChordErrorValue>((resume) => {
				const ac = new AbortController();
				const callCtx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
				let call: Promise<Res>;
				try {
					call =
						args === undefined
							? (fn as (ctx: Context) => Promise<Res>)(callCtx)
							: (fn as (a: unknown, ctx: Context) => Promise<Res>)(args, callCtx);
				} catch (err) {
					if (!ac.signal.aborted) resume(Effect.fail(toChordError(err)));
					return Effect.void;
				}
				void Promise.resolve(call).then(
					(value) => resume(Effect.succeed(value)),
					(err) => {
						if (!ac.signal.aborted) resume(Effect.fail(toChordError(err)));
					},
				);
				return Effect.sync(() => ac.abort());
			});
		}),
	);
}

/**
 * Subscribes to a Chord `EventMember` as a resilient Effect `Stream`.
 * Watches `ref.state` + `sub.closed`: re-subscribes automatically across transient
 * link drops/reconnects, fails with `ChordUnavailableError` on denial/revocation/end,
 * and fails with `ChordFailedError` on broken links.
 */
export function subscribeEvent<C extends Contract, E extends EventNameOf<C>>(
	contract: C,
	params: ParamsOf<C>,
	eventName: E,
): Stream.Stream<EventPayloadOf<C, E>, ChordErrorValue, PiHost> {
	return Stream.callback<EventPayloadOf<C, E>, ChordErrorValue, PiHost>((queue) =>
		Effect.gen(function* () {
			const host = yield* PiHost;
			const ref = yield* Effect.acquireRelease(
				Effect.try({
					try: () => host.hold(contract, params, BACKGROUND_CONTEXT),
					catch: toChordError,
				}),
				(r) => Effect.sync(() => r.release()),
			);

			const ac = new AbortController();
			let stateHandle: { stop(): Promise<unknown> } | undefined;
			let activeMember: EventMember<EventPayloadOf<C, E>> | undefined;
			let activeSub: { stop(): void | Promise<unknown>; readonly closed?: Promise<unknown> } | undefined;
			let activeSubAc: AbortController | undefined;
			let attachGen = 0;

			const stopSub = () => {
				attachGen += 1;
				activeMember = undefined;
				activeSubAc?.abort();
				activeSubAc = undefined;
				const prev = activeSub;
				activeSub = undefined;
				void prev?.stop();
			};

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					ac.abort();
					stopSub();
					void stateHandle?.stop();
				}),
			);

			const attach = () => {
				const member = (
					ref as unknown as Readonly<Record<string, EventMember<EventPayloadOf<C, E>> | undefined>>
				)[eventName];
				if (member === undefined) {
					stopSub();
					Queue.failCauseUnsafe(
						queue,
						Cause.fail(
							new ChordUnavailableError({
								message: `Event "${eventName}" is not granted`,
							}),
						),
					);
					return;
				}
				// Keep the live subscription intact across unrelated tick/state transitions on the same member.
				if (activeMember === member && (activeSub !== undefined || activeSubAc !== undefined)) {
					return;
				}
				stopSub();
				const gen = attachGen;
				activeMember = member;
				const subAc = new AbortController();
				activeSubAc = subAc;
				const subCtx = withAbortSignal(subAc.signal, BACKGROUND_CONTEXT);
				void member
					.on(async (envelope) => {
						if (!ac.signal.aborted && !subAc.signal.aborted) {
							Queue.offerUnsafe(queue, envelope.value);
						}
					}, subCtx)
					.then((sub) => {
						if (ac.signal.aborted || subAc.signal.aborted || gen !== attachGen) {
							void sub.stop();
							return;
						}
						activeSub = sub;
						const closed = (sub as { readonly closed?: Promise<{ readonly kind: string; readonly error?: unknown }> })
							.closed;
						if (closed !== undefined) {
							void closed.then((end) => {
								if (ac.signal.aborted || subAc.signal.aborted || gen !== attachGen) return;
								activeMember = undefined;
								activeSub = undefined;
								activeSubAc = undefined;
								if (end.kind === "failed") {
									Queue.failCauseUnsafe(queue, Cause.fail(toChordError(end.error)));
								} else if (ref.state.value.kind === "live") {
									// Member subscription ended while ref stayed live: re-attach if still granted
									// (e.g. host object rebuild), or fail unavailable if the tick was revoked.
									const stillGranted =
										(ref as unknown as Readonly<Record<string, unknown>>)[eventName] !== undefined;
									if (stillGranted) {
										attach();
									} else {
										Queue.failCauseUnsafe(
											queue,
											Cause.fail(
												new ChordUnavailableError({
													message: `Event "${eventName}" is no longer granted`,
												}),
											),
										);
									}
								}
							});
						}
					})
					.catch((err) => {
						if (!ac.signal.aborted && !subAc.signal.aborted && gen === attachGen) {
							activeMember = undefined;
							activeSub = undefined;
							activeSubAc = undefined;
							Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
						}
					});
			};

			const handleState = (state: RefState) => {
				if (ac.signal.aborted) return;
				switch (state.kind) {
					case "live":
						attach();
						break;
					case "loading":
						// Chord's `EventMember.on` subscribes "bound or not" and survives
						// `loading` / object-rebuild transitions without dropping in-flight events.
						break;
					case "failed":
						if (state.cause.kind === "denied") {
							stopSub();
							Queue.failCauseUnsafe(queue, Cause.fail(toChordUnavailable(state.cause.error)));
						} else if (state.cause.kind === "broken") {
							stopSub();
							Queue.failCauseUnsafe(queue, Cause.fail(toChordError(state.cause.error)));
						}
						// transient / waiting: keep the `EventMember.on` listener bound across reconnects
						break;
					case "ended":
						stopSub();
						if (isChordError(state.error, "released") || isChordError(state.error, "aborted")) {
							Queue.endUnsafe(queue);
						} else {
							Queue.failCauseUnsafe(queue, Cause.fail(toChordUnavailable(state.error)));
						}
						break;
				}
			};

			const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
			void ref.state
				.watch(ctx)
				.then((h) => {
					if (ac.signal.aborted) {
						void h.stop();
						return;
					}
					stateHandle = h;
					handleState(h.value);
					void h.closed.then((end) => {
						if (ac.signal.aborted) return;
						stopSub();
						if (end.kind === "failed") {
							if (isChordError(end.error, "released") || isChordError(end.error, "aborted")) {
								Queue.endUnsafe(queue);
							} else {
								Queue.failCauseUnsafe(queue, Cause.fail(toChordError(end.error)));
							}
						} else {
							Queue.endUnsafe(queue);
						}
					});
					h.start(async (call) => {
						if (ac.signal.aborted) return;
						if (call.kind === "value") {
							handleState(call.value);
						} else {
							stopSub();
							Queue.failCauseUnsafe(queue, Cause.fail(toChordError(call.error)));
						}
					});
				})
				.catch((err) => {
					if (!ac.signal.aborted) {
						Queue.failCauseUnsafe(queue, Cause.fail(toChordError(err)));
					}
				});
		}),
	);
}
