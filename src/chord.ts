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
import * as Stream from "effect/Stream";
import { createHydratedPinTable } from "./chord/follow-probe.ts";
import { createChordHoldTable } from "./chord/hold-table.ts";
import type { HoldEntry } from "./chord/types.ts";
import {
	type CallOptions,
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

export {
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type CallOptions,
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

/**
 * Creates a `PiChord` service instance implementing all invariants from
 * `domain/hold-lifecycle.ts` using explicit immutable `Ref` state.
 */
export function makePiChord(host: HoldingHost, options?: PiChordOptions): PiChordService {
	const table = createChordHoldTable(host, options);
	const hydratedPins = createHydratedPinTable();

	return {
		pinHydrated: (Type, params, initial) => hydratedPins.pin(Type, params, initial),

		watch: <C extends Contract, TData = Record<string, unknown>, TTick extends string = string>(
			Type: C,
			params: ParamsOf<C>,
			read: ReadonlyArray<string>,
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
					Effect.tryPromise({
						try: async (signal) => {
							const liveRef = await table.waitForLive(entry, signal);
							if (callOptions.tick !== undefined) {
								const narrowed = withTicks(liveRef as never, callOptions.tick as never);
								if (narrowed === undefined) {
									throw new ChordUnavailableError({
										contract,
										code: "forbidden",
										reason: "missing_tick",
										why: callOptions.tick,
										message: `Missing required tick "${callOptions.tick}" on ${contract}.`,
									});
								}
								const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
								return await callOptions.run(
									narrowed as TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
									ctx,
								);
							}
							const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
							return await callOptions.run(
								liveRef as TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
								ctx,
							);
						},
						catch: (error) => classifyChordError(error, { contract, forCommand: true }),
					}),
				({ give }) => Effect.sync(give),
			);
		},

		events: <C extends Contract, A = unknown, TTick extends TickName<C> | undefined = undefined>(
			Type: C,
			params: ParamsOf<C>,
			eventsOptions: {
				readonly event: string;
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

			type EventSubLike = {
				readonly on: (
					listener: (call: { readonly value: unknown }) => void,
					context: unknown,
				) => Promise<{ readonly stop: () => Promise<void> }>;
			};

			if (hydratedMember !== undefined && typeof (hydratedMember as Partial<EventSubLike>).on === "function") {
				const member = hydratedMember as EventSubLike;
				return Stream.callback<A, ChordQueryError>((queue) =>
					Effect.gen(function* () {
						const stop = new AbortController();
						let activeSub: { readonly stop: () => Promise<void> } | undefined;
						yield* Effect.addFinalizer(() =>
							Effect.sync(() => {
								stop.abort();
								void activeSub?.stop().catch(() => {});
							}),
						);
						void member
							.on(
								({ value }) => {
									if (!stop.signal.aborted) {
										Queue.offerUnsafe(queue, value as A);
									}
								},
								withAbortSignal(stop.signal, BACKGROUND_CONTEXT),
							)
							.then((sub) => {
								if (stop.signal.aborted) {
									void sub.stop().catch(() => {});
									return;
								}
								activeSub = sub;
							})
							.catch((error) => {
								if (!stop.signal.aborted) {
									Queue.failCauseUnsafe(queue, Cause.fail(classifyChordError(error, { contract })));
								}
							});
					}),
				);
			}

			return Stream.callback<A, ChordQueryError>((queue) =>
				Effect.gen(function* () {
					let acquired: { readonly entry: HoldEntry; readonly give: () => void };
					try {
						acquired = table.acquireCallKeep(Type, params, eventsOptions.linger);
					} catch (error) {
						Queue.failCauseUnsafe(queue, Cause.fail(classifyChordError(error, { contract })));
						return;
					}
					const { entry, give } = acquired;
					const stop = new AbortController();
					let activeSub: { readonly stop: () => Promise<void> } | undefined;
					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							stop.abort();
							void activeSub?.stop().catch(() => {});
							give();
						}),
					);
					void table
						.waitForLive(entry, stop.signal)
						.then(async (liveRef) => {
							if (stop.signal.aborted) return;
							const target =
								eventsOptions.tick !== undefined
									? withTicks(liveRef as never, eventsOptions.tick as never)
									: liveRef;
							if (eventsOptions.tick !== undefined && target === undefined) {
								throw new ChordUnavailableError({
									contract,
									code: "forbidden",
									reason: "missing_tick",
									why: eventsOptions.tick,
									message: `Missing required tick "${eventsOptions.tick}" on ${contract}.`,
								});
							}
							const member = (target as unknown as Record<string, unknown>)[eventsOptions.event] as
								| Partial<EventSubLike>
								| undefined;
							if (member === undefined || typeof member.on !== "function") {
								throw new ChordUnavailableError({
									contract,
									code: "forbidden",
									reason: "missing_member",
									why: eventsOptions.event,
									message: `Event "${eventsOptions.event}" is not granted on ${contract}.`,
								});
							}
							const sub = await member.on(
								({ value }) => {
									if (!stop.signal.aborted) {
										Queue.offerUnsafe(queue, value as A);
									}
								},
								withAbortSignal(stop.signal, BACKGROUND_CONTEXT),
							);
							if (stop.signal.aborted) {
								void sub.stop().catch(() => {});
								return;
							}
							activeSub = sub;
						})
						.catch((error) => {
							if (!stop.signal.aborted) {
								Queue.failCauseUnsafe(queue, Cause.fail(classifyChordError(error, { contract })));
							}
						});
				}),
			);
		},

		retry: (Type, params) => Effect.sync(() => table.retry(Type, params)),
		drain: () => Effect.sync(() => table.drainSync()),
		markReload: () => Effect.sync(() => table.markReload()),
		stats: () => Effect.sync(() => table.stats()),
	};
}

/** Provides `PiChord` backed by the given Chord `HoldingHost`. */
export function PiChordLayer(host: HoldingHost, options?: PiChordOptions): Layer.Layer<PiChord> {
	return Layer.succeed(PiChord, makePiChord(host, options));
}
