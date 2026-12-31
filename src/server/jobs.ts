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
		// TODO
	}

	static getState<S = unknown>(): Effect.Effect<S, never, CurrentChordJob> {
		// TODO
	}

	static updateState<S = unknown, T = unknown>(
		fn: (draft: S) => T,
		options?: { readonly persistence?: CommitPersistence | undefined },
	): Effect.Effect<T, ChordCommandError, CurrentChordJob> {
		// TODO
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
	// TODO
}

/**
 * Registers an Effect-powered Chord `JobDefinition` reading `ChordSelf` from Effect context.
 */
export function makeChordJob<A, R, S, E = never, Env = never>(
	definition: JobDefinition<A, R, S>,
	options: ImplementChordJobOptions<A, R, S, E, Env>,
): Effect.Effect<EffectJobHandle<A, R, S>, never, ChordSelf> {
	// TODO
}
