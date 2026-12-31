// Client-side Effect UI `Query.StreamService` and `Command.Service` generator
// for a `DomainThing`. Preserves full end-to-end static types from
// `@alchemy.run/domain` Aggregates, Views, Commands, Replies, and Rejections,
// with optional native Effect UI `Query.patch` optimistic updates.

import type { Any as AnyAggregate, InstanceOf } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyView, StateOf as ViewStateOf } from "@alchemy.run/domain/View";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { PiChord } from "../chord.ts";
import type { DomainCommandSpec, DomainThing, DomainViewSpec } from "../domain/thing.ts";
import {
	type ChordCommandError,
	ChordCommandErrorSchema,
	ChordQueryErrorSchema,
	classifyChordError,
} from "../errors.ts";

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

type DomainCommandsTuple<Agg extends AnyAggregate> = Agg["definition"]["commands"] extends ReadonlyArray<infer C>
	? ReadonlyArray<C>
	: readonly [];

type DomainCommandUnion<Agg extends AnyAggregate> = DomainCommandsTuple<Agg>[number];

type DomainCommandTagOf<Agg extends AnyAggregate> = DomainCommandUnion<Agg> extends {
	readonly tag: infer T extends string;
}
	? T
	: never;

type DomainCommandByTag<Agg extends AnyAggregate, Tag extends string> = Extract<
	DomainCommandUnion<Agg>,
	{ readonly tag: Tag }
>;

type DomainCommandArgsOf<Agg extends AnyAggregate, Tag extends string, IdField extends string> = {
	readonly workspace: string;
	readonly thing: string;
} & Omit<InstanceOf<DomainCommandByTag<Agg, Tag>>, "_tag" | IdField>;

type DomainCommandReplyOf<Cmd> = Cmd extends { readonly reply: infer R }
	? R extends Schema.Top
		? R["Type"]
		: null
	: null;

type DomainCommandRejectionOf<Cmd> = Cmd extends { readonly rejects: infer R }
	? R extends readonly []
		? never
		: R extends ReadonlyArray<infer Rej>
			? InstanceOf<Rej>
			: never
	: never;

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

export type DomainThingOptimisticPatches<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	IdField extends string,
> = {
	readonly [Tag in DomainCommandTagOf<Agg>]?: {
		readonly [VKey in keyof Views & string]?: (
			current: ViewStateOf<Views[VKey]>,
			args: DomainCommandArgsOf<Agg, Tag, IdField>,
		) => ViewStateOf<Views[VKey]>;
	};
};

export interface DomainThingWebOptions<
	Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
	IdField extends string = string,
> {
	readonly mode?: Command.Mode | undefined;
	readonly optimistic?: DomainThingOptimisticPatches<Agg, Views, IdField> | undefined;
}

type DomainThingQueriesMap<Views extends Record<string, AnyView>, TTick extends string> = {
	readonly [K in keyof Views & string]: DomainThingQueryService<K, ViewStateOf<Views[K]>, TTick>;
};

type DomainThingCommandsMap<Agg extends AnyAggregate, IdField extends string> = {
	readonly [Tag in DomainCommandTagOf<Agg>]: DomainThingCommandService<Agg, Tag, IdField>;
};

type DomainThingProvidedServices<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	IdField extends string,
> =
	| DomainQueryServiceId<keyof Views & string>
	| (DomainCommandServiceId<DomainCommandTagOf<Agg> & string> & (IdField extends string ? unknown : never));

export interface DomainThingWebClient<
	Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
	TTick extends string = string,
	IdField extends string = string,
> {
	readonly queries: DomainThingQueriesMap<Views, TTick>;
	readonly commands: DomainThingCommandsMap<Agg, IdField>;
	readonly layer: Layer.Layer<DomainThingProvidedServices<Agg, Views, IdField>, never, PiChord>;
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

function makeDomainCommand(
	domainThing: DomainThing,
	cmdSpec: DomainCommandSpec,
	queriesByKey: ReadonlyMap<string, BuiltQueryEntry>,
	options?: {
		readonly mode?: Command.Mode | undefined;
		readonly optimistic?:
			| Readonly<Record<string, (current: unknown, args: Record<string, unknown>) => unknown>>
			| undefined;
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
						for (const [viewKey, patchFn] of Object.entries(optimisticSpec)) {
							if (typeof patchFn !== "function") continue;
							const qEntry = queriesByKey.get(viewKey);
							if (qEntry === undefined) continue;
							patches.push(
								qEntry.service.patch(
									{
										workspace: String(fullArgs.workspace),
										thing: String(fullArgs.thing),
									},
									(snap: unknown) => {
										const current = snap as DomainViewSnapshot<unknown>;
										return {
											...current,
											data: patchFn(current.data, fullArgs),
										};
									},
								) as unknown as Query.Patch,
							);
						}
						return patches;
					},
				}
			: {}),
	} as never) {}

	const outcomeCodec = cmdSpec.outcomeSchema as unknown as Schema.Codec<unknown, unknown>;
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
							const decoded = Schema.decodeUnknownSync(outcomeCodec)(rawOutcome) as
								| {
										readonly _tag: "Accepted";
										readonly version: number;
										readonly reply: unknown;
								  }
								| {
										readonly _tag: "Rejected";
										readonly rejection: unknown;
								  };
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

/**
 * Derives fully typed Effect UI `Query.StreamService`s, `Command.Service`s,
 * and one merged `Layer` directly from a `DomainThing` — with zero `any`
 * erasure and optional native `Query.patch` optimistic updates.
 */
export function domainThingWeb<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string = string,
>(
	domainThing: DomainThing<Agg, Views, TTick, InputSchema, IdField>,
	options?: DomainThingWebOptions<Agg, Views, IdField>,
): DomainThingWebClient<Agg, Views, TTick, IdField> {
	const queries: Record<string, unknown> = {};
	const commands: Record<string, unknown> = {};
	const queriesByKey = new Map<string, BuiltQueryEntry>();
	const layers: Array<Layer.Layer<unknown, never, PiChord>> = [];

	for (const [viewKey, viewSpec] of Object.entries(domainThing.views)) {
		const built = makeDomainQuery(domainThing, viewSpec);
		queries[viewKey] = built.service;
		queriesByKey.set(viewKey, built);
		layers.push(built.layer);
	}

	const rawOptimistic = options?.optimistic as
		| Readonly<Record<string, Readonly<Record<string, (current: unknown, args: Record<string, unknown>) => unknown>>>>
		| undefined;

	for (const [cmdTag, cmdSpec] of Object.entries(domainThing.commands)) {
		const built = makeDomainCommand(domainThing, cmdSpec, queriesByKey, {
			mode: options?.mode,
			optimistic: rawOptimistic?.[cmdTag],
		});
		commands[cmdTag] = built.service;
		layers.push(built.layer as unknown as Layer.Layer<unknown, never, PiChord>);
	}

	const merged =
		layers.length === 0
			? Layer.empty
			: Layer.mergeAll(
					...(layers as [Layer.Layer<unknown, never, PiChord>, ...Layer.Layer<unknown, never, PiChord>[]]),
				);

	return {
		queries: queries as DomainThingQueriesMap<Views, TTick>,
		commands: commands as DomainThingCommandsMap<Agg, IdField>,
		layer: merged as unknown as Layer.Layer<DomainThingProvidedServices<Agg, Views, IdField>, never, PiChord>,
	};
}
