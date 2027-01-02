// `defineDomainThing`: compiles an `@alchemy.run/domain` Aggregate + Views into
// a standard Pi Roam `ThingKind` with zero duplicated schemas.

import {
	event,
	type EventDeclaration,
	type JsonValue,
	type Method,
	method,
	type Plugin,
	type Schema as PiSchema,
	type ThingId,
	type ThingKind,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { toPiSchema } from "../schema.ts";
import {
	attachDomainMeta,
	type DomainAggregateClass,
	type DomainCommandClass,
	type DomainCommandsOf,
	type DomainCommandTagOf,
	type DomainEventsOf,
	type DomainThingContract,
	type DomainThingMeta,
	type DomainTickConfig,
	type DomainViewClass,
	type StoredDomainSnapshot,
	StoredDomainSnapshotSchema,
} from "./types.ts";

const lowerFirst = (s: string): string => (s.length === 0 ? s : s[0]!.toLowerCase() + s.slice(1));

/** Builds the wire argument struct for a command, omitting `_tag` and the thing's `idField`. */
function buildCommandArgsSchema(cmd: DomainCommandClass, idField: string): Schema.Struct<Schema.Struct.Fields> {
	const fields: Record<string, Schema.Top> = {};
	for (const [k, v] of Object.entries(cmd.fields ?? {})) {
		if (k === "_tag" || k === idField) continue;
		fields[k] = v as Schema.Top;
	}
	return Schema.Struct(fields);
}

/** Builds the `Accepted | Rejected` wire outcome schema for a command. */
function buildCommandOutcomeSchema(cmd: DomainCommandClass): {
	readonly outcome: Schema.Top;
	readonly rejection: Schema.Top | undefined;
} {
	const accepted = Schema.TaggedStruct("Accepted", {
		version: Schema.Int,
		reply: cmd.reply ?? Schema.Null,
	});
	if (cmd.rejects.length === 0) {
		return { outcome: accepted, rejection: undefined };
	}
	const rejectionSchema =
		cmd.rejects.length === 1
			? (cmd.rejects[0] as unknown as Schema.Top)
			: Schema.Union(cmd.rejects as unknown as readonly [Schema.Top, ...Schema.Top[]]);
	const rejected = Schema.TaggedStruct("Rejected", {
		rejection: rejectionSchema,
	});
	return {
		outcome: Schema.Union([accepted, rejected]),
		rejection: rejectionSchema,
	};
}

export interface DefineDomainThingConfig<
	Name extends string,
	V extends number,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Ticks extends Readonly<Record<string, DomainTickConfig>>,
	Events extends Readonly<Record<string, Schema.Top>> = Record<never, never>,
	IdField extends string = string,
> {
	readonly name: Name;
	readonly version?: V | undefined;
	readonly aggregate: Agg;
	readonly idField: IdField;
	readonly views: Views;
	readonly input: Input;
	readonly initialEvents?: ((id: ThingId, input: Input["Type"]) => ReadonlyArray<DomainEventsOf<Agg>>) | undefined;
	/** Who may make one (left out: only its plugin's server code). E.g. `{ atLeast: editor }`. */
	readonly make?: Parameters<Plugin<string>["thing"]>[1]["make"] | undefined;
	readonly seed?: { readonly name: string; readonly input: Input["Type"] } | undefined;
	/** Optional Pi Roam ThingsList row summary declaration (required if `serveDomainThing`'s `rowFacts` returns `summary`). */
	readonly summary?: Parameters<Plugin<string>["thing"]>[1]["summary"] | undefined;
	readonly placeAtLeast?: Parameters<Plugin<string>["thing"]>[1]["placeAtLeast"] | undefined;
	readonly override?: Parameters<Plugin<string>["thing"]>[1]["override"] | undefined;
	readonly appliesOnlyBelow?: Parameters<Plugin<string>["thing"]>[1]["appliesOnlyBelow"] | undefined;
	readonly ticks: Ticks;
	/** Default tick granting all views (defaults to `"read"` or first declared tick). */
	readonly readTick?: (keyof Ticks & string) | undefined;
	/** Default tick granting all commands (defaults to `"edit"` or last declared tick). */
	readonly writeTick?: (keyof Ticks & string) | undefined;
	readonly viewTicks?: Readonly<Partial<Record<keyof Views & string, keyof Ticks & string>>> | undefined;
	readonly commandTicks?:
		| Readonly<Partial<Record<DomainCommandTagOf<DomainCommandsOf<Agg>>, keyof Ticks & string>>>
		| undefined;
	/** Optional declared Chord push event channels. */
	readonly events?: Events | undefined;
	readonly eventTick?: (keyof Ticks & string) | undefined;
	readonly storeVersion?: number | undefined;
	readonly migrateStore?: ((raw: unknown, fromVersion: number) => unknown) | undefined;
}

/**
 * Compiles an `@alchemy.run/domain` Aggregate + Views into a Pi Roam `ThingKind`
 * whose state members, closed method args, wire `Accepted | Rejected` outcomes,
 * events, tick grants, and contract name are preserved in the compiled Chord `Contract`.
 */
export function defineDomainThing<
	P extends string,
	const Name extends string,
	const V extends number = 1,
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top = Schema.Top,
	Ticks extends Readonly<Record<string, DomainTickConfig>> = Readonly<Record<string, DomainTickConfig>>,
	Events extends Readonly<Record<string, Schema.Top>> = Record<never, never>,
	const IdField extends string = string,
>(
	plug: Plugin<P>,
	config: DefineDomainThingConfig<Name, V, Agg, Views, Input, Ticks, Events, IdField>,
): ThingKind<
	DomainThingContract<`${P}.${Name}`, V, Agg, Views, Input, Events, IdField, keyof Ticks & string, Name>,
	Input["Type"],
	undefined
> {
	const tickNames = Object.keys(config.ticks);
	if (tickNames.length === 0) {
		throw new Error(`defineDomainThing("${config.name}"): at least one tick is required`);
	}
	const defaultReadTick = config.readTick ?? (config.ticks.read !== undefined ? "read" : tickNames[0]!);
	const defaultWriteTick =
		config.writeTick ?? (config.ticks.edit !== undefined ? "edit" : tickNames[tickNames.length - 1]!);
	const eventTick = config.eventTick ?? defaultReadTick;

	const givesByTick = new Map<string, string[]>();
	for (const t of tickNames) givesByTick.set(t, []);

	const state: Record<string, PiSchema<unknown>> = {};
	const viewMeta = new Map<
		string,
		{ readonly cls: DomainViewClass; readonly stateSchema: Schema.Top; readonly tick: string }
	>();
	for (const [viewKey, viewCls] of Object.entries(config.views)) {
		const tick = config.viewTicks?.[viewKey] ?? defaultReadTick;
		if (!givesByTick.has(tick)) {
			throw new Error(`defineDomainThing("${config.name}"): unknown view tick "${tick}" for "${viewKey}"`);
		}
		const viewStateSchema = viewCls.definition.state ?? Schema.Unknown;
		state[viewKey] = toPiSchema(viewStateSchema);
		givesByTick.get(tick)!.push(viewKey);
		viewMeta.set(viewKey, { cls: viewCls, stateSchema: viewStateSchema, tick });
	}

	const methods: Record<string, Method<any, any>> = {};
	const commandMeta = new Map<
		string,
		{
			readonly cls: DomainCommandClass;
			readonly methodName: string;
			readonly argsSchema: Schema.Struct<Schema.Struct.Fields>;
			readonly outcomeSchema: Schema.Top;
			readonly replySchema: Schema.Top;
			readonly rejectionSchema: Schema.Top | undefined;
			readonly tick: string;
		}
	>();
	const commandTicksMap = config.commandTicks as Readonly<Record<string, string | undefined>> | undefined;
	for (const cmdCls of config.aggregate.definition.commands ?? []) {
		const methodName = lowerFirst(cmdCls.tag);
		const tick = commandTicksMap?.[cmdCls.tag] ?? defaultWriteTick;
		if (!givesByTick.has(tick)) {
			throw new Error(`defineDomainThing("${config.name}"): unknown command tick "${tick}" for "${cmdCls.tag}"`);
		}
		const argsSchema = buildCommandArgsSchema(cmdCls, config.idField);
		const { outcome, rejection } = buildCommandOutcomeSchema(cmdCls);
		methods[methodName] = method(toPiSchema(argsSchema), toPiSchema(outcome));
		givesByTick.get(tick)!.push(methodName);
		commandMeta.set(cmdCls.tag, {
			cls: cmdCls,
			methodName,
			argsSchema,
			outcomeSchema: outcome,
			replySchema: cmdCls.reply ?? Schema.Null,
			rejectionSchema: rejection,
			tick,
		});
	}

	const eventSchemas: Record<string, PiSchema<unknown>> = {};
	const eventDecls: Record<string, EventDeclaration<PiSchema>> = {};
	const eventsRecord = (config.events ?? {}) as Events;
	for (const [evKey, evSchema] of Object.entries(eventsRecord)) {
		const piEv = toPiSchema(evSchema);
		eventSchemas[evKey] = piEv;
		eventDecls[evKey] = event(piEv);
		givesByTick.get(eventTick)!.push(evKey);
	}

	const compiledTicks: Record<string, unknown> = {};
	for (const [tickName, tickCfg] of Object.entries(config.ticks)) {
		compiledTicks[tickName] = {
			label: tickCfg.label,
			atLeast: tickCfg.atLeast,
			gives: givesByTick.get(tickName) ?? [],
		};
	}

	const kind = plug.thing(config.name, {
		version: config.version ?? 1,
		input: toPiSchema(config.input),
		...(config.make !== undefined ? { make: config.make } : {}),
		...(config.seed !== undefined ? { seed: config.seed } : {}),
		...(config.summary !== undefined ? { summary: config.summary } : {}),
		...(config.placeAtLeast !== undefined ? { placeAtLeast: config.placeAtLeast } : {}),
		...(config.override !== undefined ? { override: config.override } : {}),
		...(config.appliesOnlyBelow !== undefined ? { appliesOnlyBelow: config.appliesOnlyBelow } : {}),
		state,
		methods: methods as any,
		...(Object.keys(eventSchemas).length > 0 ? { events: eventSchemas as any } : {}),
		ticks: compiledTicks as any,
	});

	const initialViews: Record<string, JsonValue> = {};
	for (const [viewKey, viewCls] of Object.entries(config.views)) {
		initialViews[viewKey] = viewCls.definition.initial as JsonValue;
	}
	const storeVersion = config.storeVersion ?? 2;
	const emptySnapshot: StoredDomainSnapshot = {
		storeVersion,
		version: 0,
		state: config.aggregate.definition.initial as JsonValue,
		views: initialViews,
	};

	const storeValue = plug.thingValue(kind as ThingKind, `${config.name}-store`, {
		version: storeVersion,
		schema: toPiSchema(StoredDomainSnapshotSchema) as PiSchema<StoredDomainSnapshot>,
		empty: emptySnapshot,
		migrate: (old: JsonValue, from: number): StoredDomainSnapshot => {
			if (config.migrateStore !== undefined) {
				return config.migrateStore(old, from) as StoredDomainSnapshot;
			}
			// v1 used `unknown()` with the same `{ storeVersion, version, state, views }` JSON shape;
			// v2 typed it with `StoredDomainSnapshotSchema`. Upgrade v1 snapshots in-place.
			if (
				typeof old === "object" &&
				old !== null &&
				!Array.isArray(old) &&
				typeof (old as Record<string, unknown>).version === "number" &&
				"state" in old &&
				typeof (old as Record<string, unknown>).views === "object" &&
				(old as Record<string, unknown>).views !== null &&
				!Array.isArray((old as Record<string, unknown>).views)
			) {
				const rec = old as Record<string, JsonValue>;
				return {
					storeVersion,
					version: rec.version as number,
					state: rec.state as JsonValue,
					views: rec.views as Record<string, JsonValue>,
				};
			}
			return emptySnapshot;
		},
	});

	const domain: DomainThingMeta<Agg, Views, Input, Events, IdField, keyof Ticks & string, Name> = {
		name: config.name,
		aggregate: config.aggregate,
		idField: config.idField,
		views: config.views,
		inputSchema: config.input,
		initialEvents: config.initialEvents as
			| ((id: ThingId, input: Input["Type"]) => ReadonlyArray<{ readonly _tag: string }>)
			| undefined,
		commandMeta,
		viewMeta,
		events: eventsRecord,
		eventTick,
		tickNames: tickNames as Array<keyof Ticks & string>,
		storeVersion,
		migrateStore: config.migrateStore,
		storeValue,
		eventDecls,
	};

	attachDomainMeta(kind, domain);
	return kind as unknown as ThingKind<
		DomainThingContract<`${P}.${Name}`, V, Agg, Views, Input, Events, IdField, keyof Ticks & string, Name>,
		Input["Type"],
		undefined
	>;
}
