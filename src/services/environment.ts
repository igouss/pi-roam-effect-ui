// Reactive environment Atoms for narrow viewport and pane visibility
// (FR-6.5, NFR-7: updates flow reactively without remounting islands).
// Zero implicit state: state lives directly in `AtomRegistry` with explicit `Ref` lifecycle.

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Subscription from "effect/ui/Subscription";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState, setState } from "../state.ts";
import { makeServiceAtomSubscription, type SubscriptionStreamOptions } from "./sub.ts";

const NARROW_VIEWPORT_QUERY = "(width < 48rem)";

/** Static top-level Atom storing viewport narrow state inside each tier's `AtomRegistry`. */
export const PiNarrowViewportAtom: Atom.Writable<boolean> = Atom.make<boolean>(false).pipe(Atom.keepAlive);

/** Static top-level `UiAtom.Shared` key usable directly in `Html.component({ reads })`. */
export const PiNarrowViewportShared: UiAtom.Shared<"pi.viewport/narrow", boolean> = UiAtom.share(PiNarrowViewportAtom, {
	name: "pi.viewport/narrow",
	schema: Schema.Boolean,
});

export interface PiViewportService {
	readonly narrowAtom: Atom.Atom<boolean>;
	readonly narrowShared: UiAtom.Shared<"pi.viewport/narrow", boolean>;
	readonly isNarrow: () => boolean;
	readonly isNarrowEffect: Effect.Effect<boolean>;
	readonly setNarrow: (narrow: boolean) => void;
	readonly setNarrowEffect: (narrow: boolean) => Effect.Effect<void>;
}

/** Effect UI `Subscription` observing changes to Pi Roam's narrow viewport state. */
export const onPiNarrowViewportChange = <Msg>(
	onNarrow: (narrow: boolean) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
): Subscription.Subscription<Msg, PiViewport | AtomRegistry.AtomRegistry> =>
	makeServiceAtomSubscription(
		"pi.viewport/narrow",
		Effect.map(PiViewport, (v) => v.narrowAtom),
		onNarrow,
		keyOrOptions,
	);

export class PiViewport extends Context.Service<PiViewport, PiViewportService>()("igouss.effect-ui/PiViewport") {
	static readonly isNarrow: Effect.Effect<boolean, never, PiViewport> = Effect.flatMap(
		PiViewport,
		(v) => v.isNarrowEffect,
	);

	static setNarrow(narrow: boolean): Effect.Effect<void, never, PiViewport> {
		return Effect.flatMap(PiViewport, (v) => v.setNarrowEffect(narrow));
	}

	static readonly onNarrowChange = onPiNarrowViewportChange;
}

export interface PiViewportOptions {
	readonly initial?: boolean | undefined;
	readonly query?: string | undefined;
	readonly matchMedia?: ((query: string) => MediaQueryList) | undefined;
}

type ViewportLifecycle =
	| {
			readonly _tag: "Active";
			readonly mediaQuery: MediaQueryList | undefined;
			readonly onMediaChange: (event: MediaQueryListEvent) => void;
			readonly unmount: () => void;
	  }
	| { readonly _tag: "Disposed" };

/** Acquires a `Scope`-managed `PiViewportService` synced into `AtomRegistry`. */
export const makePiViewport = (
	options?: PiViewportOptions,
): Effect.Effect<PiViewportService, never, AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry;
		const matchMediaFn =
			options?.matchMedia ??
			(options?.initial === undefined && typeof globalThis.matchMedia === "function"
				? globalThis.matchMedia.bind(globalThis)
				: undefined);
		const mediaQuery = matchMediaFn !== undefined ? matchMediaFn(options?.query ?? NARROW_VIEWPORT_QUERY) : undefined;
		const initialNarrow = options?.initial ?? mediaQuery?.matches ?? false;

		const narrowAtom = PiNarrowViewportAtom;
		const narrowShared = PiNarrowViewportShared;
		const unmount = registry.mount(narrowAtom);
		registry.set(narrowAtom, initialNarrow);

		const lifecycleRef = makeState<ViewportLifecycle>({ _tag: "Disposed" });

		const publish = (next: boolean): void => {
			if (getState(lifecycleRef)._tag !== "Active") return;
			if (registry.get(narrowAtom) === next) return;
			registry.set(narrowAtom, next);
		};

		const onMediaChange = (event: MediaQueryListEvent): void => {
			publish(event.matches);
		};

		setState(lifecycleRef, {
			_tag: "Active",
			mediaQuery,
			onMediaChange,
			unmount,
		});
		mediaQuery?.addEventListener("change", onMediaChange);

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				const previous = modifyState(lifecycleRef, (state): readonly [ViewportLifecycle, ViewportLifecycle] => [
					state,
					{ _tag: "Disposed" },
				]);
				if (previous._tag !== "Active") return;
				previous.mediaQuery?.removeEventListener("change", previous.onMediaChange);
				previous.unmount();
			}),
		);

		const isNarrow = () => registry.get(narrowAtom);
		return {
			narrowAtom,
			narrowShared,
			isNarrow,
			isNarrowEffect: Effect.sync(isNarrow),
			setNarrow: publish,
			setNarrowEffect: (next) => Effect.sync(() => publish(next)),
		};
	});

/** Live `Scope`-managed `PiViewport` layer over `AtomRegistry`. */
export const PiViewportLive = (
	options?: PiViewportOptions,
): Layer.Layer<PiViewport, never, AtomRegistry.AtomRegistry> => Layer.effect(PiViewport, makePiViewport(options));

export const PiViewportLayer = (service: PiViewportService): Layer.Layer<PiViewport> =>
	Layer.succeed(PiViewport, service);

export interface PiPaneVisibilityService {
	readonly shownAtom: Atom.Atom<boolean>;
	readonly shownShared: UiAtom.Shared<"pi.pane/shown", boolean>;
	readonly isShown: () => boolean;
	readonly isShownEffect: Effect.Effect<boolean>;
	readonly setShown: (shown: boolean) => void;
	readonly setShownEffect: (shown: boolean) => Effect.Effect<void>;
}

/**
 * Per-island `Subscription` observing changes to the island's own `PiPaneVisibility`
 * without colliding with sibling islands sharing the same `AtomRegistry`.
 */
export const onPiPaneVisibilityChange = <Msg>(
	onShown: (shown: boolean) => Msg,
	keyOrOptions?: string | SubscriptionStreamOptions,
): Subscription.Subscription<Msg, PiPaneVisibility | AtomRegistry.AtomRegistry> =>
	makeServiceAtomSubscription(
		"pi.pane/shown",
		Effect.map(PiPaneVisibility, (pane) => pane.shownAtom),
		onShown,
		keyOrOptions,
	);

export class PiPaneVisibility extends Context.Service<PiPaneVisibility, PiPaneVisibilityService>()(
	"igouss.effect-ui/PiPaneVisibility",
) {
	static readonly isShown: Effect.Effect<boolean, never, PiPaneVisibility> = Effect.flatMap(
		PiPaneVisibility,
		(pane) => pane.isShownEffect,
	);

	static setShown(shown: boolean): Effect.Effect<void, never, PiPaneVisibility> {
		return Effect.flatMap(PiPaneVisibility, (pane) => pane.setShownEffect(shown));
	}

	static readonly onShownChange = onPiPaneVisibilityChange;
}

type PaneVisibilityLifecycle =
	| { readonly _tag: "Active"; readonly unmount: () => void }
	| { readonly _tag: "Disposed" };

/** Acquires a `Scope`-managed per-island `PiPaneVisibilityService` synced into `AtomRegistry`. */
export const makePiPaneVisibility = (
	initial = true,
): Effect.Effect<PiPaneVisibilityService, never, AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry;
		const shownAtom = Atom.make<boolean>(initial).pipe(Atom.keepAlive);
		const shownShared = UiAtom.share(shownAtom, { name: "pi.pane/shown", schema: Schema.Boolean });
		const unmount = registry.mount(shownAtom);

		const lifecycleRef = makeState<PaneVisibilityLifecycle>({
			_tag: "Active",
			unmount,
		});

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				const previous = modifyState(
					lifecycleRef,
					(state): readonly [PaneVisibilityLifecycle, PaneVisibilityLifecycle] => [state, { _tag: "Disposed" }],
				);
				if (previous._tag !== "Active") return;
				previous.unmount();
			}),
		);

		const setShown = (next: boolean): void => {
			if (getState(lifecycleRef)._tag !== "Active") return;
			if (registry.get(shownAtom) === next) return;
			registry.set(shownAtom, next);
		};

		const isShown = () => registry.get(shownAtom);
		return {
			shownAtom,
			shownShared,
			isShown,
			isShownEffect: Effect.sync(isShown),
			setShown,
			setShownEffect: (next) => Effect.sync(() => setShown(next)),
		};
	});

/** Live `Scope`-managed `PiPaneVisibility` layer over `AtomRegistry`. */
export const PiPaneVisibilityLive = (initial = true): Layer.Layer<PiPaneVisibility, never, AtomRegistry.AtomRegistry> =>
	Layer.effect(PiPaneVisibility, makePiPaneVisibility(initial));

export const PiPaneVisibilityLayer = (service: PiPaneVisibilityService): Layer.Layer<PiPaneVisibility> =>
	Layer.succeed(PiPaneVisibility, service);
