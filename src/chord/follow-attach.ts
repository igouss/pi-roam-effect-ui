// Shared Chord `FollowAttach` and `self.tx` Effect bridges usable in BOTH
// server and worker facets (imports ONLY `@earendil-works/pi-roam/v1`).

import {
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	type Ctx,
	type FollowAttach,
	type JsonValue,
	type PiRoamPrincipal,
	type Self,
	type Tx,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { type ChordCommandError, classifyChordError } from "../errors.ts";
import { getState, makeState, modifyState } from "../state.ts";

/** Ambient Chord `Self` service for local objects on server and worker facets. */
export class ChordSelf extends Context.Service<ChordSelf, Self<PiRoamPrincipal>>()("igouss.effect-ui/ChordSelf") {}

/** Provides `ChordSelf` for a Chord local object instance. */
export const ChordSelfLayer = (self: Self<PiRoamPrincipal>): Layer.Layer<ChordSelf> => {
	// TODO
};

/** Ambient Chord `Ctx` service carrying call principal, deadline, and abortSignal. */
export class CurrentChordCtx extends Context.Service<CurrentChordCtx, Ctx<PiRoamPrincipal>>()(
	"igouss.effect-ui/CurrentChordCtx",
) {}

/** Provides `CurrentChordCtx` for a Chord invocation. */
export const CurrentChordCtxLayer = (ctx: Ctx<PiRoamPrincipal>): Layer.Layer<CurrentChordCtx> =>
	{
	// TODO
};

/** Reads ambient `CurrentChordCtx` when present, falling back to `BACKGROUND_CONTEXT`. */
export const resolveAmbientChordCtx: Effect.Effect<ChordContext> = Effect.map(
	Effect.serviceOption(CurrentChordCtx),
	Option.getOrElse((): ChordContext => BACKGROUND_CONTEXT),
);

/**
 * Runs an Effect on `runtime` (when provided) or the default runtime, wiring
 * `options.signal` -> `Fiber.interrupt` and cleaning up the abort listener on exit.
 */
export async function runEffectWithAbortSignal<A, E, R>(
	effect: Effect.Effect<A, E, R>,
	options?: {
		readonly signal?: AbortSignal | undefined;
		readonly runtime?: ManagedRuntime.ManagedRuntime<R, never> | undefined;
		readonly onFailureExit?: ((cause: Cause.Cause<E>) => void) | undefined;
	},
): Promise<A> {
	// TODO
}

type FollowAttachState = { readonly _tag: "Pending" } | { readonly _tag: "Attached" } | { readonly _tag: "Detached" };

/**
 * Adapts an Effect `Stream<T, E, R>` into a Chord `FollowAttach<T>` usable
 * directly inside `self.follow(...)` on any server or worker local object.
 * Uses a **single** Effect fiber (zero nested `forkScoped`), resolves via
 * `Deferred` on the first emitted element (`undefined` if empty), and
 * interrupts the fiber cleanly when Chord detaches.
 */
export function streamToFollowAttach<T, E = unknown, R = never>(
	stream: Stream.Stream<T, E, R>,
	options?: { readonly runtime?: ManagedRuntime.ManagedRuntime<R, never> | undefined },
): FollowAttach<T> {
	// TODO
}

/**
 * Adapts a synchronous Effect `Atom<T>` (backed by `AtomRegistry`) into a Chord
 * `FollowAttach<T>` for `self.follow(...)`.
 */
export function atomToFollowAttach<T>(registry: AtomRegistry.AtomRegistry, atom: Atom.Atom<T>): FollowAttach<T> {
	// TODO
}

/** Builds a `FollowAttach<T>` reading `AtomRegistry` from Effect context. */
export function makeAtomFollowAttach<T>(
	atom: Atom.Atom<T>,
): Effect.Effect<FollowAttach<T>, never, AtomRegistry.AtomRegistry> {
	// TODO
}

/** Runs `self.tx(fn, ctx)` reading `ChordSelf` and optional `CurrentChordCtx` from Effect context. */
export function runChordTx<R>(fn: (tx: Tx) => R | Promise<R>): Effect.Effect<R, ChordCommandError, ChordSelf> {
	// TODO
}
