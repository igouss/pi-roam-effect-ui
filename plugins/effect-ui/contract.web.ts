// v2 thin React host boundary & Chord Web Registry tokens for `igouss.effect-ui`.
// - Direct Effect UI components (no mandatory `defineEffectFeature` closure!)
// - Unified 1-wave hydration (`hydrate` pins `props.held` into `PiChord`)
// - Dynamic inline React portals (`PortalSlotItem` -> `createPortal`)

import type { Contract, Host, ParamsOf, Principal } from "@earendil-works/pi-roam/v1";
import {
	type Command,
	type CommandResult,
	createPortal,
	useCommand,
	useHost,
	useLinks,
	useNarrowViewport,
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
import type { HydratedHoldPin, HydratedHoldSource } from "../../src/chord.ts";
import type {
	AnyMountableEffectComponent,
	EffectUiPlatformApi,
	IslandExtraLayer,
	LiveHostTier,
	MountedIslandHandle,
} from "../../src/platform.ts";
import type { PortalSlotItem } from "../../src/portal.ts";
import type { EffectUiDebugSink } from "../../src/services/logging.ts";
import { effectUiPlugin } from "./plugin.ts";

export type {
	AnyMountableEffectComponent,
	EffectUiDebugSink,
	EffectUiPlatformApi,
	HostTierServices,
	IslandExtraLayer,
	LiveHostTier,
	MountedIslandHandle,
	MountIslandOptions,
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
export interface EffectIslandHydration {
	readonly contract: Contract;
	readonly params: Record<string, unknown>;
	readonly held: HydratedHoldSource;
}

/** Props for `<EffectIsland />`. */
export interface EffectIslandProps<Props = Record<string, unknown>, Events = unknown, Msg = unknown> {
	/** Direct Effect UI component (`Html.component(...).make(...)`). */
	readonly component: AnyMountableEffectComponent;
	/** Reactive props forwarded to `root.setProps(nextProps)` without remounting. */
	readonly props: Props;
	/** Optional extra Effect Layer (e.g. `domainThingWeb(MyThing).layer`) provided over `tier.layer`. */
	readonly extraLayer?: IslandExtraLayer | undefined;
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
	readonly commands?: ReadonlyArray<EffectIslandCommand<never, Msg>> | undefined;
}

const EMPTY_PORTALS: ReadonlyMap<string, PortalSlotItem> = new Map();
const noopSubscribe = () => () => {};
const getEmptyPortals = () => EMPTY_PORTALS;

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
export function EffectIsland<Props = Record<string, unknown>, Events = unknown, Msg = unknown>(
	input: EffectIslandProps<Props, Events, Msg>,
): ReactNode {
	const platform = useRegistry(EffectUiPlatform);
	const host = useHost();
	const links = useLinks();
	const narrow = useNarrowViewport();
	const reactId = useId();
	const containerRef = useRef<HTMLDivElement | null>(null);
	const handleRef = useRef<MountedIslandHandle | null>(null);
	const hydratePinRef = useRef<HydratedHoldPin | null>(null);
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
	const hydrateContract = input.hydrate?.contract;
	const hydrateParamsKey = input.hydrate !== undefined ? JSON.stringify(input.hydrate.params) : "";

	// Synchronously pin/update `PiChord` hydration before Effect UI mount executes queries.
	useEffect(() => {
		const currentHydrate = latestRef.current.hydrate;
		if (
			platform === undefined ||
			hydrateContract === undefined ||
			hydrateParamsKey === "" ||
			currentHydrate === undefined
		)
			return;
		const tier = explicitTier ?? acquirePageHostTier(host as unknown as Host<Principal>, platform);
		const pin = tier.chord.pinHydrated(
			hydrateContract,
			currentHydrate.params as ParamsOf<Contract>,
			currentHydrate.held,
		);
		hydratePinRef.current = pin;
		return () => {
			if (hydratePinRef.current === pin) {
				hydratePinRef.current = null;
			}
			pin.unpin();
		};
	}, [platform, host, explicitTier, hydrateContract, hydrateParamsKey]);

	useEffect(() => {
		if (input.hydrate !== undefined) {
			hydratePinRef.current?.update(input.hydrate.held);
		}
	}, [input.hydrate]);

	useEffect(() => {
		const container = containerRef.current;
		if (platform === undefined || container === null) return;

		const tier = explicitTier ?? acquirePageHostTier(host as unknown as Host<Principal>, platform);
		// Ensure hydration pin exists BEFORE `mountIsland` starts queries on first render.
		const preHydrate = latestRef.current.hydrate;
		if (preHydrate !== undefined && hydratePinRef.current === null) {
			hydratePinRef.current = tier.chord.pinHydrated(
				preHydrate.contract,
				preHydrate.params as ParamsOf<Contract>,
				preHydrate.held,
			);
		}

		const handle = platform.mountIsland({
			tier,
			container,
			component: input.component,
			props: latestRef.current.props,
			key: mountKey,
			getLinks: () => latestRef.current.links,
			initialRoute: latestRef.current.route,
			initialNarrow: latestRef.current.narrow,
			initialPaneShown: latestRef.current.paneShown,
			extraLayer: latestRef.current.extraLayer,
			onEmit: (event) => {
				latestRef.current.onEmit?.(event as Events);
			},
		});
		handleRef.current = handle;
		setActiveHandle(handle);

		return () => {
			handleRef.current = null;
			setActiveHandle((current) => (current === handle ? null : current));
			handle.dispose();
		};
	}, [platform, host, explicitTier, mountKey, input.component]);

	useEffect(() => {
		handleRef.current?.setProps(input.props);
	}, [input.props]);

	useEffect(() => {
		handleRef.current?.setNarrow(narrow);
	}, [narrow]);

	useEffect(() => {
		handleRef.current?.setPaneShown(input.paneShown ?? true);
	}, [input.paneShown]);

	useEffect(() => {
		if (input.route !== undefined) {
			handleRef.current?.setRoute(input.route);
		}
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
			createElement(IslandCommandBinder<never, Msg>, {
				key: binding.command.id,
				binding,
				send: (msg) => handleRef.current?.send(msg),
			}),
		),
	);
}
