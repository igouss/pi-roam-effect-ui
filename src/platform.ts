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
	// TODO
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

/**
 * Mounts an Effect UI component as an embedded island inside a Pi Roam container
 * sharing `tier.atomRegistry` (so `UiAtom.share` works uniformly across page and
 * island services), with isolated `Scope`, `PortalRegistry`, and full `LiveHostTier` wiring.
 */
export function mountIsland(options: MountIslandOptions): MountedIslandHandle {
	// TODO
}

export function createEffectUiPlatform(): EffectUiPlatformApi {
	// TODO
}

export type { EffectUiDebugSink, DebugSinkHubService };
