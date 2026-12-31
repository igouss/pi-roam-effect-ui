// v2 thin React host boundary & Chord Web Registry tokens for `igouss.effect-ui`.
// - Direct Effect UI components (no mandatory `defineEffectFeature` closure!)
// - Unified 1-wave hydration (`hydrate` pins `props.held` into `PiChord`)
// - Dynamic inline React portals (`PortalSlotItem` -> `createPortal`)

import type { Host, Principal } from "@earendil-works/pi-roam/v1";
import {
	type Command,
	type CommandResult,
	createPortal,
	useCommand,
	useHost,
	useLinks,
	useRegistry,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import {
	createElement,
	Fragment,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type {
	AnyMountableEffectComponent,
	ComponentEventsOf,
	ComponentMsgOf,
	ComponentPropsOf,
	EffectUiPlatformApi,
	IslandExtraLayer,
	IslandHydrationPayload,
	LiveHostTier,
	MountedIslandHandle,
} from "../../src/platform.ts";
import type { PortalSlotItem } from "../../src/portal.ts";
import type { EffectUiDebugSink } from "../../src/services/logging.ts";
import { effectUiPlugin } from "./plugin.ts";

export type {
	AnyMountableEffectComponent,
	ComponentEventsOf,
	ComponentMsgOf,
	ComponentPropsOf,
	EffectComponentAccepting,
	EffectUiDebugSink,
	EffectUiPlatformApi,
	HostTierServices,
	IslandExtraLayer,
	IslandServices,
	LiveHostTier,
	MountedIslandHandle,
	MountIslandOptions,
	StandardQueriesServices,
} from "../../src/platform.ts";

/** Chord Web Registry serving the singleton `igouss.effect-ui` host tier runtime. */
export const EffectUiPlatform = effectUiPlugin.registry<EffectUiPlatformApi, EffectUiPlatformApi | undefined>(
	"platform",
	{ version: 2 },
);

/**
 * Chord Web Registry extension hook letting optional companion plugins (such as
 * `igouss.effect-ui-devtools`) attach `MessageLog` and `Controllables` sinks.
 */
export const EffectUiDebugSinks = effectUiPlugin.registry<readonly EffectUiDebugSink[], readonly EffectUiDebugSink[]>(
	"debug-sinks",
	{ version: 1 },
);

/** Returns the explicit `LiveHostTier` owned by `platform` for `host`. */
export function acquirePageHostTier(host: Host<Principal>, platform: EffectUiPlatformApi): LiveHostTier {
	return platform.hostTierFor(host);
}

/** Declarative ⌘K command binding that dispatches a typed message into the mounted island. */
export interface EffectIslandCommand<A = unknown, Msg = unknown> {
	readonly command: Command<A>;
	readonly message: Msg | ((args: A) => Msg);
}

/** Mode A -> Mode B hydration payload pinned into `PiChord` for zero duplicate holds. */
export type EffectIslandHydration = IslandHydrationPayload;

/** Props for `<EffectIsland />`. */
export interface EffectIslandProps<Props = Record<string, unknown>, Events = unknown, Msg = unknown> {
	/** Direct Effect UI component (`Html.component(...).make(...)`). */
	readonly component: AnyMountableEffectComponent;
	/** Reactive props forwarded to `root.setProps(nextProps)` without remounting. */
	readonly props: Props;
	/** Optional extra Effect Layer (e.g. `domainThingWeb(MyThing).layer`) provided over `tier.layer`. */
	readonly extraLayer?: IslandExtraLayer | undefined;
	/** Set `false` to exclude this island from `MessageLog` recording and `Controllables` (e.g. DevTools UI). */
	readonly inspect?: boolean | undefined;
	/** Optional Pi Roam `held` snapshot pinned directly into `PiChord` (1-wave, 0 duplicate holds). */
	readonly hydrate?: EffectIslandHydration | undefined;
	/** Optional explicit `LiveHostTier` override (used in headless tests). */
	readonly tier?: LiveHostTier | undefined;
	/** Optional suffix combined with React `useId()` to prevent element ID collisions. */
	readonly islandKey?: string | undefined;
	/** Optional `ViewRoute` forwarded to `PiRoute` without mounting `BrowserRouter`. */
	readonly route?: ViewRoute<unknown> | undefined;
	/** Optional pane visibility boolean (e.g. from `usePaneShown()`). */
	readonly paneShown?: boolean | undefined;
	/** Optional callback invoked when the Effect UI root emits events. */
	readonly onEmit?: ((event: Events) => void) | undefined;
	/** Optional `className` on the mount container element. */
	readonly className?: string | undefined;
	/** Optional `data-*` attributes on the mount container element. */
	readonly containerData?: Readonly<Record<string, string | boolean | undefined>> | undefined;
	/** Optional fallback rendered when `igouss.effect-ui` is disabled or unavailable. */
	readonly unavailableFallback?: ReactNode;
	/** Optional declarative ⌘K commands bound to the mounted island. */
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous command bindings with varying arg schemas
	readonly commands?: ReadonlyArray<EffectIslandCommand<any, Msg>> | undefined;
}

/** Typed `<EffectIsland />` props inferring `props`, `onEmit`, and `commands` directly from `Comp`. */
export interface EffectIslandComponentProps<Comp extends AnyMountableEffectComponent>
	extends EffectIslandProps<ComponentPropsOf<Comp>, ComponentEventsOf<Comp>, ComponentMsgOf<Comp>> {
	readonly component: Comp;
}

const EMPTY_PORTALS: ReadonlyMap<string, PortalSlotItem> = new Map();
const noopSubscribe = () => () => {};
const getEmptyPortals = () => EMPTY_PORTALS;
const NARROW_VIEWPORT_QUERY = "(width < 48rem)";

function subscribeNarrowViewport(changed: () => void): () => void {
	if (typeof globalThis.matchMedia !== "function") return () => {};
	const list = globalThis.matchMedia(NARROW_VIEWPORT_QUERY);
	list.addEventListener("change", changed);
	return () => list.removeEventListener("change", changed);
}

function getNarrowViewport(): boolean {
	if (typeof globalThis.matchMedia !== "function") return false;
	return globalThis.matchMedia(NARROW_VIEWPORT_QUERY).matches;
}

function useSafeNarrowViewport(): boolean {
	return useSyncExternalStore(subscribeNarrowViewport, getNarrowViewport, () => false);
}

function IslandCommandBinder<A, Msg>({
	binding,
	send,
}: {
	readonly binding: EffectIslandCommand<A, Msg>;
	readonly send: (message: unknown) => void;
}) {
	useCommand(binding.command, (args: A): CommandResult => {
		const msg = binding.message;
		send(typeof msg === "function" ? (msg as (a: A) => Msg)(args) : msg);
	});
	return null;
}

/**
 * Thin React 19 host boundary for mounting an Effect UI component as an embedded island.
 * Renders dynamic inline React portals (`Elanor.*`, `PiUi.*`) via `createPortal`
 * preserving all Pi Roam / Elanor / Base UI React contexts.
 */
export function EffectIsland<Comp extends AnyMountableEffectComponent>(
	input: EffectIslandComponentProps<Comp>,
): ReactNode;
export function EffectIsland<Props = Record<string, unknown>, Events = unknown, Msg = unknown>(
	input: EffectIslandProps<Props, Events, Msg>,
): ReactNode;
export function EffectIsland<Props = Record<string, unknown>, Events = unknown, Msg = unknown>(
	input: EffectIslandProps<Props, Events, Msg>,
): ReactNode {
	const platform = useRegistry(EffectUiPlatform);
	const host = useHost();
	const links = useLinks();
	const narrow = useSafeNarrowViewport();
	const reactId = useId();
	const containerRef = useRef<HTMLDivElement | null>(null);
	const handleRef = useRef<MountedIslandHandle | null>(null);
	const mountedSeedRef = useRef<{
		readonly handle: MountedIslandHandle;
		hydrate: EffectIslandHydration | undefined;
		props: Props;
		narrow: boolean;
		paneShown: boolean;
		route: ViewRoute<unknown> | undefined;
	} | null>(null);
	const [activeHandle, setActiveHandle] = useState<MountedIslandHandle | null>(null);

	const latestRef = useRef({
		props: input.props,
		links,
		onEmit: input.onEmit,
		route: input.route,
		narrow,
		paneShown: input.paneShown ?? true,
		extraLayer: input.extraLayer,
		hydrate: input.hydrate,
	});
	latestRef.current = {
		props: input.props,
		links,
		onEmit: input.onEmit,
		route: input.route,
		narrow,
		paneShown: input.paneShown ?? true,
		extraLayer: input.extraLayer,
		hydrate: input.hydrate,
	};

	const mountKey = input.islandKey !== undefined ? `${reactId}:${input.islandKey}` : reactId;
	const explicitTier = input.tier;

	useEffect(() => {
		const container = containerRef.current;
		if (platform === undefined || container === null) return;

		const tier = explicitTier ?? acquirePageHostTier(host as unknown as Host<Principal>, platform);

		// `hydrate` is pinned synchronously inside `mountIsland` before Effect UI forks.
		const initialProps = latestRef.current.props;
		const initialHydrate = latestRef.current.hydrate;
		const initialNarrow = latestRef.current.narrow;
		const initialPaneShown = latestRef.current.paneShown;
		const initialRoute = latestRef.current.route;
		const handle = platform.mountIsland({
			tier,
			container,
			component: input.component,
			props: initialProps,
			key: mountKey,
			getLinks: () => latestRef.current.links,
			hydrate: initialHydrate,
			initialRoute,
			initialNarrow,
			initialPaneShown,
			extraLayer: input.extraLayer,
			inspect: input.inspect,
			onEmit: (event) => {
				latestRef.current.onEmit?.(event as Events);
			},
		});
		handleRef.current = handle;
		mountedSeedRef.current = {
			handle,
			hydrate: initialHydrate,
			props: initialProps,
			narrow: initialNarrow,
			paneShown: initialPaneShown,
			route: initialRoute,
		};
		setActiveHandle(handle);

		return () => {
			handleRef.current = null;
			if (mountedSeedRef.current?.handle === handle) {
				mountedSeedRef.current = null;
			}
			setActiveHandle((current) => (current === handle ? null : current));
			handle.dispose();
		};
	}, [platform, host, explicitTier, mountKey, input.component, input.extraLayer, input.inspect]);

	useEffect(() => {
		const handle = handleRef.current;
		if (handle === null) return;
		const seed = mountedSeedRef.current;
		if (seed?.handle === handle && Object.is(seed.hydrate, input.hydrate)) return;
		if (seed?.handle === handle) seed.hydrate = input.hydrate;
		handle.setHydration(input.hydrate);
	}, [input.hydrate]);

	useEffect(() => {
		const handle = handleRef.current;
		if (handle === null) return;
		const seed = mountedSeedRef.current;
		if (seed?.handle === handle && Object.is(seed.props, input.props)) return;
		if (seed?.handle === handle) seed.props = input.props;
		handle.setProps(input.props);
	}, [input.props]);

	useEffect(() => {
		const handle = handleRef.current;
		if (handle === null) return;
		const seed = mountedSeedRef.current;
		if (seed?.handle === handle && Object.is(seed.narrow, narrow)) return;
		if (seed?.handle === handle) seed.narrow = narrow;
		handle.setNarrow(narrow);
	}, [narrow]);

	useEffect(() => {
		const handle = handleRef.current;
		if (handle === null) return;
		const shown = input.paneShown ?? true;
		const seed = mountedSeedRef.current;
		if (seed?.handle === handle && Object.is(seed.paneShown, shown)) return;
		if (seed?.handle === handle) seed.paneShown = shown;
		handle.setPaneShown(shown);
	}, [input.paneShown]);

	useEffect(() => {
		if (input.route === undefined) return;
		const handle = handleRef.current;
		if (handle === null) return;
		const seed = mountedSeedRef.current;
		if (seed?.handle === handle && Object.is(seed.route, input.route)) return;
		if (seed?.handle === handle) seed.route = input.route;
		handle.setRoute(input.route);
	}, [input.route]);

	const portalMap = useSyncExternalStore(
		activeHandle?.portals.subscribe ?? noopSubscribe,
		activeHandle?.portals.snapshot ?? getEmptyPortals,
		getEmptyPortals,
	);

	if (platform === undefined) {
		return input.unavailableFallback ?? null;
	}

	const portalNodes: Array<ReactNode> = [];
	if (portalMap.size > 0) {
		for (const [id, item] of portalMap) {
			portalNodes.push(createPortal(item.render() as ReactNode, item.node, id));
		}
	}

	const dataAttrs: Record<string, string | undefined> = {};
	if (input.containerData !== undefined) {
		for (const [k, v] of Object.entries(input.containerData)) {
			if (v === undefined || v === false) continue;
			dataAttrs[k.startsWith("data-") ? k : `data-${k}`] = v === true ? "" : v;
		}
	}

	return createElement(
		Fragment,
		null,
		createElement("div", {
			ref: containerRef,
			className: input.className,
			"data-eui-island": "",
			...dataAttrs,
		}),
		portalNodes,
		input.commands?.map((binding) =>
			// biome-ignore lint/suspicious/noExplicitAny: heterogeneous command bindings with varying arg schemas
			createElement(IslandCommandBinder<any, Msg>, {
				key: binding.command.id,
				binding,
				send: (msg) => handleRef.current?.send(msg),
			}),
		),
	);
}
