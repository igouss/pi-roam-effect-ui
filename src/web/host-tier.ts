// Page-wide shared Effect UI host tier (`igouss.effect-ui`).
// Owns ONLY the genuinely page-wide singletons:
//   - `PiHost` (Chord page host)
//   - `AtomRegistry` + 3 reactive Pi Roam atoms (`PiLanguage`, `PiTheme`, `PiConnection`)
//   - `Query.Cache` (30s `idleTimeToLive`, `Reactivity`, `Query.Connectivity` wired to `PageConnection`)
//   - Pluggable `EffectUiDebugSink` slot (`MessageLog` + `BrowserHost.Controllables`)

import {
	BACKGROUND_CONTEXT,
	type ConnectionState,
	FALLBACK_THEMES,
	followActiveLanguage,
	followActiveTheme,
	type Host,
	isChordError,
	type Language,
	type MessageData,
	type PiRoamPrincipal,
	renderMessage,
	reportError,
	reportWarning,
	type Theme,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { PageConnection } from "@earendil-works/pi-roam/v1/web";
import * as ContextTag from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import * as Query from "effect/ui/Query";
import * as UiAtom from "effect/ui/UiAtom";
import { DEFAULT_CHORD_TTL, isExpectedTeardownError, PiHost } from "../chord/index.ts";

const GLOBAL_ATOMS_KEY = Symbol.for("igouss.effect-ui/atoms/v1");

/**
 * Creates or retrieves a cross-bundle singleton `Atom.Writable` + `UiAtom.Shared` pair.
 * Because Chord bundles each plugin's `web.ts` separately, module-level `Atom.make`
 * would diverge across plugins; routing all shared Pi atoms through this helper
 * makes cross-bundle atom divergence unrepresentable.
 */
function defineGlobalPiAtom<const Name extends string, T>(
	slot: string,
	name: Name,
	initial: T,
): {
	readonly atom: Atom.Writable<T>;
	readonly shared: UiAtom.Shared<Name, T>;
} {
	const g = globalThis as Record<PropertyKey, unknown>;
	let store = g[GLOBAL_ATOMS_KEY] as Record<string, { readonly atom: Atom.Writable<any>; readonly shared: UiAtom.Shared<any, any> }> | undefined;
	if (store === undefined) {
		store = Object.create(null) as Record<string, { readonly atom: Atom.Writable<any>; readonly shared: UiAtom.Shared<any, any> }>;
		g[GLOBAL_ATOMS_KEY] = store;
	}
	const existing = store[slot];
	if (existing !== undefined) return existing;
	const atom = Atom.make<T>(initial).pipe(Atom.keepAlive);
	const shared = UiAtom.share(atom, { name });
	const pair = { atom, shared };
	store[slot] = pair;
	return pair;
}

const piLanguagePair = defineGlobalPiAtom<"pi.language", Language | undefined>("language", "pi.language", undefined);
const piThemePair = defineGlobalPiAtom<"pi.theme", Theme>("theme", "pi.theme", FALLBACK_THEMES.light);
const piConnectionPair = defineGlobalPiAtom<"pi.connection", ConnectionState>("connection", "pi.connection", "connected");

/** Active Pi Roam language (`undefined` until loaded). Singleton across Chord web bundles. */
export const PiLanguageAtom: Atom.Writable<Language | undefined> = piLanguagePair.atom;
export const PiLanguage: UiAtom.Shared<"pi.language", Language | undefined> = piLanguagePair.shared;

/** Active Pi Roam theme. Singleton across Chord web bundles. */
export const PiThemeAtom: Atom.Writable<Theme> = piThemePair.atom;
export const PiTheme: UiAtom.Shared<"pi.theme", Theme> = piThemePair.shared;

/** Active Pi Roam server connection state (also drives `Query.Connectivity`). Singleton across Chord web bundles. */
export const PiConnectionAtom: Atom.Writable<ConnectionState> = piConnectionPair.atom;
export const PiConnection: UiAtom.Shared<"pi.connection", ConnectionState> = piConnectionPair.shared;

/** Formats a Chord `MessageData` in `language`, falling back to its key. */
export function formatMessage(message: MessageData, language: Language | undefined): string {
	return language !== undefined ? renderMessage(message, language) : message.key;
}

/** Per-island debug channel returned by `EffectUiDebugSink.attachIsland`. */
export interface IslandDebugChannel {
	readonly messageLog?: MessageLog.MessageLog | undefined;
	readonly controllables?: BrowserHost.Controllables | undefined;
	readonly dispose: () => void;
}

/** Optional debug sink contributed by companion plugins (e.g., `igouss.effect-ui-devtools`). */
export interface EffectUiDebugSink {
	readonly messageLog?: MessageLog.MessageLog | undefined;
	readonly controllables?: BrowserHost.Controllables | undefined;
	/** Optional per-island channel factory isolating `seq`/`instance` counters across sibling islands. */
	readonly attachIsland?: ((islandId: string, componentName: string) => IslandDebugChannel) | undefined;
}

/** Handle returned by a host-scoped debug sink factory. */
export interface EffectUiDebugSinkHandle {
	readonly sink: EffectUiDebugSink;
	readonly dispose: () => Promise<void>;
}

/** Factory contributed via `EffectUiDebugSinks`; invoked once per live page `Host`. */
export type EffectUiDebugSinkFactory = (host: Host<PiRoamPrincipal>) => EffectUiDebugSinkHandle;

/** Host-tier provider served via `EffectUiHost` registry (`igouss.effect-ui`). */
export interface HostTierProvider {
	readonly tierFor: (host: Host<PiRoamPrincipal>) => HostTier;
}

/** No-op `Controllables` used to isolate `inspect: false` islands (e.g., DevTools UI). */
export const NOOP_CONTROLLABLES: BrowserHost.Controllables = {
	register: () => () => {},
};

/**
 * Dynamic fanout slot for `EffectUiDebugSink`s so `igouss.effect-ui-devtools`
 * can attach and detach live without restarting already-mounted islands, while
 * giving each mounted island its own isolated session channel (`attachIsland`).
 */
export interface DebugSinkSlot {
	readonly messageLog: MessageLog.MessageLog;
	readonly controllables: BrowserHost.Controllables;
	readonly attachIsland: (
		islandId: string,
		componentName: string,
	) => {
		readonly messageLog: MessageLog.MessageLog;
		readonly controllables: BrowserHost.Controllables;
		readonly dispose: () => void;
	};
	readonly setSinks: (sinks: readonly EffectUiDebugSink[]) => void;
	readonly dispose: () => void;
}

interface ActiveIsland {
	readonly id: string;
	readonly componentName: string;
	readonly roots: Set<BrowserHost.Controllable>;
	readonly channels: Map<EffectUiDebugSink, IslandDebugChannel>;
	readonly rootRegs: Map<EffectUiDebugSink, Map<BrowserHost.Controllable, () => void>>;
}

function runSinkSafe<T>(what: string, fn: () => T): T | undefined {
	try {
		return fn();
	} catch (err) {
		reportError(`effect-ui: ${what}`, err, BACKGROUND_CONTEXT);
		return undefined;
	}
}

function createDebugSinkSlot(): DebugSinkSlot {
	let sinks: readonly EffectUiDebugSink[] = [];
	const mountedRoots = new Set<BrowserHost.Controllable>();
	const sinkRegistrations = new Map<EffectUiDebugSink, Map<BrowserHost.Controllable, () => void>>();
	const islands = new Map<string, ActiveIsland>();

	const detachSinkGlobal = (sink: EffectUiDebugSink) => {
		const regs = sinkRegistrations.get(sink);
		if (regs !== undefined) {
			sinkRegistrations.delete(sink);
			for (const unreg of regs.values()) runSinkSafe("debug sink unregister failed", unreg);
		}
		for (const island of islands.values()) {
			const iRegs = island.rootRegs.get(sink);
			if (iRegs !== undefined) {
				island.rootRegs.delete(sink);
				for (const unreg of iRegs.values()) runSinkSafe("debug sink island unregister failed", unreg);
			}
			const ch = island.channels.get(sink);
			if (ch !== undefined) {
				island.channels.delete(sink);
				runSinkSafe("debug sink island dispose failed", () => ch.dispose());
			}
		}
	};

	const attachRootToGlobalSink = (sink: EffectUiDebugSink, root: BrowserHost.Controllable) => {
		if (sink.controllables === undefined) return;
		let regs = sinkRegistrations.get(sink);
		if (regs === undefined) {
			regs = new Map();
			sinkRegistrations.set(sink, regs);
		}
		if (!regs.has(root)) {
			const unreg = runSinkSafe("debug sink controllables.register failed", () =>
				sink.controllables!.register(root),
			);
			if (unreg !== undefined) regs.set(root, unreg);
		}
	};

	const attachIslandToSink = (island: ActiveIsland, sink: EffectUiDebugSink) => {
		if (sink.attachIsland !== undefined && !island.channels.has(sink)) {
			const ch = runSinkSafe(`debug sink attachIsland("${island.componentName}") failed`, () =>
				sink.attachIsland!(island.id, island.componentName),
			);
			if (ch !== undefined) island.channels.set(sink, ch);
		}
		const targetCtrl = island.channels.get(sink)?.controllables ?? sink.controllables;
		if (targetCtrl === undefined) return;
		let regs = island.rootRegs.get(sink);
		if (regs === undefined) {
			regs = new Map();
			island.rootRegs.set(sink, regs);
		}
		for (const root of island.roots) {
			if (!regs.has(root)) {
				const unreg = runSinkSafe("debug sink island controllables.register failed", () =>
					targetCtrl.register(root),
				);
				if (unreg !== undefined) regs.set(root, unreg);
			}
		}
	};

	const logFailure = (entry: MessageLog.Entry) => {
		if (entry._tag === "Failed" || entry._tag === "LayerFailed") {
			const rawComp = (entry as { readonly component?: unknown }).component;
			const label =
				typeof rawComp === "string" && rawComp.length > 0
					? rawComp
					: rawComp !== null && (typeof rawComp === "object" || typeof rawComp === "function")
						? ((rawComp as { readonly definition?: { readonly name?: string } }).definition?.name ??
							entry.path ??
							"Component")
						: (entry.path ?? "Component");
			reportError(
				`effect-ui: ${label} (${entry._tag})`,
				(entry as { readonly cause?: unknown }).cause ?? entry,
				BACKGROUND_CONTEXT,
			);
		}
	};

	const messageLog: MessageLog.MessageLog = {
		get enabled() {
			return true;
		},
		record: (entry) => {
			logFailure(entry);
			for (const sink of sinks) {
				if (sink.messageLog !== undefined) {
					runSinkSafe("debug sink messageLog.record failed", () => sink.messageLog!.record(entry));
				}
			}
		},
	};

	const controllables: BrowserHost.Controllables = {
		register: (root) => {
			mountedRoots.add(root);
			for (const sink of sinks) attachRootToGlobalSink(sink, root);
			return () => {
				mountedRoots.delete(root);
				for (const regs of sinkRegistrations.values()) {
					const unreg = regs.get(root);
					if (unreg !== undefined) {
						regs.delete(root);
						runSinkSafe("debug sink unregister failed", unreg);
					}
				}
			};
		},
	};

	const attachIsland = (islandId: string, componentName: string) => {
		let islandDisposed = false;
		const island: ActiveIsland = {
			id: islandId,
			componentName,
			roots: new Set(),
			channels: new Map(),
			rootRegs: new Map(),
		};
		islands.set(islandId, island);
		for (const sink of sinks) attachIslandToSink(island, sink);

		const islandMessageLog: MessageLog.MessageLog = {
			get enabled() {
				return !islandDisposed;
			},
			record: (entry) => {
				if (islandDisposed) return;
				logFailure(entry);
				for (const sink of sinks) {
					const ch = island.channels.get(sink);
					if (ch !== undefined) {
						if (ch.messageLog !== undefined) {
							runSinkSafe("debug sink island messageLog.record failed", () => ch.messageLog!.record(entry));
						}
					} else if (sink.attachIsland === undefined && sink.messageLog !== undefined) {
						runSinkSafe("debug sink messageLog.record failed", () => sink.messageLog!.record(entry));
					}
				}
			},
		};

		const islandControllables: BrowserHost.Controllables = {
			register: (root) => {
				if (islandDisposed) return () => {};
				island.roots.add(root);
				for (const sink of sinks) attachIslandToSink(island, sink);
				return () => {
					island.roots.delete(root);
					for (const regs of island.rootRegs.values()) {
						const unreg = regs.get(root);
						if (unreg !== undefined) {
							regs.delete(root);
							runSinkSafe("debug sink island unregister failed", unreg);
						}
					}
				};
			},
		};

		return {
			messageLog: islandMessageLog,
			controllables: islandControllables,
			dispose: () => {
				if (islandDisposed) return;
				islandDisposed = true;
				islands.delete(islandId);
				for (const regs of island.rootRegs.values()) {
					for (const unreg of regs.values()) runSinkSafe("debug sink island unregister failed", unreg);
				}
				island.rootRegs.clear();
				for (const ch of island.channels.values()) {
					runSinkSafe("debug sink island dispose failed", () => ch.dispose());
				}
				island.channels.clear();
				island.roots.clear();
			},
		};
	};

	return {
		messageLog,
		controllables,
		attachIsland,
		setSinks: (next) => {
			const nextSet = new Set(next);
			for (const prev of sinks) {
				if (!nextSet.has(prev)) detachSinkGlobal(prev);
			}
			sinks = next;
			for (const sink of next) {
				for (const root of mountedRoots) attachRootToGlobalSink(sink, root);
				for (const island of islands.values()) attachIslandToSink(island, sink);
			}
		},
		dispose: () => {
			for (const sink of [...sinks]) detachSinkGlobal(sink);
			mountedRoots.clear();
			islands.clear();
			sinks = [];
		},
	};
}

/** Services provided by the shared page-wide `HostTier`. */
export type HostTierServices = PiHost | AtomRegistry.AtomRegistry | Query.Cache | Reactivity.Reactivity;

/** Page-wide shared Effect UI runtime for one Pi Roam `Host`. */
export interface HostTier {
	readonly host: Host<PiRoamPrincipal>;
	readonly atomRegistry: AtomRegistry.AtomRegistry;
	/** Raw shared `Reactivity` instance (lets consumer bundles construct local `Layer.succeed` with zero cross-bundle Layer AST coupling). */
	readonly reactivity: ContextTag.Service.Shape<typeof Reactivity.Reactivity>;
	/** Raw shared `Query.Cache` instance (shared across sibling islands and consumer bundles). */
	readonly queryCache: ContextTag.Service.Shape<typeof Query.Cache>;
	/** Raw shared `Query.Connectivity` signal wired to Pi Roam's `PageConnection`. */
	readonly connectivity: Query.Signal;
	readonly debugSlot: DebugSinkSlot;
	readonly layer: Layer.Layer<HostTierServices>;
	readonly setDebugSinks: (sinks: readonly EffectUiDebugSink[]) => void;
	readonly setDebugSinkFactories: (factories: readonly EffectUiDebugSinkFactory[]) => void;
	readonly dispose: () => Promise<void>;
}

const isNodeEnvironment = (): boolean =>
	typeof globalThis.process !== "undefined" && typeof globalThis.process.versions?.node === "string";

/**
 * Creates a page-wide `HostTier` for `host`.
 * Zero parked `Effect.never` fibers: all followers attach clean stop finalizers
 * directly to the tier's `Scope`.
 */
export function createHostTier(host: Host<PiRoamPrincipal>): HostTier {
	const tierScope = Scope.makeUnsafe();
	const atomRegistry = AtomRegistry.make();
	const connectivity = Query.makeSignal(true);
	const debugSlot = createDebugSinkSlot();
	const ac = new AbortController();
	const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);

	const reportAmbientFailure = (what: string, err: unknown) => {
		if (isExpectedTeardownError(err, ac.signal)) return;
		// Minimal test hosts may omit optional chrome facets (`unavailable` / `not_ready` / `forbidden`).
		if (
			isChordError(err, "unavailable") ||
			isChordError(err, "not_ready") ||
			isChordError(err, "forbidden")
		) {
			return;
		}
		reportError(`effect-ui: ${what}`, err, BACKGROUND_CONTEXT);
	};

	// 1. Follow Pi Roam's active language -> `PiLanguageAtom`.
	const preferred =
		typeof globalThis.navigator !== "undefined" && Array.isArray(globalThis.navigator.languages)
			? globalThis.navigator.languages
			: ["en"];
	let langStop: (() => void) | undefined;
	void followActiveLanguage(
		host,
		preferred,
		(lang) => {
			if (!ac.signal.aborted) atomRegistry.set(PiLanguageAtom, lang);
		},
		(issue) => {
			if (!ac.signal.aborted) {
				reportWarning(`effect-ui: language issue (${String(issue)})`, BACKGROUND_CONTEXT);
			}
		},
		ctx,
	)
		.then((follower) => {
			if (ac.signal.aborted) {
				follower.stop();
				return;
			}
			langStop = () => follower.stop();
		})
		.catch((err) => reportAmbientFailure("followActiveLanguage failed", err));

	// 2. Follow Pi Roam's active theme -> `PiThemeAtom`.
	const prefersDark =
		typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-color-scheme: dark)").matches;
	let themeStop: (() => void) | undefined;
	void followActiveTheme(
		host,
		prefersDark ? "dark" : "light",
		(theme) => {
			if (!ac.signal.aborted) atomRegistry.set(PiThemeAtom, theme);
		},
		ctx,
	)
		.then((follower) => {
			if (ac.signal.aborted) {
				follower.stop();
				return;
			}
			themeStop = () => follower.stop();
		})
		.catch((err) => reportAmbientFailure("followActiveTheme failed", err));

	// 3. Follow Pi Roam's `PageConnection` registry -> `PiConnectionAtom` + `Query.Connectivity`.
	let connStop: (() => void) | undefined;
	const applyConnection = (state: ConnectionState) => {
		atomRegistry.set(PiConnectionAtom, state);
		connectivity.set(state === "connected");
	};
	void host
		.registry(PageConnection, ctx)
		.then(async (rv) => {
			if (ac.signal.aborted) return;
			if (rv.value !== undefined) applyConnection(rv.value);
			const handle = await rv.watch(ctx);
			if (ac.signal.aborted) {
				void handle.stop();
				return;
			}
			if (handle.value !== undefined) applyConnection(handle.value);
			connStop = () => void handle.stop();
			handle.start(async (call) => {
				if (ac.signal.aborted) return;
				if (call.kind === "value" && call.value !== undefined) {
					applyConnection(call.value);
				} else if (call.kind === "failed") {
					reportAmbientFailure("PageConnection watch failed", call.error);
				}
			});
		})
		.catch((err) => reportAmbientFailure("PageConnection registry failed", err));

	// 4. Build the shared `Query.Cache` + `Reactivity` once in `tierScope`.
	const cacheBaseLayer = Query.layer({ idleTimeToLive: DEFAULT_CHORD_TTL }).pipe(
		Layer.provideMerge(Reactivity.layer),
		Layer.provide(Layer.succeed(Query.Connectivity, connectivity)),
		Layer.provide(
			Layer.succeed(Query.Problems, (problem) => {
				reportWarning(
					`effect-ui query problem (${problem._tag}): ${problem.message}`,
					BACKGROUND_CONTEXT,
				);
			}),
		),
		Layer.provide(
			isNodeEnvironment() ? Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler()) : Layer.empty,
		),
	);

	const sharedCtx = Effect.runSync(Layer.buildWithScope(cacheBaseLayer, tierScope));
	const queryCache = ContextTag.get(sharedCtx, Query.Cache);
	const reactivity = ContextTag.get(sharedCtx, Reactivity.Reactivity);

	const layer: Layer.Layer<HostTierServices> = Layer.mergeAll(
		Layer.succeed(PiHost, host),
		Layer.succeed(AtomRegistry.AtomRegistry, atomRegistry),
		Layer.succeedContext(sharedCtx),
	);

	const activeFactoryHandles = new Map<EffectUiDebugSinkFactory, EffectUiDebugSinkHandle>();

	const disposeHandleSafe = (handle: EffectUiDebugSinkHandle): Promise<void> =>
		Promise.resolve()
			.then(() => handle.dispose())
			.catch((err) => {
				reportError("effect-ui: debug sink dispose failed", err, BACKGROUND_CONTEXT);
			});

	const setDebugSinkFactories = (factories: readonly EffectUiDebugSinkFactory[]) => {
		const nextSet = new Set(factories);
		for (const [factory, handle] of [...activeFactoryHandles.entries()]) {
			if (!nextSet.has(factory)) {
				activeFactoryHandles.delete(factory);
				void disposeHandleSafe(handle);
			}
		}
		const liveSinks: EffectUiDebugSink[] = [];
		for (const factory of factories) {
			let handle = activeFactoryHandles.get(factory);
			if (handle === undefined) {
				handle = runSinkSafe("debug sink factory failed", () => factory(host));
				if (handle === undefined) continue;
				activeFactoryHandles.set(factory, handle);
			}
			liveSinks.push(handle.sink);
		}
		debugSlot.setSinks(liveSinks);
	};

	let disposed = false;
	const dispose = async (): Promise<void> => {
		if (disposed) return;
		disposed = true;
		ac.abort();
		runSinkSafe("followActiveLanguage stop failed", () => langStop?.());
		runSinkSafe("followActiveTheme stop failed", () => themeStop?.());
		runSinkSafe("PageConnection stop failed", () => connStop?.());
		debugSlot.dispose();
		const handles = [...activeFactoryHandles.values()];
		activeFactoryHandles.clear();
		await Promise.all(handles.map(disposeHandleSafe));
		await Effect.runPromise(Scope.close(tierScope, Exit.void)).catch((err) => {
			reportError("effect-ui: host tier Scope.close failed", err, BACKGROUND_CONTEXT);
		});
	};

	return {
		host,
		atomRegistry,
		reactivity,
		queryCache,
		connectivity,
		debugSlot,
		layer,
		setDebugSinks: (sinks) => debugSlot.setSinks(sinks),
		setDebugSinkFactories,
		dispose,
	};
}
