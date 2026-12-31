// Shared Chord `FollowAttach` and `self.tx` Effect bridges usable in BOTH
// server and worker facets (imports ONLY `@earendil-works/pi-roam/v1`).

import {
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	type Ctx,
	type FollowAttach,
	type JsonValue,
	type PiRoamPrincipal,
	type Self,
	type Tx,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { type ChordCommandError, classifyChordError } from "../errors.ts";
import { getState, makeState, modifyState } from "../state.ts";

/** Ambient Chord `Self` service for local objects on server and worker facets. */
export class ChordSelf extends Context.Service<ChordSelf, Self<PiRoamPrincipal>>()("igouss.effect-ui/ChordSelf") {}

/** Provides `ChordSelf` for a Chord local object instance. */
export const ChordSelfLayer = (self: Self<PiRoamPrincipal>): Layer.Layer<ChordSelf> => Layer.succeed(ChordSelf, self);

/** Ambient Chord `Ctx` service carrying call principal, deadline, and abortSignal. */
export class CurrentChordCtx extends Context.Service<CurrentChordCtx, Ctx<PiRoamPrincipal>>()(
	"igouss.effect-ui/CurrentChordCtx",
) {}

/** Provides `CurrentChordCtx` for a Chord invocation. */
export const CurrentChordCtxLayer = (ctx: Ctx<PiRoamPrincipal>): Layer.Layer<CurrentChordCtx> =>
	Layer.succeed(CurrentChordCtx, ctx);

/** Reads ambient `CurrentChordCtx` when present, falling back to `BACKGROUND_CONTEXT`. */
export const resolveAmbientChordCtx: Effect.Effect<ChordContext> = Effect.map(
	Effect.serviceOption(CurrentChordCtx),
	Option.getOrElse((): ChordContext => BACKGROUND_CONTEXT),
);

/**
 * Runs an Effect on `runtime` (when provided) or the default runtime, wiring
 * `options.signal` -> `Fiber.interrupt` and cleaning up the abort listener on exit.
 */
export async function runEffectWithAbortSignal<A, E, R>(
	effect: Effect.Effect<A, E, R>,
	options?: {
		readonly signal?: AbortSignal | undefined;
		readonly runtime?: ManagedRuntime.ManagedRuntime<R, never> | undefined;
		readonly onFailureExit?: ((cause: Cause.Cause<E>) => void) | undefined;
	},
): Promise<A> {
	const fiber =
		options?.runtime !== undefined
			? options.runtime.runFork(effect)
			: Effect.runFork(effect as Effect.Effect<A, E, never>);
	const signal = options?.signal;
	const onAbort = (): void => {
		Effect.runFork(Fiber.interrupt(fiber));
	};
	if (signal !== undefined) {
		if (signal.aborted) {
			onAbort();
		} else {
			signal.addEventListener("abort", onAbort, { once: true });
		}
	}
	try {
		const exit = await Effect.runPromise(Fiber.await(fiber));
		if (Exit.isSuccess(exit)) {
			return exit.value;
		}
		options?.onFailureExit?.(exit.cause);
		throw Cause.squash(exit.cause);
	} finally {
		signal?.removeEventListener("abort", onAbort);
	}
}

type FollowAttachState = { readonly _tag: "Pending" } | { readonly _tag: "Attached" } | { readonly _tag: "Detached" };

/**
 * Adapts an Effect `Stream<T, E, R>` into a Chord `FollowAttach<T>` usable
 * directly inside `self.follow(...)` on any server or worker local object.
 * Uses a **single** Effect fiber (zero nested `forkScoped`), resolves via
 * `Deferred` on the first emitted element (`undefined` if empty), and
 * interrupts the fiber cleanly when Chord detaches.
 */
export function streamToFollowAttach<T, E = unknown, R = never>(
	stream: Stream.Stream<T, E, R>,
	options?: { readonly runtime?: ManagedRuntime.ManagedRuntime<R, never> | undefined },
): FollowAttach<T> {
	return (observer, context) => {
		const ready = Deferred.makeUnsafe<{ readonly value: T; readonly detach: () => void } | undefined, unknown>();
		const stateRef = makeState<FollowAttachState>({ _tag: "Pending" });
		const fiberRef = makeState<Fiber.Fiber<void, E> | undefined>(undefined);

		const interruptActive = (): void => {
			const prev = modifyState(stateRef, (state): readonly [FollowAttachState, FollowAttachState] => [
				state,
				{ _tag: "Detached" },
			]);
			if (prev._tag === "Detached") return;
			const active = getState(fiberRef);
			if (active !== undefined) {
				Effect.runFork(Fiber.interrupt(active));
			}
			if (prev._tag === "Pending") {
				Deferred.doneUnsafe(
					ready,
					Exit.fail(context.abortSignal?.reason ?? new Error("streamToFollowAttach aborted")),
				);
			}
		};

		const detach = (): void => {
			const prev = modifyState(stateRef, (state): readonly [FollowAttachState, FollowAttachState] => [
				state,
				{ _tag: "Detached" },
			]);
			if (prev._tag === "Detached") return;
			const active = getState(fiberRef);
			if (active !== undefined) {
				Effect.runFork(Fiber.interrupt(active));
			}
		};

		const program = stream.pipe(
			Stream.runForEach((value) =>
				Effect.sync(() => {
					const state = getState(stateRef);
					if (state._tag === "Detached") return;
					if (state._tag === "Pending") {
						modifyState(stateRef, () => [undefined, { _tag: "Attached" } as const]);
						Deferred.doneUnsafe(ready, Exit.succeed({ value, detach }));
						return;
					}
					observer.advance({ kind: "value", value, ops: [["r", value as JsonValue]], retired: false }, context);
				}),
			),
			Effect.onExit((exit) =>
				Effect.sync(() => {
					const wasPending = modifyState(stateRef, (state): readonly [boolean | "Detached", FollowAttachState] =>
						state._tag === "Detached" ? ["Detached", state] : [state._tag === "Pending", { _tag: "Detached" }],
					);
					if (wasPending === "Detached") return;
					if (Exit.isSuccess(exit)) {
						if (wasPending) {
							Deferred.doneUnsafe(ready, Exit.succeed(undefined));
						} else {
							observer.end({ kind: "ended" });
						}
						return;
					}
					const err = Cause.squash(exit.cause);
					if (wasPending) {
						Deferred.doneUnsafe(ready, Exit.fail(err));
					} else {
						observer.advance({ kind: "failed", error: err } as never, context);
						observer.end({ kind: "failed", error: err } as never);
					}
				}),
			),
			Effect.catch(() => Effect.void),
		);

		const runEffect =
			options?.runtime !== undefined
				? options.runtime.runFork(program as unknown as Effect.Effect<void, never, R>)
				: Effect.runFork(program as unknown as Effect.Effect<void, never, never>);
		modifyState(fiberRef, () => [undefined, runEffect as unknown as Fiber.Fiber<void, E>]);

		const signal = context.abortSignal;
		if (signal !== undefined) {
			if (signal.aborted) {
				interruptActive();
			} else {
				signal.addEventListener("abort", interruptActive, { once: true });
			}
		}

		return Effect.runPromise(
			Deferred.await(ready).pipe(
				Effect.ensuring(
					Effect.sync(() => {
						signal?.removeEventListener("abort", interruptActive);
					}),
				),
			),
		);
	};
}

/**
 * Adapts a synchronous Effect `Atom<T>` (backed by `AtomRegistry`) into a Chord
 * `FollowAttach<T>` for `self.follow(...)`.
 */
export function atomToFollowAttach<T>(registry: AtomRegistry.AtomRegistry, atom: Atom.Atom<T>): FollowAttach<T> {
	return (observer, context) => {
		const initial = registry.get(atom);
		const unsubscribe = registry.subscribe(atom, (next) => {
			observer.advance({ kind: "value", value: next, ops: [["r", next as JsonValue]], retired: false }, context);
		});
		return Promise.resolve({
			value: initial,
			detach: () => {
				unsubscribe();
			},
		});
	};
}

/** Builds a `FollowAttach<T>` reading `AtomRegistry` from Effect context. */
export function makeAtomFollowAttach<T>(
	atom: Atom.Atom<T>,
): Effect.Effect<FollowAttach<T>, never, AtomRegistry.AtomRegistry> {
	return Effect.map(AtomRegistry.AtomRegistry, (registry) => atomToFollowAttach(registry, atom));
}

/** Runs `self.tx(fn, ctx)` reading `ChordSelf` and optional `CurrentChordCtx` from Effect context. */
export function runChordTx<R>(fn: (tx: Tx) => R | Promise<R>): Effect.Effect<R, ChordCommandError, ChordSelf> {
	return Effect.gen(function* () {
		const self = yield* ChordSelf;
		const ctx = yield* resolveAmbientChordCtx;
		return yield* Effect.tryPromise({
			try: async (signal) => await self.tx(fn, withAbortSignal(signal, ctx)),
			catch: (error) => classifyChordError(error, { contract: "tx", forCommand: true }),
		});
	});
}
