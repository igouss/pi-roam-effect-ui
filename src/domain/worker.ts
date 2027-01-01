// Auto-derives strictly `kebab-case` Pi Roam worker tools for a `DomainThing`
// on top of `defineEffectTool` + `withWorkerThing`. Zero `@alchemy.run/domain`
// runtime imports!

import type { FacetSelf, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type CodeModeTool,
	makeAsAgents,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";
import { defineEffectTool, PiWorker, withWorkerThing } from "../worker/index.ts";
import type { DomainThing } from "./types.ts";

const toKebabCase = (name: string): string =>
	name
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/[_\s]+/g, "-")
		.toLowerCase();

export interface DomainThingToolsOptions {
	readonly description?: string | undefined;
	readonly instructions?: string | undefined;
	readonly include?: readonly string[] | undefined;
	readonly exclude?: readonly string[] | undefined;
	/** Register a `make` tool that creates a new Thing in the session or at `workspace` via `makeAsAgents`. */
	readonly make?: boolean | { readonly description?: string | undefined } | undefined;
	/** Optional additional custom tools to include on the same kind namespace. */
	readonly extraTools?: ((objects: SessionObjects) => readonly CodeModeTool[]) | undefined;
}

/** Returns the exact `kebab-case` tool verb names `domainThingTools` generates for `domainThing`. */
export function domainThingToolVerbs(domainThing: DomainThing): readonly string[] {
	const verbs: string[] = [];
	for (const viewKey of domainThing.domain.viewMeta.keys()) {
		verbs.push(`get-${toKebabCase(viewKey)}`);
	}
	for (const cmdTag of domainThing.domain.commandMeta.keys()) {
		verbs.push(toKebabCase(cmdTag));
	}
	return verbs;
}

/**
 * Registers strictly `kebab-case` Code Mode agent tools for every View (`get-<view>`)
 * and every Command (`<kebab-command>`) of `domainThing`.
 */
export function domainThingTools(
	self: FacetSelf,
	domainThing: DomainThing,
	options?: DomainThingToolsOptions,
): void {
	const include = options?.include !== undefined ? new Set(options.include) : undefined;
	const exclude = new Set(options?.exclude ?? []);
	const allow = (verb: string) =>
		(include === undefined || include.has(verb)) && !exclude.has(verb);

	thingTools(self, domainThing, {
		description: options?.description ?? `Tools for ${domainThing.domain.name} things.`,
		...(options?.instructions !== undefined ? { instructions: options.instructions } : {}),
		tools: (objects): readonly CodeModeTool[] => {
			const built: CodeModeTool[] = [];

			// 0. Optional `make` tool (creates a new Thing in the current session or at `workspace`).
			if (options?.make && allow("make")) {
				const makeDesc =
					typeof options.make === "object" && options.make.description !== undefined
						? options.make.description
						: `Create a new ${domainThing.domain.name} thing in this session or at \`workspace\`. Answers \`{ thing }\`.`;
				const makeInput = Schema.Struct({
					name: Schema.String,
					workspace: Schema.optional(PiWorkspaceIdSchema),
					input: Schema.optional(domainThing.domain.inputSchema),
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
										domainThing as never,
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
			for (const [viewKey, viewMeta] of domainThing.domain.viewMeta.entries()) {
				const verb = `get-${toKebabCase(viewKey)}`;
				if (!allow(verb)) continue;

				const input = Schema.Struct({
					thing: Schema.optional(PiThingIdSchema),
					workspace: Schema.optional(PiWorkspaceIdSchema),
				});

				built.push(
					defineEffectTool({
						name: verb,
						description: `Read the "${viewKey}" view of a ${domainThing.domain.name} thing.`,
						input,
						output: viewMeta.stateSchema,
						run: (args) =>
							withWorkerThing(
								domainThing,
								objects,
								{
									thing: args.thing as ThingId | undefined,
									workspace: args.workspace as WorkspaceId | undefined,
								},
								async (ref) => {
									const member = (ref as unknown as Readonly<Record<string, { readonly value: unknown } | undefined>>)[
										viewKey
									];
									if (member === undefined) {
										throw new Error(`View "${viewKey}" is not granted`);
									}
									return member.value;
								},
							),
					}),
				);
			}

			// 2. Command tools: `<kebab-command>`
			for (const [cmdTag, cmdMeta] of domainThing.domain.commandMeta.entries()) {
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
							`Execute "${cmdTag}" on a ${domainThing.domain.name} thing.`,
						input,
						output: cmdMeta.outcomeSchema,
						run: (rawArgs) => {
							const { thing, workspace, ...cmdArgs } = rawArgs as Record<string, unknown>;
							return withWorkerThing(
								domainThing,
								objects,
								{
									thing: thing as ThingId | undefined,
									workspace: workspace as WorkspaceId | undefined,
								},
								async (ref, ctx) => {
									const fn = (ref as unknown as Readonly<Record<string, unknown>>)[cmdMeta.methodName];
									if (typeof fn !== "function") {
										throw new Error(`Command "${cmdTag}" is not granted`);
									}
									return (fn as (a: unknown, c: typeof ctx) => Promise<unknown>)(cmdArgs, ctx);
								},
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
