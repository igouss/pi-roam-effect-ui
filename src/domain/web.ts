// Typed Effect UI client for optional `@alchemy.run/domain` things.
// Pure thin composition over `watchHold`, `callHold`, `Query.StreamService`,
// `Command.Service`, and `chordEventSubscription` — zero `@alchemy.run/domain`
// runtime imports!

import type { Contract, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
	DomainRejected,
	type DomainRejectedOf,
	type DomainThingMeta,
	type DomainViewClass,
	type DomainWireOutcome,
} from "./types.ts";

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

type ViewStateOfClass<V> = V extends { readonly "~state": infer St }
	? St
	: V extends { readonly State: infer S extends Schema.Top }
		? S["Type"]
		: unknown;

type CommandsOfAgg<Agg> = Agg extends { readonly definition: { readonly commands: ReadonlyArray<infer C> } }
	? C
	: never;

type CommandTag<C> = C extends { readonly tag: infer T extends string } ? T : never;

type CommandRejectionOf<C> = C extends { readonly rejects: ReadonlyArray<infer R> }
	? R extends { readonly Type: infer Inst }
		? Inst
		: R extends new (...args: any[]) => infer Inst
			? Inst
			: never
	: never;

type CommandReplyOf<C> = C extends { readonly reply: infer R extends Schema.Top } ? R["Type"] : unknown;

type CommandFieldsOf<C, IdField extends string> = C extends { readonly Type: infer T }
	? Omit<T, "_tag" | IdField>
	: C extends new (...args: any[]) => infer T
		? Omit<T, "_tag" | IdField>
		: Record<string, unknown>;

type DomainQueryArgsSchema = Schema.Struct<{
	readonly workspace: typeof PiWorkspaceIdSchema;
	readonly thing: typeof PiThingIdSchema;
}>;

export type DomainViewQuery<V, Ticks extends string = string> = Query.StreamService<
	any,
	string,
	DomainQueryArgsSchema,
	Schema.Codec<DomainViewSnapshot<V, Ticks>>,
	typeof ChordErrorSchema
>;

export type DomainWebCommand<Args, Reply, Rej> = Command.Service<
	any,
	string,
	{ readonly workspace: WorkspaceId; readonly thing: ThingId } & Args,
	Schema.Codec<Reply>,
	false,
	Schema.Codec<DomainCommandFailure<Rej>>,
	never
>;

export interface DomainThingWebClient<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
> {
	readonly queries: {
		readonly [K in keyof Views]: DomainViewQuery<ViewStateOfClass<Views[K]>, Ticks>;
	};
	readonly commands: {
		readonly [C in CommandsOfAgg<Agg> as CommandTag<C>]: DomainWebCommand<
			CommandFieldsOf<C, IdField>,
			CommandReplyOf<C>,
			CommandRejectionOf<C>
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
	readonly layer: Layer.Layer<any, never, PiHost>;
}

const DomainCommandErrorSchema = Schema.Union([DomainRejected, ChordErrorSchema]);

/** Memoized per-DomainThing query classes so calling `domainThingWeb` twice never collides on Query names. */
const queryCache = new WeakMap<object, ReadonlyMap<string, any>>();

/**
 * Derives fully wired Effect UI `queries`, `commands`, `subscriptions`, and a
 * combined `layer` for a `DomainThing`.
 */
export function domainThingWeb<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string = string,
	Ticks extends string = string,
>(
	domainThing: {
		readonly contract: Contract;
		readonly domain: DomainThingMeta<Agg, Views, Input, Events, IdField, Ticks>;
	},
	options?: DomainThingWebOptions,
): DomainThingWebClient<Agg, Views, Events, IdField, Ticks> {
	const { name, aggregate, idField, viewMeta, commandMeta, events } = domainThing.domain;
	const mode = options?.mode ?? "queue";
	const usePredict = options?.optimistic === "predict";

	// 1. Queries: memoized `Query.StreamService` per view streaming directly from `watchHold`.
	let existingQueries = queryCache.get(domainThing);
	if (existingQueries === undefined) {
		const created = new Map<string, any>();
		for (const [viewKey] of viewMeta.entries()) {
			const ViewQuery = Query.StreamService<any>()(`${name}/${viewKey}`, {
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

	const queries: Record<string, any> = {};
	const layers: Layer.Layer<any, never, PiHost>[] = [];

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
	const commands: Record<string, any> = {};
	for (const [cmdTag, meta] of commandMeta.entries()) {
		const cmdArgsFields: Schema.Struct.Fields = {
			workspace: PiWorkspaceIdSchema,
			thing: PiThingIdSchema,
			...meta.argsSchema.fields,
		};

		const CmdService = Command.Service<any>()(`${name}/${cmdTag}`, {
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
									ViewQuery.patch({ workspace, thing }, (snap: DomainViewSnapshot<unknown>) => {
										const predicted = predictDomainView(
											aggregate,
											vm.cls,
											snap.data,
											meta.cls,
											cmdInput,
											String(thing),
										);
										return predicted !== undefined ? { ...snap, data: predicted } : snap;
									}),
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
						return callHold<typeof domainThing.contract, never, DomainWireOutcome>(
							domainThing.contract,
							{ workspace: String(workspace), thing: String(thing) },
							meta.methodName as never,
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
	const subscriptions: Record<string, any> = {};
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

	const layer = (layers.length === 0 ? Layer.empty : Layer.mergeAll(...(layers as [Layer.Layer<any, never, PiHost>, ...Layer.Layer<any, never, PiHost>[]]))) as Layer.Layer<
		any,
		never,
		PiHost
	>;

	return {
		queries,
		commands,
		subscriptions,
		layer,
	} as unknown as DomainThingWebClient<Agg, Views, Events, IdField, Ticks>;
}
