// Effectful `@alchemy.run/domain` command execution engine shared verbatim by
// `serveDomainThing` (server facet) and `makeDomainTestHarness`.
// Re-exports all pure zero-`@alchemy.run/domain`-runtime folding and prediction
// helpers from `./predict.ts`.

import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { CurrentThingCall, type ThingCallInfo } from "./call-context.ts";
import { getCommandCodecs } from "./codecs.ts";
import {
	buildReply,
	type DecideMap,
	DomainInvariantViolation,
	type ExecutedDomainCommand,
	foldDomainEvents,
	isDirectRejection,
	isPlainObject,
	type TransitionMap,
} from "./predict.ts";
import { DomainTexts, type DomainTextsService } from "./texts.ts";
import type { AnyDomainThing, DomainStoredRecord } from "./types.ts";

export {
	type DomainCommandPrediction,
	DomainInvariantViolation,
	type ExecutedDomainCommand,
	evolveDomainViewWithEvents,
	foldDomainEvents,
	isDirectRejection,
	predictDomainCommand,
	predictDomainViewState,
	type SyncDomainCommandResult,
	tryExecuteDomainCommandSync,
} from "./predict.ts";

/** Binds Effect's `Clock` to `nowUtc` so effectful `decide` and `transitions` are deterministic. */
function withDecideEnv<A, E, R>(
	effect: Effect.Effect<A, E, R>,
	nowUtc: DateTime.Utc,
	callInfo: ThingCallInfo,
	texts?: DomainTextsService,
): Effect.Effect<A, E, Exclude<R, CurrentThingCall | DomainTexts>> {
	const millis = DateTime.toEpochMillis(nowUtc);
	const nanos = BigInt(millis) * 1_000_000n;
	return Clock.clockWith((clock) => {
		let provided = Effect.provideService(effect, Clock.Clock, {
			currentTimeMillisUnsafe: () => millis,
			currentTimeMillis: Effect.succeed(millis),
			currentTimeNanosUnsafe: () => nanos,
			currentTimeNanos: Effect.succeed(nanos),
			monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
			monotonicTimeNanos: clock.monotonicTimeNanos,
			sleep: (duration) => clock.sleep(duration),
		});
		provided = Effect.provideService(
			provided as Effect.Effect<A, E, R>,
			CurrentThingCall,
			callInfo,
		) as typeof provided;
		if (texts !== undefined) {
			provided = Effect.provideService(provided as Effect.Effect<A, E, R>, DomainTexts, texts) as typeof provided;
		}
		return provided;
	}) as Effect.Effect<A, E, Exclude<R, CurrentThingCall | DomainTexts>>;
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
	callInfo: ThingCallInfo,
	options?: {
		readonly commandId?: string | undefined;
		readonly now?: DateTime.Utc | undefined;
		readonly texts?: DomainTextsService | undefined;
	},
): Effect.Effect<ExecutedDomainCommand, DomainInvariantViolation> {
	return Effect.gen(function* () {
		const cmdSpec = domainThing.commands[cmdTag];
		if (cmdSpec === undefined) {
			return yield* Effect.die(new Error(`Unknown domain command "${cmdTag}" on "${domainThing.name}".`));
		}
		const decodedArgs = getCommandCodecs(cmdSpec).decodeArgs(rawArgs ?? {});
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
		if (isDirectRejection(decideResult, cmdSpec.rejectionTags)) {
			return {
				outcome: { _tag: "Rejected", rejection: decideResult },
				nextRecord: currentRecord,
				committedEvents: [],
			};
		} else if (Effect.isEffect(decideResult)) {
			const exit = yield* Effect.exit(
				withDecideEnv(
					decideResult as Effect.Effect<ReadonlyArray<unknown>, unknown, never>,
					nowUtc,
					callInfo,
					options?.texts,
				),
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
					? yield* withDecideEnv(result as Effect.Effect<boolean, never, never>, nowUtc, callInfo, options?.texts)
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
