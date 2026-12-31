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
		// TODO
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

export const createPortalRegistry = (): PortalRegistryService => {
	// TODO
};

/** Acquires a `PortalRegistryService` that clears all mounted portals when `Scope` closes. */
export const makePortalRegistry: Effect.Effect<PortalRegistryService, never, Scope.Scope> = Effect.acquireRelease(
	Effect.sync(createPortalRegistry),
	(registry) => Effect.sync(() => registry.clear()),
);

/** Provides a fresh `Scope`-managed `PortalRegistry`. */
export const PortalRegistryLive: Layer.Layer<PortalRegistry> = Layer.effect(PortalRegistry, makePortalRegistry);

export const PortalRegistryLayer = (registry: PortalRegistryService): Layer.Layer<PortalRegistry> =>
	{
	// TODO
};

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
	// TODO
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
	// TODO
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
	// TODO
}
