// In-memory test doubles for Pi Roam platform services (`PiLinks`, `PiRoute`,
// `PiSlots`, `PiI18n`, `PiViewport`, `PiPaneVisibility`, `PortalRegistry`, `DebugSinkHub`).
// Lifecycle is owned strictly by Effect `Scope` (never `.dispose()` on `.service`).

import {
	createLanguage,
	type Language,
	type MessagesReport,
	renderMessage,
	type TranslationIndex,
} from "@earendil-works/pi-roam/v1";
import type { Destination, PageSlot, SlotValue, Target, ViewRoute } from "@earendil-works/pi-roam/v1/web";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Scope from "effect/Scope";
import type * as MessageLog from "effect/ui/MessageLog";
import * as UiAtom from "effect/ui/UiAtom";
import {
	createPortalRegistry,
	type PortalRegistry,
	PortalRegistryLayer,
	type PortalRegistryService,
} from "../portal.ts";
import {
	makePiPaneVisibility,
	makePiViewport,
	type PiPaneVisibility,
	PiPaneVisibilityLayer,
	type PiPaneVisibilityService,
	type PiViewport,
	PiViewportLayer,
	type PiViewportService,
} from "../services/environment.ts";
import { type PiI18n, PiI18nLayer, type PiI18nService, PiLanguageAtom, PiLanguageShared } from "../services/i18n.ts";
import { type OpenLink, type PiLinks, PiLinksLayer, type PiLinksService, type ReplaceLink } from "../services/links.ts";
import {
	type DebugSinkHub,
	DebugSinkHubLayer,
	type DebugSinkHubService,
	makeDebugSinkHub,
} from "../services/logging.ts";
import {
	type GoRoute,
	makePiRoute,
	type PiRoute,
	PiRouteLayer,
	type PiRouteService,
	type ReplaceRoute,
} from "../services/route.ts";
import {
	type PageSlotAtom,
	type PiSlots,
	PiSlotsLayer,
	type PiSlotsService,
	pageSlotShared,
	type RemovePageSlot,
	type SetPageSlot,
} from "../services/slots.ts";
import { getState, makeState, setState, updateState } from "../state.ts";

// ---------------------------------------------------------------------------
// PiLinks test double
// ---------------------------------------------------------------------------

export interface RecordedLinkNav {
	readonly kind: "open" | "replace";
	readonly target: Target;
	readonly to?: Destination | undefined;
}

export interface TestPiLinks {
	readonly service: PiLinksService;
	readonly layer: Layer.Layer<PiLinks | OpenLink | ReplaceLink>;
	readonly calls: () => ReadonlyArray<RecordedLinkNav>;
	readonly clear: () => void;
}

export function makeTestPiLinks(
	formatHref: (target: Target, to?: Destination) => string = (target, to) =>
		`#/${target.kind}/${target.workspace}${to !== undefined ? `/${to.kind}` : ""}`,
): TestPiLinks {
	// TODO
}

// ---------------------------------------------------------------------------
// PiRoute test double
// ---------------------------------------------------------------------------

export interface TestPiRoute<P = unknown> {
	readonly service: PiRouteService<P>;
	readonly layer: Layer.Layer<PiRoute | GoRoute | ReplaceRoute>;
	readonly value: () => P;
	readonly set: (next: P) => void;
	readonly history: () => ReadonlyArray<{ readonly kind: "go" | "replace"; readonly value: P }>;
	readonly dispose: () => void;
}

export function makeTestPiRoute<P = unknown>(
	initial: P,
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiRoute<P> {
	// TODO
}

// ---------------------------------------------------------------------------
// PiSlots test double
// ---------------------------------------------------------------------------

export interface TestPiSlots {
	readonly service: PiSlotsService;
	readonly layer: Layer.Layer<PiSlots | SetPageSlot | RemovePageSlot>;
	readonly registry: AtomRegistry.AtomRegistry;
	readonly dispose: () => void;
}

export function makeTestPiSlots(
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiSlots {
	// TODO
}

// ---------------------------------------------------------------------------
// PiI18n test double
// ---------------------------------------------------------------------------

const EMPTY_TRANSLATIONS: TranslationIndex = {
	catalogs: new Map(),
	own: new Map(),
	locales: [],
};

export interface TestPiI18nOptions {
	readonly translations?: TranslationIndex | undefined;
	readonly report?: ((report: MessagesReport) => void) | undefined;
	readonly registry?: AtomRegistry.AtomRegistry | undefined;
	readonly scope?: Scope.Scope | undefined;
}

export interface TestPiI18n {
	readonly service: PiI18nService;
	readonly layer: Layer.Layer<PiI18n>;
	readonly setLanguage: (next: string | Language) => void;
	readonly reports: () => ReadonlyArray<MessagesReport>;
	readonly dispose: () => void;
}

export function makeTestPiI18n(initialLang: string | Language = "en", options?: TestPiI18nOptions): TestPiI18n {
	// TODO
}

// ---------------------------------------------------------------------------
// PiViewport & PiPaneVisibility test doubles
// ---------------------------------------------------------------------------

export interface TestPiViewport {
	readonly service: PiViewportService;
	readonly layer: Layer.Layer<PiViewport>;
	readonly setNarrow: (value: boolean) => void;
	readonly isNarrow: () => boolean;
	readonly dispose: () => void;
}

export function makeTestPiViewport(
	initialNarrow = false,
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiViewport {
	// TODO
}

export interface TestPiPaneVisibility {
	readonly service: PiPaneVisibilityService;
	readonly layer: Layer.Layer<PiPaneVisibility>;
	readonly setShown: (value: boolean) => void;
	readonly isShown: () => boolean;
	readonly dispose: () => void;
}

export function makeTestPiPaneVisibility(
	initialShown = true,
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiPaneVisibility {
	// TODO
}

// ---------------------------------------------------------------------------
// PortalRegistry test double
// ---------------------------------------------------------------------------

export interface TestPortalRegistry {
	readonly service: PortalRegistryService;
	readonly layer: Layer.Layer<PortalRegistry>;
	readonly mount: PortalRegistryService["mount"];
	readonly snapshot: PortalRegistryService["snapshot"];
}

export function makeTestPortalRegistry(): TestPortalRegistry {
	// TODO
}

// ---------------------------------------------------------------------------
// Logging / DebugSinkHub test double
// ---------------------------------------------------------------------------

export interface RecordedReportedError {
	readonly what: string;
	readonly error: unknown;
}

export interface TestLoggingOptions {
	readonly size?: number | undefined;
	readonly prefix?: string | undefined;
	readonly scope?: Scope.Scope | undefined;
}

export interface TestLogging {
	readonly hub: DebugSinkHubService;
	readonly memory: MessageLog.Memory;
	readonly entries: () => ReadonlyArray<MessageLog.Entry>;
	readonly reportedErrors: () => ReadonlyArray<RecordedReportedError>;
	readonly clearErrors: () => void;
	readonly layer: Layer.Layer<DebugSinkHub>;
	readonly dispose: () => void;
}

export function makeTestLogging(options?: TestLoggingOptions): TestLogging {
	// TODO
}
