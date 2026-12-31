// Pure `@alchemy.run/domain` event folding and command execution engine
// shared verbatim by `serveDomainThing` (server facet) and `makeDomainTestHarness`.
// Provides:
// - `ViewClass.evolve` 3-arg `HandlerContext` semantics with legacy mock fallback
// - deterministic `Clock` binding to `nowUtc` for effectful `decide` & `transitions`
// - declared event tag enforcement, `invariants`, and `transitions` checks
// - `tryExecuteDomainCommandSync` fast path for zero-lock `Documents.line` commits

import type { Envelope } from "@alchemy.run/domain/Aggregate";
import { make as makeRequestContext } from "@alchemy.run/domain/RequestContext";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type { AnyDomainThing, DomainCommandOutcome, DomainStoredRecord, DomainViewSpec } from "./thing.ts";

export class DomainInvariantViolation extends Schema.TaggedError<DomainInvariantViolation>()(
	"DomainInvariantViolation",
	{
		aggregate: Schema.String,
		invariant: Schema.String,
		thingId: Schema.String,
	},
) {}

// Mirror key matching `CurrentThingCall` in `src/domain/index.ts` without circular import.
const ThingCallRefSchema = Schema.Struct({
	thing: Schema.String as unknown as Schema.Codec<ThingId, string>,
	workspace: Schema.String as unknown as Schema.Codec<WorkspaceId, string>,
	caller: Schema.Unknown,
	granted: Schema.Array(Schema.String),
});
class ThingCallContext extends makeRequestContext<ThingCallContext>()(
	"igouss.effect-ui/CurrentThingCall",
	ThingCallRefSchema,
) {}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Binds Effect's `Clock` to `nowUtc` so effectful `decide` and `transitions` are deterministic. */
function withDecideEnv<A, E, R>(
	effect: Effect.Effect<A, E, R>,
	nowUtc: DateTime.Utc,
	callInfo: DomainCallContextInfo,
): Effect.Effect<A, E, Exclude<R, typeof ThingCallContext>> {
	const millis = DateTime.toEpochMillis(nowUtc);
	const nanos = BigInt(millis) * 1_000_000n;
	return Clock.clockWith((clock) =>
		Effect.provideService(effect, Clock.Clock, {
			currentTimeMillisUnsafe: () => millis,
			currentTimeMillis: Effect.succeed(millis),
			currentTimeNanosUnsafe: () => nanos,
			currentTimeNanos: Effect.succeed(nanos),
			monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
			monotonicTimeNanos: clock.monotonicTimeNanos,
			sleep: (duration) => clock.sleep(duration),
		}),
	).pipe((eff) => Effect.provideService(eff as Effect.Effect<A, E, R>, ThingCallContext, callInfo)) as Effect.Effect<
		A,
		E,
		Exclude<R, typeof ThingCallContext>
	>;
}

export interface DomainCallContextInfo {
	readonly thing: ThingId;
	readonly workspace: WorkspaceId;
	readonly caller: unknown;
	readonly granted: ReadonlyArray<string>;
}

export interface ExecutedDomainCommand {
	readonly outcome: DomainCommandOutcome;
	readonly nextRecord: DomainStoredRecord;
	readonly committedEvents: ReadonlyArray<unknown>;
}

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

type DecideMap = Record<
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

type TransitionMap = Record<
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
	const nextViews: Record<string, unknown> = { ...currentRecord.views };
	const evolveMap = domainThing.aggregate.definition.evolve as Record<
		string,
		(state: unknown, event: unknown, envelope: Envelope<string>) => unknown
	>;
	const stream = `${domainThing.aggregate.aggregateName}/${thingId}`;
	const viewEntries = Object.entries(domainThing.views) as Array<[string, DomainViewSpec]>;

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
		for (const [viewKey, spec] of viewEntries) {
			const viewClass = spec.view as unknown as StaticViewClass;
			if (typeof viewClass.evolve === "function") {
				const evolved = viewClass.evolve(nextViews[viewKey], {
					name: domainThing.aggregate.aggregateName,
					event: event as { readonly _tag: string },
					source: { id: thingId },
					envelope,
					key: thingId,
				});
				nextViews[viewKey] = evolved === null && spec.initialState !== null ? spec.initialState : evolved;
			} else {
				const viewEvolve = (
					spec.view.definition.evolve as
						| Record<string, ((state: unknown, event: unknown) => unknown) | undefined>
						| undefined
				)?.[event._tag];
				if (viewEvolve !== undefined) {
					nextViews[viewKey] = viewEvolve(nextViews[viewKey], event);
				}
			}
		}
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

function buildReply(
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
	const decodeArgs = Schema.decodeUnknownSync(
		cmdSpec.argsSchema as unknown as Schema.Codec<Record<string, unknown>, unknown>,
	);
	const decodedArgs = decodeArgs(rawArgs ?? {});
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

	if (
		isPlainObject(decideResult) &&
		typeof decideResult._tag === "string" &&
		cmdSpec.rejectionTags.has(decideResult._tag)
	) {
		return {
			_tag: "Sync",
			executed: {
				outcome: { _tag: "Rejected", rejection: decideResult },
				nextRecord: currentRecord,
				committedEvents: [],
			},
		};
	}

	throw new Error(`Unexpected decide return value for "${cmdTag}" on "${domainThing.name}".`);
}

/**
 * Shared command execution engine used verbatim by both `serveDomainThing`
 * (for effectful `decide` / `transitions` with OCC) and `makeDomainTestHarness`.
 */
export function executeDomainCommand(
	domainThing: AnyDomainThing,
	currentRecord: DomainStoredRecord,
	thingId: string,
	cmdTag: string,
	rawArgs: unknown,
	callInfo: DomainCallContextInfo,
	options?: {
		readonly commandId?: string | undefined;
		readonly now?: DateTime.Utc | undefined;
	},
): Effect.Effect<ExecutedDomainCommand, DomainInvariantViolation> {
	return Effect.gen(function* () {
		const cmdSpec = domainThing.commands[cmdTag];
		if (cmdSpec === undefined) {
			return yield* Effect.die(new Error(`Unknown domain command "${cmdTag}" on "${domainThing.name}".`));
		}
		const decodeArgs = Schema.decodeUnknownSync(
			cmdSpec.argsSchema as unknown as Schema.Codec<Record<string, unknown>, unknown>,
		);
		const decodedArgs = decodeArgs(rawArgs ?? {});
		const CmdCtor = cmdSpec.command as unknown as new (input: Record<string, unknown>) => unknown;
		const cmdInstance = new CmdCtor({
			[domainThing.idField]: thingId,
			...decodedArgs,
		});

		const decideFn = (domainThing.aggregate.definition.decide as DecideMap | undefined)?.[cmdTag];
		if (decideFn === undefined) {
			return yield* Effect.die(
				new Error(
					`No decide handler for command "${cmdTag}" on aggregate "${domainThing.aggregate.aggregateName}".`,
				),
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

		let events: ReadonlyArray<unknown>;
		if (Effect.isEffect(decideResult)) {
			const exit = yield* Effect.exit(
				withDecideEnv(decideResult as Effect.Effect<ReadonlyArray<unknown>, unknown, never>, nowUtc, callInfo),
			);
			if (Exit.isFailure(exit)) {
				const err = Cause.squash(exit.cause);
				if (isPlainObject(err) && typeof err._tag === "string" && cmdSpec.rejectionTags.has(err._tag)) {
					return {
						outcome: { _tag: "Rejected", rejection: err },
						nextRecord: currentRecord,
						committedEvents: [],
					};
				}
				return yield* Effect.failCause(exit.cause as Cause.Cause<never>);
			}
			events = exit.value;
		} else if (Array.isArray(decideResult)) {
			events = decideResult;
		} else if (
			isPlainObject(decideResult) &&
			typeof decideResult._tag === "string" &&
			cmdSpec.rejectionTags.has(decideResult._tag)
		) {
			return {
				outcome: { _tag: "Rejected", rejection: decideResult },
				nextRecord: currentRecord,
				committedEvents: [],
			};
		} else {
			return yield* Effect.die(
				new Error(`Unexpected decide return value for "${cmdTag}" on "${domainThing.name}".`),
			);
		}

		for (const event of events) {
			if (!isPlainObject(event) || typeof event._tag !== "string") continue;
			if (!cmdSpec.declaredEventTags.has(event._tag)) {
				return yield* Effect.die(
					new Error(`Undeclared event "${event._tag}" returned by command "${cmdTag}" on "${domainThing.name}".`),
				);
			}
		}

		const nextRecord = yield* foldDomainEvents(domainThing, currentRecord, thingId, events, commandId, nowUtc);

		const transitions = domainThing.aggregate.definition.transitions as TransitionMap | undefined;
		if (transitions !== undefined) {
			for (const [transitionName, checkFn] of Object.entries(transitions)) {
				const result = checkFn({
					before: currentRecord.state,
					after: nextRecord.state,
					command: cmdInstance,
					events,
				});
				const ok = Effect.isEffect(result)
					? yield* withDecideEnv(result as Effect.Effect<boolean, never, never>, nowUtc, callInfo)
					: Boolean(result);
				if (!ok) {
					return yield* Effect.fail(
						new DomainInvariantViolation({
							aggregate: domainThing.aggregate.aggregateName,
							invariant: `transition:${transitionName}`,
							thingId,
						}),
					);
				}
			}
		}

		const reply = buildReply(domainThing, cmdTag, nextRecord, events);
		return {
			outcome: { _tag: "Accepted", version: nextRecord.version, reply },
			nextRecord,
			committedEvents: events,
		};
	});
}
