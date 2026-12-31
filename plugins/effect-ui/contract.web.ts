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
	// TODO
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
const NARROW_VIEWPORT_QUERY = "(width < 48rem)";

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
	// TODO
}
