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
import { CurrentChordCtx, runChordEffect } from "../chord/bridge.ts";

export { CurrentChordCtx, runChordEffect };

/** Handle to an Effect `ManagedRuntime` whose lifetime is owned by a Chord host object. */
export interface EffectRuntimeHandle<R> {
	readonly get: () => ManagedRuntime.ManagedRuntime<R, never>;
	readonly run: <A, E>(ctx: Context, effect: Effect.Effect<A, E, R | CurrentChordCtx>) => Promise<A>;
}

/**
 * Hosts a `ManagedRuntime` inside a single Chord `contribute(...)` object so
 * layers open with the facet and dispose cleanly on unload or plugin reload.
 */
export function effectRuntime<R>(
	host: FacetHost<PiRoamPrincipal>,
	name: string,
	layer: Layer.Layer<R, never, never>,
): EffectRuntimeHandle<R> {
	let current: ManagedRuntime.ManagedRuntime<R, never> | undefined;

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
				current = rt;
				return rt;
			},
			async (rt) => {
				if (current === rt) current = undefined;
				await rt.dispose();
			},
		);
	});

	const get = (): ManagedRuntime.ManagedRuntime<R, never> => {
		if (current === undefined) {
			throw new ChordError({
				code: "not_ready",
				message: `effectRuntime("${name}"): runtime is not open`,
			});
		}
		return current;
	};

	return {
		get,
		run: (ctx, effect) => runChordEffect(ctx, effect, get()),
	};
}

/** Implements a Chord job using Effects, bridging `ctx.abortSignal` -> `Fiber.interrupt`. */
export function effectJob<A, R, S, Env = never>(
	spec: {
		readonly run: (args: A, ctx: JobCtx<PiRoamPrincipal, S>) => Effect.Effect<R, unknown, Env | CurrentChordCtx>;
		readonly finish?:
			| ((outcome: Outcome<A, R, S>, tx: Tx) => Effect.Effect<void, unknown, Env> | void | Promise<void>)
			| undefined;
	},
	runtime?: EffectRuntimeHandle<Env>,
): JobImplementation<A, R, S, PiRoamPrincipal> {
	return {
		run: (args, ctx) =>
			runChordEffect(ctx, spec.run(args, ctx), runtime?.get()),
		...(spec.finish !== undefined
			? {
					finish: (outcome: Outcome<A, R, S>, tx: Tx) => {
						const out = spec.finish!(outcome, tx);
						if (Effect.isEffect(out)) {
							return runChordEffect(
								BACKGROUND_CONTEXT,
								out as Effect.Effect<void, unknown, Env | CurrentChordCtx>,
								runtime?.get(),
							);
						}
						return out;
					},
				}
			: {}),
	};
}
