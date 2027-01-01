// Zero-runtime-dependency types for the optional `@alchemy.run/domain` adapter.
// Web and worker modules import from here so they never pull `@alchemy.run/domain/*`.

import type {
	Contract,
	EventDeclaration,
	JsonValue,
	MessageData,
	Role,
	ThingId,
	ThingKind,
	ThingValue,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as ContextTag from "effect/Context";
import * as Schema from "effect/Schema";
import { PiPersonIdSchema, PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";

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

/** Structural shape of an `@alchemy.run/domain` Rejection class. */
export interface DomainRejectionClass {
	readonly tag: string;
	readonly ast: Schema.Top["ast"];
	new (fields?: any): { readonly _tag: string };
}

/** Structural shape of an `@alchemy.run/domain` Event class. */
export interface DomainEventClass {
	readonly tag: string;
	readonly ast: Schema.Top["ast"];
	new (fields?: any): { readonly _tag: string };
}

/** Structural shape of an `@alchemy.run/domain` Command class. */
export interface DomainCommandClass {
	readonly tag: string;
	readonly fields: Schema.Struct.Fields;
	readonly events: ReadonlyArray<DomainEventClass>;
	readonly rejects: ReadonlyArray<DomainRejectionClass>;
	readonly reply: Schema.Top;
	readonly annotations?: { readonly description?: string } | undefined;
	new (fields: any): { readonly _tag: string };
}

/** Structural shape of an `@alchemy.run/domain` Aggregate class. */
export interface DomainAggregateClass {
	readonly aggregateName: string;
	readonly definition: {
		readonly id: Schema.Top;
		readonly state: Schema.Top;
		readonly initial: unknown;
		readonly commands: ReadonlyArray<DomainCommandClass>;
		readonly keyOf?: ((cmd: any) => string) | undefined;
		readonly invariants?: Readonly<Record<string, (state: any) => boolean>> | undefined;
		readonly transitions?: Readonly<Record<string, (prev: any, next: any) => unknown>> | undefined;
		readonly decide: Readonly<Record<string, (state: any, cmd: any, ctx?: any) => unknown>>;
		readonly evolve: Readonly<Record<string, (state: any, event: any, env?: any) => any>>;
		readonly reply?: Readonly<Record<string, (state: any, events: ReadonlyArray<any>, cmd: any) => any>> | undefined;
	};
}

/** Structural shape of an `@alchemy.run/domain` View class. */
export interface DomainViewClass {
	readonly viewName: string;
	readonly definition: {
		readonly state?: Schema.Top | undefined;
		readonly initial?: unknown;
		readonly evolve?: Readonly<Record<string, any>> | undefined;
	};
	readonly evolve?: ((state: any, input: any) => any) | undefined;
}

/** Wire outcome union returned by every compiled DomainThing command method. */
export type DomainWireOutcome<Reply = unknown, Rej = unknown> =
	| { readonly _tag: "Accepted"; readonly version: number; readonly reply: Reply }
	| { readonly _tag: "Rejected"; readonly rejection: Rej };

/** Typed client error wrapping a domain command rejection. */
export class DomainRejected extends Schema.TaggedError<DomainRejected>()("DomainRejected", {
	command: Schema.String,
	rejection: Schema.Any,
}) {}

/** Typed variant of `DomainRejected` narrowing `rejection` to `Rej`. */
export type DomainRejectedOf<Rej> = Omit<DomainRejected, "rejection"> & {
	readonly rejection: Rej;
};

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
> {
	readonly name: string;
	readonly aggregate: Agg;
	readonly idField: IdField;
	readonly views: Views;
	readonly inputSchema: Input;
	readonly initialEvents?: ((id: string, input: any) => ReadonlyArray<{ readonly _tag: string }>) | undefined;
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
	readonly storeValue: ThingValue<ThingKind<Contract, any, unknown>, JsonValue>;
	readonly eventDecls: Readonly<Record<string, EventDeclaration<any>>>;
}

/** A Pi Roam `ThingKind` enriched with its compiled `@alchemy.run/domain` metadata. */
export type DomainThing<
	K extends ThingKind<Contract, any, unknown> = ThingKind,
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top = Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>> = Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
> = K & {
	readonly domain: DomainThingMeta<Agg, Views, Input, Events, IdField, Ticks>;
};

export interface DomainThingParams {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
}
