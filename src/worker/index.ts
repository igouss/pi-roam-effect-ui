// Worker-side Code Mode agent tool generator for `DomainThing`.
// Auto-derives strictly `kebab-case` Pi Roam `defineTool` entries from every
// `@alchemy.run/domain` View (`get-<view>`) and Command (`<kebab-command>`),
// resolving optional `thing` ids automatically via `inEffectAt`.

import {
	type AnyKind,
	arr,
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	type Ctx,
	type FacetSelf,
	type IdOf,
	int,
	invalid,
	type JsonValue,
	lit,
	obj,
	opt,
	type PiRoamPrincipal,
	type Schema as PiSchema,
	type RequestType,
	str,
	TextReplacement,
	type ThingId,
	type TickName,
	unsafe,
	type WithTicks,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { chord, raiseAsAgents, withRequestInvocation } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	type KindTool,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import { CurrentChordCtx, runEffectWithAbortSignal } from "../chord/follow-attach.ts";
import type { CompiledDomainTextSpec } from "../domain/texts.ts";
import { type AnyDomainThing, type DomainViewSpec, toKebabCase } from "../domain/types.ts";
import { type ChordCommandError, classifyChordError } from "../errors.ts";
import { toPiSchema } from "../schema.ts";

export {
	atomToFollowAttach,
	ChordSelf,
	ChordSelfLayer,
	CurrentChordCtx,
	CurrentChordCtxLayer,
	makeAtomFollowAttach,
	resolveAmbientChordCtx,
	runChordTx,
	runEffectWithAbortSignal,
	streamToFollowAttach,
} from "../chord/follow-attach.ts";
export {
	type ChordJobContextService,
	CurrentChordJob,
	type EffectJobHandle,
	type ImplementChordJobOptions,
	implementChordJob,
	makeChordJob,
} from "../server/jobs.ts";

import {
	CurrentHarnessCtx,
	type EffectHarnessPart,
	type HeldDomainThing,
	registerDomainThingHarness,
	registerEffectThingHarness,
	resolveWorkerThing,
} from "./harness.ts";

export {
	CurrentHarnessCtx,
	type EffectHarnessPart,
	type HeldDomainThing,
	registerDomainThingHarness,
	registerEffectThingHarness,
	resolveWorkerThing,
};

export interface PiWorkerToolService {
	readonly session: SessionObjects | undefined;
	readonly api: Parameters<typeof withRequestInvocation>[0];
	readonly chord: <A>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>) => Effect.Effect<A, ChordCommandError>;
	readonly raiseRequest: <I>(
		type: Pick<RequestType<I>, "name" | "input">,
		args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
	) => Effect.Effect<Awaited<ReturnType<typeof raiseAsAgents<I>>>, ChordCommandError>;
}

/** Ambient Effect service available inside worker tools created via `defineEffectTool`. */
export class PiWorkerTool extends Context.Service<PiWorkerTool, PiWorkerToolService>()(
	"igouss.effect-ui/PiWorkerTool",
) {
	static chord<A>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>): Effect.Effect<A, ChordCommandError, PiWorkerTool> {
		// TODO
	}

	static raiseRequest<I>(
		type: Pick<RequestType<I>, "name" | "input">,
		args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
	): Effect.Effect<Awaited<ReturnType<typeof raiseAsAgents<I>>>, ChordCommandError, PiWorkerTool> {
		// TODO
	}

	static resolveThing<K extends AnyKind, const TTick extends TickName<K["contract"]>>(
		Kind: K,
		thing: IdOf<K> | undefined,
		tick: TTick,
	): Effect.Effect<WithTicks<K["contract"], [TTick]>, ChordCommandError, PiWorkerTool> {
		// TODO
	}

	static withThing<K extends AnyKind, const TTick extends TickName<K["contract"]>, A>(
		Kind: K,
		thing: IdOf<K> | undefined,
		tick: TTick,
		run: (ref: WithTicks<K["contract"], [TTick]>, ctx: Ctx<PiRoamPrincipal>) => Promise<A>,
	): Effect.Effect<A, ChordCommandError, PiWorkerTool> {
		// TODO
	}
}

/** Builds a `PiWorkerToolService` bound to a worker tool call's `api`, invocation context, and optional `session`. */
export function makePiWorkerToolService(
	api: Parameters<typeof withRequestInvocation>[0],
	context?: ChordContext | { readonly abortSignal?: AbortSignal | undefined },
	session?: SessionObjects,
): PiWorkerToolService {
	// TODO
}

/** Provides `PiWorkerTool` for a worker tool invocation. */
export const PiWorkerToolLayer = (
	api: Parameters<typeof withRequestInvocation>[0],
	context?: ChordContext | { readonly abortSignal?: AbortSignal | undefined },
	session?: SessionObjects,
): Layer.Layer<PiWorkerTool> => {
	// TODO
};

/** Raises a registered, worker-enabled Pi Roam Request via the ambient `PiWorkerTool` service. */
export function raiseAgentRequestEffect<I>(
	type: Pick<RequestType<I>, "name" | "input">,
	args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
): Effect.Effect<Awaited<ReturnType<typeof raiseAsAgents<I>>>, ChordCommandError, PiWorkerTool> {
	// TODO
}

/**
 * Defines a Pi Roam worker tool whose `execute` runs an Effect with ambient
 * `PiWorkerTool` (and optional `runtime`), wiring `abortSignal` -> `Fiber.interrupt`.
 */
export function defineEffectTool<Args, Env = never, E = unknown>(config: {
	readonly name: string;
	readonly description: string;
	readonly parameters: PiSchema<Args>;
	readonly structuredOutputSchema: PiSchema<JsonValue>;
	readonly replay: "safe" | "unsafe";
	readonly runtime?: ManagedRuntime.ManagedRuntime<Env, never> | undefined;
	readonly session?: SessionObjects | undefined;
	readonly execute: (args: Args) => Effect.Effect<JsonValue, E, Env | PiWorkerTool | CurrentChordCtx>;
}): KindTool {
	// TODO
}

/** Returns the exact `kebab-case` tool verbs auto-derived for a `DomainThing`. */
export function domainThingToolVerbs(domainThing: AnyDomainThing): ReadonlyArray<string> {
	// TODO
}

/**
 * Effect helper resolving a worker Thing reference via the ambient `PiWorkerTool`
 * service (`session.here` + `tool.chord`).
 */
export function resolveWorkerThingEffect<K extends AnyKind, const TTick extends TickName<K["contract"]>>(
	Kind: K,
	thing: IdOf<K> | undefined,
	tick: TTick,
): Effect.Effect<WithTicks<K["contract"], [TTick]>, ChordCommandError, PiWorkerTool> {
	// TODO
}

/**
 * Resolves a worker Thing reference and invokes `run(ref, ctx)` inside a single
 * `PiWorkerTool.chord` scope so the acquired `Reference` is never used after release.
 */
export function withWorkerThingEffect<K extends AnyKind, const TTick extends TickName<K["contract"]>, A>(
	Kind: K,
	thing: IdOf<K> | undefined,
	tick: TTick,
	run: (ref: WithTicks<K["contract"], [TTick]>, ctx: Ctx<PiRoamPrincipal>) => Promise<A>,
): Effect.Effect<A, ChordCommandError, PiWorkerTool> {
	// TODO
}

export interface DomainThingToolsOptions {
	readonly description?: string | undefined;
	readonly instructions?: string | undefined;
	readonly extraTools?: ((session: SessionObjects) => ReadonlyArray<KindTool>) | undefined;
}

/**
 * Registers auto-derived `kebab-case` Pi Roam Code Mode tools for every View
 * and Command of `domainThing`.
 */
export function domainThingTools(
	self: FacetSelf,
	domainThing: AnyDomainThing,
	options?: DomainThingToolsOptions,
): void {
	// TODO
}
