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

function isPositiveSafeInt(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function readCommandFields(cmd: AnyCommand): Record<string, Schema.Top> {
	const raw = (cmd as unknown as { readonly fields?: Record<string, Schema.Top> }).fields;
	return raw ?? {};
}

function camelCaseTagLocal(tag: string): string {
	if (tag.length === 0) return tag;
	return tag.charAt(0).toLowerCase() + tag.slice(1);
}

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
	const label = `defineDomainThing("${config.name}")`;

	if (!KEBAB_ID_RE.test(config.name)) {
		throw new Error(`${label}: name must be non-empty kebab-case (got "${config.name}").`);
	}
	if (config.version !== undefined && !isPositiveSafeInt(config.version)) {
		throw new Error(`${label}: version must be a positive safe integer.`);
	}
	if (config.storeVersion !== undefined && !isPositiveSafeInt(config.storeVersion)) {
		throw new Error(`${label}: storeVersion must be a positive safe integer.`);
	}

	const tickNames = Object.keys(config.ticks) as Array<TTick>;
	if (tickNames.length === 0) {
		throw new Error(`${label}: at least one tick is required.`);
	}
	const tickSet = new Set<string>(tickNames);
	const assertTick = (tick: string, where: string): void => {
		if (!tickSet.has(tick)) {
			throw new Error(`${label}: unknown tick "${tick}" for ${where}.`);
		}
	};

	if (config.readTick !== undefined) assertTick(config.readTick, "readTick");
	if (config.writeTick !== undefined) assertTick(config.writeTick, "writeTick");

	if (config.implements !== undefined && config.placeAtLeast !== undefined) {
		const ifaceName = (config.implements as { readonly name?: unknown }).name;
		if (ifaceName === "pi.machines.machine") {
			throw new Error(`${label}: machine kinds (implements: Machine) must not set placeAtLeast.`);
		}
	}

	if (typeof config.idField !== "string" || config.idField.trim().length === 0) {
		throw new Error(`${label}: idField must be a non-empty string.`);
	}

	const viewEntries = Object.entries(config.views);
	const viewKeys = new Set<string>();
	for (const [viewKey, ViewClass] of viewEntries) {
		if (viewKey.trim().length === 0) {
			throw new Error(`${label}: view key must be non-empty.`);
		}
		viewKeys.add(viewKey);
		const stateSchema = ViewClass?.definition?.state;
		if (!Schema.isSchema(stateSchema)) {
			throw new Error(`${label}: view "${viewKey}" has no valid effect/Schema state.`);
		}
	}
	if (config.viewTicks !== undefined) {
		for (const [viewKey, tick] of Object.entries(config.viewTicks)) {
			if (tick === undefined) continue;
			if (!viewKeys.has(viewKey)) {
				throw new Error(`${label}: viewTicks references unknown view "${viewKey}".`);
			}
			assertTick(tick as string, `view "${viewKey}"`);
		}
	}

	const aggCommands = config.aggregate.definition.commands ?? [];
	const decideMap = config.aggregate.definition.decide as Readonly<Record<string, unknown>> | undefined;
	const commandTags = new Set<string>();
	const methodNames = new Map<string, string>();
	for (const Cmd of aggCommands) {
		commandTags.add(Cmd.tag);
		const fields = readCommandFields(Cmd);
		if (!Object.hasOwn(fields, config.idField)) {
			throw new Error(`${label}: command "${Cmd.tag}" is missing declared idField "${config.idField}".`);
		}
		if (typeof decideMap?.[Cmd.tag] !== "function") {
			throw new Error(
				`${label}: aggregate "${config.aggregate.aggregateName}" is missing a decide handler for command "${Cmd.tag}".`,
			);
		}
		const methodName = camelCaseTagLocal(Cmd.tag);
		const prior = methodNames.get(methodName);
		if (prior !== undefined) {
			throw new Error(
				`${label}: commands "${prior}" and "${Cmd.tag}" collide on Chord method name "${methodName}".`,
			);
		}
		methodNames.set(methodName, Cmd.tag);
	}
	if (config.commandTicks !== undefined) {
		for (const [cmdTag, tick] of Object.entries(config.commandTicks)) {
			if (tick === undefined) continue;
			if (!commandTags.has(cmdTag)) {
				throw new Error(`${label}: commandTicks references unknown command "${cmdTag}".`);
			}
			assertTick(tick as string, `command "${cmdTag}"`);
		}
	}

	if (config.events !== undefined) {
		for (const [eventName, spec] of Object.entries(config.events) as Array<
			[string, DomainEventSpec<Schema.Top, TTick>]
		>) {
			if (eventName.trim().length === 0) {
				throw new Error(`${label}: event name must be non-empty.`);
			}
			if (!Schema.isSchema(spec.schema)) {
				throw new Error(`${label}: event "${eventName}" schema must be an effect/Schema instance.`);
			}
			if (spec.tick !== undefined) {
				assertTick(spec.tick, `event "${eventName}"`);
			}
		}
	}

	if (config.texts !== undefined) {
		for (const [short, spec] of Object.entries(config.texts) as Array<
			[string, DomainTextSpec<TTick, InputSchema["Type"]>]
		>) {
			if (!KEBAB_ID_RE.test(short)) {
				throw new Error(`${label}: text short name "${short}" must be non-empty kebab-case.`);
			}
			if (spec.maxLength !== undefined && !isPositiveSafeInt(spec.maxLength)) {
				throw new Error(`${label}: text "${short}" maxLength must be a positive safe integer.`);
			}
			if (spec.readTick !== undefined) assertTick(spec.readTick, `text "${short}" readTick`);
			if (spec.writeTick !== undefined) assertTick(spec.writeTick, `text "${short}" writeTick`);
		}
	}
}

/** Asserts that `next` keys do not collide with any existing Chord member name in `existing`. */
export function assertNoMemberCollisions(
	thingName: string,
	existing: ReadonlyMap<string, string>,
	next: Readonly<Record<string, unknown>>,
	sourceLabel: string,
): Map<string, string> {
	const merged = new Map(existing);
	for (const key of Object.keys(next)) {
		const prior = merged.get(key);
		if (prior !== undefined) {
			throw new Error(
				`defineDomainThing("${thingName}"): Chord member "${key}" from ${sourceLabel} collides with ${prior}.`,
			);
		}
		merged.set(key, sourceLabel);
	}
	return merged;
}

/** Validates that all auto-derived worker tool verbs are strictly kebab-case and unique. */
export function validateDomainToolVerbs(
	thingName: string,
	viewKeys: ReadonlyArray<string>,
	commandTags: ReadonlyArray<string>,
	texts: Readonly<Record<string, CompiledDomainTextSpec>>,
): void {
	const seen = new Map<string, string>();
	const claim = (verb: string, source: string): void => {
		if (!KEBAB_ID_RE.test(verb)) {
			throw new Error(
				`defineDomainThing("${thingName}"): derived tool verb "${verb}" (${source}) is not kebab-case.`,
			);
		}
		const prior = seen.get(verb);
		if (prior !== undefined) {
			throw new Error(
				`defineDomainThing("${thingName}"): derived tool verb "${verb}" collides between ${prior} and ${source}.`,
			);
		}
		seen.set(verb, source);
	};
	for (const viewKey of viewKeys) claim(`get-${toKebabCase(viewKey)}`, `view "${viewKey}"`);
	for (const cmdTag of commandTags) claim(toKebabCase(cmdTag), `command "${cmdTag}"`);
	for (const spec of Object.values(texts)) {
		if (!spec.exposeMethods) continue;
		const slug = toKebabCase(spec.short);
		claim(`read-${slug}`, `text "${spec.short}"`);
		claim(`write-${slug}`, `text "${spec.short}"`);
		claim(`edit-${slug}`, `text "${spec.short}"`);
	}
}
