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
	typeof error === "object" && error !== null && (error as { readonly _tag?: unknown })._tag === "DomainRejected";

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

function makeDomainQuery(domainThing: DomainThing, viewSpec: DomainViewSpec): BuiltQueryEntry {
	const dataSchema = viewSpec.stateSchema as Query.Service.NoServices;
	const snapshotSchema = Schema.Struct({
		data: dataSchema,
		can: Schema.Record(Schema.String, Schema.Boolean),
	});
	const serviceName = `${domainThing.plugin.name}/${domainThing.name}/view/${viewSpec.key}`;

	class DomainViewQuery extends Query.StreamService<DomainViewQuery>()(serviceName, {
		args: {
			workspace: Schema.String,
			thing: Schema.String,
		},
		success: snapshotSchema,
		error: ChordQueryErrorSchema,
		idleTimeToLive: "30 seconds",
	} as never) {}

	const layer = DomainViewQuery.toLayer(
		Effect.gen(function* () {
			const chord = yield* PiChord;
			return (args: { readonly workspace: string; readonly thing: string }) =>
				chord
					.watch(
						domainThing.contract,
						{
							workspace: args.workspace as WorkspaceId,
							thing: args.thing as ThingId,
						} as never,
						[viewSpec.key],
						{ ticks: domainThing.tickNames },
					)
					.pipe(
						Stream.map((snap) => ({
							data: (snap.data as Record<string, unknown>)[viewSpec.key] ?? viewSpec.initialState,
							can: snap.can,
						})),
					);
		}) as never,
	);

	return {
		service: DomainViewQuery as unknown as BuiltQueryEntry["service"],
		layer: layer as unknown as Layer.Layer<unknown, never, PiChord>,
	};
}

type RawOptimisticCommandSpec =
	| "predict"
	| Readonly<Record<string, (current: unknown, args: Record<string, unknown>) => unknown>>;

function makeDomainCommand(
	domainThing: DomainThing,
	cmdSpec: DomainCommandSpec,
	queriesByKey: ReadonlyMap<string, BuiltQueryEntry>,
	options?: {
		readonly mode?: Command.Mode | undefined;
		readonly optimistic?: RawOptimisticCommandSpec | undefined;
		readonly predictState?: ((viewData: unknown, viewKey: string) => unknown) | undefined;
	},
) {
	const argsSchema = Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
		...cmdSpec.argsFields,
	});
	const successSchema = Schema.Struct({
		version: Schema.Int,
		reply: cmdSpec.replySchema,
	});
	const rejectedFailureSchema = Schema.TaggedStruct("DomainRejected", {
		command: Schema.String,
		rejection:
			cmdSpec.rejectionSchemas.length === 0
				? Schema.Never
				: cmdSpec.rejectionSchemas.length === 1
					? cmdSpec.rejectionSchemas[0]!
					: Schema.Union(cmdSpec.rejectionSchemas as [Schema.Top, ...Schema.Top[]]),
	});
	const failureSchema =
		cmdSpec.rejectionSchemas.length === 0
			? ChordCommandErrorSchema
			: Schema.Union([rejectedFailureSchema, ChordCommandErrorSchema]);
	const serviceName = `${domainThing.plugin.name}/${domainThing.name}/cmd/${cmdSpec.tag}`;
	const mode: Command.Mode = options?.mode ?? "queue";
	const optimisticSpec = options?.optimistic;
	const predictStateFn = options?.predictState;

	class DomainCmd extends Command.Service<DomainCmd>()(serviceName, {
		args: argsSchema,
		success: successSchema,
		error: failureSchema,
		mode,
		...(mode !== "concurrent" ? { group: ["workspace", "thing"] as const } : {}),
		...(optimisticSpec !== undefined
			? {
					optimistic: (fullArgs: Record<string, unknown>) => {
						const patches: Array<Query.Patch> = [];
						const workspace = String(fullArgs.workspace);
						const thing = String(fullArgs.thing);
						if (optimisticSpec === "predict") {
							const { workspace: _ws, thing: _th, ...cmdArgs } = fullArgs;
							for (const [viewKey, qEntry] of queriesByKey) {
								patches.push(
									qEntry.service.patch({ workspace, thing }, (snap: unknown) => {
										const current = snap as DomainViewSnapshot<unknown>;
										return {
											...current,
											data: predictDomainViewState(
												domainThing,
												viewKey,
												current.data,
												thing,
												cmdSpec.tag,
												cmdArgs,
												{
													predictState: predictStateFn,
												},
											),
										};
									}) as unknown as Query.Patch,
								);
							}
							return patches;
						}
						for (const [viewKey, patchFn] of Object.entries(optimisticSpec)) {
							if (typeof patchFn !== "function") continue;
							const qEntry = queriesByKey.get(viewKey);
							if (qEntry === undefined) continue;
							patches.push(
								qEntry.service.patch({ workspace, thing }, (snap: unknown) => {
									const current = snap as DomainViewSnapshot<unknown>;
									return {
										...current,
										data: patchFn(current.data, fullArgs),
									};
								}) as unknown as Query.Patch,
							);
						}
						return patches;
					},
				}
			: {}),
	} as never) {}

	const { decodeOutcome } = getCommandCodecs(cmdSpec);
	const layer = DomainCmd.toLayer(
		Effect.gen(function* () {
			const chord = yield* PiChord;
			return (fullArgs: Record<string, unknown>) => {
				const { workspace, thing, ...cmdArgs } = fullArgs;
				return chord
					.call(
						domainThing.contract,
						{
							workspace: workspace as WorkspaceId,
							thing: thing as ThingId,
						} as never,
						{
							tick: cmdSpec.tick as never,
							run: async (ref, ctx) => {
								const fn = (ref as Record<string, unknown>)[cmdSpec.methodName] as
									| ((a: unknown, c: typeof ctx) => Promise<unknown>)
									| undefined;
								if (fn === undefined) {
									throw new Error(`Method "${cmdSpec.methodName}" not granted on "${cmdSpec.tick}".`);
								}
								return await fn(cmdArgs, ctx);
							},
						},
					)
					.pipe(
						Effect.mapError((err) => err as DomainCommandFailure),
						Effect.flatMap((rawOutcome) => {
							const decoded = decodeOutcome(rawOutcome);
							if (decoded._tag === "Rejected") {
								return Effect.fail({
									_tag: "DomainRejected" as const,
									command: cmdSpec.tag,
									rejection: decoded.rejection,
								});
							}
							return Effect.succeed({
								version: decoded.version,
								reply: decoded.reply,
							});
						}),
						Effect.catchDefect((defect) =>
							Effect.fail(
								classifyChordError(defect, {
									contract: domainThing.name,
									forCommand: true,
								}) as DomainCommandFailure,
							),
						),
					);
			};
		}) as never,
	);

	return { service: DomainCmd, layer };
}

// Memoize canonical `Query.StreamService` entries and default web clients per
// `DomainThing` instance so repeated `domainThingWeb(MyThing)` calls across
// `registerThingPage`, views, and tests share identical service tags.
const CANONICAL_QUERIES = new WeakMap<AnyDomainThing, ReadonlyMap<string, BuiltQueryEntry>>();
// biome-ignore lint/suspicious/noExplicitAny: heterogeneous client cache keyed by DomainThing identity
const DEFAULT_WEB_CLIENTS = new WeakMap<AnyDomainThing, DomainThingWebClient<any, any, any, any, any, any>>();

function getCanonicalQueries(domainThing: AnyDomainThing): ReadonlyMap<string, BuiltQueryEntry> {
	const existing = CANONICAL_QUERIES.get(domainThing);
	if (existing !== undefined) return existing;
	const created = new Map<string, BuiltQueryEntry>();
	for (const [viewKey, viewSpec] of Object.entries(domainThing.views)) {
		created.set(viewKey, makeDomainQuery(domainThing, viewSpec as DomainViewSpec));
	}
	CANONICAL_QUERIES.set(domainThing, created);
	return created;
}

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
	if (options === undefined) {
		const cached = DEFAULT_WEB_CLIENTS.get(domainThing as AnyDomainThing);
		if (cached !== undefined) {
			return cached as DomainThingWebClient<Agg, Views, TTick, IdField, TEvents, TTexts>;
		}
	}

	const queries: Record<string, unknown> = {};
	const commands: Record<string, unknown> = {};
	const subscriptions: Record<string, unknown> = {};
	const queriesByKey = getCanonicalQueries(domainThing as AnyDomainThing);
	const layers: Array<Layer.Layer<unknown, never, PiChord>> = [];

	for (const [viewKey, built] of queriesByKey) {
		queries[viewKey] = built.service;
		layers.push(built.layer);
	}

	const rawOptimistic = options?.optimistic;
	const rawPredictState = options?.predictState as ((viewData: unknown, viewKey: string) => unknown) | undefined;

	for (const [cmdTag, cmdSpec] of Object.entries(domainThing.commands)) {
		const cmdOptimistic: RawOptimisticCommandSpec | undefined =
			rawOptimistic === "predict"
				? "predict"
				: (rawOptimistic as Readonly<Record<string, RawOptimisticCommandSpec | undefined>> | undefined)?.[cmdTag];
		const built = makeDomainCommand(domainThing as unknown as DomainThing, cmdSpec, queriesByKey, {
			mode: options?.mode,
			optimistic: cmdOptimistic,
			predictState: rawPredictState,
		});
		commands[cmdTag] = built.service;
		layers.push(built.layer as unknown as Layer.Layer<unknown, never, PiChord>);
	}

	for (const [eventName, rawSpec] of Object.entries(domainThing.events ?? {})) {
		const spec = rawSpec as DomainEventSpec<Schema.Top, TTick>;
		const eventCodec = spec.schema as unknown as Schema.Codec<unknown, unknown>;
		subscriptions[eventName] = (
			args: { readonly workspace: string; readonly thing: string },
			onEvent: (payload: unknown) => unknown,
			subOptions?: { readonly onError?: ((error: ChordQueryError) => unknown) | undefined },
		) =>
			defineChordSubscription({
				name: `${domainThing.plugin.name}/${domainThing.name}/event/${eventName}`,
				contract: domainThing.contract,
				event: eventName,
				tick: (spec.tick ?? domainThing.readTick) as never,
				params: ([workspace, thing]: readonly [string, string]) =>
					({
						workspace: workspace as WorkspaceId,
						thing: thing as ThingId,
					}) as never,
				schema: eventCodec,
				onEvent: (payload) => onEvent(payload),
				...(subOptions?.onError !== undefined ? { onError: (err) => subOptions.onError?.(err) } : {}),
			})([args.workspace, args.thing] as const);
	}

	const textsBundle = buildDomainThingTexts(domainThing as AnyDomainThing, {
		mode: options?.mode,
		hasOptimistic: rawOptimistic !== undefined,
	});
	layers.push(...textsBundle.layers);

	const merged =
		layers.length === 0
			? Layer.empty
			: Layer.mergeAll(
					...(layers as [Layer.Layer<unknown, never, PiChord>, ...Layer.Layer<unknown, never, PiChord>[]]),
				);

	const client: DomainThingWebClient<Agg, Views, TTick, IdField, TEvents, TTexts> = {
		queries: queries as DomainThingQueriesMap<Views, TTick>,
		commands: commands as DomainThingCommandsMap<Agg, IdField>,
		subscriptions: subscriptions as DomainThingSubscriptionsMap<TEvents>,
		texts: textsBundle.texts as unknown as DomainThingTextsMap<TTexts, TTick>,
		layer: merged as unknown as Layer.Layer<DomainThingProvidedServices<Agg, Views, IdField, TTexts>, never, PiChord>,
	};

	if (options === undefined) {
		DEFAULT_WEB_CLIENTS.set(domainThing as AnyDomainThing, client);
	}
	return client;
}
