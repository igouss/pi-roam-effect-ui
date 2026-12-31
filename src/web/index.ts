// Primary v2 web authoring entrypoint (`igouss-effect-ui/web`).
// Pure `.ts`, zero mandatory `defineEffectFeature` closure, zero React imports
// required in consumer plugins.

export {
	acquirePageHostTier,
	EffectIsland,
	type EffectIslandCommand,
	type EffectIslandHydration,
	type EffectIslandProps,
	EffectUiDebugSinks,
	EffectUiPlatform,
} from "../../plugins/effect-ui/contract.web.ts";
export {
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type HydratedHoldPin,
	type HydratedHoldSource,
	makePiChord,
	PiChord,
	PiChordLayer,
	type PiChordService,
	paramsKey,
} from "../chord.ts";
export { defineChordCommand } from "../command.ts";
export {
	ChordCommandErrorSchema,
	ChordFailedError,
	ChordInvalidParamsError,
	ChordQueryErrorSchema,
	ChordRefusedError,
	ChordUnavailableError,
	classifyChordError,
	formatChordErrorMessage,
	isChordFailedError,
	isChordInvalidParamsError,
	isChordRefusedError,
	isChordUnavailableError,
	renderChordError,
} from "../errors.ts";
export { UiPrimitives, UiPrimitives as Ui } from "../kit/primitives.ts";
export {
	type AnyMountableEffectComponent,
	createEffectUiPlatform,
	createHostTier,
	type EffectUiDebugSink,
	type EffectUiPlatformApi,
	type LiveHostTier,
	type MountedIslandHandle,
	type MountIslandOptions,
	mountIsland,
} from "../platform.ts";
export {
	createPortalRegistry,
	defineReactPortal,
	defineReactStreamPortal,
	mountReactComponent,
	type PortalMountHandle,
	PortalRegistry,
	PortalRegistryLayer,
	type PortalRegistryService,
	type PortalSlotItem,
} from "../portal.ts";
export {
	defineChordHoldQuery,
	defineThingQuery,
	LocateQuery,
	ManagedThingsListQuery,
	MeQuery,
	matchQueryResult,
	PublicBaseQuery,
	SelectionListQuery,
	StandardQueriesLayer,
	TargetNamesQuery,
	ThingsListQuery,
	WorkspaceQuery,
} from "../query.ts";
export { contractReadSnapshotSchema, fromPiSchema, piSchemaStruct, toPiSchema } from "../schema.ts";
export {
	createPiPaneVisibility,
	createPiViewport,
	PiPaneVisibility,
	PiPaneVisibilityLayer,
	PiViewport,
	PiViewportLayer,
} from "../services/environment.ts";
export { PiHost, PiHostLayer } from "../services/host.ts";
export { createPiI18n, PiI18n, PiI18nLayer, type PiI18nService } from "../services/i18n.ts";
export { makePiLinksLayer, OpenLink, PiLinks, ReplaceLink } from "../services/links.ts";
export {
	createDebugSinkHub,
	type DebugSinkHub,
	PiControllablesLayer,
	PiMessageLogLayer,
} from "../services/logging.ts";
export { createPiRoute, GoRoute, PiRoute, PiRouteLayer, ReplaceRoute } from "../services/route.ts";
export { createPiSlots, PiSlots, PiSlotsLayer, type PiSlotsService, pageSlotAtom } from "../services/slots.ts";
export { type DefineChordSubscriptionOptions, defineChordSubscription } from "../subscription.ts";
export {
	type DomainCommandFailure,
	type DomainCommandRejected,
	type DomainCommandSuccess,
	type DomainThingWebClient,
	type DomainViewSnapshot,
	domainThingWeb,
	isDomainCommandRejected,
} from "./domain-client.ts";
export { Elanor } from "./elanor.ts";
export { PI_ICONS, type PiIconName, resolvePiIcon } from "./icons.ts";
export { PiUi } from "./pi-ui.ts";
export {
	effectComponentView,
	type RegisterThingPageConfig,
	type RegisterThingViewSpec,
	registerAppView,
	registerThingPage,
	registerWorkspaceView,
} from "./register.ts";
