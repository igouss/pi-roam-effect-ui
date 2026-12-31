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
	{
	// TODO
};

export class PiRoute extends Context.Service<PiRoute, PiRouteService<unknown>>()("igouss.effect-ui/PiRoute") {
	static typed<P>(): Effect.Effect<PiRouteService<P>, never, PiRoute> {
		// TODO
	}

	static value<P = unknown>(): Effect.Effect<P, never, PiRoute> {
		// TODO
	}

	static readonly inner: Effect.Effect<readonly string[], never, PiRoute> = Effect.flatMap(
		PiRoute,
		(route) => route.innerEffect,
	);

	static snapshot<P = unknown>(): Effect.Effect<PiRouteSnapshot<P>, never, PiRoute> {
		// TODO
	}

	static go<P>(value: P, inner?: readonly string[]): Effect.Effect<void, never, PiRoute> {
		// TODO
	}

	static replace<P>(value: P, inner?: readonly string[]): Effect.Effect<void, never, PiRoute> {
		// TODO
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
		// TODO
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
		// TODO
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

/**
 * Acquires a `Scope`-managed reactive per-island `PiRouteService` backed by a
 * Pi Roam `ViewRoute<P>` without mounting Effect UI's `BrowserRouter`.
 */
export const makePiRoute = <P = unknown>(
	initialOrGetter: ViewRoute<P> | (() => ViewRoute<P>),
): Effect.Effect<PiRouteService<P>, never, AtomRegistry.AtomRegistry | Scope.Scope> =>
	{
	// TODO
};

/** Live `Scope`-managed `PiRoute` layer providing `PiRoute`, `GoRoute`, and `ReplaceRoute`. */
export const PiRouteLive = <P = unknown>(
	initialOrGetter: ViewRoute<P> | (() => ViewRoute<P>),
): Layer.Layer<PiRoute | GoRoute | ReplaceRoute, never, AtomRegistry.AtomRegistry> =>
	{
	// TODO
};

export const PiRouteLayer = <P>(service: PiRouteService<P>): Layer.Layer<PiRoute | GoRoute | ReplaceRoute> =>
	{
	// TODO
};
