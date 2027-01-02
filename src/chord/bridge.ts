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
	reportError,
	reportWarning,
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
import type * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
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

/**
 * Extracts the authenticated `PiRoamPrincipal` from the active `CurrentChordCtx`
 * (present when running inside a Chord server method, job, or worker `chord(...)`
 * scope; `Option.none()` for unauthenticated background contexts).
 */
export const currentPrincipal: Effect.Effect<Option.Option<PiRoamPrincipal>, never, CurrentChordCtx> =
	Effect.gen(function* () {
		const ctx = yield* CurrentChordCtx;
		const principal = (ctx as { readonly principal?: PiRoamPrincipal }).principal;
		return principal !== undefined ? Option.some(principal) : Option.none();
	});

/**
 * Like `currentPrincipal`, but fails with `ChordUnavailableError` when no
 * authenticated `PiRoamPrincipal` is present on `CurrentChordCtx`.
 */
export const requirePrincipal: Effect.Effect<PiRoamPrincipal, ChordUnavailableError, CurrentChordCtx> =
	Effect.flatMap(
		currentPrincipal,
		Option.match({
			onNone: () =>
				Effect.fail(
					new ChordUnavailableError({
						message: "No authenticated Pi Roam principal on CurrentChordCtx",
					}),
				),
			onSome: Effect.succeed,
		}),
	);

function formatLogMessage(message: unknown): string {
	const parts = Array.isArray(message) ? message : [message];
	return parts
		.map((part) => (typeof part === "string" ? part : part instanceof Error ? part.message : String(part)))
		.join(" ");
}

/**
 * Effect `Logger` routing `Warn` logs to Pi Roam's `reportWarning` and
 * `Error`/`Fatal` logs to `reportError`, propagating `CurrentChordCtx` from the
 * logging fiber when available.
 */
export const PiLogger: Logger.Logger<unknown, void> = Logger.make((options) => {
	const ctx = Option.getOrElse(
		ContextTag.getOption(options.fiber.context, CurrentChordCtx),
		() => BACKGROUND_CONTEXT,
	);
	if (options.logLevel === "Warn") {
		reportWarning(formatLogMessage(options.message), ctx);
		return;
	}
	if (options.logLevel === "Error" || options.logLevel === "Fatal") {
		const msg = formatLogMessage(options.message);
		if (options.cause.reasons.length === 0) {
			reportError("effect", msg, ctx);
		} else {
			reportError(msg, Cause.squash(options.cause), ctx);
		}
	}
});

/** Builds an Effect `Layer` installing `PiLogger` (replaces default console logger unless `mergeWithExisting: true`). */
export function makePiLoggerLayer(options?: {
	readonly mergeWithExisting?: boolean | undefined;
}): Layer.Layer<never> {
	return Logger.layer([PiLogger], { mergeWithExisting: options?.mergeWithExisting ?? false });
}

/** Default Effect `Layer` routing `Effect.logWarning` / `Effect.logError` to Pi Roam's report sink. */
export const PiLoggerLayer: Layer.Layer<never> = makePiLoggerLayer();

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

/** Single centralized boundary for reading dynamic tick-gated Chord members off a `Reference<C>`. */
export function getStateMember<C extends Contract, S extends StateNameOf<C>>(
	ref: Reference<C>,
	name: S,
): Watchable<StateValueOf<C, S>> | undefined {
	return (ref as unknown as Readonly<Record<string, Watchable<StateValueOf<C, S>> | undefined>>)[name];
}

export function getMethodMember<C extends Contract, M extends MethodNameOf<C>>(
	ref: Reference<C>,
	name: M,
): ((...args: readonly unknown[]) => Promise<MethodResultOf<C, M>>) | undefined {
	const fn = (ref as unknown as Readonly<Record<string, unknown>>)[name];
	return typeof fn === "function"
		? (fn as (...args: readonly unknown[]) => Promise<MethodResultOf<C, M>>)
		: undefined;
}

export function getEventMember<C extends Contract, E extends EventNameOf<C>>(
	ref: Reference<C>,
	name: E,
): EventMember<EventPayloadOf<C, E>> | undefined {
	return (ref as unknown as Readonly<Record<string, EventMember<EventPayloadOf<C, E>> | undefined>>)[name];
}

type WatchHoldPhase =
	| { readonly _tag: "Initial" }
	| {
			readonly _tag: "Live";
			readonly lastGranted: ReadonlySet<string> | undefined;
			readonly lastValues: ReadonlyArray<unknown>;
	  }
	| { readonly _tag: "Reconnecting" }
	| { readonly _tag: "Closed" };

type EventSubState<P> =
	| { readonly _tag: "Idle" }
	| {
			readonly _tag: "Binding";
			readonly gen: number;
			readonly member: EventMember<P>;
			readonly ac: AbortController;
	  }
	| {
			readonly _tag: "Bound";
			readonly gen: number;
			readonly member: EventMember<P>;
			readonly ac: AbortController;
			readonly sub: { stop(): void | Promise<unknown>; readonly closed?: Promise<unknown> };
	  };

/**
 * Synchronous JS-callback bridge into Effect 4.2's unbounded `Stream.callback`
 * queue. Per Effect's `Stream.callback` design, `Queue.offerUnsafe`,
 * `Queue.failCauseUnsafe`, and `Queue.endUnsafe` are non-throwing boolean
 * primitives intended specifically for imperative listener callbacks without
 * per-event fiber allocation. All callback-driven queue pushes in this module
 * funnel through this single 3-method boundary.
 */
function makeQueueSink<A, E>(queue: Queue.Queue<A, E | Cause.Done>) {
	return {
		emit: (value: A): boolean => Queue.offerUnsafe(queue, value),
		fail: (error: E): boolean => Queue.failCauseUnsafe(queue, Cause.fail(error)),
		end: (): boolean => Queue.endUnsafe(queue),
	};
}

/** Converts any Chord `Watchable<T>` or `NativeWatchable<T>` into an Effect `Stream`. */
export function watchWatchable<T>(
	source: Watchable<T> | NativeWatchable<T>,
): Stream.Stream<T, ChordErrorValue> {
	return Stream.callback<T, ChordErrorValue>((queue) =>
		Effect.gen(function* () {
			const sink = makeQueueSink(queue);
			const ac = new AbortController();

			const handle = yield* Effect.uninterruptibleMask((restore) =>
				Effect.gen(function* () {
					const h = yield* restore(
						Effect.tryPromise({
							try: (signal) => source.watch(withAbortSignal(signal, BACKGROUND_CONTEXT)),
							catch: toChordError,
						}),
					);
					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							ac.abort();
							void h.stop();
						}),
					);
					return h;
				}),
			);

			yield* Queue.offer(queue, handle.value);

			void handle.closed.then((end) => {
				if (ac.signal.aborted) return;
				if (end.kind === "failed") {
					sink.fail(toChordError(end.error));
				} else {
					sink.end();
				}
			});
			handle.start(async (call) => {
				if (ac.signal.aborted) return;
				if (call.kind === "value") {
					sink.emit(call.value);
				} else {
					sink.fail(toChordError(call.error));
				}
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
			const sink = makeQueueSink(queue);
			const host = yield* PiHost;
			const ac = new AbortController();
			const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
			const follow = options.follow;

			const ref = yield* Effect.try({
				try: () =>
					host.hold(
						contract,
						params,
						ctx,
						follow !== undefined && follow.length > 0 ? { follow } : undefined,
					),
				catch: toChordError,
			});

			const memberWatches = new Map<string, { readonly member: object; readonly stop: () => void }>();
			let stateStop: (() => void) | undefined;
			let phase: WatchHoldPhase = { _tag: "Initial" };

			const cleanup = () => {
				if (phase._tag === "Closed") return;
				phase = { _tag: "Closed" };
				ac.abort();
				stateStop?.();
				for (const w of memberWatches.values()) w.stop();
				memberWatches.clear();
				ref.release();
			};

			yield* Effect.addFinalizer(() => Effect.sync(cleanup));

			const syncMemberWatches = () => {
				if (phase._tag === "Closed") return;
				for (const name of options.read) {
					const m = getStateMember(ref, name);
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
							if (mac.signal.aborted || phase._tag === "Closed") {
								void h.stop();
								return;
							}
							handle = h;
							evaluate();
							void h.closed.then((end) => {
								if (mac.signal.aborted || phase._tag === "Closed") return;
								if (memberWatches.get(name) === entry) memberWatches.delete(name);
								if (end.kind === "failed") {
									sink.fail(toChordError(end.error));
								} else {
									evaluate();
								}
							});
							h.start(async (call) => {
								if (mac.signal.aborted || phase._tag === "Closed") return;
								if (call.kind === "failed") {
									if (memberWatches.get(name) === entry) memberWatches.delete(name);
									sink.fail(toChordError(call.error));
								} else {
									evaluate();
								}
							});
						})
						.catch((err) => {
							if (memberWatches.get(name) === entry) memberWatches.delete(name);
							if (mac.signal.aborted || phase._tag === "Closed") return;
							if (isChordError(err) && err.code === "not_ready") return;
							sink.fail(toChordError(err));
						});
				}
			};

			const evaluate = () => {
				if (phase._tag === "Closed") return;
				const state: RefState = ref.state.value;
				if (state.kind === "loading") {
					if (phase._tag === "Live") {
						phase = { _tag: "Reconnecting" };
						sink.emit({ _tag: "Reconnecting" });
					}
					return;
				}
				if (state.kind === "failed") {
					if (state.cause.kind === "transient" || state.cause.kind === "waiting") {
						if (phase._tag === "Live") {
							phase = { _tag: "Reconnecting" };
							sink.emit({ _tag: "Reconnecting" });
						}
						return;
					}
					if (state.cause.kind === "denied") {
						sink.emit({
							_tag: "Revoked",
							error: toChordUnavailable(state.cause.error),
						});
						return;
					}
					sink.fail(toChordError(state.cause.error));
					return;
				}
				if (state.kind === "ended") {
					sink.emit({ _tag: "Revoked", error: toChordUnavailable(state.error) });
					return;
				}

				syncMemberWatches();

				const values: unknown[] = [];
				const data: Record<string, unknown> = {};
				for (const name of options.read) {
					const m = getStateMember(ref, name);
					if (m === undefined) {
						sink.emit({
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
						sink.fail(toChordError(err));
						return;
					}
				}

				const granted = (ref as { readonly granted?: ReadonlySet<string> }).granted;
				if (phase._tag === "Live") {
					const prevValues = phase.lastValues;
					if (
						sameGrantedSet(phase.lastGranted, granted) &&
						prevValues.length === values.length &&
						values.every((v, i) => Object.is(v, prevValues[i]))
					) {
						return;
					}
				}

				phase = {
					_tag: "Live",
					lastGranted: granted === undefined ? undefined : new Set(granted),
					lastValues: values,
				};
				const snapshot: ChordSnapshot<C, R> = {
					data: data as ChordSnapshot<C, R>["data"],
					can: buildCanMap(contract, granted),
				};
				sink.emit({ _tag: "Value", value: snapshot });
			};

			// Follow `ref.state` immediately.
			evaluate();
			void ref.state
				.watch(ctx)
				.then((h) => {
					if (phase._tag === "Closed") {
						void h.stop();
						return;
					}
					stateStop = () => void h.stop();
					evaluate();
					void h.closed.then((end) => {
						if (phase._tag === "Closed") return;
						if (end.kind === "failed") {
							const err = toChordError(end.error);
							if (err._tag === "ChordUnavailableError") {
								sink.emit({ _tag: "Revoked", error: err });
							} else {
								sink.fail(err);
							}
						} else {
							sink.end();
						}
					});
					h.start(async () => {
						if (phase._tag !== "Closed") evaluate();
					});
				})
				.catch((err) => {
					if (phase._tag !== "Closed") sink.fail(toChordError(err));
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

/** Maps a terminal or live `RefState` to an Effect decision for `waitLive`. */
function evalWaitLiveState(state: RefState): Effect.Effect<boolean, ChordErrorValue> {
	if (state.kind === "live") return Effect.succeed(true);
	if (state.kind === "failed") {
		if (state.cause.kind === "denied") return Effect.fail(toChordUnavailable(state.cause.error));
		if (state.cause.kind === "broken") return Effect.fail(toChordError(state.cause.error));
	}
	if (state.kind === "ended") return Effect.fail(toChordUnavailable(state.error));
	return Effect.succeed(false);
}

/** Waits until `ref` becomes live (instantaneous when already live on a shared `RemoteObject`). */
function waitLive<C extends Contract>(ref: Reference<C>): Effect.Effect<void, ChordErrorValue> {
	return Effect.flatMap(evalWaitLiveState(ref.state.value), (isLive) =>
		isLive
			? Effect.void
			: watchWatchable(ref.state).pipe(
					Stream.mapEffect(evalWaitLiveState),
					Stream.filter((ready) => ready),
					Stream.take(1),
					Stream.runDrain,
				),
	);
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

			const fn = getMethodMember(ref, methodName);
			if (fn === undefined) {
				return yield* new ChordUnavailableError({
					message: `Method "${methodName}" is not granted`,
				});
			}

			return yield* Effect.callback<Res, ChordErrorValue>((resume) => {
				const ac = new AbortController();
				const callCtx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
				let call: Promise<Res>;
				try {
					call = args === undefined ? fn(callCtx) : fn(args, callCtx);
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
			const sink = makeQueueSink(queue);
			const host = yield* PiHost;
			const ref = yield* Effect.acquireRelease(
				Effect.try({
					try: () => host.hold(contract, params, BACKGROUND_CONTEXT),
					catch: toChordError,
				}),
				(r) => Effect.sync(() => r.release()),
			);

			const ac = new AbortController();
			let subState: EventSubState<EventPayloadOf<C, E>> = { _tag: "Idle" };
			let attachGen = 0;

			const stopSub = () => {
				attachGen += 1;
				const prev = subState;
				subState = { _tag: "Idle" };
				if (prev._tag !== "Idle") {
					prev.ac.abort();
					if (prev._tag === "Bound") void prev.sub.stop();
				}
			};

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					ac.abort();
					stopSub();
				}),
			);

			const attach = () => {
				const member = getEventMember(ref, eventName);
				if (member === undefined) {
					stopSub();
					sink.fail(
						new ChordUnavailableError({
							message: `Event "${eventName}" is not granted`,
						}),
					);
					return;
				}
				// Keep the live subscription intact across unrelated tick/state transitions on the same member.
				if (subState._tag !== "Idle" && subState.member === member) {
					return;
				}
				stopSub();
				const gen = attachGen;
				const subAc = new AbortController();
				subState = { _tag: "Binding", gen, member, ac: subAc };
				const subCtx = withAbortSignal(subAc.signal, BACKGROUND_CONTEXT);
				void member
					.on(async (envelope) => {
						if (!ac.signal.aborted && !subAc.signal.aborted) {
							sink.emit(envelope.value);
						}
					}, subCtx)
					.then((sub) => {
						if (ac.signal.aborted || subAc.signal.aborted || subState._tag !== "Binding" || subState.gen !== gen) {
							void sub.stop();
							return;
						}
						subState = { _tag: "Bound", gen, member, ac: subAc, sub };
						const closed = (sub as { readonly closed?: Promise<{ readonly kind: string; readonly error?: unknown }> })
							.closed;
						if (closed !== undefined) {
							void closed.then((end) => {
								if (ac.signal.aborted || subAc.signal.aborted || subState._tag !== "Bound" || subState.gen !== gen) {
									return;
								}
								subState = { _tag: "Idle" };
								if (end.kind === "failed") {
									sink.fail(toChordError(end.error));
								} else if (ref.state.value.kind === "live") {
									// Member subscription ended while ref stayed live: re-attach if still granted
									// (e.g. host object rebuild), or fail unavailable if the tick was revoked.
									if (getEventMember(ref, eventName) !== undefined) {
										attach();
									} else {
										sink.fail(
											new ChordUnavailableError({
												message: `Event "${eventName}" is no longer granted`,
											}),
										);
									}
								}
							});
						}
					})
					.catch((err) => {
						if (!ac.signal.aborted && !subAc.signal.aborted && subState._tag === "Binding" && subState.gen === gen) {
							subState = { _tag: "Idle" };
							sink.fail(toChordError(err));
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
							sink.fail(toChordUnavailable(state.cause.error));
						} else if (state.cause.kind === "broken") {
							stopSub();
							sink.fail(toChordError(state.cause.error));
						}
						// transient / waiting: keep the `EventMember.on` listener bound across reconnects
						break;
					case "ended":
						stopSub();
						if (isChordError(state.error, "released") || isChordError(state.error, "aborted")) {
							sink.end();
						} else {
							sink.fail(toChordUnavailable(state.error));
						}
						break;
				}
			};

			const stateHandle = yield* Effect.uninterruptibleMask((restore) =>
				Effect.gen(function* () {
					const h = yield* restore(
						Effect.tryPromise({
							try: (signal) => ref.state.watch(withAbortSignal(signal, BACKGROUND_CONTEXT)),
							catch: toChordError,
						}),
					);
					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							ac.abort();
							stopSub();
							void h.stop();
						}),
					);
					return h;
				}),
			);

			handleState(stateHandle.value);
			void stateHandle.closed.then((end) => {
				if (ac.signal.aborted) return;
				stopSub();
				if (end.kind === "failed") {
					if (isChordError(end.error, "released") || isChordError(end.error, "aborted")) {
						sink.end();
					} else {
						sink.fail(toChordError(end.error));
					}
				} else {
					sink.end();
				}
			});
			stateHandle.start(async (call) => {
				if (ac.signal.aborted) return;
				if (call.kind === "value") {
					handleState(call.value);
				} else {
					stopSub();
					sink.fail(toChordError(call.error));
				}
			});
		}),
	);
}
