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
	if (typeof keyOrOptions === "string") {
		return { key: keyOrOptions, emitInitial: true };
	}
	return {
		key: keyOrOptions?.key ?? defaultKey,
		emitInitial: keyOrOptions?.emitInitial ?? true,
	};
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
	const base =
		options?.equals !== undefined
			? AtomRegistry.toStream(registry, atom).pipe(Stream.changesWith(options.equals))
			: AtomRegistry.toStream(registry, atom).pipe(Stream.changes);
	const shaped = options?.emitInitial === false ? base.pipe(Stream.drop(1)) : base;
	return shaped.pipe(Stream.map(map));
}

export function makeServiceAtomSubscription<Service, A, Msg>(
	defaultKey: string,
	resolveAtom: Effect.Effect<Atom.Atom<A>, never, Service>,
	map: (value: A) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
	equals?: (a: A, b: A) => boolean,
): Subscription.Subscription<Msg, Service | AtomRegistry.AtomRegistry> {
	const { key, emitInitial } = normalizeSubscriptionOptions(defaultKey, keyOrOptions);
	return Subscription.make(
		key,
		Stream.unwrap(
			Effect.gen(function* () {
				const atom = yield* resolveAtom;
				const registry = yield* AtomRegistry.AtomRegistry;
				return atomToSubscriptionStream(registry, atom, map, { emitInitial, equals });
			}),
		),
	);
}
