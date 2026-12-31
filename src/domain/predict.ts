// Pure zero-`@alchemy.run/domain`-runtime event folding, synchronous fast-path
// execution, and optimistic client-side prediction helpers shared by server
// (`execute.ts`, `serveDomainThing`) and web (`domainThingWeb({ optimistic: "predict" })`).

import type { Envelope } from "@alchemy.run/domain/Aggregate";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { getCommandCodecs, getThingCodecs } from "./codecs.ts";
import type { AnyDomainThing, DomainCommandOutcome, DomainStoredRecord, DomainViewSpec } from "./types.ts";

export class DomainInvariantViolation extends Schema.TaggedError<DomainInvariantViolation>()(
	"DomainInvariantViolation",
	{
		aggregate: Schema.String,
		invariant: Schema.String,
		thingId: Schema.String,
	},
) {}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	// TODO
}

/**
 * Recognizes a directly returned `@alchemy.run/domain` `Rejection(...)` instance.
 * In Effect 4.2, `Schema.TaggedError` instances satisfy `Effect.isEffect(...)`
 * while also being `Error` instances, so callers must check this before `Effect.isEffect`.
 */
export function isDirectRejection(
	value: unknown,
	rejectionTags: ReadonlySet<string>,
): value is Record<string, unknown> & { readonly _tag: string } {
	// TODO
}

export interface ExecutedDomainCommand<
	TOutcome = DomainCommandOutcome,
	TRecord = DomainStoredRecord,
	TEvent = unknown,
> {
	readonly outcome: TOutcome;
	readonly nextRecord: TRecord;
	readonly committedEvents: ReadonlyArray<TEvent>;
}

export type DomainCommandPrediction<
	TState = unknown,
	TViews = Record<string, unknown>,
	TReply = unknown,
	TRejection = unknown,
> =
	| {
			readonly _tag: "Accepted";
			readonly events: ReadonlyArray<unknown>;
			readonly state: TState;
			readonly views: TViews;
			readonly reply: TReply;
	  }
	| { readonly _tag: "Rejected"; readonly rejection: TRejection }
	| { readonly _tag: "Unpredictable"; readonly reason: string };

export type SyncDomainCommandResult =
	| { readonly _tag: "Sync"; readonly executed: ExecutedDomainCommand }
	| { readonly _tag: "Async" };

type StaticViewClass = {
	readonly evolve?: (
		state: unknown,
		input: {
			readonly name: string;
			readonly event: { readonly _tag: string };
			readonly source: { readonly id: string };
			readonly envelope: Envelope<string>;
			readonly key: string;
		},
	) => unknown;
};

export type DecideMap = Record<
	string,
	(
		state: unknown,
		command: unknown,
		ctx: {
			readonly id: string;
			readonly commandId: string;
			readonly stream: string;
			readonly version: number;
			readonly now: DateTime.Utc;
		},
	) => unknown
>;

export type TransitionMap = Record<
	string,
	(step: {
		readonly before: unknown;
		readonly after: unknown;
		readonly command: unknown;
		readonly events: ReadonlyArray<unknown>;
	}) => unknown
>;

/**
 * Evolves a single `DomainThing` view over `events` using the exact 3-arg
 * `@alchemy.run/domain` `ViewClass.evolve` semantics (shared by server folding
 * and client-side optimistic prediction).
 */
export function evolveDomainViewWithEvents(
	domainThing: AnyDomainThing,
	viewKey: string,
	currentViewState: unknown,
	thingId: string,
	events: ReadonlyArray<unknown>,
	commandId: string,
	nowUtc: DateTime.Utc,
): unknown {
	// TODO
}

export function buildReply(
	domainThing: AnyDomainThing,
	cmdTag: string,
	nextRecord: DomainStoredRecord,
	events: ReadonlyArray<unknown>,
): unknown {
	// TODO
}

/**
 * Pure shared event-folding helper used by `make` / `initialEvents`,
 * `executeDomainCommand`, and `makeDomainTestHarness`.
 */
export function foldDomainEvents(
	domainThing: AnyDomainThing,
	currentRecord: DomainStoredRecord,
	thingId: string,
	events: ReadonlyArray<unknown>,
	commandId: string,
	nowUtc: DateTime.Utc = DateTime.nowUnsafe(),
): Effect.Effect<DomainStoredRecord, DomainInvariantViolation> {
	// TODO
}

/**
 * Synchronous fast path executed directly inside Chord's `valueHandle.update`
 * transaction (zero semaphores, zero extra local objects, atomic on `Documents.line`).
 * Returns `{ _tag: "Async" }` without mutating anything when `decide` or any
 * `transition` returns an Effect. Throws `DomainInvariantViolation` on invariant/transition failure.
 */
export function tryExecuteDomainCommandSync(
	domainThing: AnyDomainThing,
	currentRecord: DomainStoredRecord,
	thingId: string,
	cmdTag: string,
	rawArgs: unknown,
	options?: {
		readonly commandId?: string | undefined;
		readonly now?: DateTime.Utc | undefined;
	},
): SyncDomainCommandResult {
	// TODO
}

/**
 * Pure non-throwing prediction mirroring `@alchemy.run/domain` `Aggregate.predict`.
 * Returns `"Accepted"`, `"Rejected"`, or `"Unpredictable"` when `decide`/`transitions`
 * are effectful/async or throw.
 */
export function predictDomainCommand(
	domainThing: AnyDomainThing,
	currentRecord: DomainStoredRecord,
	thingId: string,
	cmdTag: string,
	rawArgs: unknown,
	options?: {
		readonly commandId?: string | undefined;
		readonly now?: DateTime.Utc | undefined;
	},
): DomainCommandPrediction {
	// TODO
}

/**
 * Predicts a single view's optimistic next state locally by running pure
 * `decide` + `ViewClass.evolve`. Returns `currentViewData` unchanged if the
 * command is async, rejects, violates an invariant, throws, or if the view
 * shape does not match the aggregate state (unless `predictState` is supplied).
 */
export function predictDomainViewState(
	domainThing: AnyDomainThing,
	viewKey: string,
	currentViewData: unknown,
	thingId: string,
	cmdTag: string,
	rawArgs: unknown,
	options?: {
		readonly commandId?: string | undefined;
		readonly now?: DateTime.Utc | undefined;
		readonly predictState?: ((viewData: unknown, viewKey: string) => unknown) | undefined;
	},
): unknown {
	// TODO
}
