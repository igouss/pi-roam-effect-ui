// Generic inline React portal bridge (`reactPortal`).
// Lets pure `.ts` Effect UI views embed ANY Pi Roam or Elanor React component
// (`BoltIcon`, `TextEditor`, `Notice`, `Share`, `Invite`, ...) with zero JSX
// and full React ancestor context preservation via `<EffectIsland />`'s `createPortal`.

import * as ContextTag from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import type * as Html from "effect/ui/html/Html";
import * as Mount from "effect/ui/Mount";
import type { ComponentType } from "react";

export interface PortalEntry {
	readonly id: string;
	readonly node: HTMLElement;
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous React components rendered via createPortal
	readonly component: ComponentType<any>;
	readonly props: Record<string, unknown>;
}

/** Per-island portal registry read by `<EffectIsland />` via `useSyncExternalStore`. */
export interface PortalRegistryService {
	readonly mount: (
		node: HTMLElement,
		// biome-ignore lint/suspicious/noExplicitAny: heterogeneous React components
		component: ComponentType<any>,
		props: Record<string, unknown>,
	) => string;
	readonly update: (
		id: string,
		// biome-ignore lint/suspicious/noExplicitAny: heterogeneous React components
		component: ComponentType<any>,
		props: Record<string, unknown>,
	) => void;
	readonly unmount: (id: string) => void;
	readonly snapshot: () => readonly PortalEntry[];
	readonly subscribe: (listener: () => void) => () => void;
}

export class PortalRegistry extends ContextTag.Service<PortalRegistry, PortalRegistryService>()(
	"igouss.effect-ui/PortalRegistry",
) {}

/** Creates an isolated `PortalRegistry` for one `<EffectIsland />`. */
export function makePortalRegistry(): PortalRegistryService {
	let nextId = 0;
	const entries = new Map<string, PortalEntry>();
	const listeners = new Set<() => void>();
	let cached: readonly PortalEntry[] = [];

	const notify = () => {
		cached = [...entries.values()];
		for (const listener of listeners) listener();
	};

	return {
		mount: (node, component, props) => {
			const id = `p${nextId++}`;
			entries.set(id, { id, node, component, props });
			notify();
			return id;
		},
		update: (id, component, props) => {
			const current = entries.get(id);
			if (current === undefined) return;
			entries.set(id, { id, node: current.node, component, props });
			notify();
		},
		unmount: (id) => {
			if (entries.delete(id)) notify();
		},
		snapshot: () => cached,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

/** Effect UI element mount bridging a DOM container node into `PortalRegistry`. */
export const ReactPortalMount = Mount.make(
	"igouss.effect-ui/ReactPortal",
	{
		args: {
			component: Schema.Any,
			props: Schema.Any,
		},
	},
	(node: HTMLElement, initial, changes) =>
		Effect.gen(function* () {
			const registry = yield* PortalRegistry;
			const id = registry.mount(
				node,
				// biome-ignore lint/suspicious/noExplicitAny: validated by reactPortal wrapper
				initial.component as ComponentType<any>,
				(initial.props ?? {}) as Record<string, unknown>,
			);
			yield* Effect.addFinalizer(() => Effect.sync(() => registry.unmount(id)));
			yield* Stream.runForEach(changes, (next) =>
				Effect.sync(() =>
					registry.update(
						id,
						// biome-ignore lint/suspicious/noExplicitAny: validated by reactPortal wrapper
						next.component as ComponentType<any>,
						(next.props ?? {}) as Record<string, unknown>,
					),
				),
			);
			return Component.noop;
		}),
);

/**
 * Wraps ANY React component (`BoltIcon`, `TextEditor`, `Notice`, `Chip`, ...)
 * as a pure-`.ts` Effect UI view helper that mounts inline via React `createPortal`.
 * Preserves the full Effect UI element type and `PortalRegistry` requirement.
 */
export function reactPortal<P extends object>(Component: ComponentType<P>) {
	return <Msg>(
		h: Html.H<Msg>,
		...args: {} extends P ? [props?: P] : [props: P]
	) =>
		h.span
			.attr("data-eui-portal", "")
			.onMount(ReactPortalMount({ component: Component, props: args[0] ?? {} }));
}
