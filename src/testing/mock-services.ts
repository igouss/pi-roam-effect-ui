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

function resolveRegistryAndScope(
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): { readonly registry: AtomRegistry.AtomRegistry; readonly scope: Scope.Scope; readonly dispose: () => void } {
	const ownsScope = providedScope === undefined;
	const scope = providedScope ?? Effect.runSync(Scope.make());
	const ownsRegistry = providedRegistry === undefined;
	const registry = providedRegistry ?? AtomRegistry.make();
	return {
		registry,
		scope,
		dispose: () => {
			if (ownsScope) {
				Effect.runSync(Scope.close(scope as Scope.Closeable, Exit.void));
			}
			if (ownsRegistry) {
				registry.dispose();
			}
		},
	};
}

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
	const open = (target: Target, to?: Destination): void => {
		updateState(recordedRef, (items) => [...items, { kind: "open" as const, target, to }]);
	};
	const replace = (target: Target, to?: Destination): void => {
		updateState(recordedRef, (items) => [...items, { kind: "replace" as const, target, to }]);
	};
	const href = formatHref;
	const service: PiLinksService = {
		href,
		hrefEffect: (target, to) => Effect.sync(() => href(target, to)),
		open,
		replace,
		openEffect: (target, to) => Effect.sync(() => open(target, to)),
		replaceEffect: (target, to) => Effect.sync(() => replace(target, to)),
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
	readonly dispose: () => void;
}

export function makeTestPiRoute<P = unknown>(
	initial: P,
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiRoute<P> {
	const { registry, scope, dispose } = resolveRegistryAndScope(providedRegistry, providedScope);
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

	const service = Effect.runSync(
		makePiRoute<P>(makeViewRoute(initial)).pipe(
			Effect.provideService(AtomRegistry.AtomRegistry, registry),
			Effect.provideService(Scope.Scope, scope),
		),
	);

	return {
		service,
		layer: PiRouteLayer(service as unknown as PiRouteService<unknown>),
		value: () => getState(stateRef).current,
		set: (next) => {
			updateState(stateRef, (state) => ({ ...state, current: next }));
			service.setRoute(makeViewRoute(next));
		},
		history: () => getState(stateRef).history,
		dispose,
	};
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
	const { registry, scope, dispose } = resolveRegistryAndScope(providedRegistry, providedScope);
	const cacheRef = makeState<
		ReadonlyMap<string, { readonly api: PageSlotAtom<SlotValue>; readonly release: () => void }>
	>(new Map());

	const getOrCreate = <T extends SlotValue>(slot: PageSlot<T>, part = ""): PageSlotAtom<T> => {
		const key = `${slot.name}:${part}`;
		const existing = getState(cacheRef).get(key);
		if (existing !== undefined) return existing.api as unknown as PageSlotAtom<T>;

		const descriptor = pageSlotShared(slot, part);
		const { name, valueAtom, readyAtom } = descriptor;
		const unmountValue = registry.mount(valueAtom);
		const unmountReady = registry.mount(readyAtom);
		registry.set(valueAtom, slot.initial);
		registry.set(readyAtom, true);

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

		const shared = UiAtom.share<string, T, T | ((before: T) => T)>(atom, { name });
		const readyShared = descriptor.readyShared;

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

		const api: PageSlotAtom<T> = {
			slot,
			part,
			handle: handle as unknown as PageSlotAtom<T>["handle"],
			atom,
			readyAtom,
			shared,
			readyShared,
			ready: () => true,
			readyEffect: Effect.succeed(true),
			read: () => registry.get(valueAtom),
			readEffect: Effect.sync(() => registry.get(valueAtom)),
			set: applyNext,
			remove: handle.remove,
			setEffect: (next) => Effect.sync(() => applyNext(next)),
			removeEffect: () => Effect.sync(handle.remove),
		};

		const release = () => {
			unmountValue();
			unmountReady();
			setState(listenersRef, new Set());
		};

		updateState(cacheRef, (map) => {
			const next = new Map(map);
			next.set(key, { api: api as unknown as PageSlotAtom<SlotValue>, release });
			return next;
		});
		return api;
	};

	Effect.runSync(
		Scope.addFinalizer(
			scope,
			Effect.sync(() => {
				const entries = [...getState(cacheRef).values()];
				for (const entry of entries) entry.release();
				setState(cacheRef, new Map());
			}),
		),
	);

	const service: PiSlotsService = {
		slot: getOrCreate,
		slotEffect: (slot, part) => Effect.sync(() => getOrCreate(slot, part)),
		ready: (slot, part) => getOrCreate(slot, part).ready(),
		readyEffect: (slot, part) => getOrCreate(slot, part).readyEffect,
		read: (slot, part) => getOrCreate(slot, part).read(),
		readEffect: (slot, part) => getOrCreate(slot, part).readEffect,
		set: (slot, next, part) => getOrCreate(slot, part).set(next),
		remove: (slot, part) => {
			getOrCreate(slot, part).remove();
		},
		setEffect: (slot, next, part) => getOrCreate(slot, part).setEffect(next),
		removeEffect: (slot, part) => getOrCreate(slot, part).removeEffect(),
	};

	return {
		service,
		layer: PiSlotsLayer(service),
		registry,
		dispose,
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
	const { registry, scope, dispose } = resolveRegistryAndScope(options?.registry, options?.scope);
	const translations = options?.translations ?? EMPTY_TRANSLATIONS;
	const reportsRef = makeState<ReadonlyArray<MessagesReport>>([]);
	const onReport = (report: MessagesReport): void => {
		updateState(reportsRef, (items) => [...items, report]);
		options?.report?.(report);
	};

	const toLanguage = (lang: string | Language): Language =>
		typeof lang === "string" ? createLanguage(lang, translations, onReport) : lang;

	const languageAtom = PiLanguageAtom;
	const languageShared = PiLanguageShared;
	const unmount = registry.mount(languageAtom);
	registry.set(languageAtom, toLanguage(initialLang));

	Effect.runSync(Scope.addFinalizer(scope, Effect.sync(unmount)));

	const getLanguage = () => registry.get(languageAtom);
	const render = (data: Parameters<typeof renderMessage>[0]) => {
		const current = registry.get(languageAtom);
		return current !== undefined ? renderMessage(data, current) : data.key;
	};
	const translator: PiI18nService["translator"] = (catalog) => catalog.reading(() => registry.get(languageAtom));

	const service: PiI18nService = {
		languageAtom,
		languageShared,
		language: getLanguage,
		languageEffect: Effect.sync(getLanguage),
		render,
		renderEffect: (data) => Effect.sync(() => render(data)),
		translator,
		translatorEffect: (catalog) => Effect.sync(() => translator(catalog)),
	};

	return {
		service,
		layer: PiI18nLayer(service),
		setLanguage: (next) => {
			registry.set(languageAtom, toLanguage(next));
		},
		reports: () => getState(reportsRef),
		dispose,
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
	readonly dispose: () => void;
}

export function makeTestPiViewport(
	initialNarrow = false,
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiViewport {
	const { registry, scope, dispose } = resolveRegistryAndScope(providedRegistry, providedScope);
	const service = Effect.runSync(
		makePiViewport({ initial: initialNarrow }).pipe(
			Effect.provideService(AtomRegistry.AtomRegistry, registry),
			Effect.provideService(Scope.Scope, scope),
		),
	);
	return {
		service,
		layer: PiViewportLayer(service),
		setNarrow: service.setNarrow,
		isNarrow: service.isNarrow,
		dispose,
	};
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
	const { registry, scope, dispose } = resolveRegistryAndScope(providedRegistry, providedScope);
	const service = Effect.runSync(
		makePiPaneVisibility(initialShown).pipe(
			Effect.provideService(AtomRegistry.AtomRegistry, registry),
			Effect.provideService(Scope.Scope, scope),
		),
	);
	return {
		service,
		layer: PiPaneVisibilityLayer(service),
		setShown: service.setShown,
		isShown: service.isShown,
		dispose,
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
	const ownsScope = options?.scope === undefined;
	const scope = options?.scope ?? Effect.runSync(Scope.make());
	const reportedRef = makeState<ReadonlyArray<RecordedReportedError>>([]);
	const hub = Effect.runSync(
		makeDebugSinkHub({
			memory: { size: options?.size ?? 1_000 },
			prefix: options?.prefix,
			reportError: (what, error) => {
				updateState(reportedRef, (items) => [...items, { what, error }]);
			},
		}).pipe(Effect.provideService(Scope.Scope, scope)),
	);
	const memory = hub.memory!;

	return {
		hub,
		memory,
		entries: () => memory.entries(),
		reportedErrors: () => getState(reportedRef),
		clearErrors: () => {
			setState(reportedRef, []);
		},
		layer: DebugSinkHubLayer(hub),
		dispose: () => {
			if (ownsScope) {
				Effect.runSync(Scope.close(scope as Scope.Closeable, Exit.void));
			}
		},
	};
}
