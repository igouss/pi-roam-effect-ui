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
	if (tag.length === 0) return tag;
	return tag.charAt(0).toLowerCase() + tag.slice(1);
}

function readCommandFields(cmd: AnyCommand): Record<string, Schema.Top> {
	const raw = (cmd as unknown as { readonly fields?: Record<string, Schema.Top> }).fields;
	return raw ?? {};
}

function readCommandDescription(cmd: AnyCommand): string | undefined {
	const ann = cmd.annotations as { readonly description?: unknown } | undefined;
	return typeof ann?.description === "string" && ann.description.trim().length > 0 ? ann.description : undefined;
}

function buildRejectionUnion(rejects: ReadonlyArray<Schema.Top>): Schema.Top | undefined {
	if (rejects.length === 0) return undefined;
	if (rejects.length === 1) return rejects[0];
	return Schema.Union(rejects as [Schema.Top, ...Schema.Top[]]);
}

function buildOutcomeSchema(replySchema: Schema.Top, rejects: ReadonlyArray<Schema.Top>): Schema.Top {
	const accepted = Schema.TaggedStruct("Accepted", {
		version: Schema.Int,
		reply: replySchema,
	});
	const rejectionUnion = buildRejectionUnion(rejects);
	if (rejectionUnion === undefined) return accepted;
	return Schema.Union([
		accepted,
		Schema.TaggedStruct("Rejected", {
			rejection: rejectionUnion,
		}),
	]);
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
	validateDomainThingConfig(config);
	const tickNames = Object.keys(config.ticks) as Array<TTick>;
	const defaultReadTick = (config.readTick ??
		(tickNames.includes("read" as TTick) ? ("read" as TTick) : tickNames[0])) as TTick;
	const defaultWriteTick = (config.writeTick ??
		(tickNames.includes("edit" as TTick)
			? ("edit" as TTick)
			: tickNames.includes("control" as TTick)
				? ("control" as TTick)
				: defaultReadTick)) as TTick;

	const givesByTick = new Map<TTick, Set<string>>();
	for (const tick of tickNames) {
		givesByTick.set(tick, new Set(config.ticks[tick].gives ?? []));
	}
	const grantMember = (tick: TTick, memberName: string): void => {
		const set = givesByTick.get(tick);
		if (set === undefined) {
			throw new Error(`defineDomainThing("${config.name}"): unknown tick "${tick}" for member "${memberName}".`);
		}
		set.add(memberName);
	};

	// Compile Views -> Chord state members
	const compiledViews: Record<string, DomainViewSpec<AnyView, TTick>> = {};
	const stateMembers: Record<string, PiSchema> = {};
	const viewStateSchemas: Record<string, Schema.Top> = {};

	for (const [viewKey, ViewClass] of Object.entries(config.views)) {
		const stateSchema = ViewClass.definition.state;
		if (stateSchema === undefined) {
			throw new Error(`defineDomainThing("${config.name}"): view "${viewKey}" has no state schema.`);
		}
		const tick = (config.viewTicks?.[viewKey as keyof Views & string] ?? defaultReadTick) as TTick;
		const wireStateSchema = toPiSchema(stateSchema);
		compiledViews[viewKey] = {
			key: viewKey,
			view: ViewClass,
			tick,
			stateSchema,
			wireStateSchema,
			initialState: ViewClass.definition.initial,
		};
		stateMembers[viewKey] = wireStateSchema;
		viewStateSchemas[viewKey] = stateSchema;
		grantMember(tick, viewKey);
	}

	// Compile Commands -> Chord methods returning `Accepted | Rejected`
	const compiledCommands: Record<string, DomainCommandSpec<AnyCommand, TTick>> = {};
	const methodMembers: Record<string, ReturnType<typeof method>> = {};
	const aggCommands = config.aggregate.definition.commands ?? [];

	for (const Cmd of aggCommands) {
		const allFields = readCommandFields(Cmd);
		const argsFields: Record<string, Schema.Top> = {};
		for (const [fieldName, fieldSchema] of Object.entries(allFields)) {
			if (fieldName === "_tag" || fieldName === config.idField) continue;
			argsFields[fieldName] = fieldSchema;
		}
		const argsSchema = Schema.Struct(argsFields);
		const replySchema = Cmd.reply ?? Schema.Null;
		const rejectionSchemas = Cmd.rejects as ReadonlyArray<Schema.Top>;
		const rejectionTags = new Set(
			Cmd.rejects.map(
				(rej) =>
					(rej as unknown as { readonly _tag?: string; readonly tag?: string })._tag ??
					(rej as unknown as { readonly tag?: string }).tag ??
					"",
			),
		);
		const declaredEventTags = new Set(Cmd.events.map((ev) => ev.tag));
		const outcomeSchema = buildOutcomeSchema(replySchema, rejectionSchemas);
		const methodName = camelCaseTag(Cmd.tag);
		const tick = (config.commandTicks?.[Cmd.tag as DomainCommandTagOf<Agg>] ?? defaultWriteTick) as TTick;
		const wireArgsSchema = toPiSchema(argsSchema);
		const wireOutcomeSchema = toPiSchema(outcomeSchema);

		compiledCommands[Cmd.tag] = {
			command: Cmd,
			tag: Cmd.tag,
			methodName,
			tick,
			description: readCommandDescription(Cmd),
			argsFields,
			argsSchema,
			replySchema,
			rejectionSchemas,
			rejectionTags,
			declaredEventTags,
			outcomeSchema,
			wireArgsSchema,
			wireOutcomeSchema,
		};
		methodMembers[methodName] = method(wireArgsSchema, wireOutcomeSchema);
		grantMember(tick, methodName);
	}

	// Compile optional Chord push events
	const compiledEvents: Record<string, DomainEventSpec<Schema.Top, TTick>> = {};
	const eventMembers: Record<string, PiSchema> = {};
	for (const [eventName, spec] of Object.entries(config.events ?? {}) as Array<
		[string, DomainEventSpec<Schema.Top, TTick>]
	>) {
		compiledEvents[eventName] = spec;
		eventMembers[eventName] = toPiSchema(spec.schema);
		if (spec.tick !== undefined) {
			grantMember(spec.tick, eventName);
		}
	}

	// Compile collaborative shared texts (`plugin.text`) -> state/methods/events/ticks
	const compiledTextsBundle = compileDomainTexts(plugin, config.texts, defaultReadTick, defaultWriteTick, grantMember);
	const claimedMembers = assertNoMemberCollisions(
		config.name,
		assertNoMemberCollisions(
			config.name,
			assertNoMemberCollisions(config.name, new Map(), stateMembers, "views"),
			methodMembers,
			"commands",
		),
		eventMembers,
		"events",
	);
	assertNoMemberCollisions(config.name, claimedMembers, compiledTextsBundle.stateMembers, "texts.state");
	assertNoMemberCollisions(config.name, claimedMembers, compiledTextsBundle.methodMembers, "texts.methods");
	assertNoMemberCollisions(config.name, claimedMembers, compiledTextsBundle.eventMembers, "texts.events");
	Object.assign(stateMembers, compiledTextsBundle.stateMembers);
	Object.assign(methodMembers, compiledTextsBundle.methodMembers);
	Object.assign(eventMembers, compiledTextsBundle.eventMembers);
	validateDomainToolVerbs(
		config.name,
		Object.keys(compiledViews),
		Object.keys(compiledCommands),
		compiledTextsBundle.compiledTexts,
	);

	// Merge tick definitions with compiled `gives` lists
	const mergedTicks: Record<string, DomainTickSpec> = {};
	for (const tick of tickNames) {
		const spec = config.ticks[tick];
		const gives = [...(givesByTick.get(tick) ?? [])];
		mergedTicks[tick] = {
			...spec,
			...(gives.length > 0 ? { gives } : {}),
		};
	}

	const inputSchema = (config.input ?? Schema.Struct({})) as InputSchema;
	const wireInputSchema = toPiSchema(inputSchema);

	// biome-ignore lint/suspicious/noExplicitAny: dynamic Pi Roam thing() declaration over compiled schemas
	const kind = (plugin.thing as any)(config.name, {
		version: config.version ?? 1,
		input: wireInputSchema,
		...(config.seed !== undefined ? { seed: config.seed } : {}),
		...(config.make !== undefined ? { make: config.make } : {}),
		...(config.placeAtLeast !== undefined ? { placeAtLeast: config.placeAtLeast } : {}),
		...(config.override !== undefined ? { override: config.override } : {}),
		...(config.appliesOnlyBelow !== undefined ? { appliesOnlyBelow: config.appliesOnlyBelow } : {}),
		...(config.implements !== undefined ? { implements: config.implements } : {}),
		...(config.summary !== undefined ? { summary: config.summary } : {}),
		state: stateMembers,
		methods: methodMembers,
		...(Object.keys(eventMembers).length > 0 ? { events: eventMembers } : {}),
		ticks: mergedTicks,
	});

	const storedRecordSchema = Schema.Struct({
		version: Schema.Int,
		state: config.aggregate.definition.state,
		views: Schema.Struct(viewStateSchemas),
	});
	const wireStoredRecordSchema = toPiSchema(storedRecordSchema);

	const makeEmptyRecord = (): DomainStoredRecord => {
		const initialViews: Record<string, unknown> = {};
		for (const [viewKey, spec] of Object.entries(compiledViews)) {
			initialViews[viewKey] = spec.initialState;
		}
		return {
			version: 0,
			state: config.aggregate.definition.initial,
			views: initialViews,
		};
	};

	const compiledThing: DomainThing<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents> = {
		name: config.name,
		plugin,
		kind,
		contract: kind.contract as Contract,
		aggregate: config.aggregate,
		idField: config.idField,
		inputSchema,
		initialEvents: config.initialEvents,
		views: compiledViews as Readonly<
			Record<keyof Views & string, DomainViewSpec<Views[keyof Views & string], TTick>>
		>,
		commands: compiledCommands,
		events: compiledEvents as Readonly<TEvents>,
		texts: compiledTextsBundle.compiledTexts as Readonly<{
			readonly [K in keyof TTexts & string]: CompiledDomainTextSpec<TTick>;
		}>,
		...(config.implements !== undefined ? { implements: config.implements } : {}),
		...(config.summary !== undefined ? { summary: config.summary } : {}),
		tickNames,
		readTick: defaultReadTick,
		writeTick: defaultWriteTick,
		storeVersion: config.storeVersion ?? 1,
		...(config.migrateStore !== undefined ? { migrateStore: config.migrateStore } : {}),
		storedRecordSchema,
		wireStoredRecordSchema,
		makeEmptyRecord: makeEmptyRecord as () => DomainStoredRecord<AggregateStateOf<Agg>, DomainViewsStateMap<Views>>,
	};
	getThingCodecs(compiledThing as AnyDomainThing);
	for (const cmdSpec of Object.values(compiledCommands)) {
		getCommandCodecs(cmdSpec);
	}
	return compiledThing;
}
