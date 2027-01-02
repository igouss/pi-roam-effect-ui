// Auto-derives strictly `kebab-case` Pi Roam worker tools for a `DomainThing`
// on top of `defineEffectTool` + `withWorkerThing`. Zero `@alchemy.run/domain`
// runtime imports!

import type { AnyKind, FacetSelf, IdOf, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type CodeModeTool,
	makeAsAgents,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";
import {
	callWorkerThingMethod,
	defineEffectTool,
	PiWorker,
	readWorkerThingState,
} from "../worker/index.ts";
import {
	type DomainAggregateClass,
	type DomainCommandsOf,
	type DomainCommandTagOf,
	type DomainThingCarrier,
	type DomainViewClass,
	domainMetaOf,
} from "./types.ts";

const toKebabCase = (name: string): string =>
	name
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/[_\s]+/g, "-")
		.toLowerCase();

type KebabCase<S extends string> = string extends S
	? string
	: S extends `${infer Head}${infer Tail}`
		? Tail extends ""
			? Lowercase<Head>
			: Tail extends Uncapitalize<Tail>
				? `${Lowercase<Head>}${KebabCase<Tail>}`
				: `${Lowercase<Head>}-${KebabCase<Tail>}`
		: S;

/** Exact `kebab-case` tool verbs derived for a `DomainThing`. */
export type DomainThingToolVerb<
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
> =
	| "make"
	| `get-${KebabCase<keyof Views & string>}`
	| KebabCase<DomainCommandTagOf<DomainCommandsOf<Agg>>>;

export interface DomainThingToolsOptions<Verb extends string = string> {
	readonly description?: string | undefined;
	readonly instructions?: string | undefined;
	readonly include?: readonly Verb[] | undefined;
	readonly exclude?: readonly Verb[] | undefined;
	/** Register a `make` tool that creates a new Thing in the session or at `workspace` via `makeAsAgents`. */
	readonly make?: boolean | { readonly description?: string | undefined } | undefined;
	/** Optional additional custom tools to include on the same kind namespace. */
	readonly extraTools?: ((objects: SessionObjects) => readonly CodeModeTool[]) | undefined;
}

/** Returns the exact `kebab-case` tool verb names `domainThingTools` generates for `domainThing`. */
export function domainThingToolVerbs<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
>(
	domainThing: DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>,
): readonly Exclude<DomainThingToolVerb<Agg, Views>, "make">[] {
	const meta = domainMetaOf(domainThing);
	const verbs: string[] = [];
	for (const viewKey of meta.viewMeta.keys()) {
		verbs.push(`get-${toKebabCase(viewKey)}`);
	}
	for (const cmdTag of meta.commandMeta.keys()) {
		verbs.push(toKebabCase(cmdTag));
	}
	return verbs as Array<Exclude<DomainThingToolVerb<Agg, Views>, "make">>;
}

/**
 * Registers strictly `kebab-case` Code Mode agent tools for every View (`get-<view>`)
 * and every Command (`<kebab-command>`) of `domainThing`.
 */
export function domainThingTools<
	K extends AnyKind,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
>(
	self: FacetSelf,
	domainThing: K & DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>,
	options?: DomainThingToolsOptions<DomainThingToolVerb<Agg, Views>>,
): void {
	const meta = domainMetaOf(domainThing);
	const include = options?.include !== undefined ? new Set<string>(options.include) : undefined;
	const exclude = new Set<string>(options?.exclude ?? []);
	const allow = (verb: string) =>
		(include === undefined || include.has(verb)) && !exclude.has(verb);

	thingTools(self, domainThing, {
		description: options?.description ?? `Tools for ${meta.name} things.`,
		...(options?.instructions !== undefined ? { instructions: options.instructions } : {}),
		tools: (objects): readonly CodeModeTool[] => {
			const built: CodeModeTool[] = [];

			// 0. Optional `make` tool (creates a new Thing in the current session or at `workspace`).
			if (options?.make && allow("make")) {
				const makeDesc =
					typeof options.make === "object" && options.make.description !== undefined
						? options.make.description
						: `Create a new ${meta.name} thing in this session or at \`workspace\`. Answers \`{ thing }\`.`;
				const makeInput = Schema.Struct({
					name: Schema.String,
					workspace: Schema.optional(PiWorkspaceIdSchema),
					input: Schema.optional(meta.inputSchema),
				});
				built.push(
					defineEffectTool({
						name: "make",
						description: makeDesc,
						input: makeInput,
						output: Schema.Struct({ thing: PiThingIdSchema }),
						run: (args) =>
							Effect.gen(function* () {
								const worker = yield* PiWorker;
								const thing = yield* worker.chord((ctx) =>
									makeAsAgents(
										objects.here,
										args.workspace as WorkspaceId | undefined,
										domainThing,
										{
											name: args.name,
											input: (args.input ?? {}) as never,
										},
										ctx,
									),
								);
								return { thing };
							}),
					}),
				);
			}

			// 1. View read tools: `get-<view>`
			for (const [viewKey, viewMeta] of meta.viewMeta.entries()) {
				const verb = `get-${toKebabCase(viewKey)}`;
				if (!allow(verb)) continue;

				const input = Schema.Struct({
					thing: Schema.optional(PiThingIdSchema),
					workspace: Schema.optional(PiWorkspaceIdSchema),
				});

				built.push(
					defineEffectTool({
						name: verb,
						description: `Read the "${viewKey}" view of a ${meta.name} thing.`,
						input,
						output: viewMeta.stateSchema,
						run: (args) =>
							readWorkerThingState(
								domainThing,
								objects,
								{
									thing: args.thing as IdOf<K> | undefined,
									workspace: args.workspace as WorkspaceId | undefined,
								},
								viewKey as never,
							),
					}),
				);
			}

			// 2. Command tools: `<kebab-command>`
			for (const [cmdTag, cmdMeta] of meta.commandMeta.entries()) {
				const verb = toKebabCase(cmdTag);
				if (!allow(verb)) continue;

				const input = Schema.Struct({
					thing: Schema.optional(PiThingIdSchema),
					workspace: Schema.optional(PiWorkspaceIdSchema),
					...cmdMeta.argsSchema.fields,
				});

				built.push(
					defineEffectTool({
						name: verb,
						description:
							cmdMeta.cls.annotations?.description ??
							`Execute "${cmdTag}" on a ${meta.name} thing.`,
						input,
						output: cmdMeta.outcomeSchema,
						run: (rawArgs) => {
							const { thing, workspace, ...cmdArgs } = rawArgs as Record<string, unknown>;
							return callWorkerThingMethod(
								domainThing,
								objects,
								{
									thing: thing as IdOf<K> | undefined,
									workspace: workspace as WorkspaceId | undefined,
								},
								cmdMeta.methodName as never,
								cmdArgs as never,
							);
						},
					}),
				);
			}

			if (options?.extraTools !== undefined) {
				built.push(...options.extraTools(objects));
			}

			return built;
		},
	});
}
