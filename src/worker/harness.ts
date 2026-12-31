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
		// TODO
	}

	static hold<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
	): Effect.Effect<Reference<C>, ChordCommandError, CurrentHarnessCtx> {
		// TODO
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
	// TODO
}

const VIEW_DECODERS = new WeakMap<Schema.Top, (raw: unknown) => unknown>();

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
	// TODO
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
	// TODO
}
