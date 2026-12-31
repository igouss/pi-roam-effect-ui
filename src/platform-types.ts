// Shared type definitions for the slim v2 EffectUi host tier & island mount runtime.
// Extracted from `src/platform.ts` so both modules stay concise and well below the file-size cap.

import type { Contract, Host, Principal } from "@earendil-works/pi-roam/v1";
import type { Links, ViewRoute } from "@earendil-works/pi-roam/v1/web";
import type * as Context from "effect/Context";
import type * as Layer from "effect/Layer";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type * as Reactivity from "effect/reactivity/Reactivity";
import type * as Component from "effect/ui/Component";
import type * as Html from "effect/ui/html/Html";
import type * as Query from "effect/ui/Query";
import type * as View from "effect/ui/View";
import type { HydratedHoldSource, PiChord, PiChordService } from "./chord.ts";
import type { PortalRegistry, PortalRegistryService } from "./portal.ts";
import type { StandardQueriesLayer } from "./query.ts";
import type { ExtraStandardQueriesLayer } from "./query-lists.ts";
import type { PiConnection, PiConnectionService } from "./services/connection.ts";
import type { PiPaneVisibility, PiViewport, PiViewportService } from "./services/environment.ts";
import type { PiHost } from "./services/host.ts";
import type { PiI18n, PiI18nService } from "./services/i18n.ts";
import type { OpenLink, PiLinks, ReplaceLink } from "./services/links.ts";
import type { DebugSinkHub, DebugSinkHubService, EffectUiDebugSink } from "./services/logging.ts";
import type { GoRoute, PiRoute, ReplaceRoute } from "./services/route.ts";
import type { PiSlots, PiSlotsService, RemovePageSlot, SetPageSlot } from "./services/slots.ts";
import type { PiTheme, PiThemeService, SetThemeMode } from "./services/theme.ts";

/** Page-wide shared tier explicitly created for a Chord `Host`. */
export interface LiveHostTier {
	readonly host: Host<Principal>;
	readonly chord: PiChordService;
	readonly atomRegistry: AtomRegistry.AtomRegistry;
	readonly queryCache: Context.Service.Shape<typeof Query.Cache>;
	readonly i18n: PiI18nService;
	readonly slots: PiSlotsService;
	readonly viewport: PiViewportService;
	readonly connection: PiConnectionService;
	readonly theme: PiThemeService;
	readonly debugHub: DebugSinkHubService;
	readonly layer: Layer.Layer<HostTierServices>;
	readonly setDebugSinks: (sinks: ReadonlyArray<EffectUiDebugSink>) => void;
	readonly markReload: () => void;
	readonly dispose: () => void;
}

/** Loose structural type for Effect UI components mounted across the registry boundary. */
// biome-ignore lint/suspicious/noExplicitAny: cross-plugin registry boundary accepts any component shape
type AnyMountableEffectComponentFull = Component.Members<any, any, any, any, any, any, any, any>;
// biome-ignore lint/suspicious/noExplicitAny: cross-plugin registry boundary accepts any component shape
type AnyMountableEffectComponentNoError = Component.Members<any, any, any, never, any, any, any, any>;
export type AnyMountableEffectComponent = AnyMountableEffectComponentFull | AnyMountableEffectComponentNoError;

export type ComponentPropsOf<C> = C extends { readonly props: { readonly Type: infer P } }
	? P
	: Record<string, unknown>;
export type ComponentEventsOf<C> = C extends { readonly events: { readonly Type: infer E } } ? E : unknown;
export type ComponentMsgOf<C> = C extends { readonly message: { readonly Type: infer M } } ? M : unknown;

/**
 * Compile-time constraint verifying that an Effect UI component accepts
 * `AvailableProps` (contravariant) and emits a subtype of `ExpectedEvents` (covariant).
 */
export interface EffectComponentAccepting<in AvailableProps, out ExpectedEvents = unknown> {
	readonly [Component.TypeId]: unknown;
	readonly definition: { readonly name: string };
	readonly init: (props: AvailableProps) => { readonly events: ReadonlyArray<ExpectedEvents> };
}

/** Standard Pi Roam Query/Command services pre-wired into `LiveHostTier`. */
export type StandardQueriesServices =
	| Layer.Success<typeof StandardQueriesLayer>
	| Layer.Success<typeof ExtraStandardQueriesLayer>;

/** Services supplied by the page-wide `LiveHostTier`. */
export type HostTierServices =
	| PiHost
	| PiChord
	| PiI18n
	| PiSlots
	| SetPageSlot
	| RemovePageSlot
	| PiViewport
	| PiConnection
	| PiTheme
	| SetThemeMode
	| DebugSinkHub
	| AtomRegistry.AtomRegistry
	| Reactivity.Reactivity
	| Query.Cache
	| StandardQueriesServices;

/** Services supplied to every mounted Effect UI island (tier + per-island layer). */
export type IslandServices =
	| HostTierServices
	| PortalRegistry
	| PiPaneVisibility
	| PiLinks
	| OpenLink
	| ReplaceLink
	| PiRoute
	| GoRoute
	| ReplaceRoute;

/** Extra Effect Layer accepted by `mountIsland`, `<EffectIsland />`, and `registerThingPage`. */
// biome-ignore lint/suspicious/noExplicitAny: accepts typed Query/Command layers providing arbitrary services over IslandServices
export type IslandExtraLayer = Layer.Layer<any, never, IslandServices>;

/** Mode A -> Mode B hydration payload accepted by `mountIsland` and `<EffectIsland />`. */
export interface IslandHydrationPayload {
	readonly contract: Contract;
	readonly params: Record<string, unknown>;
	readonly held: HydratedHoldSource;
}

/** Options passed by `<EffectIsland />` into `platform.mountIsland`. */
export interface MountIslandOptions {
	readonly tier: LiveHostTier;
	readonly container: HTMLElement;
	readonly component: AnyMountableEffectComponent;
	readonly props: unknown;
	readonly key: string;
	readonly getLinks: () => Links;
	readonly hydrate?: IslandHydrationPayload | undefined;
	readonly initialRoute?: ViewRoute<unknown> | undefined;
	readonly initialNarrow?: boolean | undefined;
	readonly initialPaneShown?: boolean | undefined;
	readonly onEmit?: ((event: unknown) => void) | undefined;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly inspect?: boolean | undefined;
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
	readonly setHydration: (hydrate: IslandHydrationPayload | undefined) => void;
	readonly send: (message: unknown) => void;
	readonly setNarrow: (narrow: boolean) => void;
	readonly setPaneShown: (shown: boolean) => void;
	readonly setRoute: (route: ViewRoute<unknown>) => void;
	readonly dispose: () => void;
}

/**
 * Slim v2 runtime API published on the `EffectUiPlatform` Chord Web Registry.
 * Holds ONLY page-wide singletons (`LiveHostTier` lifecycle & `mountIsland`).
 */
export interface EffectUiPlatformApi {
	readonly version: 2;
	readonly createHostTier: (host: Host<Principal>) => LiveHostTier;
	readonly hostTierFor: (host: Host<Principal>) => LiveHostTier;
	readonly disposeHostTier: (host: Host<Principal>) => void;
	readonly dispose: () => void;
	readonly mountIsland: (options: MountIslandOptions) => MountedIslandHandle;
}
