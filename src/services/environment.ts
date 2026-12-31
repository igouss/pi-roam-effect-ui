// Reactive environment Atoms for narrow viewport and pane visibility
// (FR-6.5, NFR-7: updates flow reactively without remounting islands).
// Zero implicit state: state lives directly in `AtomRegistry` with explicit `Ref` lifecycle.

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState, setState } from "../state.ts";

const NARROW_VIEWPORT_QUERY = "(width < 48rem)";

export interface PiViewportService {
	readonly narrowAtom: Atom.Atom<boolean>;
	readonly narrowShared: UiAtom.Shared<"pi.viewport/narrow", boolean>;
	readonly isNarrow: () => boolean;
	readonly setNarrow: (narrow: boolean) => void;
	readonly dispose: () => void;
}

export class PiViewport extends Context.Service<PiViewport, PiViewportService>()("igouss.effect-ui/PiViewport") {}

export interface PiViewportOptions {
	readonly initial?: boolean | undefined;
	readonly query?: string | undefined;
	readonly matchMedia?: ((query: string) => MediaQueryList) | undefined;
	readonly registry?: AtomRegistry.AtomRegistry | undefined;
}

type ViewportLifecycle =
	| {
			readonly _tag: "Active";
			readonly mediaQuery: MediaQueryList | undefined;
			readonly onMediaChange: (event: MediaQueryListEvent) => void;
			readonly unmount: () => void;
			readonly disposeRegistry: boolean;
	  }
	| { readonly _tag: "Disposed" };

export const createPiViewport = (options?: PiViewportOptions): PiViewportService => {
	const ownsRegistry = options?.registry === undefined;
	const registry = options?.registry ?? AtomRegistry.make();
	const matchMediaFn =
		options?.matchMedia ??
		(options?.initial === undefined && typeof globalThis.matchMedia === "function"
			? globalThis.matchMedia.bind(globalThis)
			: undefined);
	const mediaQuery = matchMediaFn !== undefined ? matchMediaFn(options?.query ?? NARROW_VIEWPORT_QUERY) : undefined;
	const initialNarrow = options?.initial ?? mediaQuery?.matches ?? false;

	const narrowAtom = Atom.make<boolean>(initialNarrow).pipe(Atom.keepAlive);
	const narrowShared = UiAtom.share(narrowAtom, { name: "pi.viewport/narrow", schema: Schema.Boolean });
	const unmount = registry.mount(narrowAtom);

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
		disposeRegistry: ownsRegistry,
	});
	mediaQuery?.addEventListener("change", onMediaChange);

	return {
		narrowAtom,
		narrowShared,
		isNarrow: () => registry.get(narrowAtom),
		setNarrow: publish,
		dispose: () => {
			const previous = modifyState(lifecycleRef, (state): readonly [ViewportLifecycle, ViewportLifecycle] => [
				state,
				{ _tag: "Disposed" },
			]);
			if (previous._tag !== "Active") return;
			previous.mediaQuery?.removeEventListener("change", previous.onMediaChange);
			previous.unmount();
			if (previous.disposeRegistry) {
				registry.dispose();
			}
		},
	};
};

export const PiViewportLayer = (service: PiViewportService): Layer.Layer<PiViewport> =>
	Layer.succeed(PiViewport, service);

export interface PiPaneVisibilityService {
	readonly shownAtom: Atom.Atom<boolean>;
	readonly shownShared: UiAtom.Shared<"pi.pane/shown", boolean>;
	readonly isShown: () => boolean;
	readonly setShown: (shown: boolean) => void;
	readonly dispose: () => void;
}

export class PiPaneVisibility extends Context.Service<PiPaneVisibility, PiPaneVisibilityService>()(
	"igouss.effect-ui/PiPaneVisibility",
) {}

type PaneVisibilityLifecycle =
	| { readonly _tag: "Active"; readonly unmount: () => void; readonly disposeRegistry: boolean }
	| { readonly _tag: "Disposed" };

export const createPiPaneVisibility = (
	initial = true,
	providedRegistry?: AtomRegistry.AtomRegistry,
): PiPaneVisibilityService => {
	const ownsRegistry = providedRegistry === undefined;
	const registry = providedRegistry ?? AtomRegistry.make();
	const shownAtom = Atom.make<boolean>(initial).pipe(Atom.keepAlive);
	const shownShared = UiAtom.share(shownAtom, { name: "pi.pane/shown", schema: Schema.Boolean });
	const unmount = registry.mount(shownAtom);

	const lifecycleRef = makeState<PaneVisibilityLifecycle>({
		_tag: "Active",
		unmount,
		disposeRegistry: ownsRegistry,
	});

	return {
		shownAtom,
		shownShared,
		isShown: () => registry.get(shownAtom),
		setShown: (next) => {
			if (getState(lifecycleRef)._tag !== "Active") return;
			if (registry.get(shownAtom) === next) return;
			registry.set(shownAtom, next);
		},
		dispose: () => {
			const previous = modifyState(
				lifecycleRef,
				(state): readonly [PaneVisibilityLifecycle, PaneVisibilityLifecycle] => [state, { _tag: "Disposed" }],
			);
			if (previous._tag !== "Active") return;
			previous.unmount();
			if (previous.disposeRegistry) {
				registry.dispose();
			}
		},
	};
};

export const PiPaneVisibilityLayer = (service: PiPaneVisibilityService): Layer.Layer<PiPaneVisibility> =>
	Layer.succeed(PiPaneVisibility, service);
