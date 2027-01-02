// Typed Effect UI client for optional `@alchemy.run/domain` things.
// Pure thin composition over `watchHold`, `callHold`, `Query.StreamService`,
// `Command.Service`, and `chordEventSubscription` — zero `@alchemy.run/domain`
// runtime imports!

import type { Contract, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import type * as Subscription from "effect/ui/Subscription";
import {
	ChordErrorSchema,
	type ChordErrorValue,
	callHold,
	chordEventSubscription,
	DEFAULT_CHORD_TTL,
	PiHost,
	watchHold,
} from "../chord/index.ts";
import { PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";
import { predictDomainView } from "./execute.ts";
import {
	type DomainAggregateClass,
	type DomainCommandFieldsOf,
	type DomainCommandRejectionOf,
	type DomainCommandReplyOf,
	type DomainCommandsOf,
	type DomainCommandTagOf,
	DomainRejected,
	type DomainRejectedOf,
	type DomainThingCarrier,
	type DomainViewClass,
	type DomainViewStateOf,
	type DomainWireOutcome,
	domainMetaOf,
} from "./types.ts";

declare const DomainViewQueryServiceTypeId: unique symbol;
/** Nominal Effect service identity for a `domainThingWeb` view query. */
export interface DomainViewQueryService<Name extends string> {
	readonly [DomainViewQueryServiceTypeId]: Name;
}

declare const DomainWebCommandServiceTypeId: unique symbol;
/** Nominal Effect service identity for a `domainThingWeb` command. */
export interface DomainWebCommandService<Name extends string> {
	readonly [DomainWebCommandServiceTypeId]: Name;
}

/** Failure union for a DomainThing web command: typed domain rejection OR Chord error. */
export type DomainCommandFailure<Rej = unknown> = DomainRejectedOf<Rej> | ChordErrorValue;

export interface DomainThingWebOptions {
	/** Default Command concurrency mode (defaults to `"queue"`). */
	readonly mode?: Command.Mode | undefined;
	/**
	 * Set `"predict"` to optimistically patch views using pure sync `decide` +
	 * `View.evolve` via Effect UI's built-in `ViewQuery.patch(...)` (auto-reverts on failure).
	 */
	readonly optimistic?: "predict" | false | undefined;
}

/** Snapshot returned by each `domainThingWeb(Thing).queries.<view>` stream. */
export interface DomainViewSnapshot<V, Ticks extends string = string> {
	readonly data: V;
	readonly can: Readonly<Record<Ticks, boolean>>;
}

type DomainQueryArgsSchema = Schema.Struct<{
	readonly workspace: typeof PiWorkspaceIdSchema;
	readonly thing: typeof PiThingIdSchema;
}>;

export type DomainViewQuery<Name extends string, V, Ticks extends string = string> = Query.StreamService<
	DomainViewQueryService<Name>,
	Name,
	DomainQueryArgsSchema,
	Schema.Codec<DomainViewSnapshot<V, Ticks>>,
	typeof ChordErrorSchema
>;

export type DomainWebCommand<Name extends string, Args, Reply, Rej> = Command.Service<
	DomainWebCommandService<Name>,
	Name,
	{ readonly workspace: WorkspaceId; readonly thing: ThingId } & Args,
	Schema.Codec<Reply>,
	false,
	Schema.Codec<DomainCommandFailure<Rej>>,
	never
>;

/** Union of all nominal query and command services provided by `domainThingWeb(thing).layer`. */
export type DomainThingWebServices<
	ThingName extends string,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
> =
	| DomainViewQueryService<`${ThingName}/${keyof Views & string}`>
	| DomainWebCommandService<`${ThingName}/${DomainCommandTagOf<DomainCommandsOf<Agg>>}`>;

export interface DomainThingWebClient<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
	ThingName extends string = string,
> {
	readonly queries: {
		readonly [K in keyof Views & string]: DomainViewQuery<`${ThingName}/${K}`, DomainViewStateOf<Views[K]>, Ticks>;
	};
	readonly commands: {
		readonly [C in DomainCommandsOf<Agg> as DomainCommandTagOf<C>]: DomainWebCommand<
			`${ThingName}/${DomainCommandTagOf<C>}`,
			DomainCommandFieldsOf<C, IdField>,
			DomainCommandReplyOf<C>,
			DomainCommandRejectionOf<C>
		>;
	};
	readonly subscriptions: {
		readonly [E in keyof Events & string]: <Msg, ErrMsg = Msg>(args: {
			readonly workspace: WorkspaceId;
			readonly thing: ThingId;
			readonly onEvent: (payload: Events[E]["Type"]) => Msg;
			readonly onError?: ((error: ChordErrorValue) => ErrMsg) | undefined;
		}) => Subscription.Subscription<Msg | ErrMsg, PiHost>;
	};
	readonly layer: Layer.Layer<DomainThingWebServices<ThingName, Agg, Views>, never, PiHost>;
}

const DomainCommandErrorSchema = Schema.Union([DomainRejected, ChordErrorSchema]);

type ErasedViewQuery = Query.StreamService<
	DomainViewQueryService<string>,
	string,
	DomainQueryArgsSchema,
	Schema.Codec<DomainViewSnapshot<unknown>>,
	typeof ChordErrorSchema
>;

/** Memoized per-DomainThing query classes so calling `domainThingWeb` twice never collides on Query names. */
const queryCache = new WeakMap<object, ReadonlyMap<string, ErasedViewQuery>>();

/** Memoized per-(DomainThing, mode, optimistic) clients so repeated calls share identical Command & Query service tags. */
const clientCache = new WeakMap<object, Map<string, unknown>>();

/**
 * Derives fully wired Effect UI `queries`, `commands`, `subscriptions`, and a
 * nominally-typed `layer` for a `DomainThing` (zero `any` service erasure).
 * Memoized per `(domainThing, mode, optimistic)` so calling `domainThingWeb`
 * across sibling modules always yields identical Query and Command service identities.
 */
export function domainThingWeb<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
	ThingName extends string = string,
>(
	domainThing: DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, ThingName>,
	options?: DomainThingWebOptions,
): DomainThingWebClient<Agg, Views, Events, IdField, Ticks, ThingName> {
	const { name, aggregate, idField, viewMeta, commandMeta, events } = domainMetaOf(domainThing);
	const mode = options?.mode ?? "queue";
	const usePredict = options?.optimistic === "predict";
	const cacheKey = `${mode}:${usePredict ? "predict" : "none"}`;

	let variants = clientCache.get(domainThing);
	const cachedClient = variants?.get(cacheKey);
	if (cachedClient !== undefined) {
		return cachedClient as DomainThingWebClient<Agg, Views, Events, IdField, Ticks, ThingName>;
	}

	// 1. Queries: memoized `Query.StreamService` per view streaming directly from `watchHold`.
	let existingQueries = queryCache.get(domainThing);
	if (existingQueries === undefined) {
		const created = new Map<string, ErasedViewQuery>();
		for (const [viewKey] of viewMeta.entries()) {
			const queryName: string = `${name}/${viewKey}`;
			const ViewQuery = Query.StreamService<DomainViewQueryService<string>>()(queryName, {
				args: {
					workspace: PiWorkspaceIdSchema,
					thing: PiThingIdSchema,
				},
				success: Schema.Any as Schema.Codec<DomainViewSnapshot<unknown>>,
				error: ChordErrorSchema,
				idleTimeToLive: DEFAULT_CHORD_TTL,
				refetchOnVisibility: false,
				refetchOnConnectivity: false,
			});
			created.set(viewKey, ViewQuery);
		}
		existingQueries = created;
		queryCache.set(domainThing, created);
	}

	const queries: Record<string, ErasedViewQuery> = {};
	const layers: Array<Layer.Layer<never, never, PiHost>> = [];

	for (const [viewKey, ViewQuery] of existingQueries.entries()) {
		queries[viewKey] = ViewQuery;
		layers.push(
			ViewQuery.toLayer(({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: ThingId }) =>
				watchHold(domainThing.contract, { workspace, thing }, { read: [viewKey as never] }).pipe(
					Stream.map((snap) => ({
						data: (snap.data as Readonly<Record<string, unknown>>)[viewKey],
						can: snap.can,
					})),
				),
			),
		);
	}

	// 2. Commands: one `Command.Service` per aggregate command unwrapping `Accepted | Rejected`.
	const commands: Record<string, unknown> = {};
	for (const [cmdTag, meta] of commandMeta.entries()) {
		const cmdArgsFields: Schema.Struct.Fields = {
			workspace: PiWorkspaceIdSchema,
			thing: PiThingIdSchema,
			...meta.argsSchema.fields,
		};

		const CmdService = Command.Service<DomainWebCommandService<string>>()(`${name}/${cmdTag}`, {
			args: cmdArgsFields,
			success: Schema.Any,
			error: DomainCommandErrorSchema,
			mode,
			...(usePredict
				? {
						optimistic: (rawArgs: Record<string, unknown>) => {
							const { workspace, thing, ...payload } = rawArgs;
							const cmdInput = { ...payload, [idField]: thing };
							const patches: Query.Patch[] = [];
							for (const [viewKey, ViewQuery] of existingQueries.entries()) {
								const vm = viewMeta.get(viewKey);
								if (vm === undefined) continue;
								patches.push(
									ViewQuery.patch(
										{ workspace: workspace as WorkspaceId, thing: thing as ThingId },
										(snap: DomainViewSnapshot<unknown>) => {
											const predicted = predictDomainView(
												aggregate,
												vm.cls,
												snap.data,
												meta.cls,
												cmdInput,
												String(thing),
											);
											return Option.isSome(predicted) ? { ...snap, data: predicted.value } : snap;
										},
									),
								);
							}
							return patches;
						},
					}
				: {}),
		});

		commands[cmdTag] = CmdService;
		layers.push(
			CmdService.toLayer(
				Effect.gen(function* () {
					const host = yield* PiHost;
					return (rawArgs: Record<string, unknown>) => {
						const { workspace, thing, ...payload } = rawArgs;
						return (
							callHold as (
								c: Contract,
								p: Record<string, unknown>,
								m: string,
								a?: unknown,
							) => Effect.Effect<DomainWireOutcome, ChordErrorValue, PiHost>
						)(
							domainThing.contract,
							{ workspace: String(workspace), thing: String(thing) },
							meta.methodName,
							payload,
						).pipe(
							Effect.provideService(PiHost, host),
							Effect.flatMap((outcome) => {
								if (outcome._tag === "Rejected") {
									return Effect.fail(
										new DomainRejected({ command: cmdTag, rejection: outcome.rejection }),
									);
								}
								return Effect.succeed(outcome.reply);
							}),
						);
					};
				}),
			),
		);
	}

	// 3. Subscriptions: declared Chord push events.
	const subscriptions: Record<string, unknown> = {};
	for (const evKey of Object.keys(events)) {
		subscriptions[evKey] = <Msg, ErrMsg = Msg>(args: {
			readonly workspace: WorkspaceId;
			readonly thing: ThingId;
			readonly onEvent: (payload: unknown) => Msg;
			readonly onError?: ((error: ChordErrorValue) => ErrMsg) | undefined;
		}) =>
			chordEventSubscription({
				name: `${name}/event/${evKey}`,
				deps: [String(args.workspace), String(args.thing)],
				contract: domainThing.contract,
				params: { workspace: args.workspace, thing: args.thing },
				event: evKey as never,
				onEvent: args.onEvent,
				onError: args.onError,
			});
	}

	const layer = (
		layers.length === 0
			? Layer.empty
			: Layer.mergeAll(...(layers as [Layer.Layer<never, never, PiHost>, ...Layer.Layer<never, never, PiHost>[]]))
	) as Layer.Layer<DomainThingWebServices<ThingName, Agg, Views>, never, PiHost>;

	const client = {
		queries,
		commands,
		subscriptions,
		layer,
	} as unknown as DomainThingWebClient<Agg, Views, Events, IdField, Ticks, ThingName>;

	if (variants === undefined) {
		variants = new Map();
		clientCache.set(domainThing, variants);
	}
	variants.set(cacheKey, client);

	return client;
}
