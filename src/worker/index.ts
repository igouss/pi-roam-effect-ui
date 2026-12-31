// Worker-side Code Mode agent tool generator for `DomainThing`.
// Auto-derives strictly `kebab-case` Pi Roam `defineTool` entries from every
// `@alchemy.run/domain` View (`get-<view>`) and Command (`<kebab-command>`),
// resolving optional `thing` ids automatically via `inEffectAt`.

import {
	type AnyKind,
	arr,
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	type Ctx,
	type FacetSelf,
	type IdOf,
	int,
	invalid,
	type JsonValue,
	lit,
	obj,
	opt,
	type PiRoamPrincipal,
	type Schema as PiSchema,
	type RequestType,
	str,
	TextReplacement,
	type ThingId,
	type TickName,
	unsafe,
	type WithTicks,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { chord, raiseAsAgents, withRequestInvocation } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	type KindTool,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import { CurrentChordCtx, runEffectWithAbortSignal } from "../chord/follow-attach.ts";
import type { CompiledDomainTextSpec } from "../domain/texts.ts";
import { type AnyDomainThing, type DomainViewSpec, toKebabCase } from "../domain/types.ts";
import { type ChordCommandError, classifyChordError } from "../errors.ts";
import { toPiSchema } from "../schema.ts";

export {
	atomToFollowAttach,
	ChordSelf,
	ChordSelfLayer,
	CurrentChordCtx,
	CurrentChordCtxLayer,
	makeAtomFollowAttach,
	resolveAmbientChordCtx,
	runChordTx,
	runEffectWithAbortSignal,
	streamToFollowAttach,
} from "../chord/follow-attach.ts";
export {
	type ChordJobContextService,
	CurrentChordJob,
	type EffectJobHandle,
	type ImplementChordJobOptions,
	implementChordJob,
	makeChordJob,
} from "../server/jobs.ts";

import {
	CurrentHarnessCtx,
	type EffectHarnessPart,
	type HeldDomainThing,
	registerDomainThingHarness,
	registerEffectThingHarness,
	resolveWorkerThing,
} from "./harness.ts";

export {
	CurrentHarnessCtx,
	type EffectHarnessPart,
	type HeldDomainThing,
	registerDomainThingHarness,
	registerEffectThingHarness,
	resolveWorkerThing,
};

export interface PiWorkerToolService {
	readonly session: SessionObjects | undefined;
	readonly api: Parameters<typeof withRequestInvocation>[0];
	readonly chord: <A>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>) => Effect.Effect<A, ChordCommandError>;
	readonly raiseRequest: <I>(
		type: Pick<RequestType<I>, "name" | "input">,
		args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
	) => Effect.Effect<Awaited<ReturnType<typeof raiseAsAgents<I>>>, ChordCommandError>;
}

/** Ambient Effect service available inside worker tools created via `defineEffectTool`. */
export class PiWorkerTool extends Context.Service<PiWorkerTool, PiWorkerToolService>()(
	"igouss.effect-ui/PiWorkerTool",
) {
	static chord<A>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>): Effect.Effect<A, ChordCommandError, PiWorkerTool> {
		return Effect.flatMap(PiWorkerTool, (tool) => tool.chord(fn));
	}

	static raiseRequest<I>(
		type: Pick<RequestType<I>, "name" | "input">,
		args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
	): Effect.Effect<Awaited<ReturnType<typeof raiseAsAgents<I>>>, ChordCommandError, PiWorkerTool> {
		return Effect.flatMap(PiWorkerTool, (tool) => tool.raiseRequest(type, args));
	}

	static resolveThing<K extends AnyKind, const TTick extends TickName<K["contract"]>>(
		Kind: K,
		thing: IdOf<K> | undefined,
		tick: TTick,
	): Effect.Effect<WithTicks<K["contract"], [TTick]>, ChordCommandError, PiWorkerTool> {
		return resolveWorkerThingEffect(Kind, thing, tick);
	}

	static withThing<K extends AnyKind, const TTick extends TickName<K["contract"]>, A>(
		Kind: K,
		thing: IdOf<K> | undefined,
		tick: TTick,
		run: (ref: WithTicks<K["contract"], [TTick]>, ctx: Ctx<PiRoamPrincipal>) => Promise<A>,
	): Effect.Effect<A, ChordCommandError, PiWorkerTool> {
		return withWorkerThingEffect(Kind, thing, tick, run);
	}
}

function normalizeChordContext(
	context?: ChordContext | { readonly abortSignal?: AbortSignal | undefined },
): ChordContext {
	if (context !== undefined && typeof (context as Partial<ChordContext>).value === "function") {
		return context as ChordContext;
	}
	if (context?.abortSignal !== undefined) {
		return withAbortSignal(context.abortSignal, BACKGROUND_CONTEXT);
	}
	return BACKGROUND_CONTEXT;
}

/** Builds a `PiWorkerToolService` bound to a worker tool call's `api`, invocation context, and optional `session`. */
export function makePiWorkerToolService(
	api: Parameters<typeof withRequestInvocation>[0],
	context?: ChordContext | { readonly abortSignal?: AbortSignal | undefined },
	session?: SessionObjects,
): PiWorkerToolService {
	const baseContext = normalizeChordContext(context);
	const runChord = <A>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>): Effect.Effect<A, ChordCommandError> =>
		Effect.tryPromise({
			try: (signal) => chord(fn, withAbortSignal(signal, baseContext) as Parameters<typeof chord>[1]),
			catch: (error) => classifyChordError(error, { contract: "worker-tool", forCommand: true }),
		});

	return {
		session,
		api,
		chord: runChord,
		raiseRequest: <I>(
			type: Pick<RequestType<I>, "name" | "input">,
			args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
		) =>
			Effect.tryPromise({
				try: (signal) =>
					chord(
						(ctx) => raiseAsAgents(type, args, withRequestInvocation(api, ctx)),
						withAbortSignal(signal, baseContext) as Parameters<typeof chord>[1],
					),
				catch: (error) => classifyChordError(error, { contract: type.name, forCommand: true }),
			}),
	};
}

/** Provides `PiWorkerTool` for a worker tool invocation. */
export const PiWorkerToolLayer = (
	api: Parameters<typeof withRequestInvocation>[0],
	context?: ChordContext | { readonly abortSignal?: AbortSignal | undefined },
	session?: SessionObjects,
): Layer.Layer<PiWorkerTool> => Layer.succeed(PiWorkerTool, makePiWorkerToolService(api, context, session));

/** Raises a registered, worker-enabled Pi Roam Request via the ambient `PiWorkerTool` service. */
export function raiseAgentRequestEffect<I>(
	type: Pick<RequestType<I>, "name" | "input">,
	args: Parameters<typeof raiseAsAgents<I>>[1] & { readonly input: NoInfer<I> & JsonValue },
): Effect.Effect<Awaited<ReturnType<typeof raiseAsAgents<I>>>, ChordCommandError, PiWorkerTool> {
	return Effect.flatMap(PiWorkerTool, (tool) => tool.raiseRequest(type, args));
}

/**
 * Defines a Pi Roam worker tool whose `execute` runs an Effect with ambient
 * `PiWorkerTool` (and optional `runtime`), wiring `abortSignal` -> `Fiber.interrupt`.
 */
export function defineEffectTool<Args, Env = never, E = unknown>(config: {
	readonly name: string;
	readonly description: string;
	readonly parameters: PiSchema<Args>;
	readonly structuredOutputSchema: PiSchema<JsonValue>;
	readonly replay: "safe" | "unsafe";
	readonly runtime?: ManagedRuntime.ManagedRuntime<Env, never> | undefined;
	readonly session?: SessionObjects | undefined;
	readonly execute: (args: Args) => Effect.Effect<JsonValue, E, Env | PiWorkerTool | CurrentChordCtx>;
}): KindTool {
	return defineTool({
		name: config.name,
		description: config.description,
		parameters: config.parameters,
		structuredOutputSchema: config.structuredOutputSchema,
		replay: config.replay,
		execute: async (rawArgs, api, context) => {
			const baseContext = normalizeChordContext(
				context as ChordContext | { readonly abortSignal?: AbortSignal | undefined } | undefined,
			);
			const toolService = makePiWorkerToolService(api, baseContext, config.session);
			const program = config
				.execute(rawArgs as Args)
				.pipe(
					Effect.provideService(PiWorkerTool, toolService),
					Effect.provideService(CurrentChordCtx, baseContext),
				);
			const signal = baseContext.abortSignal;
			const value = await runEffectWithAbortSignal(program as Effect.Effect<JsonValue, E, Env>, {
				signal,
				runtime: config.runtime,
			});
			return answered(value);
		},
	});
}

/** Returns the exact `kebab-case` tool verbs auto-derived for a `DomainThing`. */
export function domainThingToolVerbs(domainThing: AnyDomainThing): ReadonlyArray<string> {
	const verbs: Array<string> = [];
	for (const viewKey of Object.keys(domainThing.views)) {
		verbs.push(`get-${toKebabCase(viewKey)}`);
	}
	for (const cmdTag of Object.keys(domainThing.commands)) {
		verbs.push(toKebabCase(cmdTag));
	}
	for (const rawSpec of Object.values(domainThing.texts ?? {})) {
		const spec = rawSpec as CompiledDomainTextSpec;
		if (!spec.exposeMethods) continue;
		const slug = toKebabCase(spec.short);
		verbs.push(`read-${slug}`, `write-${slug}`, `edit-${slug}`);
	}
	return verbs;
}

function extractObjectSchema(schema: PiSchema): {
	readonly properties: Record<string, PiSchema>;
	readonly defs?: Record<string, unknown> | undefined;
} {
	if (typeof schema === "object" && schema !== null) {
		const rec = schema as {
			readonly properties?: Record<string, PiSchema>;
			readonly required?: ReadonlyArray<string>;
			readonly $defs?: Record<string, unknown>;
		};
		const defs = rec.$defs !== undefined && Object.keys(rec.$defs).length > 0 ? rec.$defs : undefined;
		if (rec.properties !== undefined) {
			const required = new Set(rec.required ?? []);
			const properties: Record<string, PiSchema> = {};
			for (const [k, v] of Object.entries(rec.properties)) {
				properties[k] = (required.has(k) ? v : opt(v)) as PiSchema;
			}
			return { properties, defs };
		}
		return { properties: {}, defs };
	}
	return { properties: {} };
}

/**
 * Effect helper resolving a worker Thing reference via the ambient `PiWorkerTool`
 * service (`session.here` + `tool.chord`).
 */
export function resolveWorkerThingEffect<K extends AnyKind, const TTick extends TickName<K["contract"]>>(
	Kind: K,
	thing: IdOf<K> | undefined,
	tick: TTick,
): Effect.Effect<WithTicks<K["contract"], [TTick]>, ChordCommandError, PiWorkerTool> {
	return withWorkerThingEffect(Kind, thing, tick, async (ref) => ref);
}

/**
 * Resolves a worker Thing reference and invokes `run(ref, ctx)` inside a single
 * `PiWorkerTool.chord` scope so the acquired `Reference` is never used after release.
 */
export function withWorkerThingEffect<K extends AnyKind, const TTick extends TickName<K["contract"]>, A>(
	Kind: K,
	thing: IdOf<K> | undefined,
	tick: TTick,
	run: (ref: WithTicks<K["contract"], [TTick]>, ctx: Ctx<PiRoamPrincipal>) => Promise<A>,
): Effect.Effect<A, ChordCommandError, PiWorkerTool> {
	return Effect.flatMap(PiWorkerTool, (tool) => {
		if (tool.session === undefined) {
			return Effect.fail(
				classifyChordError(invalid("args", `Missing SessionObjects context for "${Kind.name}".`), {
					contract: Kind.name,
					forCommand: true,
				}),
			);
		}
		const here = tool.session.here;
		return tool.chord(async (ctx) => {
			const ref = await resolveWorkerThing(Kind, here, thing, tick, ctx);
			return await run(ref, ctx);
		});
	});
}

async function resolveTargetRef(
	domainThing: AnyDomainThing,
	here: SessionObjects["here"],
	thing: ThingId | undefined,
	tick: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Record<string, unknown>> {
	return (await resolveWorkerThing(domainThing.kind, here, thing as never, tick as never, ctx)) as unknown as Record<
		string,
		unknown
	>;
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
						structuredOutputSchema: viewSpec.wireStateSchema as unknown as PiSchema<JsonValue>,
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
				const { properties: argProps, defs } = extractObjectSchema(cmdSpec.wireArgsSchema);
				const baseParams = obj({
					thing: thingParam,
					...argProps,
				});
				const parameters =
					defs !== undefined
						? (unsafe({ ...(baseParams as Record<string, unknown>), $defs: defs }) as typeof baseParams)
						: baseParams;
				const structuredOutputSchema = obj({
					ok: lit(true),
					version: int(),
					reply: toPiSchema(cmdSpec.replySchema),
				}) as unknown as PiSchema<JsonValue>;
				tools.push(
					defineTool({
						name: verb,
						description: cmdSpec.description ?? `Run ${cmdSpec.tag} on ${domainThing.name}.`,
						parameters,
						structuredOutputSchema,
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

			const writtenOutput = obj({ counter: int(), text: str() }) as unknown as PiSchema<JsonValue>;
			const editsSchema = arr(TextReplacement, { min: 1, max: 100 });
			for (const rawSpec of Object.values(domainThing.texts ?? {})) {
				const spec = rawSpec as CompiledDomainTextSpec;
				if (!spec.exposeMethods) continue;
				const slug = toKebabCase(spec.short);
				tools.push(
					defineTool({
						name: `read-${slug}`,
						description: `Read the collaborative text "${spec.short}" on ${domainThing.name}.`,
						parameters: obj({ thing: thingParam }),
						structuredOutputSchema: writtenOutput,
						replay: "safe",
						execute: async ({ thing }, _api, context) =>
							answered(
								await chord(async (ctx) => {
									const ref = await resolveTargetRef(
										domainThing,
										session.here,
										thing as ThingId | undefined,
										spec.readTick,
										ctx,
									);
									const invoke = ref[spec.readMethodName] as
										| ((a: Record<string, never>, c: Ctx<PiRoamPrincipal>) => Promise<JsonValue>)
										| undefined;
									if (invoke === undefined) {
										throw invalid(
											"args",
											`Method "${spec.readMethodName}" is not available on "${spec.readTick}".`,
										);
									}
									return await invoke({}, ctx);
								}, context),
							),
					}),
					defineTool({
						name: `write-${slug}`,
						description: `Replace collaborative text "${spec.short}" (optional \`base\` for 3-way merge).`,
						parameters: obj({
							thing: thingParam,
							text: spec.maxLength !== undefined ? str({ max: spec.maxLength }) : str(),
							base: opt(str()),
						}),
						structuredOutputSchema: writtenOutput,
						replay: "unsafe",
						execute: async ({ thing, text, base }, _api, context) =>
							answered(
								await chord(async (ctx) => {
									const ref = await resolveTargetRef(
										domainThing,
										session.here,
										thing as ThingId | undefined,
										spec.writeTick,
										ctx,
									);
									const invoke = ref[spec.writeMethodName] as
										| ((
												a: { readonly text: string; readonly base?: string },
												c: Ctx<PiRoamPrincipal>,
										  ) => Promise<JsonValue>)
										| undefined;
									if (invoke === undefined) {
										throw invalid(
											"args",
											`Method "${spec.writeMethodName}" is not available on "${spec.writeTick}".`,
										);
									}
									return await invoke(base !== undefined ? { text, base } : { text }, ctx);
								}, context),
							),
					}),
					defineTool({
						name: `edit-${slug}`,
						description: `Apply exact search/replace edits to collaborative text "${spec.short}", merging with live typing.`,
						parameters: obj({ thing: thingParam, edits: editsSchema }),
						structuredOutputSchema: writtenOutput,
						replay: "unsafe",
						execute: async ({ thing, edits }, _api, context) =>
							answered(
								await chord(async (ctx) => {
									const ref = await resolveTargetRef(
										domainThing,
										session.here,
										thing as ThingId | undefined,
										spec.writeTick,
										ctx,
									);
									const invoke = ref[spec.editMethodName] as
										| ((a: { readonly edits: unknown }, c: Ctx<PiRoamPrincipal>) => Promise<JsonValue>)
										| undefined;
									if (invoke === undefined) {
										throw invalid(
											"args",
											`Method "${spec.editMethodName}" is not available on "${spec.writeTick}".`,
										);
									}
									return await invoke({ edits }, ctx);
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
