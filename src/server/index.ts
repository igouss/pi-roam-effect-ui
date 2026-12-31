// Server-side Effect runtime bridge for Pi Roam `thingServer` plugins.
// - `runChordEffect`: runs an Effect on a `ManagedRuntime` and wires `ctx.abortSignal` -> `Fiber.interrupt`.
// - `serveDomainThing`: persists `@alchemy.run/domain` state & views in `thingValue`,
//   executes pure/sync commands atomically on Chord's native `Documents.line` inside
//   `valueHandle.update(...)` (zero semaphores, zero extra local objects), and handles
//   effectful/async commands via bounded Optimistic Concurrency Control (OCC).

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	type FacetSelf,
	invalid,
	type JsonValue,
	type PiRoamPrincipal,
	reportError,
	type Self,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	OneThing,
	serveMarks,
	serveRequestTypes,
	serveSelections,
	setRowFacts,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import {
	DomainInvariantViolation,
	type ExecutedDomainCommand,
	executeDomainCommand,
	foldDomainEvents,
	tryExecuteDomainCommandSync,
} from "../domain/execute.ts";
import {
	type AnyDomainThing,
	CurrentThingCall,
	camelCaseTag,
	type DomainCommandSpec,
	type DomainEventMemberOf,
	type DomainEventOf,
	type DomainEventPayloadOf,
	type DomainInputOf,
	type DomainStoredRecord,
	DomainTexts,
	DomainTextsMiddleware,
	type DomainViewSpec,
	getCommandCodecs,
	getThingCodecs,
	type ThingCallInfo,
	ThingCallInfoSchema,
	ThingCallMiddleware,
} from "../domain/thing.ts";
import { type DomainEventEmitter, DomainEvents, serveDomainRuntime } from "./events.ts";
import {
	ChordSelf,
	CurrentChordCtx,
	makePiServerFromHost,
	makePiServerFromSelf,
	PiServer,
	runEffectWithAbortSignal,
} from "./follow.ts";
import {
	attachDomainTextsInImplement,
	createRowFactsPublisher,
	type DomainRowFacts,
	type DomainRowFactsHook,
	seedDomainTextsOnMaking,
	setupDomainTextServers,
} from "./texts.ts";

export { type DomainEventEmitter, DomainEvents } from "./events.ts";
export {
	atomToFollowAttach,
	ChordSelf,
	ChordSelfLayer,
	CurrentChordCtx,
	CurrentChordCtxLayer,
	getOneThingEffect,
	makeAtomFollowAttach,
	makePiServerFromHost,
	makePiServerFromSelf,
	PiServer,
	PiServerFromFacetHostLayer,
	PiServerFromHostLayer,
	PiServerFromSelfLayer,
	PiServerLayer,
	PiServerLive,
	PiServerMiddleware,
	type PiServerService,
	raiseServerRequestEffect,
	resolveAmbientChordCtx,
	runChordTx,
	runEffectWithAbortSignal,
	streamToFollowAttach,
} from "./follow.ts";
export {
	type ChordJobContextService,
	CurrentChordJob,
	type EffectJobHandle,
	type ImplementChordJobOptions,
	implementChordJob,
	makeChordJob,
} from "./jobs.ts";
export {
	CurrentThingCall,
	type DomainRowFacts,
	type DomainRowFactsHook,
	DomainTexts,
	DomainTextsMiddleware,
	OneThing,
	serveMarks,
	serveRequestTypes,
	serveSelections,
	setRowFacts,
	type ThingCallInfo,
	ThingCallInfoSchema,
	ThingCallMiddleware,
};

const MAX_OCC_ATTEMPTS = 8;

/**
 * Runs an Effect on `runtime` bound to a Chord call context (`ctx`), automatically
 * providing `CurrentChordCtx` and interrupting the forked fiber when `ctx.abortSignal` aborts.
 */
export async function runChordEffect<A, E, R>(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: ManagedRuntime.ManagedRuntime<Exclude<R, CurrentChordCtx>, never>,
	effect: Effect.Effect<A, E, R>,
): Promise<A> {
	// TODO
}

export type ServerHookResult<R = never> =
	| void
	| Promise<void>
	| Effect.Effect<void, unknown, R | PiServer | CurrentChordCtx | DomainEvents>;

export interface ServeDomainThingOptions<DT extends AnyDomainThing = AnyDomainThing, R = never> {
	readonly layer?: Layer.Layer<R, never, never> | undefined;
	readonly accepts?: Record<number, unknown> | undefined;
	readonly rowFacts?: DomainRowFactsHook<DT> | undefined;
	readonly onMaking?:
		| ((thing: ThingId, input: DomainInputOf<DT>, ctx: Ctx<PiRoamPrincipal>) => ServerHookResult<R>)
		| undefined;
	readonly onMade?:
		| ((thing: ThingId, input: DomainInputOf<DT>, ctx: Ctx<PiRoamPrincipal>) => ServerHookResult<R>)
		| undefined;
	readonly onDeleted?: ((thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => ServerHookResult<R>) | undefined;
	readonly onCommittedEvents?:
		| ((args: {
				readonly thing: ThingId;
				readonly version: number;
				readonly events: ReadonlyArray<DomainEventOf<DT>>;
				readonly emit: DomainEventEmitter<DT>["emit"];
				readonly emitEffect: DomainEventEmitter<DT>["emitEffect"];
		  }) => ServerHookResult<R>)
		| undefined;
	readonly extraEvents?:
		| ((args: { readonly thing: ThingId; readonly self: FacetSelf }) => Readonly<Record<string, unknown>>)
		| undefined;
}

/**
 * Serves an `@alchemy.run/domain` `DomainThing` on Pi Roam's `thingServer` with:
 * - durable `thingValue` storage (`domain-store`) with `storeVersion` / `migrateStore`
 * - strict decode checks refusing to overwrite corrupt stored records on write
 * - atomic pure command execution directly inside `valueHandle.update` on Chord's `Documents.line`
 * - single-fiber bounded OCC retry for effectful/async `decide` and `transitions` handlers
 * - automatic committed domain event emission onto declared Chord `events` members
 * - optional `ManagedRuntime` hosted in a single `contribute(...)` object ONLY when `options.layer` is provided
 * - automatic `initialEvents` seeding in `made` and Effect-friendly lifecycle hooks
 * - typed `Accepted | Rejected` command results & live view `Watchable`s
 */
export function serveDomainThing<DT extends AnyDomainThing, R = never>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: DT,
	options?: ServeDomainThingOptions<DT, R>,
): void {
	// TODO
}
