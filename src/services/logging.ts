// MessageLog error reporting to Pi Roam's `reportError` and dynamic
// `DebugSinkHub` fanout for `igouss.effect-ui-devtools` (FR-9, domain/devtools-session.ts).
// Zero implicit state: hub lifecycle is an explicit `Active | Disposed` tagged union in `Ref`.

import { reportError as defaultReportError } from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import { getState, makeState, modifyState } from "../state.ts";

export interface EffectUiDebugSink {
	readonly id: string;
	readonly messageLog?: MessageLog.MessageLog | undefined;
	readonly controllables?: BrowserHost.Controllables | undefined;
}

export interface PiReportMessageLogOptions {
	readonly reportError?: ((what: string, error: unknown) => void) | undefined;
	readonly prefix?: string | undefined;
}

const safePrettyCause = (cause: Cause.Cause<unknown>): string => {
	try {
		return Cause.pretty(cause);
	} catch {
		return String(cause);
	}
};

/**
 * Intercepts `Failed` and `LayerFailed` MessageLog entries and forwards them
 * to Pi Roam's `reportError`.
 */
export const makePiReportMessageLog = (options?: PiReportMessageLogOptions): MessageLog.MessageLog => {
	const report = options?.reportError ?? defaultReportError;
	const prefix = options?.prefix ?? "igouss.effect-ui";

	return {
		enabled: true,
		record: (entry) => {
			if (entry._tag === "Failed") {
				const suffix = entry.name !== undefined ? ` [${entry.name}]` : "";
				const what = `${prefix}: ${entry.path} (${entry.component.definition.name}) failed in ${entry.in}${suffix}`;
				report(what, safePrettyCause(entry.cause));
			} else if (entry._tag === "LayerFailed") {
				const what = `${prefix}: ${entry.path} (${entry.component.definition.name}) layer failed`;
				report(what, safePrettyCause(entry.cause));
			}
		},
	};
};

export interface DebugSinkHubOptions {
	readonly baseLog?: MessageLog.MessageLog | undefined;
	readonly reportError?: ((what: string, error: unknown) => void) | undefined;
	readonly prefix?: string | undefined;
	readonly memory?: boolean | { readonly size?: number | undefined } | undefined;
}

export interface DebugSinkHub {
	readonly messageLog: MessageLog.MessageLog;
	readonly controllables: BrowserHost.Controllables;
	readonly memory: MessageLog.Memory | undefined;
	/**
	 * Attaches a debug sink and retroactively registers all currently mounted
	 * `Controllable` roots. Returns a token-guarded detach function.
	 */
	readonly attach: (sink: EffectUiDebugSink) => () => void;
	readonly detach: (id: string) => void;
	/**
	 * Reconciles attached sinks to match `sinks` (detaching removed ids and
	 * attaching added or replaced sinks).
	 */
	readonly syncSinks: (sinks: ReadonlyArray<EffectUiDebugSink>) => void;
	readonly attachedSinkIds: () => ReadonlyArray<string>;
	readonly mountedRootCount: () => number;
	readonly dispose: () => void;
}

type BindingMap = ReadonlyMap<BrowserHost.Controllable, () => void>;

type DebugSinkHubState =
	| {
			readonly _tag: "Active";
			readonly sinks: ReadonlyMap<string, EffectUiDebugSink>;
			readonly mountedRoots: ReadonlySet<BrowserHost.Controllable>;
			readonly bindings: ReadonlyMap<string, BindingMap>;
	  }
	| { readonly _tag: "Disposed" };

const safeRecord = (log: MessageLog.MessageLog, entry: MessageLog.Entry): void => {
	if (!log.enabled) return;
	try {
		log.record(entry);
	} catch {
		// Isolate sink failures so one faulty sink never breaks the UI runtime.
	}
};

const safeUnregister = (unregister: () => void): void => {
	try {
		unregister();
	} catch {
		// Isolate sink teardown errors.
	}
};

const safeRegister = (sink: EffectUiDebugSink, root: BrowserHost.Controllable): (() => void) | undefined => {
	if (sink.controllables === undefined) return undefined;
	try {
		return sink.controllables.register(root);
	} catch {
		return undefined;
	}
};

/**
 * Coordinates dynamic `MessageLog` and `BrowserHost.Controllables` fanout for
 * a page's shared Effect UI runtime tier (preserving `DevToolsSession`
 * invariants: bound roots are always a subset of mounted roots, detaching a
 * sink cleanly unregisters all roots it was bound to).
 */
export const createDebugSinkHub = (options?: DebugSinkHubOptions): DebugSinkHub => {
	const baseLog = options?.baseLog;
	const reportLog = makePiReportMessageLog({
		reportError: options?.reportError,
		prefix: options?.prefix,
	});
	const memory =
		options?.memory !== undefined && options.memory !== false
			? MessageLog.makeMemory(typeof options.memory === "object" ? options.memory : undefined)
			: undefined;

	const stateRef = makeState<DebugSinkHubState>({
		_tag: "Active",
		sinks: new Map(),
		mountedRoots: new Set(),
		bindings: new Map(),
	});

	const detachById = (id: string): void => {
		const unregisters = modifyState(stateRef, (state): readonly [readonly (() => void)[], DebugSinkHubState] => {
			if (state._tag !== "Active") return [[], state];
			const sinks = new Map(state.sinks);
			const bindings = new Map(state.bindings);
			sinks.delete(id);
			const existing = bindings.get(id);
			bindings.delete(id);
			const toRun = existing !== undefined ? [...existing.values()] : [];
			return [toRun, { ...state, sinks, bindings }];
		});
		for (const unregister of unregisters) {
			safeUnregister(unregister);
		}
	};

	const bindRootsForSink = (
		sink: EffectUiDebugSink,
		roots: ReadonlyArray<BrowserHost.Controllable>,
	): ReadonlyArray<readonly [BrowserHost.Controllable, () => void]> => {
		if (sink.controllables === undefined || roots.length === 0) return [];
		const added: Array<readonly [BrowserHost.Controllable, () => void]> = [];
		for (const root of roots) {
			const unregister = safeRegister(sink, root);
			if (unregister !== undefined) {
				added.push([root, unregister]);
			}
		}
		return added;
	};

	const attach = (sink: EffectUiDebugSink): (() => void) => {
		const plan = modifyState(
			stateRef,
			(
				state,
			): readonly [
				{
					readonly status: "skip" | "same" | "attach";
					readonly staleUnregisters: readonly (() => void)[];
					readonly rootsToBind: readonly BrowserHost.Controllable[];
				},
				DebugSinkHubState,
			] => {
				if (state._tag !== "Active") {
					return [{ status: "skip", staleUnregisters: [], rootsToBind: [] }, state];
				}
				const previous = state.sinks.get(sink.id);
				if (previous === sink) {
					return [{ status: "same", staleUnregisters: [], rootsToBind: [] }, state];
				}
				const sinks = new Map(state.sinks);
				const bindings = new Map(state.bindings);
				const stale = bindings.get(sink.id);
				bindings.delete(sink.id);
				sinks.set(sink.id, sink);
				return [
					{
						status: "attach",
						staleUnregisters: stale !== undefined ? [...stale.values()] : [],
						rootsToBind: sink.controllables !== undefined ? [...state.mountedRoots] : [],
					},
					{ ...state, sinks, bindings },
				];
			},
		);

		if (plan.status === "skip") return () => {};

		if (plan.status === "attach") {
			for (const unregister of plan.staleUnregisters) {
				safeUnregister(unregister);
			}
			const createdBindings = bindRootsForSink(sink, plan.rootsToBind);
			if (createdBindings.length > 0) {
				const orphans = modifyState(stateRef, (state): readonly [readonly (() => void)[], DebugSinkHubState] => {
					if (state._tag !== "Active" || state.sinks.get(sink.id) !== sink) {
						return [createdBindings.map(([, unregister]) => unregister), state];
					}
					const bindings = new Map(state.bindings);
					const sinkMap = new Map(bindings.get(sink.id) ?? []);
					const rejected: Array<() => void> = [];
					for (const [root, unregister] of createdBindings) {
						if (!state.mountedRoots.has(root) || sinkMap.has(root)) {
							rejected.push(unregister);
						} else {
							sinkMap.set(root, unregister);
						}
					}
					if (sinkMap.size > 0) {
						bindings.set(sink.id, sinkMap);
					}
					return [rejected, { ...state, bindings }];
				});
				for (const unregister of orphans) {
					safeUnregister(unregister);
				}
			}
		}

		return () => {
			const unregisters = modifyState(stateRef, (state): readonly [readonly (() => void)[], DebugSinkHubState] => {
				if (state._tag !== "Active" || state.sinks.get(sink.id) !== sink) {
					return [[], state];
				}
				const sinks = new Map(state.sinks);
				const bindings = new Map(state.bindings);
				sinks.delete(sink.id);
				const stale = bindings.get(sink.id);
				bindings.delete(sink.id);
				return [stale !== undefined ? [...stale.values()] : [], { ...state, sinks, bindings }];
			});
			for (const unregister of unregisters) {
				safeUnregister(unregister);
			}
		};
	};

	const messageLog: MessageLog.MessageLog = {
		get enabled() {
			if (reportLog.enabled) return true;
			if (baseLog?.enabled) return true;
			if (memory?.enabled) return true;
			const state = getState(stateRef);
			if (state._tag !== "Active") return false;
			for (const sink of state.sinks.values()) {
				if (sink.messageLog?.enabled) return true;
			}
			return false;
		},
		record: (entry) => {
			if (baseLog !== undefined) {
				safeRecord(baseLog, entry);
			}
			safeRecord(reportLog, entry);
			if (memory !== undefined) {
				safeRecord(memory, entry);
			}
			const state = getState(stateRef);
			if (state._tag !== "Active") return;
			for (const sink of [...state.sinks.values()]) {
				if (sink.messageLog !== undefined) {
					safeRecord(sink.messageLog, entry);
				}
			}
		},
	};

	const controllables: BrowserHost.Controllables = {
		register: (root) => {
			const sinksToBind = modifyState(
				stateRef,
				(state): readonly [readonly EffectUiDebugSink[], DebugSinkHubState] => {
					if (state._tag !== "Active") return [[], state];
					const mountedRoots = new Set(state.mountedRoots);
					mountedRoots.add(root);
					return [[...state.sinks.values()], { ...state, mountedRoots }];
				},
			);

			const currentState = getState(stateRef);
			if (currentState._tag !== "Active") return () => {};

			const newBindings: Array<readonly [EffectUiDebugSink, () => void]> = [];
			for (const sink of sinksToBind) {
				const unregister = safeRegister(sink, root);
				if (unregister !== undefined) {
					newBindings.push([sink, unregister]);
				}
			}

			if (newBindings.length > 0) {
				const orphans = modifyState(stateRef, (state): readonly [readonly (() => void)[], DebugSinkHubState] => {
					if (state._tag !== "Active" || !state.mountedRoots.has(root)) {
						return [newBindings.map(([, unregister]) => unregister), state];
					}
					const bindings = new Map(state.bindings);
					const rejected: Array<() => void> = [];
					for (const [sink, unregister] of newBindings) {
						if (state.sinks.get(sink.id) !== sink) {
							rejected.push(unregister);
							continue;
						}
						const sinkMap = new Map(bindings.get(sink.id) ?? []);
						if (sinkMap.has(root)) {
							rejected.push(unregister);
						} else {
							sinkMap.set(root, unregister);
							bindings.set(sink.id, sinkMap);
						}
					}
					return [rejected, { ...state, bindings }];
				});
				for (const unregister of orphans) {
					safeUnregister(unregister);
				}
			}

			const unregisteredRef = makeState(false);
			return () => {
				const shouldUnregister = modifyState(unregisteredRef, (done) => (done ? [false, true] : [true, true]));
				if (!shouldUnregister) return;
				const toRun = modifyState(stateRef, (state): readonly [readonly (() => void)[], DebugSinkHubState] => {
					if (state._tag !== "Active") return [[], state];
					const mountedRoots = new Set(state.mountedRoots);
					mountedRoots.delete(root);
					const bindings = new Map(state.bindings);
					const removed: Array<() => void> = [];
					for (const [id, sinkMap] of bindings) {
						const unregister = sinkMap.get(root);
						if (unregister !== undefined) {
							removed.push(unregister);
							const nextSinkMap = new Map(sinkMap);
							nextSinkMap.delete(root);
							if (nextSinkMap.size === 0) {
								bindings.delete(id);
							} else {
								bindings.set(id, nextSinkMap);
							}
						}
					}
					return [removed, { ...state, mountedRoots, bindings }];
				});
				for (const unregister of toRun) {
					safeUnregister(unregister);
				}
			};
		},
	};

	const syncSinks = (sinks: ReadonlyArray<EffectUiDebugSink>): void => {
		const state = getState(stateRef);
		if (state._tag !== "Active") return;
		const nextById = new Map<string, EffectUiDebugSink>();
		for (const sink of sinks) {
			nextById.set(sink.id, sink);
		}
		for (const id of [...state.sinks.keys()]) {
			if (!nextById.has(id)) {
				detachById(id);
			}
		}
		for (const sink of nextById.values()) {
			const latest = getState(stateRef);
			if (latest._tag !== "Active") return;
			if (latest.sinks.get(sink.id) !== sink) {
				attach(sink);
			}
		}
	};

	const dispose = (): void => {
		const toRun = modifyState(stateRef, (state): readonly [readonly (() => void)[], DebugSinkHubState] => {
			if (state._tag !== "Active") return [[], state];
			const all: Array<() => void> = [];
			for (const sinkMap of state.bindings.values()) {
				for (const unregister of sinkMap.values()) {
					all.push(unregister);
				}
			}
			return [all, { _tag: "Disposed" }];
		});
		for (const unregister of toRun) {
			safeUnregister(unregister);
		}
	};

	return {
		messageLog,
		controllables,
		memory,
		attach,
		detach: detachById,
		syncSinks,
		attachedSinkIds: () => {
			const state = getState(stateRef);
			return state._tag === "Active" ? [...state.sinks.keys()] : [];
		},
		mountedRootCount: () => {
			const state = getState(stateRef);
			return state._tag === "Active" ? state.mountedRoots.size : 0;
		},
		dispose,
	};
};

export const PiMessageLogLayer = (hub: DebugSinkHub): Layer.Layer<never> =>
	Layer.succeed(MessageLog.MessageLog, hub.messageLog);

export const PiControllablesLayer = (hub: DebugSinkHub): Layer.Layer<never> =>
	Layer.succeed(BrowserHost.Controllables, hub.controllables);
