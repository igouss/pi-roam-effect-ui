// Shared Chord reference manager backed by explicit immutable `Ref` state
// mirroring `domain/hold-lifecycle.ts` (zero implicit state).

import {
	BACKGROUND_CONTEXT,
	type Contract,
	type ParamsOf,
	type Reference,
	type TickName,
	type WithTicks,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { createHydratedPinTable } from "./chord/follow-probe.ts";
import { createChordHoldTable } from "./chord/hold-table.ts";
import {
	type CallOptions,
	type ChordEventKeyOf,
	type ChordEventPayloadOf,
	type ChordStateKeyOf,
	contractNameOf,
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type HoldingHost,
	type HydratedHoldPin,
	type HydratedHoldSource,
	PiChord,
	type PiChordOptions,
	type PiChordService,
	type PiChordStats,
	paramsKey,
	readTickNames,
	type WatchOptions,
} from "./chord/types.ts";
import { watchChordHold } from "./chord/watch-stream.ts";
import { type ChordCommandError, type ChordQueryError, ChordUnavailableError, classifyChordError } from "./errors.ts";
import type { ChordReadSnapshot } from "./schema.ts";
import { PiHost } from "./services/host.ts";

export {
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type CallOptions,
	type ChordEventKeyOf,
	type ChordEventPayloadOf,
	type ChordStateKeyOf,
	type HoldingHost,
	type HydratedHoldPin,
	type HydratedHoldSource,
	paramsKey,
	PiChord,
	type PiChordOptions,
	type PiChordService,
	type PiChordStats,
	type WatchOptions,
};

type EventSubLike = {
	readonly on: (
		listener: (call: { readonly value: unknown }) => void,
		context: unknown,
	) => Promise<{ readonly stop: () => Promise<void> }>;
};

function subscribeEventMember<A>(contract: string, member: EventSubLike): Stream.Stream<A, ChordQueryError> {
	return Stream.callback<A, ChordQueryError>((queue) =>
		Effect.gen(function* () {
			const stop = new AbortController();
			yield* Effect.acquireRelease(
				Effect.tryPromise({
					try: () =>
						member.on(
							({ value }) => {
								if (!stop.signal.aborted) {
									Queue.offerUnsafe(queue, value as A);
								}
							},
							withAbortSignal(stop.signal, BACKGROUND_CONTEXT),
						),
					catch: (error) => classifyChordError(error, { contract }),
				}),
				(handle) =>
					Effect.sync(() => {
						stop.abort();
						void handle.stop().catch(() => {});
					}),
			);
		}).pipe(
			Effect.catch((error) =>
				Effect.sync(() => {
					Queue.failCauseUnsafe(queue, Cause.fail(error));
				}),
			),
		),
	);
}
/**
 * Creates a `PiChord` service instance implementing all invariants from
 * `domain/hold-lifecycle.ts` using explicit immutable `Ref` state.
 */
export function makePiChord(host: HoldingHost, options?: PiChordOptions): PiChordService {
	const table = createChordHoldTable(host, options);
	const hydratedPins = createHydratedPinTable();

	return {
		pinHydrated: (Type, params, initial) => hydratedPins.pin(Type, params, initial),
		pinHydratedEffect: (Type, params, initial) =>
			Effect.acquireRelease(
				Effect.sync(() => hydratedPins.pin(Type, params, initial)),
				(pin) => Effect.sync(() => pin.unpin()),
			),

		watch: <C extends Contract, TData = Record<string, unknown>, TTick extends string = string>(
			Type: C,
			params: ParamsOf<C>,
			read: ReadonlyArray<ChordStateKeyOf<C>>,
			watchOptions?: WatchOptions,
		): Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> => {
			const declaredTicks = readTickNames(Type, watchOptions?.ticks);
			const hydrated = hydratedPins.watch<C, TData, TTick>(Type, params, read, declaredTicks);
			if (hydrated !== undefined) return hydrated;
			return watchChordHold<C, TData, TTick>({
				table,
				Type,
				params,
				read,
				declaredTicks,
				watchOptions,
			});
		},

		call: <C extends Contract, A, TTick extends TickName<C> | undefined = undefined>(
			Type: C,
			params: ParamsOf<C>,
			callOptions: Omit<CallOptions<C, TTick, A>, "mapError">,
		): Effect.Effect<A, ChordCommandError> => {
			const contract = contractNameOf(Type);
			const hydratedPin = hydratedPins.get(Type, params);
			if (hydratedPin !== undefined) {
				const target = callOptions.tick !== undefined ? hydratedPin.can[callOptions.tick] : hydratedPin.plain;
				if (callOptions.tick !== undefined && target === undefined) {
					return Effect.fail(
						new ChordUnavailableError({
							contract,
							code: "forbidden",
							reason: "missing_tick",
							why: callOptions.tick,
							message: `Missing required tick "${callOptions.tick}" on ${contract}.`,
						}),
					);
				}
				if (target !== undefined) {
					return Effect.tryPromise({
						try: async (signal) => {
							const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
							return await callOptions.run(
								target as TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
								ctx,
							);
						},
						catch: (error) => classifyChordError(error, { contract, forCommand: true }),
					});
				}
			}
			return Effect.acquireUseRelease(
				Effect.try({
					try: () => table.acquireCallKeep(Type, params, callOptions.linger),
					catch: (error) => classifyChordError(error, { contract, forCommand: true }),
				}),
				({ entry }) =>
					table.waitForLiveEffect(entry).pipe(
						Effect.flatMap((liveRef) => {
							if (callOptions.tick !== undefined) {
								const narrowed = withTicks(liveRef as never, callOptions.tick as never);
								if (narrowed === undefined) {
									return Effect.fail(
										new ChordUnavailableError({
											contract,
											code: "forbidden",
											reason: "missing_tick",
											why: callOptions.tick,
											message: `Missing required tick "${callOptions.tick}" on ${contract}.`,
										}),
									);
								}
								return Effect.tryPromise({
									try: async (signal) =>
										await callOptions.run(
											narrowed as TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
											withAbortSignal(signal, BACKGROUND_CONTEXT),
										),
									catch: (error) => classifyChordError(error, { contract, forCommand: true }),
								});
							}
							return Effect.tryPromise({
								try: async (signal) =>
									await callOptions.run(
										liveRef as TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
										withAbortSignal(signal, BACKGROUND_CONTEXT),
									),
								catch: (error) => classifyChordError(error, { contract, forCommand: true }),
							});
						}),
					),
				({ give }) => Effect.sync(give),
			);
		},

		events: <
			C extends Contract,
			E extends ChordEventKeyOf<C> = ChordEventKeyOf<C>,
			A = ChordEventPayloadOf<C, E>,
			TTick extends TickName<C> | undefined = undefined,
		>(
			Type: C,
			params: ParamsOf<C>,
			eventsOptions: {
				readonly event: E;
				readonly tick?: TTick | undefined;
				readonly linger?: boolean | undefined;
			},
		): Stream.Stream<A, ChordQueryError> => {
			const contract = contractNameOf(Type);
			const hydratedPin = hydratedPins.get(Type, params);
			const hydratedTarget =
				hydratedPin !== undefined
					? eventsOptions.tick !== undefined
						? hydratedPin.can[eventsOptions.tick]
						: hydratedPin.plain
					: undefined;
			const hydratedMember =
				hydratedTarget !== undefined ? (hydratedTarget as Record<string, unknown>)[eventsOptions.event] : undefined;

			if (hydratedMember !== undefined && typeof (hydratedMember as Partial<EventSubLike>).on === "function") {
				return subscribeEventMember<A>(contract, hydratedMember as EventSubLike);
			}

			return Stream.unwrap(
				Effect.gen(function* () {
					const { entry } = yield* Effect.acquireRelease(
						Effect.try({
							try: () => table.acquireCallKeep(Type, params, eventsOptions.linger),
							catch: (error) => classifyChordError(error, { contract }),
						}),
						({ give }) => Effect.sync(give),
					);
					const liveRef = yield* table
						.waitForLiveEffect(entry)
						.pipe(Effect.mapError((error) => classifyChordError(error, { contract })));
					const target =
						eventsOptions.tick !== undefined ? withTicks(liveRef as never, eventsOptions.tick as never) : liveRef;
					if (eventsOptions.tick !== undefined && target === undefined) {
						return yield* Effect.fail(
							new ChordUnavailableError({
								contract,
								code: "forbidden",
								reason: "missing_tick",
								why: eventsOptions.tick,
								message: `Missing required tick "${eventsOptions.tick}" on ${contract}.`,
							}),
						);
					}
					const member = (target as unknown as Record<string, unknown>)[eventsOptions.event] as
						| Partial<EventSubLike>
						| undefined;
					if (member === undefined || typeof member.on !== "function") {
						return yield* Effect.fail(
							new ChordUnavailableError({
								contract,
								code: "forbidden",
								reason: "missing_member",
								why: eventsOptions.event,
								message: `Event "${eventsOptions.event}" is not granted on ${contract}.`,
							}),
						);
					}
					return subscribeEventMember<A>(contract, member as EventSubLike);
				}),
			);
		},

		retry: (Type, params) => Effect.sync(() => table.retry(Type, params)),
		drain: () => Effect.sync(() => table.drainSync()),
		markReload: () => Effect.sync(() => table.markReload()),
		stats: () => Effect.sync(() => table.stats()),
	};
}

/** Acquires a `PiChordService` whose lingering holds are drained cleanly when `Scope` closes. */
export function makePiChordScoped(
	host: HoldingHost,
	options?: PiChordOptions,
): Effect.Effect<PiChordService, never, Scope.Scope> {
	return Effect.acquireRelease(
		Effect.sync(() => makePiChord(host, options)),
		(chord) => chord.drain(),
	);
}

/** Provides a `Scope`-managed `PiChord` backed by the given Chord `HoldingHost`. */
export function PiChordLayer(host: HoldingHost, options?: PiChordOptions): Layer.Layer<PiChord> {
	return Layer.effect(PiChord, makePiChordScoped(host, options));
}

/** Provides a `Scope`-managed `PiChord` reading `PiHost` from the layer context. */
export function PiChordLive(options?: PiChordOptions): Layer.Layer<PiChord, never, PiHost> {
	return Layer.effect(
		PiChord,
		Effect.flatMap(PiHost, (host) => makePiChordScoped(host, options)),
	);
}
