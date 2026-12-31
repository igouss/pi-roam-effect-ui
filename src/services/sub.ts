// Shared deduplicating `Atom` -> Effect UI `Subscription` helper used by
// `PiI18n`, `PiTheme`, `PiConnection`, `PiViewport`, `PiPaneVisibility`,
// `PiRoute`, and `PiSlots`.

import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";

export interface SubscriptionStreamOptions {
	readonly key?: string | undefined;
	readonly emitInitial?: boolean | undefined;
}

export function normalizeSubscriptionOptions(
	defaultKey: string,
	keyOrOptions?: string | SubscriptionStreamOptions,
): { readonly key: string; readonly emitInitial: boolean } {
	// TODO
}

export function atomToSubscriptionStream<A, Msg>(
	registry: AtomRegistry.AtomRegistry,
	atom: Atom.Atom<A>,
	map: (value: A) => Msg,
	options?: {
		readonly emitInitial?: boolean | undefined;
		readonly equals?: ((a: A, b: A) => boolean) | undefined;
	},
): Stream.Stream<Msg> {
	// TODO
}

export function makeServiceAtomSubscription<Service, A, Msg>(
	defaultKey: string,
	resolveAtom: Effect.Effect<Atom.Atom<A>, never, Service>,
	map: (value: A) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
	equals?: (a: A, b: A) => boolean,
): Subscription.Subscription<Msg, Service | AtomRegistry.AtomRegistry> {
	// TODO
}
