// Full-stack `@alchemy.run/domain` -> Pi Roam `ThingKind` compiler.
// Author aggregates, tagged-union states, commands, rejections, and views ONCE
// in `domain.ts`; `defineDomainThing` compiles Chord schemas, tick grants,
// outcome unions (`Accepted | Rejected`), and re-exports `executeDomainCommand`.

import type { Any as AnyAggregate } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyCommand } from "@alchemy.run/domain/Command";
import type { Any as AnyView } from "@alchemy.run/domain/View";
import {
	type Contract,
	type MessageData,
	method,
	type Schema as PiSchema,
	type Plugin,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { toPiSchema } from "../schema.ts";

export {
	type DomainCallContextInfo,
	DomainInvariantViolation,
	type ExecutedDomainCommand,
	executeDomainCommand,
	foldDomainEvents,
} from "./execute.ts";

export function camelCaseTag(tag: string): string {
	if (tag.length === 0) return tag;
	return tag.charAt(0).toLowerCase() + tag.slice(1);
}

/** Converts `ConfigureSmokeDoc` or `smoke_doc` -> `configure-smoke-doc` / `smoke-doc`. */
export function toKebabCase(input: string): string {
	return input
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
		.replace(/[_\s]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.toLowerCase();
}

export interface DomainTickSpec {
	readonly label: MessageData;
	readonly for?: "all" | "people" | "agents" | undefined;
	readonly atLeast?: unknown;
	readonly here?: boolean | undefined;
	readonly gives?: readonly string[] | undefined;
}

export interface DomainEventSpec<TSchema extends Schema.Top = Schema.Top, TTick extends string = string> {
	readonly schema: TSchema;
	readonly tick?: TTick | undefined;
}

export interface DomainCommandSpec<Cmd extends AnyCommand = AnyCommand, TTick extends string = string> {
	readonly command: Cmd;
	readonly tag: string;
	readonly methodName: string;
	readonly tick: TTick;
	readonly description?: string | undefined;
	readonly argsFields: Record<string, Schema.Top>;
	readonly argsSchema: Schema.Struct<Record<string, Schema.Top>>;
	readonly replySchema: Schema.Top;
	readonly rejectionSchemas: ReadonlyArray<Schema.Top>;
	readonly rejectionTags: ReadonlySet<string>;
	readonly declaredEventTags: ReadonlySet<string>;
	readonly outcomeSchema: Schema.Top;
	readonly wireArgsSchema: PiSchema;
	readonly wireOutcomeSchema: PiSchema;
}

export interface DomainViewSpec<V extends AnyView = AnyView, TTick extends string = string> {
	readonly key: string;
	readonly view: V;
	readonly tick: TTick;
	readonly stateSchema: Schema.Top;
	readonly wireStateSchema: PiSchema;
	readonly initialState: unknown;
}

export interface DomainStoredRecord<
	TState = unknown,
	TViews extends Record<string, unknown> = Record<string, unknown>,
> {
	readonly version: number;
	readonly state: TState;
	readonly views: TViews;
}

export type DomainCommandOutcome<TReply = unknown, TRejection = unknown> =
	| { readonly _tag: "Accepted"; readonly version: number; readonly reply: TReply }
	| { readonly _tag: "Rejected"; readonly rejection: TRejection };

export interface DomainThingConfig<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string = string,
> {
	readonly name: string;
	readonly aggregate: Agg;
	readonly idField: IdField;
	readonly views: Views;
	readonly ticks: Record<TTick, DomainTickSpec>;
	readonly readTick?: TTick | undefined;
	readonly writeTick?: TTick | undefined;
	readonly commandTicks?: Partial<Record<string, TTick>> | undefined;
	readonly viewTicks?: Partial<Record<keyof Views & string, TTick>> | undefined;
	readonly input?: InputSchema | undefined;
	readonly initialEvents?: ((id: string, input: InputSchema["Type"]) => ReadonlyArray<unknown>) | undefined;
	readonly seed?: { readonly name: string; readonly input: InputSchema["Encoded"] } | undefined;
	readonly make?: unknown;
	readonly placeAtLeast?: unknown;
	readonly override?: boolean | undefined;
	readonly appliesOnlyBelow?: boolean | undefined;
	readonly version?: number | undefined;
	readonly events?: Record<string, DomainEventSpec<Schema.Top, TTick>> | undefined;
}

export interface DomainThing<
	Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
	TTick extends string = string,
	InputSchema extends Schema.Top = Schema.Top,
	IdField extends string = string,
> {
	readonly name: string;
	// biome-ignore lint/suspicious/noExplicitAny: accepts any Pi Roam plugin instance regardless of name literal
	readonly plugin: Plugin<any>;
	// biome-ignore lint/suspicious/noExplicitAny: Pi Roam ThingKind variance across dynamic domain compilation
	readonly kind: any;
	readonly contract: Contract;
	readonly aggregate: Agg;
	readonly idField: IdField;
	readonly inputSchema: InputSchema;
	readonly initialEvents?: ((id: string, input: InputSchema["Type"]) => ReadonlyArray<unknown>) | undefined;
	readonly views: Readonly<Record<keyof Views & string, DomainViewSpec<Views[keyof Views & string], TTick>>>;
	readonly commands: Readonly<Record<string, DomainCommandSpec<AnyCommand, TTick>>>;
	readonly events: Readonly<Record<string, DomainEventSpec<Schema.Top, TTick>>>;
	readonly tickNames: ReadonlyArray<TTick>;
	readonly readTick: TTick;
	readonly writeTick: TTick;
	readonly storedRecordSchema: Schema.Struct<{
		readonly version: Schema.Int;
		readonly state: Schema.Top;
		readonly views: Schema.Struct<Record<string, Schema.Top>>;
	}>;
	readonly wireStoredRecordSchema: PiSchema;
	readonly makeEmptyRecord: () => DomainStoredRecord;
}

/** Loose structural alias accepting any compiled `DomainThing` regardless of concrete aggregate/view/input generics. */
// biome-ignore lint/suspicious/noExplicitAny: variance boundary for generic server/worker/test helpers
export type AnyDomainThing = DomainThing<any, any, any, any, any>;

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
>(
	// biome-ignore lint/suspicious/noExplicitAny: accepts any Pi Roam plugin instance regardless of name literal
	plugin: Plugin<any>,
	config: DomainThingConfig<Agg, Views, TTick, InputSchema, IdField>,
): DomainThing<Agg, Views, TTick, InputSchema, IdField> {
	const tickNames = Object.keys(config.ticks) as Array<TTick>;
	if (tickNames.length === 0) {
		throw new Error(`defineDomainThing("${config.name}"): at least one tick is required.`);
	}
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
		const tick = (config.commandTicks?.[Cmd.tag] ?? defaultWriteTick) as TTick;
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
	for (const [eventName, spec] of Object.entries(config.events ?? {})) {
		compiledEvents[eventName] = spec;
		eventMembers[eventName] = toPiSchema(spec.schema);
		if (spec.tick !== undefined) {
			grantMember(spec.tick, eventName);
		}
	}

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

	return {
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
		events: compiledEvents,
		tickNames,
		readTick: defaultReadTick,
		writeTick: defaultWriteTick,
		storedRecordSchema,
		wireStoredRecordSchema,
		makeEmptyRecord,
	};
}
