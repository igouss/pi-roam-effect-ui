// Minimal, domain-independent Effect <-> Pi Roam worker tool & harness bridge.

import {
	type AnyKind,
	type ChordError,
	type Context,
	type Contract,
	type Ctx,
	type FacetSelf,
	forbidden,
	type IdOf,
	isChordError,
	type JsonValue,
	type ParamsOf,
	type PiRoamPrincipal,
	PluginError,
	type Reference,
	ticksOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord, hold, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type CodeModeTool,
	defineTool,
	getThing,
	type HarnessPart,
	type HeldThing,
	inEffectAt,
	type SessionObjects,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import * as ContextTag from "effect/Context";
import * as Effect from "effect/Effect";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import type * as Schema from "effect/Schema";
import {
	CurrentChordCtx,
	type MethodArgsOf,
	type MethodNameOf,
	type MethodResultOf,
	runChordEffect,
	type StateNameOf,
	type StateValueOf,
} from "../chord/bridge.ts";
import { formatChordError } from "../chord/errors.ts";
import { toPiSchema } from "../schema.ts";

const KEBAB_CASE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Ambient worker tool execution services backed by Pi Roam's `chord()` and `hold()`. */
export interface PiWorkerService {
	readonly ctx: Context;
	readonly api: ToolExecutionApi<JsonValue, JsonValue>;
	readonly chord: <A>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<A>) => Effect.Effect<A, Error | ChordError | PluginError>;
	readonly hold: <C extends Contract>(Type: C, params: ParamsOf<C>) => Reference<C>;
}

export class PiWorker extends ContextTag.Service<PiWorker, PiWorkerService>()("igouss.effect-ui/PiWorker") {}

/**
 * Defines a Pi Roam Code Mode tool using `effect/Schema` + `Effect`.
 * Validates `kebab-case` verb naming, compiles schemas via `toPiSchema`,
 * bridges `context.abortSignal` -> `Fiber.interrupt`, and provides `PiWorker`.
 * Requires `runtime` at compile time whenever `run` requires services beyond
 * `PiWorker | CurrentChordCtx`.
 */
export function defineEffectTool<In extends Schema.Top, Out extends Schema.Top, E = unknown>(
	spec: {
		readonly name: string;
		readonly description: string;
		readonly input: In;
		readonly output: Out;
		readonly scope?: "main" | undefined;
		readonly run: (input: In["Type"]) => Effect.Effect<Out["Type"], E, PiWorker | CurrentChordCtx>;
	},
	runtime?: ManagedRuntime.ManagedRuntime<never, never>,
): CodeModeTool;
export function defineEffectTool<In extends Schema.Top, Out extends Schema.Top, E, R>(
	spec: {
		readonly name: string;
		readonly description: string;
		readonly input: In;
		readonly output: Out;
		readonly scope?: "main" | undefined;
		readonly run: (input: In["Type"]) => Effect.Effect<Out["Type"], E, R | PiWorker | CurrentChordCtx>;
	},
	runtime: ManagedRuntime.ManagedRuntime<Exclude<R, PiWorker | CurrentChordCtx>, never>,
): CodeModeTool;
export function defineEffectTool<
	In extends Schema.Top,
	Out extends Schema.Top,
	E = unknown,
	R = never,
>(
	spec: {
		readonly name: string;
		readonly description: string;
		readonly input: In;
		readonly output: Out;
		readonly scope?: "main" | undefined;
		readonly run: (
			input: In["Type"],
		) => Effect.Effect<Out["Type"], E, R | PiWorker | CurrentChordCtx>;
	},
	runtime?: ManagedRuntime.ManagedRuntime<never, never>,
): CodeModeTool {
	if (!KEBAB_CASE.test(spec.name)) {
		throw new Error(`defineEffectTool: tool name "${spec.name}" must be kebab-case`);
	}
	const parameters = toPiSchema(spec.input) as object;
	const structuredOutputSchema = toPiSchema(spec.output) as object;

	return defineTool({
		name: spec.name,
		description: spec.description,
		parameters,
		structuredOutputSchema,
		...(spec.scope !== undefined ? { scope: spec.scope } : {}),
		execute: async (rawArgs, api, context) => {
			const workerService: PiWorkerService = {
				ctx: context,
				api,
				chord: (fn) =>
					Effect.tryPromise({
						try: () => chord(fn, context),
						catch: (err) =>
							isChordError(err) || err instanceof PluginError || err instanceof Error
								? err
								: new Error(formatChordError(err)),
					}),
				hold: (Type, params) => hold(Type, params, context),
			};

			const program = spec.run(rawArgs as In["Type"]).pipe(
				Effect.provideService(PiWorker, workerService),
			);

			try {
				const value =
					runtime !== undefined
						? await runChordEffect<Out["Type"], E, Exclude<R, PiWorker> | CurrentChordCtx>(
								context,
								program as Effect.Effect<Out["Type"], E, Exclude<R, PiWorker> | CurrentChordCtx>,
								runtime as ManagedRuntime.ManagedRuntime<Exclude<Exclude<R, PiWorker> | CurrentChordCtx, CurrentChordCtx>, never>,
							)
						: await runChordEffect<Out["Type"], E>(
								context,
								program as Effect.Effect<Out["Type"], E, CurrentChordCtx>,
							);
				return answered(value as JsonValue);
			} catch (err) {
				// Pi Roam harness convention: rethrow aborts so the runtime recognizes cancellation
				// instead of presenting an aborted run as a recoverable tool error.
				if (context.abortSignal?.aborted === true) throw err;
				return {
					isError: true as const,
					output: [{ type: "text" as const, text: formatChordError(err) }],
				};
			}
		},
	});
}

/**
 * Resolves a Thing of `kind` (explicit `thingId` via `getThing`, or the thing
 * in effect at `workspace` / the session via `inEffectAt`) and executes
 * `fn(ref, ctx)` inside a single Chord call scope (`chord(...)`).
 */
export function withWorkerThing<K extends AnyKind, A>(
	kind: K,
	objects: SessionObjects,
	target: { readonly thing?: IdOf<K> | undefined; readonly workspace?: WorkspaceId | undefined },
	fn: (ref: Reference<K["contract"]>, ctx: Ctx<PiRoamPrincipal>) => Promise<A>,
): Effect.Effect<A, Error | ChordError | PluginError, PiWorker> {
	return Effect.gen(function* () {
		const worker = yield* PiWorker;
		return yield* worker.chord(async (ctx) => {
			const ref =
				target.thing !== undefined
					? await getThing(kind, target.thing, ctx)
					: await inEffectAt(objects.here, target.workspace, kind, ctx);
			if (ref === undefined) {
				throw new Error(`No "${kind.name}" thing is in effect here`);
			}
			return fn(ref, ctx);
		});
	});
}

function requiredTicksForMember(contract: Contract, memberName: string): readonly string[] {
	return ticksOf(contract)
		.filter((t) => t.gives.includes(memberName))
		.map((t) => t.name);
}

function formatMissingMemberPermission(
	kind: AnyKind,
	memberKind: "Method" | "State",
	memberName: string,
): string {
	const ticks = requiredTicksForMember(kind.contract, memberName);
	if (ticks.length === 1) {
		return `${memberKind} "${memberName}" on "${kind.name}" requires the "${ticks[0]}" permission.`;
	}
	if (ticks.length > 1) {
		return `${memberKind} "${memberName}" on "${kind.name}" requires one of these permissions: ${ticks.map((t) => `"${t}"`).join(", ")}.`;
	}
	return `${memberKind} "${memberName}" on "${kind.name}" is not granted to this caller.`;
}

/**
 * Calls a tick-gated method on a resolved Thing of `kind` with compile-time
 * method/argument/result checking and fail-closed `forbidden(...)` enforcement
 * when the caller lacks the required permission tick.
 */
export function callWorkerThingMethod<
	K extends AnyKind,
	M extends MethodNameOf<K["contract"]>,
>(
	kind: K,
	objects: SessionObjects,
	target: { readonly thing?: IdOf<K> | undefined; readonly workspace?: WorkspaceId | undefined },
	methodName: M,
	...rest: [MethodArgsOf<K["contract"], M>] extends [undefined]
		? [args?: undefined, options?: { readonly deniedMessage?: string | undefined }]
		: [args: MethodArgsOf<K["contract"], M>, options?: { readonly deniedMessage?: string | undefined }]
): Effect.Effect<MethodResultOf<K["contract"], M>, Error | ChordError | PluginError, PiWorker> {
	const [args, options] = rest;
	return withWorkerThing(kind, objects, target, async (ref, ctx) => {
		const fn = (ref as unknown as Readonly<Record<string, unknown>>)[methodName];
		if (typeof fn !== "function") {
			throw forbidden(
				options?.deniedMessage ??
					formatMissingMemberPermission(kind, "Method", methodName),
			);
		}
		return args === undefined
			? (fn as (c: typeof ctx) => Promise<MethodResultOf<K["contract"], M>>)(ctx)
			: (fn as (a: unknown, c: typeof ctx) => Promise<MethodResultOf<K["contract"], M>>)(args, ctx);
	});
}

/**
 * Reads a tick-gated state member from a resolved Thing of `kind` with compile-time
 * member/value checking and fail-closed `forbidden(...)` enforcement when not granted.
 */
export function readWorkerThingState<
	K extends AnyKind,
	S extends StateNameOf<K["contract"]>,
>(
	kind: K,
	objects: SessionObjects,
	target: { readonly thing?: IdOf<K> | undefined; readonly workspace?: WorkspaceId | undefined },
	stateName: S,
	options?: { readonly deniedMessage?: string | undefined },
): Effect.Effect<StateValueOf<K["contract"], S>, Error | ChordError | PluginError, PiWorker> {
	return withWorkerThing(kind, objects, target, async (ref) => {
		const member = (ref as unknown as Readonly<Record<string, { readonly value: unknown } | undefined>>)[
			stateName
		];
		if (member === undefined) {
			throw forbidden(
				options?.deniedMessage ??
					formatMissingMemberPermission(kind, "State", stateName),
			);
		}
		return member.value as StateValueOf<K["contract"], S>;
	});
}

/**
 * Registers a Pi Roam `thingHarness` part whose `ready` / `effect` callbacks
 * run Effect programs bound to the harness context's `abortSignal`.
 */
export function registerEffectHarness<K extends AnyKind>(
	self: FacetSelf,
	kind: K,
	build: (things: readonly HeldThing<K>[], objects: SessionObjects) => {
		readonly part: Omit<HarnessPart, "ready" | "effect">;
		readonly ready?: ((ctx: Context) => Effect.Effect<void, unknown, CurrentChordCtx>) | undefined;
		readonly effect?: ((ctx: Context) => Effect.Effect<void, unknown, CurrentChordCtx>) | undefined;
	},
): void {
	thingHarness(self, kind, (things, objects) => {
		const built = build(things, objects);
		return {
			...built.part,
			...(built.ready !== undefined
				? { ready: (ctx: Context) => runChordEffect(ctx, built.ready!(ctx)) }
				: {}),
			...(built.effect !== undefined
				? { effect: (ctx: Context) => runChordEffect(ctx, built.effect!(ctx)) }
				: {}),
		} as HarnessPart;
	});
}
