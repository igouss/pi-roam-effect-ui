// Slim v2 EffectUi host tier & island mount runtime for `igouss.effect-ui`.
// Owns ONLY the genuinely page-wide singletons:
// - shared `PiChord` reference multiplexer (with 1-wave hydration pins)
// - shared `AtomRegistry`, `PiI18n`, `PiSlots`, and `DebugSinkHub`
// - static Elanor-tokenized `theme.css` (loaded by `plugins/effect-ui/web.ts`)
// - `mountIsland` engine driving dynamic inline React portals
// Zero `Effect`/`Schema`/`Kit` namespace curation bags, zero module globals.

import type { Host, PiRoamPrincipal, Principal } from "@earendil-works/pi-roam/v1";
import type { Links, ViewRoute } from "@earendil-works/pi-roam/v1/web";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Scope from "effect/Scope";
import type * as Component from "effect/ui/Component";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import type * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import type * as Renderer from "effect/ui/Renderer";
import type * as View from "effect/ui/View";
import { messages } from "../plugins/effect-ui/messages.ts";
import { makePiChord, PiChord, type PiChordService } from "./chord.ts";
import { renderChordError } from "./errors.ts";
import { UiPrimitives } from "./kit/primitives.ts";
import { createPortalRegistry, PortalRegistryLayer, type PortalRegistryService } from "./portal.ts";
import { StandardQueriesLayer } from "./query.ts";
import {
	createPiPaneVisibility,
	createPiViewport,
	PiPaneVisibilityLayer,
	PiViewportLayer,
} from "./services/environment.ts";
import { type PiHost, PiHostLayer } from "./services/host.ts";
import { createPiI18n, type PiI18n, PiI18nLayer, type PiI18nService } from "./services/i18n.ts";
import { makePiLinksLayer } from "./services/links.ts";
import {
	createDebugSinkHub,
	type DebugSinkHub,
	type EffectUiDebugSink,
	PiControllablesLayer,
	PiMessageLogLayer,
} from "./services/logging.ts";
import { createPiRoute, PiRouteLayer } from "./services/route.ts";
import { createPiSlots, type PiSlots, PiSlotsLayer, type PiSlotsService } from "./services/slots.ts";
import { getState, makeState, modifyState } from "./state.ts";

/** Page-wide shared tier explicitly created for a Chord `Host`. */
export interface LiveHostTier {
	readonly host: Host<Principal>;
	readonly chord: PiChordService;
	readonly atomRegistry: AtomRegistry.AtomRegistry;
	readonly i18n: PiI18nService;
	readonly slots: PiSlotsService;
	readonly debugHub: DebugSinkHub;
	readonly layer: Layer.Layer<HostTierServices>;
	readonly setDebugSinks: (sinks: ReadonlyArray<EffectUiDebugSink>) => void;
	readonly markReload: () => void;
	readonly dispose: () => void;
}

type HostTierLifecycle = "Active" | "Disposed";

export function createHostTier(host: Host<Principal>): LiveHostTier {
	const typedHost = host as unknown as Host<PiRoamPrincipal>;
	const chord = makePiChord(host);
	const atomRegistry = AtomRegistry.make();
	const i18n = createPiI18n(typedHost, atomRegistry);
	const slots = createPiSlots(typedHost, atomRegistry);
	const debugHub = createDebugSinkHub({
		prefix: "igouss.effect-ui",
	});
	const lifecycleRef = makeState<HostTierLifecycle>("Active");

	const layer: Layer.Layer<HostTierServices> = Layer.mergeAll(
		PiHostLayer(typedHost),
		Layer.succeed(PiChord, chord),
		PiI18nLayer(i18n),
		PiSlotsLayer(slots),
		Layer.succeed(AtomRegistry.AtomRegistry, atomRegistry),
	);

	return {
		host,
		chord,
		atomRegistry,
		i18n,
		slots,
		debugHub,
		layer,
		setDebugSinks: (sinks) => {
			if (getState(lifecycleRef) !== "Active") return;
			debugHub.syncSinks(sinks);
		},
		markReload: () => {
			if (getState(lifecycleRef) !== "Active") return;
			Effect.runFork(chord.markReload());
		},
		dispose: () => {
			const shouldDispose = modifyState(lifecycleRef, (state): readonly [boolean, HostTierLifecycle] => [
				state === "Active",
				"Disposed",
			]);
			if (!shouldDispose) return;
			Effect.runFork(chord.drain());
			i18n.dispose();
			slots.dispose();
			debugHub.dispose();
			atomRegistry.dispose();
		},
	};
}

/** Loose structural type for Effect UI components mounted across the registry boundary. */
// biome-ignore lint/suspicious/noExplicitAny: cross-plugin registry boundary accepts any component shape
type AnyMountableEffectComponentFull = Component.Members<any, any, any, any, any, any, any, any>;
// biome-ignore lint/suspicious/noExplicitAny: cross-plugin registry boundary accepts any component shape
type AnyMountableEffectComponentNoError = Component.Members<any, any, any, never, any, any, any, any>;
export type AnyMountableEffectComponent = AnyMountableEffectComponentFull | AnyMountableEffectComponentNoError;

/** Services supplied by the page-wide `LiveHostTier`. */
export type HostTierServices = PiHost | PiChord | PiI18n | PiSlots | AtomRegistry.AtomRegistry;

/** Extra Effect Layer accepted by `mountIsland`, `<EffectIsland />`, and `registerThingPage`. */
// biome-ignore lint/suspicious/noExplicitAny: accepts typed Query/Command layers providing arbitrary services over HostTierServices
export type IslandExtraLayer = Layer.Layer<any, never, HostTierServices>;

/** Options passed by `<EffectIsland />` into `platform.mountIsland`. */
export interface MountIslandOptions {
	readonly tier: LiveHostTier;
	readonly container: HTMLElement;
	readonly component: AnyMountableEffectComponent;
	readonly props: unknown;
	readonly key: string;
	readonly getLinks: () => Links;
	readonly initialRoute?: ViewRoute<unknown> | undefined;
	readonly initialNarrow?: boolean | undefined;
	readonly initialPaneShown?: boolean | undefined;
	readonly onEmit?: ((event: unknown) => void) | undefined;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly fallback?:
		| ((
				failure: AsyncResult.Failure<never, unknown>,
				h: View.Helper<never, Record<string, never>> & View.Tags<Html.Elements, never>,
		  ) => View.Content<never, never>)
		| undefined;
}

/** Imperative handle returned by `mountIsland` to `<EffectIsland />`. */
export interface MountedIslandHandle {
	readonly portals: PortalRegistryService;
	readonly setProps: (nextProps: unknown) => void;
	readonly send: (message: unknown) => void;
	readonly setNarrow: (narrow: boolean) => void;
	readonly setPaneShown: (shown: boolean) => void;
	readonly setRoute: (route: ViewRoute<unknown>) => void;
	readonly dispose: () => void;
}

type IslandHandleState =
	| {
			readonly _tag: "Mounting";
			readonly pendingProps: Option.Option<unknown>;
			readonly pendingMessages: ReadonlyArray<unknown>;
	  }
	| {
			readonly _tag: "Mounted";
			readonly root: Renderer.Root<unknown, unknown, unknown>;
	  }
	| { readonly _tag: "Closed" };

const DEFAULT_NO_ROUTE: ViewRoute<unknown> = {
	value: undefined,
	inner: [],
	go: () => {},
	replace: () => {},
};

function makeDefaultFallback(tier: LiveHostTier) {
	return (
		failure: AsyncResult.Failure<never, unknown>,
		h: View.Helper<never, Record<string, never>> & View.Tags<Html.Elements, never>,
	): View.Content<never, never> => {
		const raw = Cause.squash(failure.cause);
		const details = renderChordError(raw, tier.i18n);
		const heading = tier.i18n.render(messages.message("unexpectedError"));
		return UiPrimitives.UiErrorLine(h, {
			message: heading,
			...(details.trim() !== "" && details !== heading ? { detail: details } : {}),
		});
	};
}

/**
 * Mounts an Effect UI component as an embedded island inside a Pi Roam container
 * sharing `tier.atomRegistry` (so `UiAtom.share` works uniformly across page and
 * island services), with isolated `Scope`, `PortalRegistry`, and full `LiveHostTier` wiring.
 */
export function mountIsland(options: MountIslandOptions): MountedIslandHandle {
	const { tier } = options;
	const portals = createPortalRegistry();
	const viewport = createPiViewport({
		initial: options.initialNarrow,
		registry: tier.atomRegistry,
	});
	const paneVisibility = createPiPaneVisibility(options.initialPaneShown ?? true, tier.atomRegistry);
	const routeService = createPiRoute<unknown>(options.initialRoute ?? DEFAULT_NO_ROUTE, tier.atomRegistry);

	const extraWithTier =
		options.extraLayer !== undefined
			? (options.extraLayer as Layer.Layer<unknown>).pipe(Layer.provide(tier.layer))
			: undefined;

	const baseLayers: Layer.Layer<unknown> = Layer.mergeAll(
		tier.layer,
		StandardQueriesLayer.pipe(Layer.provide(tier.layer)),
		Query.layer({ idleTimeToLive: "30 seconds" }),
		PortalRegistryLayer(portals),
		PiViewportLayer(viewport),
		PiPaneVisibilityLayer(paneVisibility),
		makePiLinksLayer(options.getLinks),
		PiRouteLayer(routeService),
		PiMessageLogLayer(tier.debugHub),
		PiControllablesLayer(tier.debugHub),
		...(extraWithTier !== undefined ? [extraWithTier] : []),
	) as unknown as Layer.Layer<unknown>;

	const scope = Effect.runSync(Scope.make());
	const stateRef = makeState<IslandHandleState>({
		_tag: "Mounting",
		pendingProps: Option.none(),
		pendingMessages: [],
	});

	const fallback = options.fallback ?? makeDefaultFallback(tier);

	const mountProgram = BrowserHost.mountEffect(
		// biome-ignore lint/suspicious/noExplicitAny: cross-plugin registry boundary accepts any component shape
		options.component as unknown as Component.Members<any, any, any, any, unknown, any, any, any>,
		options.props as never,
		options.container,
		{
			head: false,
			key: options.key,
			onEmit: options.onEmit,
			fallback,
		},
	).pipe(
		Effect.provide(baseLayers),
		Effect.tap((mounted) =>
			Effect.sync(() => {
				const root = mounted as unknown as Renderer.Root<unknown, unknown, unknown>;
				const flush = modifyState(
					stateRef,
					(
						state,
					): readonly [
						{
							readonly apply: boolean;
							readonly pendingProps: Option.Option<unknown>;
							readonly pendingMessages: ReadonlyArray<unknown>;
						},
						IslandHandleState,
					] => {
						if (state._tag !== "Mounting") {
							return [{ apply: false, pendingProps: Option.none(), pendingMessages: [] }, state];
						}
						return [
							{
								apply: true,
								pendingProps: state.pendingProps,
								pendingMessages: state.pendingMessages,
							},
							{ _tag: "Mounted", root },
						];
					},
				);
				if (!flush.apply) return;
				if (Option.isSome(flush.pendingProps)) {
					root.setProps(flush.pendingProps.value);
				}
				for (const msg of flush.pendingMessages) {
					root.send(msg);
				}
			}),
		),
	);

	Effect.runFork(
		Effect.provideService(mountProgram as Effect.Effect<unknown, never, Scope.Scope>, Scope.Scope, scope),
	);

	return {
		portals,
		setProps: (nextProps) => {
			const root = modifyState(
				stateRef,
				(state): readonly [Renderer.Root<unknown, unknown, unknown> | undefined, IslandHandleState] => {
					if (state._tag === "Closed") return [undefined, state];
					if (state._tag === "Mounted") return [state.root, state];
					return [undefined, { ...state, pendingProps: Option.some(nextProps) }];
				},
			);
			root?.setProps(nextProps);
		},
		send: (message) => {
			const root = modifyState(
				stateRef,
				(state): readonly [Renderer.Root<unknown, unknown, unknown> | undefined, IslandHandleState] => {
					if (state._tag === "Closed") return [undefined, state];
					if (state._tag === "Mounted") return [state.root, state];
					return [undefined, { ...state, pendingMessages: [...state.pendingMessages, message] }];
				},
			);
			root?.send(message);
		},
		setNarrow: (narrow) => {
			if (getState(stateRef)._tag === "Closed") return;
			viewport.setNarrow(narrow);
		},
		setPaneShown: (shown) => {
			if (getState(stateRef)._tag === "Closed") return;
			paneVisibility.setShown(shown);
		},
		setRoute: (route) => {
			if (getState(stateRef)._tag === "Closed") return;
			routeService.setRoute(route);
		},
		dispose: () => {
			const shouldDispose = modifyState(stateRef, (state): readonly [boolean, IslandHandleState] => [
				state._tag !== "Closed",
				{ _tag: "Closed" },
			]);
			if (!shouldDispose) return;
			portals.clear();
			viewport.dispose();
			paneVisibility.dispose();
			routeService.dispose();
			Effect.runFork(Scope.close(scope, Exit.void));
		},
	};
}

/**
 * Slim v2 runtime API published on the `EffectUiPlatform` Chord Web Registry.
 * Holds ONLY page-wide singletons (`LiveHostTier` lifecycle & `mountIsland`).
 */
export interface EffectUiPlatformApi {
	readonly version: 2;
	readonly createHostTier: typeof createHostTier;
	readonly hostTierFor: (host: Host<Principal>) => LiveHostTier;
	readonly disposeHostTier: (host: Host<Principal>) => void;
	readonly mountIsland: typeof mountIsland;
}

export function createEffectUiPlatform(): EffectUiPlatformApi {
	const hostTiersRef = makeState<ReadonlyMap<object, LiveHostTier>>(new Map());

	return {
		version: 2,
		createHostTier,
		hostTierFor: (host) => {
			const existing = getState(hostTiersRef).get(host);
			if (existing !== undefined) return existing;
			const created = createHostTier(host);
			const winner = modifyState(hostTiersRef, (map): readonly [LiveHostTier, ReadonlyMap<object, LiveHostTier>] => {
				const hit = map.get(host);
				if (hit !== undefined) return [hit, map];
				const next = new Map(map);
				next.set(host, created);
				return [created, next];
			});
			if (winner !== created) {
				created.dispose();
			}
			return winner;
		},
		disposeHostTier: (host) => {
			const removed = modifyState(
				hostTiersRef,
				(map): readonly [LiveHostTier | undefined, ReadonlyMap<object, LiveHostTier>] => {
					const hit = map.get(host);
					if (hit === undefined) return [undefined, map];
					const next = new Map(map);
					next.delete(host);
					return [hit, next];
				},
			);
			if (removed !== undefined) {
				removed.markReload();
				removed.setDebugSinks([]);
				removed.dispose();
			}
		},
		mountIsland,
	};
}

export type { EffectUiDebugSink, DebugSinkHub };
