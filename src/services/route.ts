// Per-island ViewRoute<P> service (FR-6.2). Never mounts `BrowserRouter`.
// Zero implicit state: route object lives in `Ref`, reactive value lives in `AtomRegistry`.

import type { ViewRoute } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Command from "effect/ui/Command";
import type * as Subscription from "effect/ui/Subscription";
import * as UiAtom from "effect/ui/UiAtom";
import { getAndSetState, getState, makeState, modifyState } from "../state.ts";
import { makeServiceAtomSubscription, type SubscriptionStreamOptions } from "./sub.ts";

export interface PiRouteSnapshot<P = unknown> {
	readonly value: P;
	readonly inner: readonly string[];
}

export interface PiRouteService<P = unknown> {
	readonly value: () => P;
	readonly valueEffect: Effect.Effect<P>;
	readonly atom: Atom.Atom<P>;
	readonly snapshotAtom: Atom.Atom<PiRouteSnapshot<P>>;
	readonly shared: UiAtom.Shared<"pi.route/value", P>;
	readonly inner: () => readonly string[];
	readonly innerEffect: Effect.Effect<readonly string[]>;
	readonly snapshotEffect: Effect.Effect<PiRouteSnapshot<P>>;
	readonly go: (value: P, inner?: readonly string[]) => void;
	readonly replace: (value: P, inner?: readonly string[]) => void;
	readonly goEffect: (value: P, inner?: readonly string[]) => Effect.Effect<void>;
	readonly replaceEffect: (value: P, inner?: readonly string[]) => Effect.Effect<void>;
	readonly setRoute: (route: ViewRoute<P>) => void;
	readonly setRouteEffect: (route: ViewRoute<P>) => Effect.Effect<void>;
}

/**
 * Per-island `Subscription` observing changes to the island's own `PiRoute`
 * (`value` and `inner`) without colliding with sibling islands sharing the same `AtomRegistry`.
 */
export const onPiRouteChange = <P = unknown, Msg = unknown>(
	onRoute: (snapshot: PiRouteSnapshot<P>) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
): Subscription.Subscription<Msg, PiRoute | AtomRegistry.AtomRegistry> =>
	makeServiceAtomSubscription(
		"pi.route",
		Effect.map(PiRoute, (route) => route.snapshotAtom),
		(snap) => onRoute({ value: snap.value as P, inner: snap.inner }),
		keyOrOptions,
		(a, b) => Object.is(a.value, b.value) && sameInnerSegments(a.inner, b.inner),
	);

export class PiRoute extends Context.Service<PiRoute, PiRouteService<unknown>>()("igouss.effect-ui/PiRoute") {
	static typed<P>(): Effect.Effect<PiRouteService<P>, never, PiRoute> {
		return Effect.map(PiRoute, (route) => route as unknown as PiRouteService<P>);
	}

	static value<P = unknown>(): Effect.Effect<P, never, PiRoute> {
		return Effect.flatMap(PiRoute, (route) => route.valueEffect as Effect.Effect<P>);
	}

	static readonly inner: Effect.Effect<readonly string[], never, PiRoute> = Effect.flatMap(
		PiRoute,
		(route) => route.innerEffect,
	);

	static snapshot<P = unknown>(): Effect.Effect<PiRouteSnapshot<P>, never, PiRoute> {
		return Effect.flatMap(PiRoute, (route) => route.snapshotEffect as Effect.Effect<PiRouteSnapshot<P>>);
	}

	static go<P>(value: P, inner?: readonly string[]): Effect.Effect<void, never, PiRoute> {
		return Effect.flatMap(PiRoute, (route) => route.goEffect(value, inner));
	}

	static replace<P>(value: P, inner?: readonly string[]): Effect.Effect<void, never, PiRoute> {
		return Effect.flatMap(PiRoute, (route) => route.replaceEffect(value, inner));
	}

	static readonly onChange = onPiRouteChange;
}

export class GoRoute extends Command.Service<GoRoute>()("igouss.effect-ui/GoRoute", {
	args: {
		value: Schema.Unknown,
		inner: Schema.optional(Schema.Array(Schema.String)),
	},
}) {
	static to<P>(value: P, inner?: readonly string[]) {
		return GoRoute.make({
			value,
			...(inner !== undefined ? { inner } : {}),
		});
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiRoute,
			(route) =>
				({ value, inner }) =>
					route.goEffect(value, inner),
		),
	);
}

export class ReplaceRoute extends Command.Service<ReplaceRoute>()("igouss.effect-ui/ReplaceRoute", {
	args: {
		value: Schema.Unknown,
		inner: Schema.optional(Schema.Array(Schema.String)),
	},
}) {
	static to<P>(value: P, inner?: readonly string[]) {
		return ReplaceRoute.make({
			value,
			...(inner !== undefined ? { inner } : {}),
		});
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiRoute,
			(route) =>
				({ value, inner }) =>
					route.replaceEffect(value, inner),
		),
	);
}

type RouteLifecycle =
	| {
			readonly _tag: "Active";
			readonly unmount: () => void;
			readonly unmountSnapshot: () => void;
	  }
	| { readonly _tag: "Disposed" };

function sameInnerSegments(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((seg, i) => seg === b[i]);
}

/**
 * Acquires a `Scope`-managed reactive per-island `PiRouteService` backed by a
 * Pi Roam `ViewRoute<P>` without mounting Effect UI's `BrowserRouter`.
 */
export const makePiRoute = <P = unknown>(
	initialOrGetter: ViewRoute<P> | (() => ViewRoute<P>),
): Effect.Effect<PiRouteService<P>, never, AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry;
		const initial = typeof initialOrGetter === "function" ? initialOrGetter() : initialOrGetter;
		const routeRef = makeState<ViewRoute<P>>(initial);
		const atom = Atom.make<P>(initial.value).pipe(Atom.keepAlive);
		const snapshotAtom = Atom.make<PiRouteSnapshot<P>>({ value: initial.value, inner: initial.inner }).pipe(
			Atom.keepAlive,
		);
		const shared = UiAtom.share(atom, { name: "pi.route/value" });
		const unmount = registry.mount(atom);
		const unmountSnapshot = registry.mount(snapshotAtom);
		const lifecycleRef = makeState<RouteLifecycle>({
			_tag: "Active",
			unmount,
			unmountSnapshot,
		});

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				const previous = modifyState(lifecycleRef, (state): readonly [RouteLifecycle, RouteLifecycle] => [
					state,
					{ _tag: "Disposed" },
				]);
				if (previous._tag !== "Active") return;
				previous.unmount();
				previous.unmountSnapshot();
			}),
		);

		const go = (value: P, inner?: readonly string[]): void => {
			const current = getState(routeRef);
			if (inner !== undefined) {
				current.go(value, inner);
			} else {
				current.go(value);
			}
		};
		const replace = (value: P, inner?: readonly string[]): void => {
			const current = getState(routeRef);
			if (inner !== undefined) {
				current.replace(value, inner);
			} else {
				current.replace(value);
			}
		};

		const getValue = () => getState(routeRef).value;
		const getInner = () => getState(routeRef).inner;
		const setRoute = (route: ViewRoute<P>) => {
			if (getState(lifecycleRef)._tag !== "Active") return;
			const prev = getAndSetState(routeRef, route);
			const valueChanged = !Object.is(prev.value, route.value);
			const innerChanged = !sameInnerSegments(prev.inner, route.inner);
			if (valueChanged) {
				registry.set(atom, route.value);
			}
			if (valueChanged || innerChanged) {
				registry.set(snapshotAtom, { value: route.value, inner: route.inner });
			}
		};

		return {
			value: getValue,
			valueEffect: Effect.sync(getValue),
			atom,
			snapshotAtom,
			shared,
			inner: getInner,
			innerEffect: Effect.sync(getInner),
			snapshotEffect: Effect.sync(() => {
				const current = getState(routeRef);
				return { value: current.value, inner: current.inner };
			}),
			go,
			replace,
			goEffect: (value, inner) => Effect.sync(() => go(value, inner)),
			replaceEffect: (value, inner) => Effect.sync(() => replace(value, inner)),
			setRoute,
			setRouteEffect: (route) => Effect.sync(() => setRoute(route)),
		};
	});

/** Live `Scope`-managed `PiRoute` layer providing `PiRoute`, `GoRoute`, and `ReplaceRoute`. */
export const PiRouteLive = <P = unknown>(
	initialOrGetter: ViewRoute<P> | (() => ViewRoute<P>),
): Layer.Layer<PiRoute | GoRoute | ReplaceRoute, never, AtomRegistry.AtomRegistry> =>
	Layer.provideMerge(
		Layer.mergeAll(GoRoute.live, ReplaceRoute.live),
		Layer.effect(
			PiRoute,
			makePiRoute<P>(initialOrGetter) as Effect.Effect<
				PiRouteService<unknown>,
				never,
				AtomRegistry.AtomRegistry | Scope.Scope
			>,
		),
	);

export const PiRouteLayer = <P>(service: PiRouteService<P>): Layer.Layer<PiRoute | GoRoute | ReplaceRoute> =>
	Layer.provideMerge(
		Layer.mergeAll(GoRoute.live, ReplaceRoute.live),
		Layer.succeed(PiRoute, service as unknown as PiRouteService<unknown>),
	);
