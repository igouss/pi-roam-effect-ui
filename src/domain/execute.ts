// Pure `@alchemy.run/domain` event folding and command execution engine
// shared verbatim by `serveDomainThing` (server facet) and `makeDomainTestHarness`.

import type { Envelope } from "@alchemy.run/domain/Aggregate";
import { make as makeRequestContext } from "@alchemy.run/domain/RequestContext";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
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

/**
 * Pure shared event-folding helper used by `make` / `initialEvents`,
 * `executeDomainCommand`, and `createDomainScene`.
 */
export function foldDomainEvents(
	domainThing: AnyDomainThing,
	currentRecord: DomainStoredRecord,
	thingId: string,
	events: ReadonlyArray<unknown>,
	commandId: string,
	nowUtc: DateTime.Utc = DateTime.nowUnsafe(),
): Effect.Effect<DomainStoredRecord, DomainInvariantViolation> {
	return Effect.gen(function* () {
		let nextState = currentRecord.state;
		let nextVersion = currentRecord.version;
		const nextViews: Record<string, unknown> = { ...currentRecord.views };
		const evolveMap = domainThing.aggregate.definition.evolve as Record<
			string,
			(state: unknown, event: unknown, envelope: Envelope<string>) => unknown
		>;
		const stream = `${domainThing.aggregate.aggregateName}/${thingId}`;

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
			for (const [viewKey, viewSpec] of Object.entries(domainThing.views)) {
				const spec = viewSpec as DomainViewSpec;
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

		// Verify all aggregate invariants before accepting the new state.
		const invariants = domainThing.aggregate.definition.invariants as
			| Record<string, (state: unknown) => boolean>
			| undefined;
		if (invariants !== undefined) {
			for (const [invariantName, predicate] of Object.entries(invariants)) {
				if (!predicate(nextState)) {
					return yield* Effect.fail(
						new DomainInvariantViolation({
							aggregate: domainThing.aggregate.aggregateName,
							invariant: invariantName,
							thingId,
						}),
					);
				}
			}
		}

		return {
			version: nextVersion,
			state: nextState,
			views: nextViews,
		};
	});
}

/**
 * Shared command execution engine used verbatim by both `serveDomainThing`
 * (server facet) and `createDomainScene` (zero-mock Effect UI tests).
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

		const decideMap = domainThing.aggregate.definition.decide as
			| Record<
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
			  >
			| undefined;
		const decideFn = decideMap?.[cmdTag];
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
				Effect.provideService(
					decideResult as Effect.Effect<ReadonlyArray<unknown>, unknown, never>,
					ThingCallContext,
					callInfo,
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

		const nextRecord = yield* foldDomainEvents(domainThing, currentRecord, thingId, events, commandId, nowUtc);
		const replyMap = domainThing.aggregate.definition.reply as
			| Record<string, ((state: unknown, committed: ReadonlyArray<unknown>) => unknown) | undefined>
			| undefined;
		const reply = replyMap?.[cmdTag]?.(nextRecord.state, events) ?? null;

		return {
			outcome: { _tag: "Accepted", version: nextRecord.version, reply },
			nextRecord,
			committedEvents: events,
		};
	});
}
