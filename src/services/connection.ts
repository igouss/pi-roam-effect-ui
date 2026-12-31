// Reactive Pi Roam connection service wrapping the `PageConnection` Chord Web Registry
// and feeding Effect UI's `Query.Connectivity` signal so polls pause offline and stale
// watched queries automatically refetch when the Chord WebSocket reconnects.
// Zero implicit state: state lives in `AtomRegistry` with explicit `StateRef` lifecycle.

import type { ConnectionState } from "@earendil-works/pi-roam/v1";
import { PageConnection } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import type * as Subscription from "effect/ui/Subscription";
import * as UiAtom from "effect/ui/UiAtom";
import { watchHostRegistry } from "../chord/registry.ts";
import { getState, makeState, modifyState, setState, updateState } from "../state.ts";
import { PiHost } from "./host.ts";
import { makeServiceAtomSubscription, type SubscriptionStreamOptions } from "./sub.ts";

/** Static top-level Atom storing `PageConnection` state inside each tier's `AtomRegistry`. */
export const PiConnectionAtom: Atom.Writable<ConnectionState> = Atom.make<ConnectionState>("connected").pipe(
	Atom.keepAlive,
);

/** Static top-level `UiAtom.Shared` key usable directly in `Html.component({ reads })`. */
export const PiConnectionShared: UiAtom.Shared<"pi.connection/state", ConnectionState> = UiAtom.share(
	PiConnectionAtom,
	{ name: "pi.connection/state" },
);

export interface PiConnectionService {
	readonly stateAtom: Atom.Atom<ConnectionState>;
	readonly stateShared: UiAtom.Shared<"pi.connection/state", ConnectionState>;
	readonly state: () => ConnectionState;
	readonly stateEffect: Effect.Effect<ConnectionState>;
	readonly isConnected: () => boolean;
	readonly isConnectedEffect: Effect.Effect<boolean>;
	readonly connectivitySignal: Query.Signal;
}

/** Effect UI `Subscription` observing changes to Pi Roam's `PageConnection` state. */
export const onPiConnectionChange = <Msg>(
	onState: (state: ConnectionState) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
): Subscription.Subscription<Msg, PiConnection | AtomRegistry.AtomRegistry> =>
	makeServiceAtomSubscription(
		"pi.connection/state",
		Effect.map(PiConnection, (c) => c.stateAtom),
		onState,
		keyOrOptions,
	);

export class PiConnection extends Context.Service<PiConnection, PiConnectionService>()(
	"igouss.effect-ui/PiConnection",
) {
	static readonly state: Effect.Effect<ConnectionState, never, PiConnection> = Effect.flatMap(
		PiConnection,
		(c) => c.stateEffect,
	);
	static readonly isConnected: Effect.Effect<boolean, never, PiConnection> = Effect.flatMap(
		PiConnection,
		(c) => c.isConnectedEffect,
	);
	static readonly onStateChange = onPiConnectionChange;
}

export interface PiConnectionOptions {
	readonly initial?: ConnectionState | undefined;
}

function makeConnectivityBridge(registry: AtomRegistry.AtomRegistry): {
	readonly signal: Query.Signal;
	readonly setStateValue: (next: ConnectionState) => void;
	readonly clearListeners: () => void;
} {
	const listenersRef = makeState<ReadonlySet<(online: boolean) => void>>(new Set());
	const lastOnlineRef = makeState<boolean>(registry.get(PiConnectionAtom) === "connected");

	const setStateValue = (next: ConnectionState): void => {
		const prev = registry.get(PiConnectionAtom);
		if (prev !== next) {
			registry.set(PiConnectionAtom, next);
		}
		const online = next === "connected";
		const changed = modifyState(lastOnlineRef, (before): readonly [boolean, boolean] => [before !== online, online]);
		if (changed) {
			for (const listener of [...getState(listenersRef)]) {
				listener(online);
			}
		}
	};

	const signal: Query.Signal = {
		get: () => registry.get(PiConnectionAtom) === "connected",
		subscribe: (listener) => {
			updateState(listenersRef, (set) => {
				const next = new Set(set);
				next.add(listener);
				return next;
			});
			return () => {
				updateState(listenersRef, (set) => {
					if (!set.has(listener)) return set;
					const next = new Set(set);
					next.delete(listener);
					return next;
				});
			};
		},
	};

	return {
		signal,
		setStateValue,
		clearListeners: () => setState(listenersRef, new Set()),
	};
}

/**
 * Acquires a `Scope`-managed `PiConnectionService` following Pi Roam's `PageConnection`
 * registry. Defaults to `"connected"` until `PageConnection` becomes usable so headless
 * tests on a bare Chord `createHost` stay online unless disconnected explicitly.
 */
export const makePiConnection = (
	options?: PiConnectionOptions,
): Effect.Effect<PiConnectionService, never, PiHost | AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const host = yield* PiHost;
		const registry = yield* AtomRegistry.AtomRegistry;
		const unmount = registry.mount(PiConnectionAtom);
		registry.set(PiConnectionAtom, options?.initial ?? "connected");
		const bridge = makeConnectivityBridge(registry);
		const activeRef = makeState(true);

		if (typeof host.usableRegistry === "function" && typeof host.registry === "function") {
			yield* watchHostRegistry(host, PageConnection).pipe(
				Stream.runForEach((next) =>
					Effect.sync(() => {
						if (getState(activeRef)) {
							bridge.setStateValue(next);
						}
					}),
				),
				Effect.catch(() => Effect.void),
				Effect.forkScoped,
			);
		}

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				if (!modifyState(activeRef, (open) => [open, false])) return;
				bridge.clearListeners();
				unmount();
			}),
		);

		const getConnState = () => registry.get(PiConnectionAtom);
		const getIsConnected = () => registry.get(PiConnectionAtom) === "connected";

		return {
			stateAtom: PiConnectionAtom,
			stateShared: PiConnectionShared,
			state: getConnState,
			stateEffect: Effect.sync(getConnState),
			isConnected: getIsConnected,
			isConnectedEffect: Effect.sync(getIsConnected),
			connectivitySignal: bridge.signal,
		};
	});

/** Live `Scope`-managed `PiConnection` layer over `PiHost` and `AtomRegistry`. */
export const PiConnectionLive = (
	options?: PiConnectionOptions,
): Layer.Layer<PiConnection, never, PiHost | AtomRegistry.AtomRegistry> =>
	Layer.effect(PiConnection, makePiConnection(options));

/** Binds `PiConnection.connectivitySignal` to Effect UI's `Query.Connectivity` reference. */
export const PiQueryConnectivityLive: Layer.Layer<never, never, PiConnection> = Layer.effectContext(
	Effect.map(PiConnection, (conn) => Context.make(Query.Connectivity, conn.connectivitySignal)),
);

/** Controllable `Scope`-managed static `PiConnectionService` used by tests and headless environments. */
export const makeStaticPiConnection = (
	initial: ConnectionState = "connected",
): Effect.Effect<
	PiConnectionService & { readonly setState: (next: ConnectionState) => void },
	never,
	AtomRegistry.AtomRegistry | Scope.Scope
> =>
	Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry;
		const unmount = registry.mount(PiConnectionAtom);
		registry.set(PiConnectionAtom, initial);
		const bridge = makeConnectivityBridge(registry);
		const activeRef = makeState(true);

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				if (!modifyState(activeRef, (open) => [open, false])) return;
				bridge.clearListeners();
				unmount();
			}),
		);

		const getConnState = () => registry.get(PiConnectionAtom);
		const getIsConnected = () => registry.get(PiConnectionAtom) === "connected";

		return {
			stateAtom: PiConnectionAtom,
			stateShared: PiConnectionShared,
			state: getConnState,
			stateEffect: Effect.sync(getConnState),
			isConnected: getIsConnected,
			isConnectedEffect: Effect.sync(getIsConnected),
			connectivitySignal: bridge.signal,
			setState: (next) => {
				if (!getState(activeRef)) return;
				bridge.setStateValue(next);
			},
		};
	});

export const PiConnectionLayer = (service: PiConnectionService): Layer.Layer<PiConnection> =>
	Layer.succeed(PiConnection, service);
