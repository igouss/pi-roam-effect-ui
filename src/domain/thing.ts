// Full-stack `@alchemy.run/domain` -> Pi Roam `ThingKind` compiler.
// Author aggregates, tagged-union states, commands, rejections, and views ONCE
// in `domain.ts`; `defineDomainThing` compiles Chord schemas, tick grants,
// outcome unions (`Accepted | Rejected`), and re-exports `executeDomainCommand`.

import type { StateOf as AggregateStateOf, Any as AnyAggregate } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyCommand } from "@alchemy.run/domain/Command";
import type { Any as AnyView } from "@alchemy.run/domain/View";
import { type Contract, method, type Schema as PiSchema, type Plugin } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { toPiSchema } from "../schema.ts";
import { getCommandCodecs, getThingCodecs } from "./codecs.ts";
import {
	type CompiledDomainTextSpec,
	compileDomainTexts,
	type DomainTextSpec,
	DomainTexts,
	DomainTextsMiddleware,
	type DomainTextsService,
} from "./texts.ts";
import type {
	AnyDomainThing,
	DomainCommandSpec,
	DomainCommandTagOf,
	DomainEventSpec,
	DomainStoredRecord,
	DomainThing,
	DomainThingConfig,
	DomainTickSpec,
	DomainViewSpec,
	DomainViewsStateMap,
} from "./types.ts";
import { assertNoMemberCollisions, validateDomainThingConfig, validateDomainToolVerbs } from "./validate.ts";

export {
	type CompiledDomainTextSpec,
	type DomainTextSpec,
	type DomainTextsService,
	DomainTexts,
	DomainTextsMiddleware,
};

export {
	CurrentThingCall,
	type ThingCallInfo,
	ThingCallInfoSchema,
	ThingCallMiddleware,
} from "./call-context.ts";
export {
	type CompiledCommandCodecs,
	type CompiledThingCodecs,
	getCommandCodecs,
	getThingCodecs,
} from "./codecs.ts";
export {
	type DomainCommandPrediction,
	DomainInvariantViolation,
	type ExecutedDomainCommand,
	evolveDomainViewWithEvents,
	executeDomainCommand,
	foldDomainEvents,
	isDirectRejection,
	predictDomainCommand,
	predictDomainViewState,
} from "./execute.ts";
export * from "./types.ts";

export function camelCaseTag(tag: string): string {
	// TODO
}

/**
 * Compiles an `@alchemy.run/domain` Aggregate + Views into a Pi Roam `ThingKind`
 * backed by `effect/Schema` -> Chord JSON Schema compilation.
 */
export function defineDomainThing<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top = Schema.Struct<Record<never, never>>,
	const IdField extends string = string,
	TTexts extends Record<string, DomainTextSpec<TTick, InputSchema["Type"]>> = Record<never, never>,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>> = Record<never, never>,
>(
	// biome-ignore lint/suspicious/noExplicitAny: accepts any Pi Roam plugin instance regardless of name literal
	plugin: Plugin<any>,
	config: DomainThingConfig<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents>,
): DomainThing<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents> {
	// TODO
}
