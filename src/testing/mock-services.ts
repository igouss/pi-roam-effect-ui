// In-memory test doubles for Pi Roam platform services (`PiLinks`, `PiRoute`,
// `PiSlots`, `PiI18n`, `PiViewport`, `PiPaneVisibility`, `PortalRegistry`, logging).
// Zero implicit state: reactive values live directly in `AtomRegistry` / `Ref`.

import {
	createLanguage,
	type Language,
	type MessagesReport,
	renderMessage,
	type TranslationIndex,
} from "@earendil-works/pi-roam/v1";
import type { Destination, PageSlot, SlotValue, Target, ViewRoute } from "@earendil-works/pi-roam/v1/web";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type * as MessageLog from "effect/ui/MessageLog";
import * as UiAtom from "effect/ui/UiAtom";
import {
	createPortalRegistry,
	type PortalRegistry,
	PortalRegistryLayer,
	type PortalRegistryService,
} from "../portal.ts";
import {
	createPiPaneVisibility,
	createPiViewport,
	type PiPaneVisibility,
	PiPaneVisibilityLayer,
	type PiPaneVisibilityService,
	type PiViewport,
	PiViewportLayer,
	type PiViewportService,
} from "../services/environment.ts";
import { type PiI18n, PiI18nLayer, type PiI18nService } from "../services/i18n.ts";
import { type OpenLink, type PiLinks, PiLinksLayer, type PiLinksService, type ReplaceLink } from "../services/links.ts";
import { createDebugSinkHub, type DebugSinkHub, PiControllablesLayer, PiMessageLogLayer } from "../services/logging.ts";
import {
	createPiRoute,
	type GoRoute,
	type PiRoute,
	PiRouteLayer,
	type PiRouteService,
	type ReplaceRoute,
} from "../services/route.ts";
import { type PageSlotAtom, type PiSlots, PiSlotsLayer, type PiSlotsService } from "../services/slots.ts";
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
	const recordedRef = makeState<ReadonlyArray<RecordedLinkNav>>([]);
	const service: PiLinksService = {
		href: formatHref,
		open: (target, to) => {
			updateState(recordedRef, (items) => [...items, { kind: "open" as const, target, to }]);
		},
		replace: (target, to) => {
			updateState(recordedRef, (items) => [...items, { kind: "replace" as const, target, to }]);
		},
	};
	return {
		service,
		layer: PiLinksLayer(service),
		calls: () => getState(recordedRef),
		clear: () => {
			setState(recordedRef, []);
		},
	};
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
}

export function makeTestPiRoute<P = unknown>(initial: P): TestPiRoute<P> {
	const stateRef = makeState<{
		readonly current: P;
		readonly history: ReadonlyArray<{ readonly kind: "go" | "replace"; readonly value: P }>;
	}>({ current: initial, history: [] });

	const makeViewRoute = (value: P): ViewRoute<P> => ({
		value,
		inner: [],
		go: (next) => {
			updateState(stateRef, (state) => ({
				current: next,
				history: [...state.history, { kind: "go" as const, value: next }],
			}));
			service.setRoute(makeViewRoute(next));
		},
		replace: (next) => {
			updateState(stateRef, (state) => ({
				current: next,
				history: [...state.history, { kind: "replace" as const, value: next }],
			}));
			service.setRoute(makeViewRoute(next));
		},
	});

	const service = createPiRoute<P>(makeViewRoute(initial));

	return {
		service,
		layer: PiRouteLayer(service as unknown as PiRouteService<unknown>),
		value: () => getState(stateRef).current,
		set: (next) => {
			updateState(stateRef, (state) => ({ ...state, current: next }));
			service.setRoute(makeViewRoute(next));
		},
		history: () => getState(stateRef).history,
	};
}

// ---------------------------------------------------------------------------
// PiSlots test double
// ---------------------------------------------------------------------------

export interface TestPiSlots {
	readonly service: PiSlotsService;
	readonly layer: Layer.Layer<PiSlots>;
	readonly registry: AtomRegistry.AtomRegistry;
}

export function makeTestPiSlots(): TestPiSlots {
	const registry = AtomRegistry.make();
	const cacheRef = makeState<ReadonlyMap<string, PageSlotAtom<SlotValue>>>(new Map());

	const getOrCreate = <T extends SlotValue>(slot: PageSlot<T>, part = ""): PageSlotAtom<T> => {
		const key = `${slot.name}:${part}`;
		const existing = getState(cacheRef).get(key);
		if (existing !== undefined) return existing as unknown as PageSlotAtom<T>;

		const valueAtom = Atom.make<T>(slot.initial).pipe(Atom.keepAlive);
		const readyAtom = Atom.make<boolean>(true).pipe(Atom.keepAlive);
		const unmountValue = registry.mount(valueAtom);
		const unmountReady = registry.mount(readyAtom);

		const listenersRef = makeState<ReadonlySet<() => void>>(new Set());
		const notify = () => {
			for (const listener of [...getState(listenersRef)]) listener();
		};

		const applyNext = (next: T | ((before: T) => T)): boolean => {
			const before = registry.get(valueAtom);
			const computed = typeof next === "function" ? (next as (prev: T) => T)(before) : next;
			const changed = !Object.is(before, computed);
			registry.set(valueAtom, computed);
			notify();
			return changed;
		};

		const atom = Atom.writable<T, T | ((before: T) => T)>(
			(get) => get(valueAtom),
			(_ctx, next) => {
				applyNext(next);
			},
		).pipe(Atom.keepAlive);

		const shared = UiAtom.share<string, T, T | ((before: T) => T)>(atom, { name: key });
		const readyName: string = `${key}:ready`;
		const readyShared = UiAtom.share(readyAtom, { name: readyName });

		const handle = {
			read: () => registry.get(valueAtom),
			set: applyNext,
			remove: () => {
				registry.set(valueAtom, slot.initial);
				notify();
			},
			ready: () => true,
			subscribe: (listener: () => void) => {
				updateState(listenersRef, (set) => {
					const next = new Set(set);
					next.add(listener);
					return next;
				});
				return () => {
					updateState(listenersRef, (set) => {
						if (!set.has(listener)) return set;
						const next = new Set(set);
						next.delete(listener);
						return next;
					});
				};
			},
		};

		const entry: PageSlotAtom<T> = {
			slot,
			part,
			handle: handle as unknown as PageSlotAtom<T>["handle"],
			atom,
			readyAtom,
			shared,
			readyShared,
			ready: () => true,
			read: () => registry.get(valueAtom),
			set: applyNext,
			remove: handle.remove,
			dispose: () => {
				unmountValue();
				unmountReady();
				setState(listenersRef, new Set());
				updateState(cacheRef, (map) => {
					const next = new Map(map);
					next.delete(key);
					return next;
				});
			},
		};

		updateState(cacheRef, (map) => {
			const next = new Map(map);
			next.set(key, entry as unknown as PageSlotAtom<SlotValue>);
			return next;
		});
		return entry;
	};

	const service: PiSlotsService = {
		slot: getOrCreate,
		ready: (slot, part) => getOrCreate(slot, part).ready(),
		read: (slot, part) => getOrCreate(slot, part).read(),
		set: (slot, next, part) => getOrCreate(slot, part).set(next),
		remove: (slot, part) => {
			getOrCreate(slot, part).remove();
		},
		dispose: () => {
			const entries = [...getState(cacheRef).values()];
			for (const entry of entries) entry.dispose();
			setState(cacheRef, new Map());
			registry.dispose();
		},
	};

	return {
		service,
		layer: PiSlotsLayer(service),
		registry,
	};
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
}

export interface TestPiI18n {
	readonly service: PiI18nService;
	readonly layer: Layer.Layer<PiI18n>;
	readonly setLanguage: (next: string | Language) => void;
	readonly reports: () => ReadonlyArray<MessagesReport>;
}

export function makeTestPiI18n(initialLang: string | Language = "en", options?: TestPiI18nOptions): TestPiI18n {
	const translations = options?.translations ?? EMPTY_TRANSLATIONS;
	const reportsRef = makeState<ReadonlyArray<MessagesReport>>([]);
	const onReport = (report: MessagesReport): void => {
		updateState(reportsRef, (items) => [...items, report]);
		options?.report?.(report);
	};

	const toLanguage = (lang: string | Language): Language =>
		typeof lang === "string" ? createLanguage(lang, translations, onReport) : lang;

	const registry = AtomRegistry.make();
	const languageAtom = Atom.make<Language | undefined>(toLanguage(initialLang)).pipe(Atom.keepAlive);
	const languageShared = UiAtom.share(languageAtom, { name: "pi.i18n/language" });
	const unmount = registry.mount(languageAtom);

	const service: PiI18nService = {
		languageAtom,
		languageShared,
		language: () => registry.get(languageAtom),
		render: (data) => {
			const current = registry.get(languageAtom);
			return current !== undefined ? renderMessage(data, current) : data.key;
		},
		translator: (catalog) => catalog.reading(() => registry.get(languageAtom)),
		dispose: () => {
			unmount();
			registry.dispose();
		},
	};

	return {
		service,
		layer: PiI18nLayer(service),
		setLanguage: (next) => {
			registry.set(languageAtom, toLanguage(next));
		},
		reports: () => getState(reportsRef),
	};
}

// ---------------------------------------------------------------------------
// PiViewport & PiPaneVisibility test doubles
// ---------------------------------------------------------------------------

export interface TestPiViewport {
	readonly service: PiViewportService;
	readonly layer: Layer.Layer<PiViewport>;
	readonly setNarrow: (value: boolean) => void;
	readonly isNarrow: () => boolean;
}

export function makeTestPiViewport(initialNarrow = false): TestPiViewport {
	const service = createPiViewport({ initial: initialNarrow });
	return {
		service,
		layer: PiViewportLayer(service),
		setNarrow: service.setNarrow,
		isNarrow: service.isNarrow,
	};
}

export interface TestPiPaneVisibility {
	readonly service: PiPaneVisibilityService;
	readonly layer: Layer.Layer<PiPaneVisibility>;
	readonly setShown: (value: boolean) => void;
	readonly isShown: () => boolean;
}

export function makeTestPiPaneVisibility(initialShown = true): TestPiPaneVisibility {
	const service = createPiPaneVisibility(initialShown);
	return {
		service,
		layer: PiPaneVisibilityLayer(service),
		setShown: service.setShown,
		isShown: service.isShown,
	};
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
	const service = createPortalRegistry();
	return {
		service,
		layer: PortalRegistryLayer(service),
		mount: service.mount,
		snapshot: service.snapshot,
	};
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
}

export interface TestLogging {
	readonly hub: DebugSinkHub;
	readonly memory: MessageLog.Memory;
	readonly entries: () => ReadonlyArray<MessageLog.Entry>;
	readonly reportedErrors: () => ReadonlyArray<RecordedReportedError>;
	readonly clearErrors: () => void;
	readonly messageLogLayer: Layer.Layer<never>;
	readonly controllablesLayer: Layer.Layer<never>;
	readonly layer: Layer.Layer<never>;
}

export function makeTestLogging(options?: TestLoggingOptions): TestLogging {
	const reportedRef = makeState<ReadonlyArray<RecordedReportedError>>([]);
	const hub = createDebugSinkHub({
		memory: { size: options?.size ?? 1_000 },
		prefix: options?.prefix,
		reportError: (what, error) => {
			updateState(reportedRef, (items) => [...items, { what, error }]);
		},
	});
	const memory = hub.memory!;
	const messageLogLayer = PiMessageLogLayer(hub);
	const controllablesLayer = PiControllablesLayer(hub);

	return {
		hub,
		memory,
		entries: () => memory.entries(),
		reportedErrors: () => getState(reportedRef),
		clearErrors: () => {
			setState(reportedRef, []);
		},
		messageLogLayer,
		controllablesLayer,
		layer: Layer.mergeAll(messageLogLayer, controllablesLayer),
	};
}
