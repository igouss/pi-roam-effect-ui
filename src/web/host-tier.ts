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
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import * as Query from "effect/ui/Query";
import * as UiAtom from "effect/ui/UiAtom";
import { DEFAULT_CHORD_TTL, isExpectedTeardownError, PiHost } from "../chord/index.ts";

/** Bundle-local `Atom.Writable` handles for Pi Roam's 3 reactive page signals. */
export interface PiHostAtoms {
	readonly language: Atom.Writable<Language | undefined>;
	readonly theme: Atom.Writable<Theme>;
	readonly connection: Atom.Writable<ConnectionState>;
}

/** Active Pi Roam language (`undefined` until loaded). */
export const PiLanguageAtom: Atom.Writable<Language | undefined> = Atom.make<Language | undefined>(undefined).pipe(
	Atom.keepAlive,
);
export const PiLanguage: UiAtom.Shared<"pi.language", Language | undefined> = UiAtom.share(PiLanguageAtom, {
	name: "pi.language",
});

/** Active Pi Roam theme. */
export const PiThemeAtom: Atom.Writable<Theme> = Atom.make<Theme>(FALLBACK_THEMES.light).pipe(Atom.keepAlive);
export const PiTheme: UiAtom.Shared<"pi.theme", Theme> = UiAtom.share(PiThemeAtom, { name: "pi.theme" });

/** Active Pi Roam server connection state (also drives `Query.Connectivity`). */
export const PiConnectionAtom: Atom.Writable<ConnectionState> = Atom.make<ConnectionState>("connected").pipe(
	Atom.keepAlive,
);
export const PiConnection: UiAtom.Shared<"pi.connection", ConnectionState> = UiAtom.share(PiConnectionAtom, {
	name: "pi.connection",
});

const localPiAtoms: PiHostAtoms = {
	language: PiLanguageAtom,
	theme: PiThemeAtom,
	connection: PiConnectionAtom,
};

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
			const label = entry.component.definition.name || entry.path || "Component";
			reportError(`effect-ui: ${label} (${entry._tag})`, entry.cause, BACKGROUND_CONTEXT);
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
	/** Primary Pi Roam atoms owned by this `HostTier`. */
	readonly atoms: PiHostAtoms;
	/**
	 * Mirrors this tier's live Pi Roam signals into another plugin bundle's local
	 * `PiLanguageAtom`/`PiThemeAtom`/`PiConnectionAtom` inside `atomRegistry`
	 * (no-op within the same bundle; zero `globalThis` state).
	 * Returns an idempotent ref-counted release function that unsubscribes once
	 * the last island from that bundle unmounts.
	 */
	readonly bindBundleAtoms: (target: PiHostAtoms) => () => void;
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
	const atomRegistry = AtomRegistry.make();
	const connectivity = Query.makeSignal(true);
	const debugSlot = createDebugSinkSlot();
	const ac = new AbortController();
	const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
	const stops: Array<{ readonly label: string; readonly stop: () => void }> = [];

	const registerStop = (label: string, stop: () => void) => {
		if (ac.signal.aborted) {
			runSinkSafe(`${label} stop failed`, stop);
			return;
		}
		stops.push({ label, stop });
	};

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
		.then((follower) => registerStop("followActiveLanguage", () => follower.stop()))
		.catch((err) => reportAmbientFailure("followActiveLanguage failed", err));

	// 2. Follow Pi Roam's active theme -> `PiThemeAtom`.
	const prefersDark =
		typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-color-scheme: dark)").matches;
	void followActiveTheme(
		host,
		prefersDark ? "dark" : "light",
		(theme) => {
			if (!ac.signal.aborted) atomRegistry.set(PiThemeAtom, theme);
		},
		ctx,
	)
		.then((follower) => registerStop("followActiveTheme", () => follower.stop()))
		.catch((err) => reportAmbientFailure("followActiveTheme failed", err));

	// 3. Follow Pi Roam's `PageConnection` registry -> `PiConnectionAtom` + `Query.Connectivity`.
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
			registerStop("PageConnection", () => void handle.stop());
			if (ac.signal.aborted) return;
			if (handle.value !== undefined) applyConnection(handle.value);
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

	// 4. Build the shared `Query.Cache` + `Reactivity` once in a `ManagedRuntime`.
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

	const tierRuntime = ManagedRuntime.make(cacheBaseLayer);
	const sharedCtx = Effect.runSync(tierRuntime.contextEffect);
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

	const boundBundleEntries = new Map<
		Atom.Writable<Theme>,
		{ count: number; readonly unsub: () => void }
	>();
	const bindBundleAtoms = (target: PiHostAtoms): (() => void) => {
		if (ac.signal.aborted || target.theme === localPiAtoms.theme) {
			return () => {};
		}
		let entry = boundBundleEntries.get(target.theme);
		if (entry === undefined) {
			atomRegistry.set(target.language, atomRegistry.get(localPiAtoms.language));
			atomRegistry.set(target.theme, atomRegistry.get(localPiAtoms.theme));
			atomRegistry.set(target.connection, atomRegistry.get(localPiAtoms.connection));

			const unsubLang = atomRegistry.subscribe(localPiAtoms.language, (v) => {
				if (!ac.signal.aborted) atomRegistry.set(target.language, v);
			});
			const unsubTheme = atomRegistry.subscribe(localPiAtoms.theme, (v) => {
				if (!ac.signal.aborted) atomRegistry.set(target.theme, v);
			});
			const unsubConn = atomRegistry.subscribe(localPiAtoms.connection, (v) => {
				if (!ac.signal.aborted) atomRegistry.set(target.connection, v);
			});
			entry = {
				count: 0,
				unsub: () => {
					unsubLang();
					unsubTheme();
					unsubConn();
				},
			};
			boundBundleEntries.set(target.theme, entry);
		}
		entry.count += 1;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			const current = boundBundleEntries.get(target.theme);
			if (current === undefined) return;
			current.count -= 1;
			if (current.count <= 0) {
				boundBundleEntries.delete(target.theme);
				runSinkSafe("bundleAtoms stop failed", current.unsub);
			}
		};
	};

	const dispose = async (): Promise<void> => {
		if (ac.signal.aborted) return;
		ac.abort();
		for (const entry of boundBundleEntries.values()) {
			runSinkSafe("bundleAtoms stop failed", entry.unsub);
		}
		boundBundleEntries.clear();
		for (const { label, stop } of stops.splice(0, stops.length)) {
			runSinkSafe(`${label} stop failed`, stop);
		}
		debugSlot.dispose();
		const handles = [...activeFactoryHandles.values()];
		activeFactoryHandles.clear();
		await Promise.all(handles.map(disposeHandleSafe));
		await tierRuntime.dispose().catch((err) => {
			reportError("effect-ui: host tier dispose failed", err, BACKGROUND_CONTEXT);
		});
	};

	return {
		host,
		atomRegistry,
		reactivity,
		queryCache,
		connectivity,
		atoms: localPiAtoms,
		bindBundleAtoms,
		debugSlot,
		layer,
		setDebugSinks: (sinks) => debugSlot.setSinks(sinks),
		setDebugSinkFactories,
		dispose,
	};
}
