// Effect UI `Subscription` adapter over Chord push `EventMember` streams (`PiChord.events`).
// Bridges Chord's 3rd pillar (`events`) directly into Effect UI components' `subscriptions`
// lifecycle with zero React `useEffect` boilerplate.

import type { Contract, ParamsOf, TickName } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import { PiChord } from "./chord.ts";
import type { ChordQueryError } from "./errors.ts";

export interface DefineChordSubscriptionOptions<
	C extends Contract,
	TTick extends TickName<C> | undefined,
	A,
	Msg,
	Deps extends Subscription.Deps,
> {
	readonly name: string;
	readonly contract: C;
	readonly event: string;
	readonly tick?: TTick | undefined;
	readonly linger?: boolean | undefined;
	readonly params: (deps: Deps) => ParamsOf<C>;
	readonly schema?: Schema.Codec<A, unknown> | undefined;
	readonly onEvent: (value: A, deps: Deps) => Msg;
	readonly onError?: ((error: ChordQueryError, deps: Deps) => Msg | undefined) | undefined;
}

/**
 * Defines a reusable factory returning an Effect UI `Subscription` bound to a
 * Chord `EventMember` stream via `PiChord.events`.
 */
export function defineChordSubscription<
	C extends Contract,
	A = unknown,
	Msg = A,
	const Deps extends Subscription.Deps = string,
	TTick extends TickName<C> | undefined = undefined,
>(
	options: DefineChordSubscriptionOptions<C, TTick, A, Msg, Deps>,
): (deps: Deps) => Subscription.Subscription<Msg, PiChord> {
	const decode = options.schema !== undefined ? Schema.decodeUnknownSync(options.schema) : undefined;
	return (deps) =>
		Subscription.make(options.name, deps, (keyDeps) =>
			Stream.unwrap(
				Effect.map(PiChord, (chord) =>
					chord
						.events<C, unknown, TTick>(options.contract, options.params(keyDeps), {
							event: options.event,
							tick: options.tick,
							linger: options.linger,
						})
						.pipe(
							Stream.map((raw) => {
								const decoded = decode !== undefined ? decode(raw) : (raw as A);
								return options.onEvent(decoded, keyDeps);
							}),
							Stream.catch((error) => {
								const mapped = options.onError?.(error, keyDeps);
								return mapped !== undefined ? Stream.succeed(mapped) : Stream.empty;
							}),
						),
				),
			),
		);
}
