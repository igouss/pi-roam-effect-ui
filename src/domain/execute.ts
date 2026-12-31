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
	// TODO
}
