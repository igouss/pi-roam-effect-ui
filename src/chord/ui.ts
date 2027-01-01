// Idiomatic Effect UI (`Query.StreamService`, `Command.Service`, `Subscription`)
// factories over Chord — modeled directly on `effect/ui/UiRpc`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	type FollowedName,
	type ParamsOf,
	reportError,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as Subscription from "effect/ui/Subscription";
import {
	type ChordSnapshot,
	callHold,
	type EventNameOf,
	type EventPayloadOf,
	type MethodNameOf,
	PiHost,
	type StateNameOf,
	subscribeEvent,
	watchHold,
} from "./bridge.ts";
import {
	type ChordErrorValue,
	ChordFailedError,
	ChordUnavailableError,
	formatChordError,
	isChordUnavailableError,
} from "./errors.ts";

/** Union schema for Chord query & command failures. */
export const ChordErrorSchema = Schema.Union([ChordUnavailableError, ChordFailedError]);

/** Default linger duration matching Pi Roam's `HELD_LINGER_MS` (30 seconds). */
export const DEFAULT_CHORD_TTL = "30 seconds" as const;

/**
 * Exhaustive 4-state match over an Effect UI `AsyncResult` from a Chord query
 * (`loading`, `unavailable`, `failed`, `ready`), matching Pi Roam's UI rules.
 */
export function matchChordQuery<A, E, Out1, Out2 = Out1, Out3 = Out1, Out4 = Out1>(
	result: AsyncResult.AsyncResult<A, E>,
	handlers: {
		readonly loading: () => Out1;
		readonly unavailable: (error: ChordUnavailableError) => Out2;
		readonly failed: (error: E) => Out3;
		readonly ready: (value: A, waiting: boolean) => Out4;
	},
): Out1 | Out2 | Out3 | Out4 {
	if (result._tag === "Initial") return handlers.loading();
	if (result._tag === "Success") return handlers.ready(result.value, result.waiting);
	const cause = result.cause;
	if (cause.reasons.length > 0) {
		const first = cause.reasons[0];
		if (first !== undefined && first._tag === "Fail") {
			const err = first.error;
			if (isChordUnavailableError(err)) return handlers.unavailable(err);
			return handlers.failed(err as E);
		}
		if (first !== undefined && first._tag === "Die") {
			return handlers.failed(
				new ChordFailedError({ message: formatChordError(first.defect) }) as unknown as E,
			);
		}
	}
	return handlers.failed(
		new ChordFailedError({ message: formatChordError(Cause.squash(cause)) }) as unknown as E,
	);
}

/**
 * Creates a `Query.StreamService` backed by Chord's `watchHold` with a
 * companion `.live` Layer (`PiHost` -> `Self`). `Query.Cache` handles
 * deduplication, 30s linger (`idleTimeToLive`), `Query.reconnecting`, and
 * optimistic `Query.patch`.
 */
export function makeChordQuery<
	Self,
	const Name extends string,
	C extends Contract,
	const R extends readonly StateNameOf<C>[],
	const Args extends { readonly [x: string]: Query.Service.NoServices },
	Success extends Schema.Top = Schema.Codec<ChordSnapshot<C, R>>,
>(
	name: Name,
	options: {
		readonly contract: C;
		readonly args: Args;
		readonly params: (args: Schema.Struct<Args>["Type"]) => ParamsOf<C>;
		readonly read: R;
		readonly follow?: readonly FollowedName<C>[] | undefined;
		readonly success?: Success | undefined;
		/** Set `false` for presence-like contracts that must release immediately. */
		readonly linger?: boolean | undefined;
	},
) {
	const successSchema = (options.success ??
		(Schema.Any as unknown as Schema.Codec<ChordSnapshot<C, R>>)) as unknown as Schema.Codec<
		ChordSnapshot<C, R>
	>;

	const Base = Query.StreamService<Self>()(name, {
		args: options.args,
		success: successSchema,
		error: ChordErrorSchema,
		idleTimeToLive: options.linger === false ? "0 millis" : DEFAULT_CHORD_TTL,
		refetchOnVisibility: false,
		refetchOnConnectivity: false,
	});

	class ChordQuery extends Base {
		static readonly live = Base.toLayer((args) =>
			watchHold(options.contract, options.params(args as Schema.Struct<Args>["Type"]), {
				read: options.read,
				follow: options.follow,
			}),
		);
	}

	return ChordQuery;
}

/**
 * Creates a `Command.Service` backed by Chord's `callHold` with a companion
 * `.live` Layer (`PiHost` -> `Self`).
 */
export function makeChordCommand<
	Self,
	const Key extends string,
	C extends Contract,
	M extends MethodNameOf<C>,
	const Args extends Schema.Struct.Fields,
	Success extends Schema.Top,
>(
	key: Key,
	options: {
		readonly contract: C;
		readonly method: M;
		readonly args: Args;
		readonly params: (args: Schema.Struct<Args>["Type"]) => ParamsOf<C>;
		readonly payload?: ((args: Schema.Struct<Args>["Type"]) => unknown) | undefined;
		readonly success: Success;
		readonly mode?: Command.Mode | undefined;
	},
) {
	const Base = Command.Service<Self>()(key, {
		args: options.args,
		success: options.success,
		error: ChordErrorSchema,
		mode: options.mode ?? "queue",
	});

	class ChordCommand extends Base {
		static readonly live = Base.toLayer(
			Effect.gen(function* () {
				const host = yield* PiHost;
				return (args) =>
					callHold<C, M, Success["Type"]>(
						options.contract,
						options.params(args as Schema.Struct<Args>["Type"]),
						options.method,
						options.payload !== undefined ? options.payload(args as Schema.Struct<Args>["Type"]) : undefined,
					).pipe(Effect.provideService(PiHost, host));
			}),
		);
	}

	return ChordCommand;
}

/**
 * Creates a keyed Effect UI `Subscription` backed by a Chord `EventMember`.
 * Pass `onError` to project subscription failures into component messages;
 * otherwise unexpected `ChordFailedError` failures are reported via `reportError`
 * while `ChordUnavailableError` ends quietly alongside the view's query state.
 */
export function chordEventSubscription<
	C extends Contract,
	E extends EventNameOf<C>,
	Msg,
	ErrMsg = Msg,
>(options: {
	readonly name: string;
	readonly deps: Subscription.Deps;
	readonly contract: C;
	readonly params: ParamsOf<C>;
	readonly event: E;
	readonly onEvent: (payload: EventPayloadOf<C, E>) => Msg;
	readonly onError?: ((error: ChordErrorValue) => ErrMsg) | undefined;
}): Subscription.Subscription<Msg | ErrMsg, PiHost> {
	return Subscription.make(options.name, options.deps, () =>
		subscribeEvent(options.contract, options.params, options.event).pipe(
			Stream.map((payload): Msg | ErrMsg => options.onEvent(payload)),
			Stream.catch((err) => {
				if (options.onError !== undefined) return Stream.succeed<Msg | ErrMsg>(options.onError(err));
				if (!isChordUnavailableError(err)) {
					reportError(`effect-ui: subscription "${options.name}" failed`, err, BACKGROUND_CONTEXT);
				}
				return Stream.empty;
			}),
		),
	);
}
