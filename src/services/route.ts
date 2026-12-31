// Per-island ViewRoute<P> service (FR-6.2). Never mounts `BrowserRouter`.
// Zero implicit state: route object lives in `Ref`, reactive value lives in `AtomRegistry`.

import type { ViewRoute } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiAtom from "effect/ui/UiAtom";
import { getAndSetState, getState, makeState, modifyState } from "../state.ts";

export interface PiRouteService<P = unknown> {
	readonly value: () => P;
	readonly atom: Atom.Atom<P>;
	readonly shared: UiAtom.Shared<"pi.route/value", P>;
	readonly inner: () => readonly string[];
	readonly go: (value: P, inner?: readonly string[]) => void;
	readonly replace: (value: P, inner?: readonly string[]) => void;
	readonly setRoute: (route: ViewRoute<P>) => void;
	readonly dispose: () => void;
}

export class PiRoute extends Context.Service<PiRoute, PiRouteService<unknown>>()("igouss.effect-ui/PiRoute") {}

export class GoRoute extends Command.Service<GoRoute>()("igouss.effect-ui/GoRoute", {
	args: {
		value: Schema.Unknown,
		inner: Schema.optional(Schema.Array(Schema.String)),
	},
}) {
	static readonly live = this.toLayer(
		Effect.map(
			PiRoute,
			(route) =>
				({ value, inner }) =>
					Effect.sync(() => {
						if (inner !== undefined) {
							route.go(value, inner);
						} else {
							route.go(value);
						}
					}),
		),
	);
}

export class ReplaceRoute extends Command.Service<ReplaceRoute>()("igouss.effect-ui/ReplaceRoute", {
	args: {
		value: Schema.Unknown,
		inner: Schema.optional(Schema.Array(Schema.String)),
	},
}) {
	static readonly live = this.toLayer(
		Effect.map(
			PiRoute,
			(route) =>
				({ value, inner }) =>
					Effect.sync(() => {
						if (inner !== undefined) {
							route.replace(value, inner);
						} else {
							route.replace(value);
						}
					}),
		),
	);
}

type RouteLifecycle =
	| { readonly _tag: "Active"; readonly unmount: () => void; readonly disposeRegistry: boolean }
	| { readonly _tag: "Disposed" };

/**
 * Creates a reactive per-island `PiRouteService` backed by a Pi Roam
 * `ViewRoute<P>` without mounting Effect UI's `BrowserRouter`.
 */
export const createPiRoute = <P = unknown>(
	initialOrGetter: ViewRoute<P> | (() => ViewRoute<P>),
	providedRegistry?: AtomRegistry.AtomRegistry,
): PiRouteService<P> => {
	const initial = typeof initialOrGetter === "function" ? initialOrGetter() : initialOrGetter;
	const ownsRegistry = providedRegistry === undefined;
	const registry = providedRegistry ?? AtomRegistry.make();
	const routeRef = makeState<ViewRoute<P>>(initial);
	const atom = Atom.make<P>(initial.value).pipe(Atom.keepAlive);
	const shared = UiAtom.share(atom, { name: "pi.route/value" });
	const unmount = registry.mount(atom);
	const lifecycleRef = makeState<RouteLifecycle>({
		_tag: "Active",
		unmount,
		disposeRegistry: ownsRegistry,
	});

	return {
		value: () => getState(routeRef).value,
		atom,
		shared,
		inner: () => getState(routeRef).inner,
		go: (value, inner) => {
			const current = getState(routeRef);
			if (inner !== undefined) {
				current.go(value, inner);
			} else {
				current.go(value);
			}
		},
		replace: (value, inner) => {
			const current = getState(routeRef);
			if (inner !== undefined) {
				current.replace(value, inner);
			} else {
				current.replace(value);
			}
		},
		setRoute: (route) => {
			if (getState(lifecycleRef)._tag !== "Active") return;
			const prev = getAndSetState(routeRef, route);
			if (!Object.is(prev.value, route.value)) {
				registry.set(atom, route.value);
			}
		},
		dispose: () => {
			const previous = modifyState(lifecycleRef, (state): readonly [RouteLifecycle, RouteLifecycle] => [
				state,
				{ _tag: "Disposed" },
			]);
			if (previous._tag !== "Active") return;
			previous.unmount();
			if (previous.disposeRegistry) {
				registry.dispose();
			}
		},
	};
};

export const PiRouteLayer = <P>(service: PiRouteService<P>): Layer.Layer<PiRoute | GoRoute | ReplaceRoute> =>
	Layer.provideMerge(
		Layer.mergeAll(GoRoute.live, ReplaceRoute.live),
		Layer.succeed(PiRoute, service as unknown as PiRouteService<unknown>),
	);
