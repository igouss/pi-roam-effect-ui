// Minimal, domain-independent Effect <-> Pi Roam server bridge.

import {
	BACKGROUND_CONTEXT,
	ChordError,
	type Context,
	contribute,
	type FacetHost,
	type JobCtx,
	type JobImplementation,
	type Outcome,
	type PiRoamPrincipal,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import {
	CurrentChordCtx,
	currentPrincipal,
	makePiLoggerLayer,
	PiLogger,
	PiLoggerLayer,
	requirePrincipal,
	runChordEffect,
} from "../chord/bridge.ts";

export {
	CurrentChordCtx,
	currentPrincipal,
	makePiLoggerLayer,
	PiLogger,
	PiLoggerLayer,
	requirePrincipal,
	runChordEffect,
};

/** Handle to an Effect `ManagedRuntime` whose lifetime is owned by a Chord host object. */
export interface EffectRuntimeHandle<R> {
	readonly get: () => ManagedRuntime.ManagedRuntime<R, never>;
	readonly run: <A, E>(ctx: Context, effect: Effect.Effect<A, E, R | CurrentChordCtx>) => Promise<A>;
}

type RuntimeState<R> =
	| { readonly _tag: "Closed" }
	| { readonly _tag: "Open"; readonly runtime: ManagedRuntime.ManagedRuntime<R, never> };

/**
 * Hosts a `ManagedRuntime` inside a single Chord `contribute(...)` object so
 * layers open with the facet and dispose cleanly on unload or plugin reload.
 */
export function effectRuntime<R>(
	host: FacetHost<PiRoamPrincipal>,
	name: string,
	layer: Layer.Layer<R, never, never>,
): EffectRuntimeHandle<R> {
	let state: RuntimeState<R> = { _tag: "Closed" };

	contribute(host, name, (self) => {
		self.open(
			async (ctx) => {
				const rt = ManagedRuntime.make(layer);
				try {
					// Materialize the Layer eagerly during Chord activation so startup resources
					// run immediately and layer build failures surface to Chord supervision.
					await rt.runPromise(
						Effect.void,
						ctx.abortSignal !== undefined ? { signal: ctx.abortSignal } : undefined,
					);
				} catch (err) {
					await rt.dispose();
					throw err;
				}
				state = { _tag: "Open", runtime: rt };
				return rt;
			},
			async (rt) => {
				if (state._tag === "Open" && state.runtime === rt) {
					state = { _tag: "Closed" };
				}
				await rt.dispose();
			},
		);
	});

	const get = (): ManagedRuntime.ManagedRuntime<R, never> => {
		if (state._tag !== "Open") {
			throw new ChordError({
				code: "not_ready",
				message: `effectRuntime("${name}"): runtime is not open`,
			});
		}
		return state.runtime;
	};

	return {
		get,
		run: <A, E>(ctx: Context, effect: Effect.Effect<A, E, R | CurrentChordCtx>) =>
			runChordEffect<A, E, R | CurrentChordCtx>(
				ctx,
				effect,
				get() as ManagedRuntime.ManagedRuntime<Exclude<R | CurrentChordCtx, CurrentChordCtx>, never>,
			),
	};
}

/** Implements a Chord job using Effects, bridging `ctx.abortSignal` -> `Fiber.interrupt`. */
export function effectJob<A, R, S>(
	spec: {
		readonly run: (args: A, ctx: JobCtx<PiRoamPrincipal, S>) => Effect.Effect<R, unknown, CurrentChordCtx>;
		readonly finish?:
			| ((outcome: Outcome<A, R, S>, tx: Tx) => Effect.Effect<void, unknown, CurrentChordCtx> | void | Promise<void>)
			| undefined;
	},
	runtime?: EffectRuntimeHandle<never>,
): JobImplementation<A, R, S, PiRoamPrincipal>;
export function effectJob<A, R, S, Env>(
	spec: {
		readonly run: (args: A, ctx: JobCtx<PiRoamPrincipal, S>) => Effect.Effect<R, unknown, Env | CurrentChordCtx>;
		readonly finish?:
			| ((outcome: Outcome<A, R, S>, tx: Tx) => Effect.Effect<void, unknown, Env | CurrentChordCtx> | void | Promise<void>)
			| undefined;
	},
	runtime: EffectRuntimeHandle<Env>,
): JobImplementation<A, R, S, PiRoamPrincipal>;
export function effectJob<A, R, S, Env = never>(
	spec: {
		readonly run: (args: A, ctx: JobCtx<PiRoamPrincipal, S>) => Effect.Effect<R, unknown, Env | CurrentChordCtx>;
		readonly finish?:
			| ((outcome: Outcome<A, R, S>, tx: Tx) => Effect.Effect<void, unknown, Env | CurrentChordCtx> | void | Promise<void>)
			| undefined;
	},
	runtime?: EffectRuntimeHandle<never>,
): JobImplementation<A, R, S, PiRoamPrincipal> {
	const typedRuntime = runtime as EffectRuntimeHandle<Env> | undefined;
	const runWith = <T>(ctx: Context, effect: Effect.Effect<T, unknown, Env | CurrentChordCtx>): Promise<T> =>
		typedRuntime !== undefined
			? typedRuntime.run(ctx, effect)
			: runChordEffect(ctx, effect as Effect.Effect<T, unknown, CurrentChordCtx>);

	return {
		run: (args, ctx) => runWith(ctx, spec.run(args, ctx)),
		...(spec.finish !== undefined
			? {
					finish: (outcome: Outcome<A, R, S>, tx: Tx) => {
						const out = spec.finish!(outcome, tx);
						if (Effect.isEffect(out)) {
							return runWith(BACKGROUND_CONTEXT, out);
						}
						return out;
					},
				}
			: {}),
	};
}
