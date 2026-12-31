// Upfront configuration and compiled-contract validation for `defineDomainThing`.
// Catches mismatched `idField`, missing `decide` handlers, undeclared ticks,
// invalid identifiers, `Machine` `placeAtLeast` violations, Chord member collisions,
// and worker tool verb collisions at definition time instead of at runtime.

import type { Any as AnyAggregate } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyCommand } from "@alchemy.run/domain/Command";
import type { Any as AnyView } from "@alchemy.run/domain/View";
import * as Schema from "effect/Schema";
import type { CompiledDomainTextSpec, DomainTextSpec } from "./texts.ts";
import { type DomainEventSpec, type DomainThingConfig, toKebabCase } from "./types.ts";

const KEBAB_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Validates all structural, identifier, tick, command, view, event, and text invariants of a `DomainThingConfig`. */
export function validateDomainThingConfig<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string,
	TTexts extends Record<string, DomainTextSpec<TTick, InputSchema["Type"]>>,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>>,
>(config: DomainThingConfig<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents>): void {
	// TODO
}

/** Asserts that `next` keys do not collide with any existing Chord member name in `existing`. */
export function assertNoMemberCollisions(
	thingName: string,
	existing: ReadonlyMap<string, string>,
	next: Readonly<Record<string, unknown>>,
	sourceLabel: string,
): Map<string, string> {
	// TODO
}

/** Validates that all auto-derived worker tool verbs are strictly kebab-case and unique. */
export function validateDomainToolVerbs(
	thingName: string,
	viewKeys: ReadonlyArray<string>,
	commandTags: ReadonlyArray<string>,
	texts: Readonly<Record<string, CompiledDomainTextSpec>>,
): void {
	// TODO
}
