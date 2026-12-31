// Dynamic inline React portal registry & mounts for Effect UI -> React embedding.
// Eliminates string-keyed `slots` coupling and `.tsx` consumer files:
// Effect UI mounts declare `{ render: () => ReactNode }` directly inside `onMount`,
// and `<EffectIsland />` renders every active entry via `createPortal` preserving
// all Pi Roam / Elanor / Base UI React contexts.

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { getState, makeState, modifyState, type StateRef, updateState } from "./state.ts";

export interface PortalSlotItem {
	readonly id: string;
	readonly node: HTMLElement;
	readonly render: () => unknown;
	readonly debugName?: string | undefined;
}

export interface PortalMountHandle {
	readonly id: string;
	readonly update: (nextRender: () => unknown) => void;
	readonly release: () => void;
}

export interface PortalRegistryService {
	/**
	 * Registers a dynamic React portal target mounted directly on `node` with an
	 * owner token and monotonic id (`portal-1`, `portal-2`, ...).
	 */
	readonly mount: (node: HTMLElement, render: () => unknown, debugName?: string) => PortalMountHandle;
	/** Acquires a `PortalMountHandle` automatically released when `Scope` closes. */
	readonly mountEffect: (
		node: HTMLElement,
		render: () => unknown,
		debugName?: string,
	) => Effect.Effect<PortalMountHandle, never, Scope.Scope>;
	/** Immutable snapshot suitable for React's `useSyncExternalStore`. */
	readonly snapshot: () => ReadonlyMap<string, PortalSlotItem>;
	readonly snapshotEffect: Effect.Effect<ReadonlyMap<string, PortalSlotItem>>;
	readonly subscribe: (listener: () => void) => () => void;
	readonly clear: () => void;
	readonly clearEffect: Effect.Effect<void>;
}

export class PortalRegistry extends Context.Service<PortalRegistry, PortalRegistryService>()(
	"igouss.effect-ui/PortalRegistry",
) {
	static mountScoped(
		node: HTMLElement,
		render: () => unknown,
		debugName?: string,
	): Effect.Effect<PortalMountHandle, never, PortalRegistry | Scope.Scope> {
		return Effect.flatMap(PortalRegistry, (registry) => registry.mountEffect(node, render, debugName));
	}

	static readonly snapshot: Effect.Effect<ReadonlyMap<string, PortalSlotItem>, never, PortalRegistry> = Effect.flatMap(
		PortalRegistry,
		(registry) => registry.snapshotEffect,
	);

	static readonly clear: Effect.Effect<void, never, PortalRegistry> = Effect.flatMap(
		PortalRegistry,
		(registry) => registry.clearEffect,
	);
}

interface PortalEntry {
	readonly item: PortalSlotItem;
	readonly token: symbol;
}

interface PortalRegistryState {
	readonly nextId: number;
	readonly entries: ReadonlyMap<string, PortalEntry>;
	readonly snapshot: ReadonlyMap<string, PortalSlotItem>;
	readonly listeners: ReadonlySet<() => void>;
}

const EMPTY_SNAPSHOT: ReadonlyMap<string, PortalSlotItem> = new Map();

function buildSnapshot(entries: ReadonlyMap<string, PortalEntry>): ReadonlyMap<string, PortalSlotItem> {
	if (entries.size === 0) return EMPTY_SNAPSHOT;
	const next = new Map<string, PortalSlotItem>();
	for (const [id, entry] of entries) {
		next.set(id, entry.item);
	}
	return next;
}

function notifyAll(listeners: readonly (() => void)[]): void {
	for (const listener of listeners) {
		listener();
	}
}

export const createPortalRegistry = (): PortalRegistryService => {
	const stateRef = makeState<PortalRegistryState>({
		nextId: 1,
		entries: new Map(),
		snapshot: EMPTY_SNAPSHOT,
		listeners: new Set(),
	});

	const mount = (node: HTMLElement, render: () => unknown, debugName?: string): PortalMountHandle => {
		const token = Symbol(debugName ?? "portal");
		const { id, listeners } = modifyState(
			stateRef,
			(
				state,
			): readonly [{ readonly id: string; readonly listeners: readonly (() => void)[] }, PortalRegistryState] => {
				const id = `portal-${String(state.nextId)}`;
				const item: PortalSlotItem = { id, node, render, debugName };
				const entries = new Map(state.entries);
				entries.set(id, { item, token });
				return [
					{ id, listeners: [...state.listeners] },
					{
						nextId: state.nextId + 1,
						entries,
						snapshot: buildSnapshot(entries),
						listeners: state.listeners,
					},
				];
			},
		);
		notifyAll(listeners);

		const releasedRef = makeState(false);
		return {
			id,
			update: (nextRender) => {
				if (getState(releasedRef)) return;
				const toNotify = modifyState(stateRef, (state): readonly [readonly (() => void)[], PortalRegistryState] => {
					const current = state.entries.get(id);
					if (current === undefined || current.token !== token) return [[], state];
					const entries = new Map(state.entries);
					entries.set(id, {
						token,
						item: { ...current.item, render: nextRender },
					});
					return [
						[...state.listeners],
						{
							...state,
							entries,
							snapshot: buildSnapshot(entries),
						},
					];
				});
				notifyAll(toNotify);
			},
			release: () => {
				const shouldRelease = modifyState(releasedRef, (done) => (done ? [false, true] : [true, true]));
				if (!shouldRelease) return;
				const toNotify = modifyState(stateRef, (state): readonly [readonly (() => void)[], PortalRegistryState] => {
					const current = state.entries.get(id);
					if (current === undefined || current.token !== token) return [[], state];
					const entries = new Map(state.entries);
					entries.delete(id);
					return [
						[...state.listeners],
						{
							...state,
							entries,
							snapshot: buildSnapshot(entries),
						},
					];
				});
				notifyAll(toNotify);
			},
		};
	};

	const snapshot = () => getState(stateRef).snapshot;
	const clear = () => {
		const toNotify = modifyState(stateRef, (state): readonly [readonly (() => void)[], PortalRegistryState] => {
			if (state.entries.size === 0) return [[], state];
			return [
				[...state.listeners],
				{
					...state,
					entries: new Map(),
					snapshot: EMPTY_SNAPSHOT,
				},
			];
		});
		notifyAll(toNotify);
	};

	return {
		mount,
		mountEffect: (node, render, debugName) =>
			Effect.acquireRelease(
				Effect.sync(() => mount(node, render, debugName)),
				(handle) => Effect.sync(() => handle.release()),
			),
		snapshot,
		snapshotEffect: Effect.sync(snapshot),
		subscribe: (listener) => {
			updateState(stateRef, (state) => {
				const listeners = new Set(state.listeners);
				listeners.add(listener);
				return { ...state, listeners };
			});
			return () => {
				updateState(stateRef, (state) => {
					if (!state.listeners.has(listener)) return state;
					const listeners = new Set(state.listeners);
					listeners.delete(listener);
					return { ...state, listeners };
				});
			};
		},
		clear,
		clearEffect: Effect.sync(clear),
	};
};

/** Acquires a `PortalRegistryService` that clears all mounted portals when `Scope` closes. */
export const makePortalRegistry: Effect.Effect<PortalRegistryService, never, Scope.Scope> = Effect.acquireRelease(
	Effect.sync(createPortalRegistry),
	(registry) => Effect.sync(() => registry.clear()),
);

/** Provides a fresh `Scope`-managed `PortalRegistry`. */
export const PortalRegistryLive: Layer.Layer<PortalRegistry> = Layer.effect(PortalRegistry, makePortalRegistry);

export const PortalRegistryLayer = (registry: PortalRegistryService): Layer.Layer<PortalRegistry> =>
	Layer.succeed(PortalRegistry, registry);

/**
 * Defines a dynamic inline React portal mount with reactive args updates and
 * zero string slot IDs.
 */
export function defineReactPortal<const Name extends string, const In extends Record<string, Schema.Top>>(
	name: Name,
	options: {
		readonly args: In;
		readonly paint?: ((node: HTMLElement, args: Schema.Struct<In>["Type"]) => void) | undefined;
		readonly render: (args: Schema.Struct<In>["Type"]) => unknown;
	},
) {
	return Mount.make(
		name,
		{
			args: options.args,
			paint: (options.paint ?? (() => {})) as never,
		},
		(node: HTMLElement, initialArgs, changes) =>
			Effect.gen(function* () {
				const registry = yield* PortalRegistry;
				const handleRef: StateRef<PortalMountHandle | undefined> = makeState<PortalMountHandle | undefined>(
					undefined,
				);
				yield* Effect.sync(() => {
					const handle = registry.mount(
						node,
						() => options.render(initialArgs as Schema.Struct<In>["Type"]),
						name,
					);
					modifyState(handleRef, () => [undefined, handle]);
				});
				return yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						getState(handleRef)?.update(() => options.render(next as Schema.Struct<In>["Type"]));
					}),
				).pipe(
					Effect.as(Component.noop),
					Effect.ensuring(
						Effect.sync(() => {
							const prev = modifyState(
								handleRef,
								(cur): readonly [PortalMountHandle | undefined, PortalMountHandle | undefined] => [
									cur,
									undefined,
								],
							);
							prev?.release();
						}),
					),
				);
			}),
	);
}

/**
 * Defines a dynamic inline React portal mount that emits typed events back into
 * the Effect UI component via `Mount.map(...)`.
 */
export function defineReactStreamPortal<const Name extends string, const In extends Record<string, Schema.Top>, Event>(
	name: Name,
	options: {
		readonly args: In;
		readonly paint?: ((node: HTMLElement, args: Schema.Struct<In>["Type"]) => void) | undefined;
		readonly render: (args: Schema.Struct<In>["Type"], emit: (event: Event) => void) => unknown;
	},
) {
	return Mount.makeStream(
		name,
		{
			args: options.args,
			paint: (options.paint ?? (() => {})) as never,
		},
		(node: HTMLElement, initialArgs, changes) =>
			Stream.callback<Event, never, PortalRegistry>((queue) =>
				Effect.gen(function* () {
					const registry = yield* PortalRegistry;
					const emit = (event: Event): void => {
						Queue.offerUnsafe(queue, event);
					};
					const handle = registry.mount(
						node,
						() => options.render(initialArgs as Schema.Struct<In>["Type"], emit),
						name,
					);
					yield* Effect.addFinalizer(() => Effect.sync(() => handle.release()));
					yield* Stream.runForEach(changes, (next) =>
						Effect.sync(() => {
							handle.update(() => options.render(next as Schema.Struct<In>["Type"], emit));
						}),
					).pipe(Effect.forkScoped);
				}),
			),
	);
}

/**
 * Generic escape hatch to mount any React component inline inside Effect UI
 * without `.tsx` files or string slot IDs.
 */
export const ReactComponentMount = defineReactPortal("ReactComponent", {
	args: {
		render: Schema.Any,
	},
	paint: () => {},
	render: ({ render }) => (typeof render === "function" ? (render as () => unknown)() : render),
});

export function mountReactComponent(render: () => unknown) {
	return ReactComponentMount({ render });
}
