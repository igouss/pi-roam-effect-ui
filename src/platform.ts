// Slim v2 EffectUi host tier & island mount runtime for `igouss.effect-ui`.
// Owns ONLY the genuinely page-wide singletons:
// - shared `PiChord` reference multiplexer (with 1-wave hydration pins)
// - shared `AtomRegistry`, `PiI18n`, `PiSlots`, and `DebugSinkHub`
// - static Elanor-tokenized `theme.css` (loaded by `plugins/effect-ui/web.ts`)
// - `mountIsland` engine driving dynamic inline React portals
// Zero `Effect`/`Schema`/`Kit` namespace curation bags, zero module globals.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	type Host,
	type ParamsOf,
	type PiRoamPrincipal,
	type Principal,
	reportWarning,
} from "@earendil-works/pi-roam/v1";
import type { ViewRoute } from "@earendil-works/pi-roam/v1/web";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import * as Component from "effect/ui/Component";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import type * as Html from "effect/ui/html/Html";
import * as MessageLog from "effect/ui/MessageLog";
import * as Query from "effect/ui/Query";
import type * as Renderer from "effect/ui/Renderer";
import type * as View from "effect/ui/View";
import { messages } from "../plugins/effect-ui/messages.ts";
import { type HydratedHoldPin, PiChord, PiChordLive, paramsKey } from "./chord.ts";
import { renderChordError } from "./errors.ts";
import { UiPrimitives } from "./kit/primitives.ts";
import type {
	EffectUiPlatformApi,
	HostTierServices,
	IslandHydrationPayload,
	IslandServices,
	LiveHostTier,
	MountedIslandHandle,
	MountIslandOptions,
} from "./platform-types.ts";
import { PortalRegistry, PortalRegistryLive } from "./portal.ts";
import { StandardQueriesLayer } from "./query.ts";
import { ExtraStandardQueriesLayer } from "./query-lists.ts";
import { PiConnection, PiConnectionLive, PiQueryConnectivityLive } from "./services/connection.ts";
import { PiPaneVisibility, PiPaneVisibilityLive, PiViewport, PiViewportLive } from "./services/environment.ts";
import { PiHostLayer } from "./services/host.ts";
import { PiI18n, PiI18nLive } from "./services/i18n.ts";
import { makePiLinksLayer } from "./services/links.ts";
import {
	DebugSinkHub,
	DebugSinkHubLive,
	type DebugSinkHubService,
	type EffectUiDebugSink,
} from "./services/logging.ts";
import { PiRoute, PiRouteLive } from "./services/route.ts";
import { PiSlots, PiSlotsLive } from "./services/slots.ts";
import { PiTheme, PiThemeLive } from "./services/theme.ts";
import { getState, makeState, modifyState } from "./state.ts";

export type {
	AnyMountableEffectComponent,
	ComponentEventsOf,
	ComponentMsgOf,
	ComponentPropsOf,
	EffectComponentAccepting,
	EffectUiPlatformApi,
	HostTierServices,
	IslandExtraLayer,
	IslandHydrationPayload,
	IslandServices,
	LiveHostTier,
	MountedIslandHandle,
	MountIslandOptions,
	StandardQueriesServices,
} from "./platform-types.ts";

type HostTierLifecycle = "Active" | "Disposed";

export function createHostTier(host: Host<Principal>): LiveHostTier {
	const typedHost = host as unknown as Host<PiRoamPrincipal>;
	const tierScope = Effect.runSync(Scope.make());
	const lifecycleRef = makeState<HostTierLifecycle>("Active");

	const isNode = typeof globalThis.process === "object" && typeof globalThis.process?.versions?.node === "string";
	const baseRootLayer = Layer.mergeAll(PiHostLayer(typedHost), AtomRegistry.layer, Reactivity.layer);
	const rootLayer = isNode
		? Layer.merge(baseRootLayer, Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler()))
		: baseRootLayer;
	const queryProblemsLayer = Layer.succeed(Query.Problems, (problem) => {
		reportWarning(`igouss.effect-ui query: ${problem.message}`, BACKGROUND_CONTEXT);
	});
	const platformServicesLayer = Layer.mergeAll(
		PiChordLive(),
		PiI18nLive(),
		PiSlotsLive,
		PiViewportLive(),
		PiConnectionLive(),
		PiThemeLive(),
		DebugSinkHubLive({ prefix: "igouss.effect-ui" }),
	).pipe(Layer.provideMerge(rootLayer));

	const queryCacheLayer = Query.layer({ idleTimeToLive: "30 seconds" }).pipe(
		Layer.provide(Layer.mergeAll(queryProblemsLayer, PiQueryConnectivityLive)),
	);
	const queriesLayer = Layer.mergeAll(queryCacheLayer, StandardQueriesLayer, ExtraStandardQueriesLayer);
	const hostTierGraph: Layer.Layer<HostTierServices> = Layer.provideMerge(queriesLayer, platformServicesLayer);

	const tierContext = Effect.runSync(Layer.buildWithScope(hostTierGraph, tierScope));
	const chord = Context.get(tierContext, PiChord);
	const atomRegistry = Context.get(tierContext, AtomRegistry.AtomRegistry);
	const queryCache = Context.get(tierContext, Query.Cache);
	const i18n = Context.get(tierContext, PiI18n);
	const slots = Context.get(tierContext, PiSlots);
	const viewport = Context.get(tierContext, PiViewport);
	const connection = Context.get(tierContext, PiConnection);
	const theme = Context.get(tierContext, PiTheme);
	const debugHub = Context.get(tierContext, DebugSinkHub);
	const layer: Layer.Layer<HostTierServices> = Layer.succeedContext(tierContext);

	return {
		host,
		chord,
		atomRegistry,
		queryCache,
		i18n,
		slots,
		viewport,
		connection,
		theme,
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
			Effect.runFork(Scope.close(tierScope, Exit.void));
		},
	};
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

const NOOP_CONTROLLABLES: BrowserHost.Controllables = { register: () => () => {} };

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
	if (options.initialNarrow !== undefined) {
		tier.viewport.setNarrow(options.initialNarrow);
	}

	const islandOnlyLayer = Layer.mergeAll(
		PortalRegistryLive,
		PiPaneVisibilityLive(options.initialPaneShown ?? true),
		makePiLinksLayer(options.getLinks),
		PiRouteLive<unknown>(options.initialRoute ?? DEFAULT_NO_ROUTE),
	);
	const islandBaseLayer: Layer.Layer<IslandServices> = Layer.provideMerge(islandOnlyLayer, tier.layer);

	const scope = Effect.runSync(Scope.make());
	const islandContext = Effect.runSync(Layer.buildWithScope(islandBaseLayer, scope));
	const portals = Context.get(islandContext, PortalRegistry);
	const paneVisibility = Context.get(islandContext, PiPaneVisibility);
	const routeService = Context.get(islandContext, PiRoute);

	const stateRef = makeState<IslandHandleState>({
		_tag: "Mounting",
		pendingProps: Option.none(),
		pendingMessages: [],
	});

	type ActivePin = {
		readonly contract: Contract;
		readonly key: string;
		readonly pin: HydratedHoldPin;
	};
	const pinRef = makeState<ActivePin | undefined>(
		options.hydrate !== undefined
			? {
					contract: options.hydrate.contract,
					key: paramsKey(options.hydrate.params),
					pin: tier.chord.pinHydrated(
						options.hydrate.contract,
						options.hydrate.params as ParamsOf<Contract>,
						options.hydrate.held,
					),
				}
			: undefined,
	);

	const setHydration = (next: IslandHydrationPayload | undefined): void => {
		if (getState(stateRef)._tag === "Closed") return;
		const current = getState(pinRef);
		if (next === undefined) {
			if (current !== undefined) {
				modifyState(pinRef, () => [undefined, undefined]);
				current.pin.unpin();
			}
			return;
		}
		const nextKey = paramsKey(next.params);
		if (current !== undefined && current.contract === next.contract && current.key === nextKey) {
			current.pin.update(next.held);
			return;
		}
		const createdPin = tier.chord.pinHydrated(next.contract, next.params as ParamsOf<Contract>, next.held);
		const old = modifyState(pinRef, (prev): readonly [ActivePin | undefined, ActivePin | undefined] => [
			prev,
			{ contract: next.contract, key: nextKey, pin: createdPin },
		]);
		old?.pin.unpin();
	};

	const fallback = options.fallback ?? makeDefaultFallback(tier);

	// Bind the page-wide `Query.Cache` (connected to Pi Roam's `/chord` `PageConnection`,
	// `reportWarning` problems sink, and `Reactivity.Reactivity`) and any caller-supplied
	// `extraLayer` directly onto the root component via `Component.provide(...)` so
	// Effect UI keeps `extraLayer`'s `Scope` (and `Query.Service.toLayer` builds) alive
	// for the island's entire lifetime instead of closing them in a temporary `Effect.scoped`.
	const sharedCacheLayer = Layer.succeed(Query.Cache, Context.get(islandContext, Query.Cache));
	const rootProvidedLayer =
		options.extraLayer !== undefined ? Layer.merge(sharedCacheLayer, options.extraLayer) : sharedCacheLayer;
	const boundComponent = Component.provide(options.component as never, rootProvidedLayer);

	const baseMount = BrowserHost.mountEffect(
		// biome-ignore lint/suspicious/noExplicitAny: cross-plugin registry boundary accepts any component shape
		boundComponent as unknown as Component.Members<any, any, any, any, unknown, any, any, any>,
		options.props as never,
		options.container,
		{
			head: false,
			key: options.key,
			onEmit: options.onEmit,
			fallback,
		},
	);
	const effectiveMountContext =
		options.inspect === false
			? islandContext.pipe(
					Context.add(MessageLog.MessageLog, MessageLog.noop),
					Context.add(BrowserHost.Controllables, NOOP_CONTROLLABLES),
				)
			: islandContext;
	const providedMount = baseMount.pipe(Effect.provide(effectiveMountContext));
	const mountProgram = providedMount.pipe(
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
		setHydration,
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
			tier.viewport.setNarrow(narrow);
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
			const activePin = modifyState(pinRef, (prev): readonly [ActivePin | undefined, ActivePin | undefined] => [
				prev,
				undefined,
			]);
			activePin?.pin.unpin();
			Effect.runFork(Scope.close(scope, Exit.void));
		},
	};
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
		dispose: () => {
			const tiers = modifyState(
				hostTiersRef,
				(map): readonly [ReadonlyArray<LiveHostTier>, ReadonlyMap<object, LiveHostTier>] => [
					[...map.values()],
					new Map(),
				],
			);
			for (const tier of tiers) {
				tier.markReload();
				tier.setDebugSinks([]);
				tier.dispose();
			}
		},
		mountIsland,
	};
}

export type { EffectUiDebugSink, DebugSinkHubService };
