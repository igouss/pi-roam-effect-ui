// Canonical type definitions and end-to-end generic extractors for `@alchemy.run/domain`
// compiled into Pi Roam `ThingKind`s. Shared by `src/domain/*`, `src/server/*`,
// `src/web/*`, and `src/testing/*` so zero command/event/view types are duplicated.

import type {
	EventOf as AggregateEventOf,
	IdOf as AggregateIdOf,
	StateOf as AggregateStateOf,
	Any as AnyAggregate,
	InstanceOf,
} from "@alchemy.run/domain/Aggregate";
import type { Any as AnyCommand } from "@alchemy.run/domain/Command";
import type { Any as AnyView, StateOf as ViewStateOf } from "@alchemy.run/domain/View";

export type { AggregateStateOf, AnyAggregate, AnyView, ViewStateOf };

import type {
	Contract,
	DefinedSummary,
	JsonValue,
	MessageData,
	Schema as PiSchema,
	Plugin,
	ThingInterface,
} from "@earendil-works/pi-roam/v1";
import type * as Schema from "effect/Schema";
import type { CompiledDomainTextSpec, DomainTextSpec } from "./texts.ts";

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

// ---------------------------------------------------------------------------
// Canonical command/event/view type extractors
// ---------------------------------------------------------------------------

export type DomainCommandsTuple<Agg extends AnyAggregate> = Agg["definition"]["commands"] extends ReadonlyArray<infer C>
	? ReadonlyArray<C>
	: readonly [];

export type DomainCommandUnion<Agg extends AnyAggregate> = DomainCommandsTuple<Agg>[number];

export type DomainCommandTagOf<Agg extends AnyAggregate> = DomainCommandUnion<Agg> extends {
	readonly tag: infer T extends string;
}
	? T
	: never;

export type DomainCommandByTag<Agg extends AnyAggregate, Tag extends string> = Extract<
	DomainCommandUnion<Agg>,
	{ readonly tag: Tag }
>;

export type DomainCommandFieldsOf<Agg extends AnyAggregate, Tag extends string, IdField extends string> = Omit<
	InstanceOf<DomainCommandByTag<Agg, Tag>>,
	"_tag" | IdField
>;

export type DomainCommandReplyOf<Cmd> = Cmd extends { readonly reply: infer R }
	? R extends Schema.Top
		? R["Type"]
		: null
	: null;

export type DomainCommandRejectionOf<Cmd> = Cmd extends { readonly rejects: infer R }
	? R extends readonly []
		? never
		: R extends ReadonlyArray<infer Rej>
			? InstanceOf<Rej>
			: never
	: never;

export type DomainViewsStateMap<Views extends Record<string, AnyView>> = {
	readonly [K in keyof Views & string]: ViewStateOf<Views[K]>;
};

export interface DomainThingConfig<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string = string,
	TTexts extends Record<string, DomainTextSpec<TTick, InputSchema["Type"]>> = Record<never, never>,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>> = Record<never, never>,
> {
	readonly name: string;
	readonly aggregate: Agg;
	readonly idField: IdField;
	readonly views: Views;
	readonly ticks: Record<TTick, DomainTickSpec>;
	readonly readTick?: TTick | undefined;
	readonly writeTick?: TTick | undefined;
	readonly commandTicks?: Partial<Record<DomainCommandTagOf<Agg>, TTick>> | undefined;
	readonly viewTicks?: Partial<Record<keyof Views & string, TTick>> | undefined;
	readonly input?: InputSchema | undefined;
	readonly initialEvents?:
		| ((id: AggregateIdOf<Agg>, input: InputSchema["Type"]) => ReadonlyArray<AggregateEventOf<Agg>>)
		| undefined;
	readonly seed?: { readonly name: string; readonly input: InputSchema["Encoded"] } | undefined;
	readonly make?: unknown;
	readonly placeAtLeast?: unknown;
	readonly override?: boolean | undefined;
	readonly appliesOnlyBelow?: boolean | undefined;
	readonly version?: number | undefined;
	readonly storeVersion?: number | undefined;
	readonly migrateStore?: ((old: JsonValue, fromVersion: number) => JsonValue) | undefined;
	readonly events?: TEvents | undefined;
	readonly texts?: TTexts | undefined;
	readonly implements?: ThingInterface | undefined;
	readonly summary?: DefinedSummary | undefined;
}

export interface DomainThing<
	Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
	TTick extends string = string,
	InputSchema extends Schema.Top = Schema.Top,
	IdField extends string = string,
	TTexts extends Record<string, DomainTextSpec<TTick, InputSchema["Type"]>> = Record<
		string,
		DomainTextSpec<TTick, InputSchema["Type"]>
	>,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>> = Record<
		string,
		DomainEventSpec<Schema.Top, TTick>
	>,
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
	readonly initialEvents?:
		| ((id: AggregateIdOf<Agg>, input: InputSchema["Type"]) => ReadonlyArray<AggregateEventOf<Agg>>)
		| undefined;
	readonly views: Readonly<Record<keyof Views & string, DomainViewSpec<Views[keyof Views & string], TTick>>>;
	readonly commands: Readonly<Record<string, DomainCommandSpec<AnyCommand, TTick>>>;
	readonly events: Readonly<TEvents>;
	readonly texts: Readonly<{ readonly [K in keyof TTexts & string]: CompiledDomainTextSpec<TTick> }>;
	readonly implements?: ThingInterface | undefined;
	readonly summary?: DefinedSummary | undefined;
	readonly tickNames: ReadonlyArray<TTick>;
	readonly readTick: TTick;
	readonly writeTick: TTick;
	readonly storeVersion: number;
	readonly migrateStore?: ((old: JsonValue, fromVersion: number) => JsonValue) | undefined;
	readonly storedRecordSchema: Schema.Struct<{
		readonly version: Schema.Int;
		readonly state: Schema.Top;
		readonly views: Schema.Struct<Record<string, Schema.Top>>;
	}>;
	readonly wireStoredRecordSchema: PiSchema;
	readonly makeEmptyRecord: () => DomainStoredRecord<AggregateStateOf<Agg>, DomainViewsStateMap<Views>>;
}

/** Loose structural alias accepting any compiled `DomainThing` regardless of concrete aggregate/view/input generics. */
// biome-ignore lint/suspicious/noExplicitAny: variance boundary for generic server/worker/test helpers
export type AnyDomainThing = DomainThing<any, any, any, any, any, any, any>;

export type DomainStateOf<DT extends AnyDomainThing> = AggregateStateOf<DT["aggregate"]>;
export type DomainViewsStateOf<DT extends AnyDomainThing> = {
	readonly [K in keyof DT["views"] & string]: ViewStateOf<DT["views"][K]["view"]>;
};
export type DomainInputOf<DT extends AnyDomainThing> = DT["inputSchema"]["Type"];
export type DomainEventOf<DT extends AnyDomainThing> = AggregateEventOf<DT["aggregate"]>;
export type DomainRecordOf<DT extends AnyDomainThing> = DomainStoredRecord<DomainStateOf<DT>, DomainViewsStateOf<DT>>;
export type DomainTextNameOf<DT extends AnyDomainThing> = keyof DT["texts"] & string;
export type DomainEventMemberOf<DT extends AnyDomainThing> = keyof DT["events"] & string;

export type DomainCommandInputFor<
	DT extends AnyDomainThing,
	Tag extends DomainCommandTagOf<DT["aggregate"]>,
> = DomainCommandFieldsOf<DT["aggregate"], Tag, DT["idField"]>;

export type DomainCommandReplyFor<
	DT extends AnyDomainThing,
	Tag extends DomainCommandTagOf<DT["aggregate"]>,
> = DomainCommandReplyOf<DomainCommandByTag<DT["aggregate"], Tag>>;

export type DomainCommandRejectionFor<
	DT extends AnyDomainThing,
	Tag extends DomainCommandTagOf<DT["aggregate"]>,
> = DomainCommandRejectionOf<DomainCommandByTag<DT["aggregate"], Tag>>;

export type DomainCommandOutcomeFor<DT extends AnyDomainThing, Tag extends DomainCommandTagOf<DT["aggregate"]>> = [
	DomainCommandRejectionFor<DT, Tag>,
] extends [never]
	? { readonly _tag: "Accepted"; readonly version: number; readonly reply: DomainCommandReplyFor<DT, Tag> }
	: DomainCommandOutcome<DomainCommandReplyFor<DT, Tag>, DomainCommandRejectionFor<DT, Tag>>;

export type DomainEventPayloadOf<
	DT extends AnyDomainThing,
	K extends DomainEventMemberOf<DT>,
> = DT["events"][K] extends DomainEventSpec<infer S, string> ? S["Type"] : unknown;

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
