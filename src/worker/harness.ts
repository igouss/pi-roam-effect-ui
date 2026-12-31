// Worker-side Effect bridge for Pi Roam's dynamic `thingHarness(...)`.
// Strictly worker-safe: ZERO `@alchemy.run/domain/*`, ZERO `effect/ui/*`,
// ZERO `/v1/web*`, ZERO `/v1/server`, ZERO React imports.

import {
	type AnyKind,
	type Context as ChordContext,
	type Contract,
	type Ctx,
	type FacetSelf,
	type IdOf,
	invalid,
	type ParamsOf,
	type PiRoamPrincipal,
	type Reference,
	type TickName,
	type WithTicks,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord, hold } from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	type HarnessEffects,
	type HarnessLocation,
	type HarnessPart,
	type HeldThing,
	inEffectAt,
	type SessionObjects,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { runEffectWithAbortSignal } from "../chord/follow-attach.ts";
import type { AnyDomainThing, DomainViewSpec, DomainViewsStateOf } from "../domain/types.ts";
import { type ChordCommandError, classifyChordError } from "../errors.ts";

/** Ambient Chord `Context` available inside `effect`, `ready`, and `env` hooks of `registerEffectThingHarness`. */
export class CurrentHarnessCtx extends Context.Service<CurrentHarnessCtx, ChordContext>()(
	"igouss.effect-ui/CurrentHarnessCtx",
) {
	static chord<A>(
		fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>,
	): Effect.Effect<A, ChordCommandError, CurrentHarnessCtx> {
		return Effect.flatMap(CurrentHarnessCtx, (hCtx) =>
			Effect.tryPromise({
				try: (signal) => chord(fn, withAbortSignal(signal, hCtx) as Parameters<typeof chord>[1]),
				catch: (error) => classifyChordError(error, { contract: "worker-harness", forCommand: true }),
			}),
		);
	}

	static hold<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
	): Effect.Effect<Reference<C>, ChordCommandError, CurrentHarnessCtx> {
		return Effect.flatMap(CurrentHarnessCtx, (hCtx) =>
			Effect.try({
				try: () => hold(Type, params, hCtx as Parameters<typeof hold>[2]),
				catch: (error) => classifyChordError(error, { contract: Type.name, forCommand: true }),
			}),
		);
	}
}

type MaybeEffectResult<A, Env> = A | Promise<A> | Effect.Effect<A, unknown, Env | CurrentHarnessCtx>;

/**
 * Mirrors Pi Roam's `HarnessPart`, allowing `effect`, `ready`, and `env` to
 * return Effect programs wired to `CurrentHarnessCtx` and `abortSignal -> Fiber.interrupt`.
 */
export interface EffectHarnessPart<Env = never> extends Omit<HarnessPart, "effect" | "ready" | "env"> {
	readonly effect?: ((h: HarnessEffects) => MaybeEffectResult<void, Env>) | undefined;
	readonly ready?: (() => MaybeEffectResult<void, Env>) | undefined;
	readonly env?:
		| ((location: HarnessLocation) => MaybeEffectResult<ReturnType<NonNullable<HarnessPart["env"]>>, Env>)
		| undefined;
}

/** Held `DomainThing` wrapper offering typed tick checks and live decoded view reads. */
export interface HeldDomainThing<DT extends AnyDomainThing = AnyDomainThing> extends HeldThing {
	readonly can: (tick: DT["tickNames"][number]) => boolean;
	readonly readView: <VKey extends keyof DT["views"] & string>(viewKey: VKey) => DomainViewsStateOf<DT>[VKey];
}

function adaptEffectHarnessPart<Env>(
	part: EffectHarnessPart<Env>,
	runtime: ManagedRuntime.ManagedRuntime<Env, never> | undefined,
): HarnessPart {
	const { effect: effectFn, ready: readyFn, env: envFn, ...rest } = part;
	const runMaybe = async <A>(result: MaybeEffectResult<A, Env>, ctx: ChordContext): Promise<A> => {
		if (Effect.isEffect(result)) {
			const provided = Effect.provideService(result, CurrentHarnessCtx, ctx) as Effect.Effect<A, unknown, Env>;
			return await runEffectWithAbortSignal(provided, { signal: ctx.abortSignal, runtime });
		}
		return await result;
	};

	return {
		...rest,
		...(effectFn !== undefined
			? {
					effect: async (effects: HarnessEffects, ctx: ChordContext) => {
						await runMaybe(effectFn(effects), ctx);
					},
				}
			: {}),
		...(readyFn !== undefined
			? {
					ready: async (ctx: ChordContext) => {
						await runMaybe(readyFn(), ctx);
					},
				}
			: {}),
		...(envFn !== undefined
			? {
					env: async (location: HarnessLocation, ctx: ChordContext) => await runMaybe(envFn(location), ctx),
				}
			: {}),
	};
}

/**
 * Registers a Pi Roam `thingHarness` whose `effect`, `ready`, and `env` hooks
 * accept Effect programs bound to `CurrentChordCtx` and `ctx.abortSignal`.
 */
export function registerEffectThingHarness<K extends AnyKind, Env = never>(
	self: FacetSelf,
	Kind: K,
	options?: {
		readonly runtime?: ManagedRuntime.ManagedRuntime<Env, never> | undefined;
		readonly part?:
			| ((things: readonly HeldThing<K>[], session: SessionObjects) => EffectHarnessPart<Env>)
			| undefined;
	},
): void {
	if (options?.part === undefined) {
		thingHarness(self, Kind);
		return;
	}
	const partFn = options.part;
	thingHarness(
		self,
		Kind,
		(things, session) => adaptEffectHarnessPart(partFn(things, session), options.runtime) as never,
	);
}

const VIEW_DECODERS = new WeakMap<Schema.Top, (raw: unknown) => unknown>();

function decodeViewValue(spec: DomainViewSpec, raw: unknown): unknown {
	let decode = VIEW_DECODERS.get(spec.stateSchema);
	if (decode === undefined) {
		decode = Schema.decodeUnknownSync(spec.stateSchema as unknown as Schema.Codec<unknown, unknown>);
		VIEW_DECODERS.set(spec.stateSchema, decode);
	}
	try {
		return decode(raw);
	} catch {
		return spec.initialState;
	}
}

function wrapHeldDomainThing<DT extends AnyDomainThing>(domainThing: DT, held: HeldThing): HeldDomainThing<DT> {
	return {
		...held,
		can: (tick) => held.granted.has(tick),
		readView: (viewKey) => {
			const spec = domainThing.views[viewKey] as DomainViewSpec | undefined;
			if (spec === undefined) {
				throw new Error(`Unknown view "${String(viewKey)}" on "${domainThing.name}".`);
			}
			const narrowed = withTicks(held.ref as never, spec.tick as never) as
				| Record<string, { readonly value?: unknown } | undefined>
				| undefined;
			const watchable = narrowed?.[viewKey];
			if (watchable === undefined) {
				return spec.initialState as DomainViewsStateOf<DT>[typeof viewKey];
			}
			return decodeViewValue(spec, watchable.value) as DomainViewsStateOf<DT>[typeof viewKey];
		},
	};
}

/**
 * Resolves a worker Thing reference by explicit `thing` id or automatically via
 * `inEffectAt(here, undefined, Kind, ctx)`, narrowing to `tick`.
 */
export async function resolveWorkerThing<K extends AnyKind, const TTick extends TickName<K["contract"]>>(
	Kind: K,
	here: SessionObjects["here"],
	thing: IdOf<K> | undefined,
	tick: TTick,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WithTicks<K["contract"], [TTick]>> {
	if (thing !== undefined) {
		return await getThingWith(Kind, thing, tick, ctx);
	}
	const found = await inEffectAt(here, undefined, Kind, ctx);
	const narrowed = withTicks(found as never, tick as never);
	if (narrowed === undefined) {
		throw invalid("args", `${Kind.name} "${tick}" access is not granted here.`);
	}
	return narrowed as WithTicks<K["contract"], [TTick]>;
}

/**
 * Registers a Pi Roam `thingHarness` for a compiled `DomainThing`, wrapping
 * each held thing with typed `can(tick)` and decoded `readView(viewKey)` helpers
 * for dynamic `<prompt>` sections, hooks, and Effect-powered lifecycle callbacks.
 */
export function registerDomainThingHarness<DT extends AnyDomainThing, Env = never>(
	self: FacetSelf,
	domainThing: DT,
	options: {
		readonly runtime?: ManagedRuntime.ManagedRuntime<Env, never> | undefined;
		readonly part: (things: readonly HeldDomainThing<DT>[], session: SessionObjects) => EffectHarnessPart<Env>;
	},
): void {
	thingHarness(self, domainThing.kind, (things, session) => {
		const wrapped = things.map((held) => wrapHeldDomainThing(domainThing, held));
		return adaptEffectHarnessPart(options.part(wrapped, session), options.runtime) as never;
	});
}
