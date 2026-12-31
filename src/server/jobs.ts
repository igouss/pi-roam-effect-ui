// Durable & in-memory Chord Job bridge (`self.job(JobDef, ...)`) for Effect programs.
// Maps `jobCtx.abortSignal` -> `Fiber.interrupt`, preserves `ChordError`/`PluginError`
// as typed Chord `JobError { kind: "threw", error }`, and exposes `CurrentChordJob`.

import {
	type Context as ChordContext,
	ChordError,
	type CommitPersistence,
	type JobCtx,
	type JobDefinition,
	type JobHandle,
	type Outcome,
	type PiRoamPrincipal,
	PluginError,
	type RunningEntry,
	reportError,
	type Self,
	type StartOptions,
	type Tx,
	type Watchable,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import {
	ChordSelf,
	CurrentChordCtx,
	resolveAmbientChordCtx,
	runEffectWithAbortSignal,
} from "../chord/follow-attach.ts";
import { type ChordCommandError, classifyChordError } from "../errors.ts";

export interface ChordJobContextService<S = unknown> {
	readonly jobId: string;
	readonly principal: PiRoamPrincipal | undefined;
	readonly ctx: JobCtx<PiRoamPrincipal, S>;
	readonly getState: () => Effect.Effect<S>;
	readonly updateState: <T>(
		fn: (draft: S) => T,
		options?: { readonly persistence?: CommitPersistence | undefined },
	) => Effect.Effect<T, ChordCommandError>;
}

/** Ambient Effect service giving `implementChordJob` handlers access to `jobId` & `state`. */
// biome-ignore lint/suspicious/noExplicitAny: polymorphic job state document type
export class CurrentChordJob extends Context.Service<CurrentChordJob, ChordJobContextService<any>>()(
	"igouss.effect-ui/CurrentChordJob",
) {
	/** Narrows `CurrentChordJob` to a concrete job state document type `S`. */
	static typed<S>(): Effect.Effect<ChordJobContextService<S>, never, CurrentChordJob> {
		return Effect.map(CurrentChordJob, (service) => service as unknown as ChordJobContextService<S>);
	}

	static getState<S = unknown>(): Effect.Effect<S, never, CurrentChordJob> {
		return Effect.flatMap(CurrentChordJob, (service) => service.getState() as Effect.Effect<S>);
	}

	static updateState<S = unknown, T = unknown>(
		fn: (draft: S) => T,
		options?: { readonly persistence?: CommitPersistence | undefined },
	): Effect.Effect<T, ChordCommandError, CurrentChordJob> {
		return Effect.flatMap(CurrentChordJob, (service) => service.updateState(fn as (draft: unknown) => T, options));
	}
}

export interface EffectJobHandle<A, R, S> {
	readonly handle: JobHandle<A, R, S>;
	readonly running: Watchable<readonly RunningEntry<A, S>[]>;
	readonly startEffect: (
		args: A,
		options?: StartOptions,
	) => Effect.Effect<
		{ readonly id: string; readonly outcome: () => Effect.Effect<Outcome<A, R, S>, ChordCommandError> },
		ChordCommandError
	>;
	readonly outcomeEffect: (id: string) => Effect.Effect<Outcome<A, R, S>, ChordCommandError>;
	readonly abortEffect: (id: string) => Effect.Effect<"marked" | "terminal", ChordCommandError>;
}

export interface ImplementChordJobOptions<A, R, S, E, Env> {
	readonly runtime?: ManagedRuntime.ManagedRuntime<Env, never> | undefined;
	readonly run: (args: A) => Effect.Effect<R, E, Env | CurrentChordJob | CurrentChordCtx>;
	readonly finish?:
		| ((outcome: Outcome<A, R, S>, tx: Tx) => void | Promise<void> | Effect.Effect<void, unknown, Env>)
		| undefined;
}

/**
 * Registers an Effect-powered implementation of a Chord `JobDefinition` via `self.job`.
 * Aborting the job or sealing the attempt cleanly interrupts the running Effect fiber.
 */
export function implementChordJob<A, R, S, E = never, Env = never>(
	self: Pick<Self<PiRoamPrincipal>, "job">,
	definition: JobDefinition<A, R, S>,
	options: ImplementChordJobOptions<A, R, S, E, Env>,
): EffectJobHandle<A, R, S> {
	const handle = self.job(definition, {
		run: async (args: A, jobCtx: JobCtx<PiRoamPrincipal, S>): Promise<R> => {
			const jobState = (
				jobCtx as {
					readonly state?: {
						readonly value: S;
						change: (
							fn: (draft: unknown) => unknown,
							ctx: ChordContext,
							opts?: { readonly persistence?: CommitPersistence },
						) => Promise<unknown>;
					};
				}
			).state;
			const jobService: ChordJobContextService<S> = {
				jobId: jobCtx.jobId,
				principal: jobCtx.principal,
				ctx: jobCtx,
				getState: () => Effect.sync(() => (jobState !== undefined ? jobState.value : (undefined as S))),
				updateState: <T>(
					fn: (draft: S) => T,
					updateOpts?: { readonly persistence?: CommitPersistence | undefined },
				): Effect.Effect<T, ChordCommandError> => {
					if (jobState === undefined) {
						return Effect.die(new Error(`Job "${definition.name}" does not declare a state document.`));
					}
					return Effect.tryPromise({
						try: async (signal) =>
							(await jobState.change(
								fn as (draft: unknown) => unknown,
								withAbortSignal(signal, jobCtx),
								updateOpts?.persistence !== undefined ? { persistence: updateOpts.persistence } : undefined,
							)) as T,
						catch: (error) => classifyChordError(error, { contract: definition.name, forCommand: true }),
					});
				},
			};

			const program = options
				.run(args)
				.pipe(Effect.provideService(CurrentChordJob, jobService), Effect.provideService(CurrentChordCtx, jobCtx));

			return await runEffectWithAbortSignal(program as Effect.Effect<R, E, Env>, {
				signal: jobCtx.abortSignal,
				runtime: options.runtime,
				onFailureExit: (cause) => {
					const squashed = Cause.squash(cause);
					if (
						!(squashed instanceof ChordError) &&
						!(squashed instanceof PluginError) &&
						!Cause.hasInterruptsOnly(cause)
					) {
						reportError(`igouss.effect-ui job "${definition.name}" (${jobCtx.jobId}) failed`, squashed, jobCtx);
					}
				},
			});
		},
		...(options.finish !== undefined
			? {
					finish: (outcome: Outcome<A, R, S>, tx: Tx) => {
						const res = options.finish?.(outcome, tx);
						if (res !== undefined && Effect.isEffect(res)) {
							return runEffectWithAbortSignal(res, { runtime: options.runtime });
						}
						return res;
					},
				}
			: {}),
	});

	return {
		handle,
		running: handle.running,
		startEffect: (args, startOptions) =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				return yield* Effect.tryPromise({
					try: async (signal) => {
						const run = await handle.start(args, withAbortSignal(signal, baseCtx), startOptions);
						return {
							id: run.id,
							outcome: () =>
								Effect.gen(function* () {
									const waitBaseCtx = yield* resolveAmbientChordCtx;
									return yield* Effect.tryPromise({
										try: async (waitSignal) => await run.outcome(withAbortSignal(waitSignal, waitBaseCtx)),
										catch: (error) =>
											classifyChordError(error, { contract: definition.name, forCommand: true }),
									});
								}),
						};
					},
					catch: (error) => classifyChordError(error, { contract: definition.name, forCommand: true }),
				});
			}),
		outcomeEffect: (id) =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				return yield* Effect.tryPromise({
					try: async (signal) => await handle.outcome(id, withAbortSignal(signal, baseCtx)),
					catch: (error) => classifyChordError(error, { contract: definition.name, forCommand: true }),
				});
			}),
		abortEffect: (id) =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				return yield* Effect.tryPromise({
					try: async (signal) => await handle.abort(id, withAbortSignal(signal, baseCtx)),
					catch: (error) => classifyChordError(error, { contract: definition.name, forCommand: true }),
				});
			}),
	};
}

/**
 * Registers an Effect-powered Chord `JobDefinition` reading `ChordSelf` from Effect context.
 */
export function makeChordJob<A, R, S, E = never, Env = never>(
	definition: JobDefinition<A, R, S>,
	options: ImplementChordJobOptions<A, R, S, E, Env>,
): Effect.Effect<EffectJobHandle<A, R, S>, never, ChordSelf> {
	return Effect.map(ChordSelf, (self) => implementChordJob(self, definition, options));
}
