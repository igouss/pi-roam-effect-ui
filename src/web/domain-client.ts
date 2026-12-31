// Client-side Effect UI `Query.StreamService` and `Command.Service` generator
// for a `DomainThing`. Preserves full end-to-end static types from
// `@alchemy.run/domain` Aggregates, Views, Commands, Replies, and Rejections,
// with optional native Effect UI `Query.patch` optimistic updates.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import type * as Subscription from "effect/ui/Subscription";
import { PiChord } from "../chord.ts";
import { getCommandCodecs } from "../domain/codecs.ts";
import { predictDomainViewState } from "../domain/predict.ts";
import type { DomainTextSpec } from "../domain/texts.ts";
import type {
	AggregateStateOf,
	AnyAggregate,
	AnyDomainThing,
	AnyView,
	DomainCommandByTag,
	DomainCommandFieldsOf,
	DomainCommandRejectionOf,
	DomainCommandReplyOf,
	DomainCommandSpec,
	DomainCommandTagOf,
	DomainEventSpec,
	DomainThing,
	DomainViewSpec,
	ViewStateOf,
} from "../domain/types.ts";
import {
	type ChordCommandError,
	ChordCommandErrorSchema,
	type ChordQueryError,
	ChordQueryErrorSchema,
	classifyChordError,
} from "../errors.ts";
import { defineChordSubscription } from "../subscription.ts";
import {
	buildDomainThingTexts,
	type DomainTextReplacement,
	type DomainTextSnapshot,
	type DomainTextWritten,
	type DomainThingTextClient,
	type DomainThingTextProvidedServices,
	type DomainThingTextsMap,
} from "./domain-texts-client.ts";

export type {
	DomainTextReplacement,
	DomainTextSnapshot,
	DomainTextWritten,
	DomainThingTextClient,
	DomainThingTextsMap,
};

export interface DomainCommandRejected<TRejection = unknown> {
	readonly _tag: "DomainRejected";
	readonly command: string;
	readonly rejection: TRejection;
}

export type DomainCommandFailure<TRejection = unknown> = [TRejection] extends [never]
	? ChordCommandError
	: DomainCommandRejected<TRejection> | ChordCommandError;

export const isDomainCommandRejected = (
	error: unknown,
): error is DomainCommandRejected<Record<string, unknown> & { readonly _tag: string }> =>
	{
	// TODO
};

export interface DomainViewSnapshot<TData, TTick extends string = string> {
	readonly data: TData;
	readonly can: Readonly<Record<TTick, boolean>>;
}

export interface DomainCommandSuccess<TReply = unknown> {
	readonly version: number;
	readonly reply: TReply;
}

type DomainThingArgsSchema = Schema.Struct<{
	readonly workspace: typeof Schema.String;
	readonly thing: typeof Schema.String;
}>;

export type DomainViewSnapshotSchema<TData, TTick extends string> = Schema.Codec<
	DomainViewSnapshot<TData, TTick>,
	unknown
>;

export interface DomainQueryServiceId<K extends string> {
	readonly "~pi-roam/DomainQuery": K;
}

export interface DomainCommandServiceId<Tag extends string> {
	readonly "~pi-roam/DomainCommand": Tag;
}

type DomainCommandArgsOf<Agg extends AnyAggregate, Tag extends string, IdField extends string> = {
	readonly workspace: string;
	readonly thing: string;
} & DomainCommandFieldsOf<Agg, Tag, IdField>;

export type DomainThingQueryService<K extends string, TData, TTick extends string> = Query.StreamService<
	DomainQueryServiceId<K>,
	string,
	DomainThingArgsSchema,
	DomainViewSnapshotSchema<TData, TTick>,
	typeof ChordQueryErrorSchema
>;

export type DomainThingCommandService<
	Agg extends AnyAggregate,
	Tag extends string,
	IdField extends string,
> = Command.Service<
	DomainCommandServiceId<Tag>,
	string,
	DomainCommandArgsOf<Agg, Tag, IdField>,
	Schema.Codec<DomainCommandSuccess<DomainCommandReplyOf<DomainCommandByTag<Agg, Tag>>>, unknown>,
	false,
	Schema.Codec<DomainCommandFailure<DomainCommandRejectionOf<DomainCommandByTag<Agg, Tag>>>, unknown>,
	"workspace" | "thing"
>;

export type DomainThingOptimisticCommandSpec<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	Tag extends DomainCommandTagOf<Agg>,
	IdField extends string,
> =
	| "predict"
	| {
			readonly [VKey in keyof Views & string]?: (
				current: ViewStateOf<Views[VKey]>,
				args: DomainCommandArgsOf<Agg, Tag, IdField>,
			) => ViewStateOf<Views[VKey]>;
	  };

export type DomainThingOptimisticPatches<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	IdField extends string,
> =
	| "predict"
	| {
			readonly [Tag in DomainCommandTagOf<Agg>]?: DomainThingOptimisticCommandSpec<Agg, Views, Tag, IdField>;
	  };

export interface DomainThingWebOptions<
	Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
	IdField extends string = string,
> {
	readonly mode?: Command.Mode | undefined;
	readonly optimistic?: DomainThingOptimisticPatches<Agg, Views, IdField> | undefined;
	readonly predictState?:
		| (<VKey extends keyof Views & string>(
				viewData: ViewStateOf<Views[VKey]>,
				viewKey: VKey,
		  ) => AggregateStateOf<Agg> | undefined)
		| undefined;
}

type DomainThingQueriesMap<Views extends Record<string, AnyView>, TTick extends string> = {
	readonly [K in keyof Views & string]: DomainThingQueryService<K, ViewStateOf<Views[K]>, TTick>;
};

type DomainThingCommandsMap<Agg extends AnyAggregate, IdField extends string> = {
	readonly [Tag in DomainCommandTagOf<Agg>]: DomainThingCommandService<Agg, Tag, IdField>;
};

export type DomainThingSubscriptionsMap<TEvents extends Record<string, DomainEventSpec<Schema.Top, string>>> = {
	readonly [E in keyof TEvents & string]: <Msg>(
		args: { readonly workspace: string; readonly thing: string },
		onEvent: (payload: TEvents[E] extends DomainEventSpec<infer S, string> ? S["Type"] : unknown) => Msg,
		options?: { readonly onError?: ((error: ChordQueryError) => Msg | undefined) | undefined },
	) => Subscription.Subscription<Msg, PiChord>;
};

type DomainThingProvidedServices<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	IdField extends string,
	TTexts extends Record<string, DomainTextSpec<string, unknown>> = Record<never, never>,
> =
	| DomainQueryServiceId<keyof Views & string>
	| (DomainCommandServiceId<DomainCommandTagOf<Agg> & string> & (IdField extends string ? unknown : never))
	| DomainThingTextProvidedServices<TTexts>;

export interface DomainThingWebClient<
	Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
	TTick extends string = string,
	IdField extends string = string,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>> = Record<
		string,
		DomainEventSpec<Schema.Top, TTick>
	>,
	TTexts extends Record<string, DomainTextSpec<TTick, unknown>> = Record<never, never>,
> {
	readonly queries: DomainThingQueriesMap<Views, TTick>;
	readonly commands: DomainThingCommandsMap<Agg, IdField>;
	readonly subscriptions: DomainThingSubscriptionsMap<TEvents>;
	readonly texts: DomainThingTextsMap<TTexts, TTick>;
	readonly layer: Layer.Layer<DomainThingProvidedServices<Agg, Views, IdField, TTexts>, never, PiChord>;
}

interface BuiltQueryEntry {
	readonly service: Query.StreamService<
		unknown,
		string,
		DomainThingArgsSchema,
		Schema.Top,
		typeof ChordQueryErrorSchema
	>;
	readonly layer: Layer.Layer<unknown, never, PiChord>;
}

type RawOptimisticCommandSpec =
	| "predict"
	| Readonly<Record<string, (current: unknown, args: Record<string, unknown>) => unknown>>;

// Memoize canonical `Query.StreamService` entries and default web clients per
// `DomainThing` instance so repeated `domainThingWeb(MyThing)` calls across
// `registerThingPage`, views, and tests share identical service tags.
const CANONICAL_QUERIES = new WeakMap<AnyDomainThing, ReadonlyMap<string, BuiltQueryEntry>>();
// biome-ignore lint/suspicious/noExplicitAny: heterogeneous client cache keyed by DomainThing identity
const DEFAULT_WEB_CLIENTS = new WeakMap<AnyDomainThing, DomainThingWebClient<any, any, any, any, any, any>>();

/**
 * Derives fully typed Effect UI `Query.StreamService`s, `Command.Service`s,
 * `Subscription` factories (for declared Chord `events`), and one merged `Layer`
 * directly from a `DomainThing` — with zero `any` erasure, canonical query tag
 * memoization, and optional native `Query.patch` optimistic updates.
 */
export function domainThingWeb<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string = string,
	TTexts extends Record<string, DomainTextSpec<TTick, InputSchema["Type"]>> = Record<never, never>,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>> = Record<
		string,
		DomainEventSpec<Schema.Top, TTick>
	>,
>(
	domainThing: DomainThing<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents>,
	options?: DomainThingWebOptions<Agg, Views, IdField>,
): DomainThingWebClient<Agg, Views, TTick, IdField, TEvents, TTexts> {
	// TODO
}
