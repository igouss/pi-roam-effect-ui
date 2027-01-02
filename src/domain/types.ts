// Zero-runtime-dependency types for the optional `@alchemy.run/domain` adapter.
// Web and worker modules import from here so they never pull `@alchemy.run/domain/*`.

import type {
	AnyKind,
	Contract,
	EventDeclaration,
	JsonValue,
	MessageData,
	Method,
	Role,
	Schema as PiSchema,
	StringSchema,
	ThingId,
	ThingKind,
	ThingValue,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as ContextTag from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PiJsonValueSchema, PiPersonIdSchema, PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";

/** Persisted SQLite snapshot shape for `defineDomainThing` (`ThingValue`-compatible strict JSON). */
export const StoredDomainSnapshotSchema = Schema.Struct({
	storeVersion: Schema.Int,
	version: Schema.Int,
	state: PiJsonValueSchema,
	views: Schema.Record(Schema.String, PiJsonValueSchema),
});
export type StoredDomainSnapshot = {
	storeVersion: number;
	version: number;
	state: JsonValue;
	views: { [key: string]: JsonValue };
};

/** Caller metadata available inside aggregate `decide` and `transitions` handlers. */
export const ThingCallInfoSchema = Schema.Struct({
	workspace: PiWorkspaceIdSchema,
	thing: PiThingIdSchema,
	callerKind: Schema.Literals(["person", "worker", "server"]),
	person: Schema.optional(PiPersonIdSchema),
	nowUtc: Schema.Number,
});
export type ThingCallInfo = typeof ThingCallInfoSchema.Type;

export class CurrentThingCall extends ContextTag.Service<CurrentThingCall, ThingCallInfo>()(
	"igouss.effect-ui/CurrentThingCall",
) {}

/** Structural equivalent of `@alchemy.run/domain/Aggregate.DecideContext`. */
export interface DomainDecideContext<Id = string> {
	readonly id: Id;
	readonly commandId: string;
	readonly stream: string;
	readonly version: number;
	readonly now: DateTime.Utc;
}

/** Structural equivalent of `@alchemy.run/domain/Aggregate.Envelope`. */
export interface DomainEnvelope<Id = string> {
	readonly id: Id;
	readonly stream: string;
	readonly seq: number;
	readonly at: DateTime.Utc;
	readonly commandId: string;
	readonly correlationId: string;
}

/** Structural equivalent of `@alchemy.run/domain/Aggregate.Transition`. */
export interface DomainTransitionStep<
	State = unknown,
	Cmd = { readonly _tag: string },
	Ev = { readonly _tag: string },
> {
	readonly before: State;
	readonly after: State;
	readonly command: Cmd;
	readonly events: ReadonlyArray<Ev>;
}

/** Structural shape of an `@alchemy.run/domain` Rejection or `Schema.TaggedError` class (matches `@alchemy.run/domain/Rejection.Any`). */
export interface DomainRejectionClass {
	readonly tag?: string | undefined;
	readonly _tag?: string | undefined;
	readonly ast: Schema.Top["ast"];
	// biome-ignore lint/suspicious/noExplicitAny: contravariant constructor signature for structural class matching
	new (...args: any[]): { readonly _tag: string };
}

/** Structural shape of an `@alchemy.run/domain` Event class. */
export interface DomainEventClass {
	readonly tag: string;
	readonly ast: Schema.Top["ast"];
	// biome-ignore lint/suspicious/noExplicitAny: contravariant constructor signature for structural class matching
	new (...args: any[]): { readonly _tag: string };
}

/** Structural shape of an `@alchemy.run/domain` Command class (matches `@alchemy.run/domain/Command.Any`). */
export interface DomainCommandClass {
	readonly tag: string;
	readonly fields?: Schema.Struct.Fields | undefined;
	readonly events: ReadonlyArray<DomainEventClass>;
	readonly rejects: ReadonlyArray<DomainRejectionClass>;
	readonly reply: Schema.Top | undefined;
	readonly annotations?: { readonly description?: string } | undefined;
	// biome-ignore lint/suspicious/noExplicitAny: contravariant constructor signature for structural class matching
	new (...args: any[]): { readonly _tag: string };
}

/** Structural handler map matching `@alchemy.run/domain`'s contravariant `AnyHandlers`. */
export type DomainHandlerMap = Readonly<Record<string, ((...args: never[]) => unknown) | undefined>>;

/** Structural shape of an `@alchemy.run/domain` Aggregate class (matches `@alchemy.run/domain/Aggregate.Any`). */
export interface DomainAggregateClass {
	readonly aggregateName: string;
	readonly definition: {
		readonly id: Schema.Top;
		readonly state: Schema.Top;
		readonly initial: unknown;
		readonly commands?: ReadonlyArray<DomainCommandClass> | undefined;
		readonly events?: ReadonlyArray<DomainEventClass> | undefined;
		readonly keyOf?: ((cmd: never) => string) | undefined;
		readonly invariants?: DomainHandlerMap | undefined;
		readonly transitions?: DomainHandlerMap | undefined;
		readonly decide?: DomainHandlerMap | undefined;
		readonly evolve: DomainHandlerMap;
		readonly reply?: DomainHandlerMap | undefined;
	};
}

/** Structural shape of an `@alchemy.run/domain` View class (matches `@alchemy.run/domain/View.Any`). */
export interface DomainViewClass {
	readonly viewName: string;
	readonly definition: {
		readonly state?: Schema.Top | undefined;
		readonly initial?: unknown;
		readonly evolve?: Readonly<
			Record<
				string,
				| ((...args: never[]) => unknown)
				| Readonly<Record<string, ((...args: never[]) => unknown) | undefined>>
				| undefined
			>
		> | undefined;
	};
	readonly evolve?: ((state: never, input: never) => unknown) | undefined;
}

/** Extracts the state type of a `DomainViewClass`. */
export type DomainViewStateOf<V> = V extends { readonly "~state": infer St }
	? St
	: V extends { readonly State: infer S extends Schema.Top }
		? S["Type"]
		: V extends { readonly definition: { readonly state: infer S extends Schema.Top } }
			? S["Type"]
			: unknown;

/** Maps a views record to its runtime view state record. */
export type DomainViewsStateOf<Views extends Readonly<Record<string, DomainViewClass>>> = {
	readonly [K in keyof Views]: DomainViewStateOf<Views[K]>;
};

/** Extracts the state type of a `DomainAggregateClass`. */
export type DomainAggregateStateOf<Agg> = Agg extends {
	readonly definition: { readonly state: infer S extends Schema.Top };
}
	? S["Type"]
	: unknown;

/** Extracts the union of command classes handled by `Agg`. */
export type DomainCommandsOf<Agg> = Agg extends {
	readonly definition: { readonly commands?: ReadonlyArray<infer C> };
}
	? C
	: never;

/** Extracts the string literal tag of a command class `C`. */
export type DomainCommandTagOf<C> = C extends { readonly tag: infer T extends string } ? T : never;

type ClassInstanceOf<C> = C extends { readonly Type: infer Inst }
	? Inst
	: // biome-ignore lint/suspicious/noExplicitAny: constructor inference
		C extends abstract new (...args: any[]) => infer Inst
		? Inst
		: never;

/** Extracts the union of rejection instance types declared on command class `C`. */
export type DomainCommandRejectionOf<C> = C extends { readonly rejects: ReadonlyArray<infer R> }
	? ClassInstanceOf<R>
	: never;

/** Extracts the reply type declared on command class `C` (`null` when no reply is declared). */
export type DomainCommandReplyOf<C> = C extends { readonly reply: infer R extends Schema.Top }
	? R["Type"]
	: null;

/** Extracts wire argument fields of command class `C` (omitting `_tag` and the thing's `IdField`). */
export type DomainCommandFieldsOf<C, IdField extends string> = Omit<ClassInstanceOf<C>, "_tag" | IdField>;

/** Extracts the union of all event instance types that `Agg` may emit/evolve. */
export type DomainEventsOf<Agg> =
	| (DomainCommandsOf<Agg> extends infer C
			? C extends { readonly events: ReadonlyArray<infer E> }
				? ClassInstanceOf<E>
				: never
			: never)
	| (Agg extends { readonly definition: { readonly events?: ReadonlyArray<infer X> } }
			? ClassInstanceOf<X>
			: never);

/** Wire outcome union returned by every compiled DomainThing command method. */
export type DomainWireOutcome<Reply = unknown, Rej = unknown> =
	| { readonly _tag: "Accepted"; readonly version: number; readonly reply: Reply }
	| { readonly _tag: "Rejected"; readonly rejection: Rej };

/** Compiled remote Chord `Contract` type preserving exact views, commands, events, ticks, name, and domain metadata. */
export type DomainThingContract<
	FullName extends string,
	V extends number,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string = string,
> = Contract<{
	readonly kind: "remote";
	readonly name: FullName;
	readonly params: {
		readonly workspace: StringSchema<WorkspaceId>;
		readonly thing: StringSchema<ThingId>;
	};
	readonly history: [
		{
			readonly version: `${V}`;
			readonly members: {
				readonly state: { readonly name: StringSchema } & {
					readonly [K in keyof Views]: PiSchema<DomainViewStateOf<Views[K]>>;
				};
				readonly methods: {
					readonly [C in DomainCommandsOf<Agg> as Uncapitalize<DomainCommandTagOf<C>>]: Method<
						PiSchema<DomainCommandFieldsOf<C, IdField>>,
						PiSchema<DomainWireOutcome<DomainCommandReplyOf<C>, DomainCommandRejectionOf<C>>>
					>;
				};
				readonly events: {
					readonly [E in keyof Events]: PiSchema<Events[E]["Type"]>;
				};
			};
			readonly ticks: {
				readonly [T in Ticks]: {
					readonly gives: readonly (
						| (keyof Views & string)
						| Uncapitalize<DomainCommandTagOf<DomainCommandsOf<Agg>>>
						| (keyof Events & string)
					)[];
				};
			};
			readonly changes: never;
		},
	];
	readonly "~domain"?: DomainThingMeta<Agg, Views, Input, Events, IdField, Ticks, Name>;
}>;

/** Typed client error wrapping a domain command rejection. */
export class DomainRejected extends Schema.TaggedError<DomainRejected>()("DomainRejected", {
	command: Schema.String,
	rejection: Schema.Any,
}) {}

/** Typed variant of `DomainRejected` narrowing `rejection` to `Rej`. */
export type DomainRejectedOf<Rej> = Omit<DomainRejected, "rejection"> & {
	readonly rejection: Rej;
};

/** Constructs a typed `DomainRejectedOf<Rej>` without casting. */
export function domainRejected<Rej>(command: string, rejection: Rej): DomainRejectedOf<Rej> {
	return new DomainRejected({ command, rejection }) as DomainRejectedOf<Rej>;
}

export type DomainTickRole =
	| Role
	| { readonly people: Role; readonly agents: Role };

export interface DomainTickConfig {
	readonly label: MessageData;
	readonly atLeast: DomainTickRole;
}

/** Metadata attached to a compiled `DomainThing`. */
export interface DomainThingMeta<
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top = Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>> = Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
	Name extends string = string,
> {
	readonly name: Name;
	readonly aggregate: Agg;
	readonly idField: IdField;
	readonly views: Views;
	readonly inputSchema: Input;
	readonly initialEvents?: ((id: ThingId, input: Input["Type"]) => ReadonlyArray<{ readonly _tag: string }>) | undefined;
	readonly commandMeta: ReadonlyMap<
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
	>;
	readonly viewMeta: ReadonlyMap<
		string,
		{
			readonly cls: DomainViewClass;
			readonly stateSchema: Schema.Top;
			readonly tick: string;
		}
	>;
	readonly events: Events;
	readonly eventTick: string;
	readonly tickNames: ReadonlyArray<Ticks>;
	readonly storeVersion: number;
	readonly migrateStore?: ((raw: unknown, fromVersion: number) => unknown) | undefined;
	readonly storeValue: ThingValue<ThingKind, StoredDomainSnapshot>;
	readonly eventDecls: Readonly<Record<string, EventDeclaration<PiSchema>>>;
}

/** Structural carrier constraint matched by any `ThingKind` compiled with `defineDomainThing`. */
export type DomainThingCarrier<
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top = Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>> = Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
	Name extends string = string,
> = {
	readonly contract: Contract & {
		readonly "~shape"?: {
			readonly "~domain"?: DomainThingMeta<Agg, Views, Input, Events, IdField, Ticks, Name>;
		};
	};
};

/** Extracts the exact `DomainThingMeta` carried by a `defineDomainThing` kind. */
export type DomainMetaOf<K> = K extends {
	readonly contract: { readonly "~shape"?: { readonly "~domain"?: infer M } };
}
	? NonNullable<M>
	: never;

/** A Pi Roam `ThingKind` compiled by `defineDomainThing` (remains directly assignable to Pi Roam's `ThingKind`). */
export type DomainThing<
	FullName extends string = string,
	V extends number = number,
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top = Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>> = Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
	Name extends string = string,
> = ThingKind<
	DomainThingContract<FullName, V, Agg, Views, Input, Events, IdField, Ticks, Name>,
	Input["Type"],
	undefined
>;

const DOMAIN_META_SYMBOL = Symbol.for("igouss.effect-ui/domain-meta/v1");

/** Attaches runtime `DomainThingMeta` to a compiled `ThingKind` (cross-bundle safe via `Symbol.for`). */
export function attachDomainMeta(kind: object, meta: DomainThingMeta<any, any, any, any, any, any, any>): void {
	Object.defineProperty(kind, DOMAIN_META_SYMBOL, { value: meta, enumerable: false });
}

/** Reads the exact typed `DomainThingMeta` of a `defineDomainThing` kind. */
export function domainMetaOf<K extends DomainThingCarrier<any, any, any, any, any, any, any>>(
	kind: K,
): DomainMetaOf<K> {
	const rec = kind as unknown as Record<PropertyKey, unknown>;
	const meta = rec[DOMAIN_META_SYMBOL] ?? rec.domain;
	if (meta === undefined) {
		throw new Error("domainMetaOf: expected a ThingKind created with defineDomainThing");
	}
	return meta as DomainMetaOf<K>;
}

/** Constraint satisfied by any `AnyKind` compiled with `defineDomainThing`. */
export type AnyDomainKind<
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top = Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>> = Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
	Name extends string = string,
> = AnyKind & DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>;

export interface DomainThingParams {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
}
