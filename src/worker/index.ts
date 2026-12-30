// Worker-side Code Mode agent tool generator for `DomainThing`.
// Auto-derives strictly `kebab-case` Pi Roam `defineTool` entries from every
// `@alchemy.run/domain` View (`get-<view>`) and Command (`<kebab-command>`),
// resolving optional `thing` ids automatically via `inEffectAt`.

import {
	type Ctx,
	type FacetSelf,
	invalid,
	type JsonValue,
	obj,
	opt,
	type PiRoamPrincipal,
	type Schema as PiSchema,
	str,
	type ThingId,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	inEffectAt,
	type KindTool,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type AnyDomainThing, type DomainViewSpec, toKebabCase } from "../domain/thing.ts";

const AnyJsonSchema = unknown() as unknown as PiSchema<JsonValue>;

/** Returns the exact `kebab-case` tool verbs auto-derived for a `DomainThing`. */
export function domainThingToolVerbs(domainThing: AnyDomainThing): ReadonlyArray<string> {
	const verbs: Array<string> = [];
	for (const viewKey of Object.keys(domainThing.views)) {
		verbs.push(`get-${toKebabCase(viewKey)}`);
	}
	for (const cmdTag of Object.keys(domainThing.commands)) {
		verbs.push(toKebabCase(cmdTag));
	}
	return verbs;
}

function extractObjectProperties(schema: PiSchema): Record<string, PiSchema> {
	if (typeof schema === "object" && schema !== null) {
		const rec = schema as {
			readonly properties?: Record<string, PiSchema>;
			readonly required?: ReadonlyArray<string>;
		};
		if (rec.properties !== undefined) {
			const required = new Set(rec.required ?? []);
			const out: Record<string, PiSchema> = {};
			for (const [k, v] of Object.entries(rec.properties)) {
				out[k] = (required.has(k) ? v : opt(v)) as PiSchema;
			}
			return out;
		}
	}
	return {};
}

async function resolveTargetRef(
	domainThing: AnyDomainThing,
	here: SessionObjects["here"],
	thing: ThingId | undefined,
	tick: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Record<string, unknown>> {
	if (thing !== undefined) {
		return (await getThingWith(domainThing.kind, thing, tick as never, ctx)) as unknown as Record<string, unknown>;
	}
	const found = await inEffectAt(here, undefined, domainThing.kind, ctx);
	const narrowed = withTicks(found as never, tick as never);
	if (narrowed === undefined) {
		throw invalid("args", `${domainThing.name} "${tick}" access is not granted here.`);
	}
	return narrowed as unknown as Record<string, unknown>;
}

export interface DomainThingToolsOptions {
	readonly description?: string | undefined;
	readonly instructions?: string | undefined;
	readonly extraTools?: ((session: SessionObjects) => ReadonlyArray<KindTool>) | undefined;
}

/**
 * Registers auto-derived `kebab-case` Pi Roam Code Mode tools for every View
 * and Command of `domainThing`.
 */
export function domainThingTools(
	self: FacetSelf,
	domainThing: AnyDomainThing,
	options?: DomainThingToolsOptions,
): void {
	thingTools(self, domainThing.kind, {
		description: options?.description ?? `${domainThing.name} domain views and commands.`,
		instructions:
			options?.instructions ??
			`Read state with get-<view> tools and mutate state with command tools. Domain rejections return structured errors.`,
		tools: (session: SessionObjects): KindTool[] => {
			const tools: KindTool[] = [];
			const thingParam = opt(str<ThingId>());

			for (const [viewKey, rawSpec] of Object.entries(domainThing.views)) {
				const viewSpec = rawSpec as DomainViewSpec;
				const verb = `get-${toKebabCase(viewKey)}`;
				tools.push(
					defineTool({
						name: verb,
						description: `Read the "${viewKey}" view of ${domainThing.name}.`,
						parameters: obj({ thing: thingParam }),
						structuredOutputSchema: AnyJsonSchema,
						replay: "safe",
						execute: async ({ thing }, _api, context) =>
							answered(
								await chord(async (ctx) => {
									const ref = await resolveTargetRef(
										domainThing,
										session.here,
										thing as ThingId | undefined,
										viewSpec.tick,
										ctx,
									);
									const member = ref[viewKey] as { readonly value?: unknown } | undefined;
									return (member?.value ?? null) as JsonValue;
								}, context),
							),
					}),
				);
			}

			for (const cmdSpec of Object.values(domainThing.commands)) {
				const verb = toKebabCase(cmdSpec.tag);
				const argProps = extractObjectProperties(cmdSpec.wireArgsSchema);
				tools.push(
					defineTool({
						name: verb,
						description: cmdSpec.description ?? `Run ${cmdSpec.tag} on ${domainThing.name}.`,
						parameters: obj({
							thing: thingParam,
							...argProps,
						}),
						structuredOutputSchema: AnyJsonSchema,
						replay: "unsafe",
						execute: async (rawArgs, _api, context) =>
							answered(
								await chord(async (ctx) => {
									const { thing, ...rest } = rawArgs as Record<string, unknown> & {
										readonly thing?: ThingId | undefined;
									};
									const ref = await resolveTargetRef(domainThing, session.here, thing, cmdSpec.tick, ctx);
									const invoke = ref[cmdSpec.methodName] as
										| ((a: unknown, c: Ctx<PiRoamPrincipal>) => Promise<unknown>)
										| undefined;
									if (invoke === undefined) {
										throw invalid(
											"args",
											`Method "${cmdSpec.methodName}" is not available on "${cmdSpec.tick}".`,
										);
									}
									const outcome = (await invoke(rest, ctx)) as {
										readonly _tag?: string;
										readonly version?: number;
										readonly reply?: unknown;
										readonly rejection?: { readonly _tag?: string } & Record<string, unknown>;
									};
									if (outcome._tag === "Rejected") {
										const tag = outcome.rejection?._tag ?? "Rejected";
										throw invalid("args", `Rejected (${tag}): ${JSON.stringify(outcome.rejection)}`);
									}
									return {
										ok: true,
										version: outcome.version ?? 0,
										reply: (outcome.reply ?? null) as JsonValue,
									} as JsonValue;
								}, context),
							),
					}),
				);
			}

			if (options?.extraTools !== undefined) {
				tools.push(...options.extraTools(session));
			}

			return tools;
		},
	});
}
