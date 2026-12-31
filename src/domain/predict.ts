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
	return typeof value === "object" && value !== null && !Array.isArray(value);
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
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	if (Effect.isEffect(value) && !(value instanceof Error)) return false;
	const tag = (value as { readonly _tag?: unknown })._tag;
	return typeof tag === "string" && rejectionTags.has(tag);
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

function checkDeclaredEvents(
	domainThing: AnyDomainThing,
	cmdTag: string,
	declaredEventTags: ReadonlySet<string>,
	events: ReadonlyArray<unknown>,
): void {
	for (const event of events) {
		if (!isPlainObject(event) || typeof event._tag !== "string") continue;
		if (!declaredEventTags.has(event._tag)) {
			throw new Error(`Undeclared event "${event._tag}" returned by command "${cmdTag}" on "${domainThing.name}".`);
		}
	}
}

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
	const spec = domainThing.views[viewKey] as DomainViewSpec | undefined;
	if (spec === undefined) return currentViewState;
	const stream = `${domainThing.aggregate.aggregateName}/${thingId}`;
	let nextView = currentViewState;
	let seq = 0;
	for (const event of events) {
		if (!isPlainObject(event) || typeof event._tag !== "string") continue;
		seq += 1;
		const envelope: Envelope<string> = {
			id: thingId,
			stream,
			seq,
			at: nowUtc,
			commandId,
			correlationId: commandId,
		};
		const viewClass = spec.view as unknown as StaticViewClass;
		if (typeof viewClass.evolve === "function") {
			const evolved = viewClass.evolve(nextView, {
				name: domainThing.aggregate.aggregateName,
				event: event as { readonly _tag: string },
				source: { id: thingId },
				envelope,
				key: thingId,
			});
			nextView = evolved === null && spec.initialState !== null ? spec.initialState : evolved;
		} else {
			const viewEvolve = (
				spec.view.definition.evolve as
					| Record<string, ((state: unknown, event: unknown) => unknown) | undefined>
					| undefined
			)?.[event._tag];
			if (viewEvolve !== undefined) {
				nextView = viewEvolve(nextView, event);
			}
		}
	}
	return nextView;
}

function foldEventsRaw(
	domainThing: AnyDomainThing,
	currentRecord: DomainStoredRecord,
	thingId: string,
	events: ReadonlyArray<unknown>,
	commandId: string,
	nowUtc: DateTime.Utc,
): { readonly nextRecord: DomainStoredRecord; readonly violatedInvariant: string | undefined } {
	let nextState = currentRecord.state;
	let nextVersion = currentRecord.version;
	const evolveMap = domainThing.aggregate.definition.evolve as Record<
		string,
		(state: unknown, event: unknown, envelope: Envelope<string>) => unknown
	>;
	const stream = `${domainThing.aggregate.aggregateName}/${thingId}`;
	const viewEntries = Object.entries(domainThing.views) as Array<[string, DomainViewSpec]>;
	const nextViews: Record<string, unknown> = { ...currentRecord.views };

	for (const event of events) {
		if (!isPlainObject(event) || typeof event._tag !== "string") continue;
		nextVersion += 1;
		const envelope: Envelope<string> = {
			id: thingId,
			stream,
			seq: nextVersion,
			at: nowUtc,
			commandId,
			correlationId: commandId,
		};
		const evolveFn = evolveMap[event._tag];
		if (evolveFn !== undefined) {
			nextState = evolveFn(nextState, event, envelope);
		}
	}

	for (const [viewKey] of viewEntries) {
		nextViews[viewKey] = evolveDomainViewWithEvents(
			domainThing,
			viewKey,
			nextViews[viewKey],
			thingId,
			events,
			commandId,
			nowUtc,
		);
	}

	const invariants = domainThing.aggregate.definition.invariants as
		| Record<string, (state: unknown) => boolean>
		| undefined;
	if (invariants !== undefined) {
		for (const [invariantName, predicate] of Object.entries(invariants)) {
			if (!predicate(nextState)) {
				return {
					nextRecord: { version: nextVersion, state: nextState, views: nextViews },
					violatedInvariant: invariantName,
				};
			}
		}
	}

	return {
		nextRecord: { version: nextVersion, state: nextState, views: nextViews },
		violatedInvariant: undefined,
	};
}

export function buildReply(
	domainThing: AnyDomainThing,
	cmdTag: string,
	nextRecord: DomainStoredRecord,
	events: ReadonlyArray<unknown>,
): unknown {
	const replyMap = domainThing.aggregate.definition.reply as
		| Record<string, ((state: unknown, committed: ReadonlyArray<unknown>) => unknown) | undefined>
		| undefined;
	return replyMap?.[cmdTag]?.(nextRecord.state, events) ?? null;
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
	const { nextRecord, violatedInvariant } = foldEventsRaw(
		domainThing,
		currentRecord,
		thingId,
		events,
		commandId,
		nowUtc,
	);
	if (violatedInvariant !== undefined) {
		return Effect.fail(
			new DomainInvariantViolation({
				aggregate: domainThing.aggregate.aggregateName,
				invariant: violatedInvariant,
				thingId,
			}),
		);
	}
	return Effect.succeed(nextRecord);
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
	const cmdSpec = domainThing.commands[cmdTag];
	if (cmdSpec === undefined) {
		throw new Error(`Unknown domain command "${cmdTag}" on "${domainThing.name}".`);
	}
	const decodedArgs = getCommandCodecs(cmdSpec).decodeArgs(rawArgs ?? {});
	const CmdCtor = cmdSpec.command as unknown as new (input: Record<string, unknown>) => unknown;
	const cmdInstance = new CmdCtor({
		[domainThing.idField]: thingId,
		...decodedArgs,
	});
	const decideFn = (domainThing.aggregate.definition.decide as DecideMap | undefined)?.[cmdTag];
	if (decideFn === undefined) {
		throw new Error(
			`No decide handler for command "${cmdTag}" on aggregate "${domainThing.aggregate.aggregateName}".`,
		);
	}
	const commandId = options?.commandId ?? `cmd-${Date.now()}-${currentRecord.version + 1}`;
	const nowUtc = options?.now ?? DateTime.nowUnsafe();
	const decideResult = decideFn(currentRecord.state, cmdInstance, {
		id: thingId,
		commandId,
		stream: `${domainThing.aggregate.aggregateName}/${thingId}`,
		version: currentRecord.version,
		now: nowUtc,
	});

	if (isDirectRejection(decideResult, cmdSpec.rejectionTags)) {
		return {
			_tag: "Sync",
			executed: {
				outcome: { _tag: "Rejected", rejection: decideResult },
				nextRecord: currentRecord,
				committedEvents: [],
			},
		};
	}

	if (Effect.isEffect(decideResult)) {
		return { _tag: "Async" };
	}

	if (Array.isArray(decideResult)) {
		checkDeclaredEvents(domainThing, cmdTag, cmdSpec.declaredEventTags, decideResult);
		const { nextRecord, violatedInvariant } = foldEventsRaw(
			domainThing,
			currentRecord,
			thingId,
			decideResult,
			commandId,
			nowUtc,
		);
		if (violatedInvariant !== undefined) {
			throw new DomainInvariantViolation({
				aggregate: domainThing.aggregate.aggregateName,
				invariant: violatedInvariant,
				thingId,
			});
		}
		const transitions = domainThing.aggregate.definition.transitions as TransitionMap | undefined;
		if (transitions !== undefined) {
			for (const [transitionName, checkFn] of Object.entries(transitions)) {
				const ok = checkFn({
					before: currentRecord.state,
					after: nextRecord.state,
					command: cmdInstance,
					events: decideResult,
				});
				if (Effect.isEffect(ok)) {
					return { _tag: "Async" };
				}
				if (!ok) {
					throw new DomainInvariantViolation({
						aggregate: domainThing.aggregate.aggregateName,
						invariant: `transition:${transitionName}`,
						thingId,
					});
				}
			}
		}
		const reply = buildReply(domainThing, cmdTag, nextRecord, decideResult);
		return {
			_tag: "Sync",
			executed: {
				outcome: { _tag: "Accepted", version: nextRecord.version, reply },
				nextRecord,
				committedEvents: decideResult,
			},
		};
	}

	throw new Error(`Unexpected decide return value for "${cmdTag}" on "${domainThing.name}".`);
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
	try {
		const res = tryExecuteDomainCommandSync(domainThing, currentRecord, thingId, cmdTag, rawArgs, options);
		if (res._tag === "Async") {
			return { _tag: "Unpredictable", reason: `Command "${cmdTag}" requires async server execution.` };
		}
		if (res.executed.outcome._tag === "Rejected") {
			return { _tag: "Rejected", rejection: res.executed.outcome.rejection };
		}
		return {
			_tag: "Accepted",
			events: res.executed.committedEvents,
			state: res.executed.nextRecord.state,
			views: res.executed.nextRecord.views,
			reply: res.executed.outcome.reply,
		};
	} catch (error) {
		return {
			_tag: "Unpredictable",
			reason: error instanceof Error ? error.message : String(error),
		};
	}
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
	let candidateState: unknown;
	if (options?.predictState !== undefined) {
		candidateState = options.predictState(currentViewData, viewKey);
		if (candidateState === undefined) return currentViewData;
	} else {
		if (!getThingCodecs(domainThing).isAggregateState(currentViewData)) return currentViewData;
		candidateState = currentViewData;
	}
	const prediction = predictDomainCommand(
		domainThing,
		{ version: 0, state: candidateState, views: { [viewKey]: currentViewData } },
		thingId,
		cmdTag,
		rawArgs,
		options,
	);
	if (prediction._tag !== "Accepted" || prediction.events.length === 0) {
		return currentViewData;
	}
	return viewKey in prediction.views ? prediction.views[viewKey] : currentViewData;
}
