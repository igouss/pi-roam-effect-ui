// Client-side Effect UI `Query.StreamService` and `Command.Service` generator
// for a `DomainThing`. Automatically maps:
// - each `@alchemy.run/domain` View -> a `Query.StreamService` backed by hydrated `PiChord`
// - each `@alchemy.run/domain` Command -> a `Command.Service` whose failure union carries
//   both typed `DomainRejected` (`Domain.Rejection`) and transport `ChordCommandError`.

import type { Any as AnyAggregate } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyView } from "@alchemy.run/domain/View";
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

export type DomainCommandFailure<TRejection = unknown> = DomainCommandRejected<TRejection> | ChordCommandError;

export const isDomainCommandRejected = (
	error: unknown,
): error is DomainCommandRejected<Record<string, unknown> & { readonly _tag: string }> =>
	typeof error === "object" && error !== null && (error as { readonly _tag?: unknown })._tag === "DomainRejected";

export interface DomainViewSnapshot<TData> {
	readonly data: TData;
	readonly can: Readonly<Record<string, boolean>>;
}

export interface DomainCommandSuccess<TReply = unknown> {
	readonly version: number;
	readonly reply: TReply;
}

function makeDomainQuery(domainThing: DomainThing, viewSpec: DomainViewSpec) {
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

	return { service: DomainViewQuery, layer };
}

function makeDomainCommand(domainThing: DomainThing, cmdSpec: DomainCommandSpec) {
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

	class DomainCmd extends Command.Service<DomainCmd>()(serviceName, {
		args: argsSchema,
		success: successSchema,
		failure: failureSchema,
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

export interface DomainThingWebClient<
	_Agg extends AnyAggregate = AnyAggregate,
	Views extends Record<string, AnyView> = Record<string, AnyView>,
> {
	// biome-ignore lint/suspicious/noExplicitAny: dynamic Query.StreamService dictionary typed by domain thing
	readonly queries: Readonly<Record<keyof Views & string, any>>;
	// biome-ignore lint/suspicious/noExplicitAny: dynamic Command.Service dictionary typed by domain thing
	readonly commands: Readonly<Record<string, any>>;
	readonly layer: Layer.Layer<never, never, PiChord>;
}

/**
 * Derives Effect UI `Query.StreamService`s, `Command.Service`s, and one merged
 * `Layer` directly from a `DomainThing` (cached per `DomainThing` object via
 * an explicit WeakMap inside this helper? NO — pure constructor, callers create
 * once at module top-level just like `Html.component(...)`).
 */
export function domainThingWeb<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
>(domainThing: DomainThing<Agg, Views, TTick, InputSchema>): DomainThingWebClient<Agg, Views> {
	const queries: Record<string, unknown> = {};
	const commands: Record<string, unknown> = {};
	const layers: Array<Layer.Layer<unknown, never, PiChord>> = [];

	for (const [viewKey, viewSpec] of Object.entries(domainThing.views)) {
		const built = makeDomainQuery(domainThing, viewSpec);
		queries[viewKey] = built.service;
		layers.push(built.layer as Layer.Layer<unknown, never, PiChord>);
	}

	for (const [cmdTag, cmdSpec] of Object.entries(domainThing.commands)) {
		const built = makeDomainCommand(domainThing, cmdSpec);
		commands[cmdTag] = built.service;
		layers.push(built.layer as Layer.Layer<unknown, never, PiChord>);
	}

	const merged =
		layers.length === 0
			? Layer.empty
			: (Layer.mergeAll(
					...(layers as [Layer.Layer<unknown, never, PiChord>, ...Layer.Layer<unknown, never, PiChord>[]]),
				) as unknown as Layer.Layer<never, never, PiChord>);

	return {
		queries: queries as Readonly<Record<keyof Views & string, unknown>>,
		commands: commands as Readonly<Record<string, unknown>>,
		layer: merged as Layer.Layer<never, never, PiChord>,
	};
}
