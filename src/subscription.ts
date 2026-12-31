// Effect UI `Subscription` adapters over Chord push `EventMember` streams (`PiChord.events`),
// Chord watched state snapshots (`PiChord.watch`), and re-exports of all host/island/registry
// `Subscription` constructors.

import type { Contract, ParamsOf, TickName } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import type * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import { type ChordEventKeyOf, type ChordEventPayloadOf, type ChordStateKeyOf, PiChord } from "./chord.ts";
import type { ChordQueryError } from "./errors.ts";
import type { ChordReadSnapshot } from "./schema.ts";

export { defineRegistrySubscription, onHostRegistryChange } from "./chord/registry.ts";
export { onPiConnectionChange } from "./services/connection.ts";
export { onPiNarrowViewportChange, onPiPaneVisibilityChange } from "./services/environment.ts";
export { onPiLanguageChange } from "./services/i18n.ts";
export { onPiRouteChange } from "./services/route.ts";
export { onPageSlotChange } from "./services/slots.ts";
export type { SubscriptionStreamOptions } from "./services/sub.ts";
export { onPiThemeChange } from "./services/theme.ts";

export interface DefineChordSubscriptionOptions<
	C extends Contract,
	E extends ChordEventKeyOf<C>,
	TTick extends TickName<C> | undefined,
	A,
	Msg,
	Deps extends Subscription.Deps,
> {
	readonly name: string;
	readonly contract: C;
	readonly event: E;
	readonly tick?: TTick | undefined;
	readonly linger?: boolean | undefined;
	readonly params: (deps: Deps) => ParamsOf<C>;
	readonly schema?: Schema.Codec<A, unknown> | undefined;
	readonly retrySchedule?: Schedule.Schedule<unknown, ChordQueryError> | undefined;
	readonly onEvent: (value: A, deps: Deps) => Msg;
	readonly onError?: ((error: ChordQueryError, deps: Deps) => Msg | undefined) | undefined;
}

/**
 * Defines a reusable factory returning an Effect UI `Subscription` bound to a
 * Chord `EventMember` stream via `PiChord.events`.
 */
export function defineChordSubscription<
	C extends Contract,
	const E extends ChordEventKeyOf<C> = ChordEventKeyOf<C>,
	A = ChordEventPayloadOf<C, E>,
	Msg = unknown,
	const Deps extends Subscription.Deps = Subscription.Deps,
	TTick extends TickName<C> | undefined = undefined,
>(
	options: DefineChordSubscriptionOptions<C, E, TTick, A, Msg, Deps>,
): (deps: Deps) => Subscription.Subscription<Msg, PiChord> {
	const decode = options.schema !== undefined ? Schema.decodeUnknownSync(options.schema) : undefined;
	return (deps) =>
		Subscription.make(options.name, deps, (keyDeps) =>
			Stream.unwrap(
				Effect.map(PiChord, (chord) => {
					const base = chord.events<C, E, unknown, TTick>(options.contract, options.params(keyDeps as Deps), {
						event: options.event,
						tick: options.tick,
						linger: options.linger,
					});
					const retried =
						options.retrySchedule !== undefined ? base.pipe(Stream.retry(options.retrySchedule)) : base;
					return retried.pipe(
						Stream.map((raw) => {
							const decoded = decode !== undefined ? decode(raw) : (raw as A);
							return options.onEvent(decoded, keyDeps as Deps);
						}),
						Stream.catch((error) => {
							const mapped = options.onError?.(error, keyDeps as Deps);
							return mapped !== undefined ? Stream.succeed(mapped) : Stream.empty;
						}),
					);
				}),
			),
		);
}

export interface DefineChordStateSubscriptionOptions<
	C extends Contract,
	TData,
	TTick extends string,
	Msg,
	Deps extends Subscription.Deps,
> {
	readonly name: string;
	readonly contract: C;
	readonly read: ReadonlyArray<ChordStateKeyOf<C>>;
	readonly ticks?: ReadonlyArray<TTick> | undefined;
	readonly linger?: boolean | undefined;
	readonly params: (deps: Deps) => ParamsOf<C>;
	readonly emitInitial?: boolean | undefined;
	readonly retrySchedule?: Schedule.Schedule<unknown, ChordQueryError> | undefined;
	readonly onSnapshot: (snapshot: ChordReadSnapshot<TData, TTick>, deps: Deps) => Msg;
	readonly onError?: ((error: ChordQueryError, deps: Deps) => Msg | undefined) | undefined;
}

/**
 * Defines a reusable Effect UI `Subscription` observing watched Chord `state`
 * snapshots (`{ data, can }`) via `PiChord.watch`, with optional `emitInitial: false`
 * and retry schedule support.
 */
export function defineChordStateSubscription<
	C extends Contract,
	TData = Record<string, unknown>,
	TTick extends string = string,
	Msg = unknown,
	const Deps extends Subscription.Deps = Subscription.Deps,
>(
	options: DefineChordStateSubscriptionOptions<C, TData, TTick, Msg, Deps>,
): (deps: Deps) => Subscription.Subscription<Msg, PiChord> {
	return (deps) =>
		Subscription.make(options.name, deps, (keyDeps) =>
			Stream.unwrap(
				Effect.map(PiChord, (chord) => {
					const base = chord.watch<C, TData, TTick>(
						options.contract,
						options.params(keyDeps as Deps),
						options.read,
						{ linger: options.linger, ticks: options.ticks },
					);
					const retried =
						options.retrySchedule !== undefined ? base.pipe(Stream.retry(options.retrySchedule)) : base;
					const shaped = options.emitInitial === false ? retried.pipe(Stream.drop(1)) : retried;
					return shaped.pipe(
						Stream.map((snapshot) => options.onSnapshot(snapshot, keyDeps as Deps)),
						Stream.catch((error) => {
							const mapped = options.onError?.(error, keyDeps as Deps);
							return mapped !== undefined ? Stream.succeed(mapped) : Stream.empty;
						}),
					);
				}),
			),
		);
}
