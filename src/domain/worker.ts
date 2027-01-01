// Auto-derives strictly `kebab-case` Pi Roam worker tools for a `DomainThing`
// on top of `defineEffectTool` + `withWorkerThing`. Zero `@alchemy.run/domain`
// runtime imports!

import type { FacetSelf, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type CodeModeTool, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PiThingIdSchema, PiWorkspaceIdSchema } from "../schema.ts";
import { defineEffectTool, withWorkerThing } from "../worker/index.ts";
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

			return built;
		},
	});
}
