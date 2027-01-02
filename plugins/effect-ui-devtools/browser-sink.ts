// Thin CSP-safe browser DevTools sink for `igouss.effect-ui-devtools`.
// Composes `watchHold`, `subscribeEvent`, and `callHold` from `src/chord/`
// (zero raw `host.hold(...)`, zero hand-rolled reconnect/listener cleanup),
// gives every mounted `<EffectIsland />` its own isolated Inspector session id,
// encodes frames via `MessageLog.makeEncoded`, and registers CSP-safe WebMCP
// tools when `document.modelContext` is exposed by the browser.

import {
	BACKGROUND_CONTEXT,
	type Host,
	type JsonValue,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	reportWarning,
	type ThingId,
	ThingsList,
	type WorkspaceId,
	Workspace,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import {
	callHold,
	isChordUnavailableError,
	isExpectedTeardownError,
	type MethodArgsOf,
	PiHost,
	subscribeEvent,
	watchHold,
} from "../../src/chord/index.ts";
import type { EffectUiDebugSink, IslandDebugChannel } from "../../src/web/host-tier.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	type InspectorConfig,
	type InspectorControlRequest,
	selectPausedSession,
} from "./contract.ts";

const MAX_BUFFER = 500;

interface WebMcpModelContext {
	registerTool?: (tool: {
		readonly name: string;
		readonly description: string;
		readonly inputSchema: Record<string, unknown>;
		readonly execute: (args: Record<string, unknown>) => Promise<unknown>;
	}) => void;
	unregisterTool?: (name: string) => void;
}

export interface BrowserDevToolsSinkHandle {
	readonly sink: EffectUiDebugSink;
	readonly dispose: () => Promise<void>;
}

type InspectorParams = {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
};

type SinkLifecycle =
	| { readonly _tag: "Detached"; readonly config: InspectorConfig }
	| { readonly _tag: "Connecting"; readonly params: InspectorParams; readonly config: InspectorConfig }
	| { readonly _tag: "Connected"; readonly params: InspectorParams; readonly config: InspectorConfig }
	| { readonly _tag: "Disposed" };

function getWebMcpModelContext(): WebMcpModelContext | undefined {
	if (typeof globalThis.document === "undefined") return undefined;
	const doc = globalThis.document as Document & { readonly modelContext?: WebMcpModelContext };
	return doc.modelContext !== undefined && typeof doc.modelContext.registerTool === "function"
		? doc.modelContext
		: undefined;
}

interface IslandSessionState {
	readonly sessionId: string;
	readonly app: string;
	readonly scope: Scope.Closeable;
	readonly controllables: Set<BrowserHost.Controllable>;
	readonly rawHistory: Array<{
		readonly seq: number;
		readonly path: string;
		readonly recorded: BrowserHost.Recorded;
	}>;
	readonly pendingWire: MessageLog.WireEntry[];
	readonly messageLog: MessageLog.MessageLog;
	readonly controllablesBridge: BrowserHost.Controllables;
	readonly pausedAtSeq: number | null;
	readonly pauseAt: (targetSeq: number) => Promise<number>;
	readonly resume: () => Promise<number>;
	disposed: boolean;
}

/**
 * Creates a host-scoped `EffectUiDebugSink` streaming per-island WireEntry frames
 * to `EffectUiInspector` and executing `events.controlRequested` (`show-entry`,
 * `resume`, `dispatch`) against the exact targeted `BrowserHost.Controllable` root.
 */
export function createBrowserDevToolsSink(host: Host<PiRoamPrincipal>): BrowserDevToolsSinkHandle {
	const ac = new AbortController();
	const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
	const pageId = `page-${Math.random().toString(36).slice(2, 8)}`;

	const islandSessions = new Map<string, IslandSessionState>();
	let nextIslandSeq = 0;

	let lifecycle: SinkLifecycle = { _tag: "Detached", config: DEFAULT_INSPECTOR_CONFIG };
	const warned = new Set<string>();
	const stops: Array<() => void> = [];
	const activeFibers = new Set<Fiber.Fiber<unknown, unknown>>();

	const isDisposed = (): boolean => lifecycle._tag === "Disposed";
	const currentConfig = (): InspectorConfig =>
		lifecycle._tag === "Disposed" ? DEFAULT_INSPECTOR_CONFIG : lifecycle.config;
	const currentParams = (): InspectorParams | undefined =>
		lifecycle._tag === "Connecting" || lifecycle._tag === "Connected" ? lifecycle.params : undefined;

	const runInspectorCall = <M extends "ingestWireBatch" | "reportSessionMeta" | "replyControlResult">(
		method: M,
		payload: MethodArgsOf<typeof EffectUiInspector.contract, M>,
	): Promise<{ readonly ok: boolean }> => {
		const params = currentParams();
		if (params === undefined) return Promise.resolve({ ok: false });
		return Effect.runPromise(
			(
				callHold as (
					c: typeof EffectUiInspector.contract,
					p: InspectorParams,
					m: M,
					a: MethodArgsOf<typeof EffectUiInspector.contract, M>,
				) => Effect.Effect<unknown, unknown, PiHost>
			)(EffectUiInspector.contract, params, method, payload).pipe(
				Effect.provideService(PiHost, host),
			),
		).then(
			() => {
				warned.delete(`method:${method}`);
				return { ok: true };
			},
			(err) => {
				if (isDisposed() || isExpectedTeardownError(err, ac.signal)) return { ok: false };
				if (isChordUnavailableError(err) && lifecycle._tag === "Connected") {
					lifecycle = { _tag: "Connecting", params: lifecycle.params, config: lifecycle.config };
				}
				const warnKey = `method:${method}`;
				if (!warned.has(warnKey)) {
					warned.add(warnKey);
					reportWarning(
						`effect-ui-devtools: ${method} failed (${err instanceof Error ? err.message : String(err)})`,
						BACKGROUND_CONTEXT,
					);
				}
				return { ok: false };
			},
		);
	};

	const stateAtSeqFor =
		(st: IslandSessionState, targetSeq: number) =>
		(path: string): BrowserHost.Recorded | undefined => {
			let best: BrowserHost.Recorded | undefined;
			for (const item of st.rawHistory) {
				if (item.seq > targetSeq) break;
				if (item.path === path) best = item.recorded;
			}
			return best;
		};

	const flushIsland = (st: IslandSessionState) => {
		if (
			lifecycle._tag !== "Connected" ||
			st.disposed ||
			!lifecycle.config.streamingEnabled ||
			st.pendingWire.length === 0
		) {
			return;
		}
		const batch = st.pendingWire.splice(0, st.pendingWire.length);
		void runInspectorCall("ingestWireBatch", {
			session: st.sessionId,
			app: st.app,
			batch: batch as unknown as JsonValue[],
		}).then((res) => {
			if (!res.ok && !isDisposed() && !st.disposed && currentConfig().recordingEnabled) {
				// Re-queue failed frames at the front (capped to MAX_BUFFER) so transient drops do not lose them.
				const combined = [...batch, ...st.pendingWire];
				const keep = combined.length > MAX_BUFFER ? combined.slice(combined.length - MAX_BUFFER) : combined;
				st.pendingWire.splice(0, st.pendingWire.length, ...keep);
			}
		});
	};

	const flushAll = () => {
		for (const st of islandSessions.values()) flushIsland(st);
	};

	let webMcpRegistered = false;

	const reportMeta = (st: IslandSessionState, isConnected: boolean) => {
		if (lifecycle._tag !== "Connected") return;
		void runInspectorCall("reportSessionMeta", {
			session: st.sessionId,
			app: st.app,
			connected: isConnected,
			pausedAtSeq: st.pausedAtSeq,
			webMcpRegistered,
		});
	};

	const pauseIslandAt = (st: IslandSessionState, targetSeq: number): Promise<number> =>
		st.pauseAt(targetSeq);

	const resumeIsland = (st: IslandSessionState): Promise<number> => st.resume();

	const createIslandState = (sessionId: string, app: string): IslandSessionState => {
		const controllables = new Set<BrowserHost.Controllable>();
		const rawHistory: IslandSessionState["rawHistory"] = [];
		const pendingWire: MessageLog.WireEntry[] = [];

		let islandDisposed = false;
		let pausedSeq: number | null = null;
		const [scope, encodedLog] = Effect.runSync(
			Effect.gen(function* () {
				const s = yield* Scope.make();
				const log = yield* MessageLog.makeEncoded((batch) =>
					Effect.sync(() => {
						if (isDisposed() || islandDisposed || !currentConfig().recordingEnabled) return;
						for (const entry of batch) {
							const tagged = { ...entry, session: sessionId } as MessageLog.WireEntry;
							pendingWire.push(tagged);
							if (pendingWire.length > MAX_BUFFER) pendingWire.shift();
						}
						flushIsland(state);
					}),
				).pipe(Effect.provideService(Scope.Scope, s));
				return [s, log] as const;
			}),
		);

		const messageLog: MessageLog.MessageLog = {
			get enabled() {
				return !isDisposed() && !islandDisposed && currentConfig().recordingEnabled;
			},
			record: (entry) => {
				if (isDisposed() || islandDisposed || !currentConfig().recordingEnabled) return;
				if (entry._tag === "Mounted" || entry._tag === "Update") {
					rawHistory.push({
						seq: entry.seq,
						path: entry.path,
						recorded: {
							model: entry.model,
							...(entry.props !== undefined ? { props: entry.props } : {}),
						},
					});
					if (rawHistory.length > MAX_BUFFER) rawHistory.shift();
				}
				encodedLog.record(entry);
			},
		};

		const state: IslandSessionState = {
			sessionId,
			app,
			scope,
			controllables,
			rawHistory,
			pendingWire,
			messageLog,
			controllablesBridge: {
				register: (root) => {
					controllables.add(root);
					return () => {
						controllables.delete(root);
					};
				},
			},
			get pausedAtSeq() {
				return pausedSeq;
			},
			pauseAt: async (targetSeq: number): Promise<number> => {
				const lookup = stateAtSeqFor(state, targetSeq);
				let paused = 0;
				for (const root of controllables) {
					await Effect.runPromise(root.pause(lookup));
					paused += 1;
				}
				pausedSeq = targetSeq;
				reportMeta(state, true);
				return paused;
			},
			resume: async (): Promise<number> => {
				let resumed = 0;
				for (const root of controllables) {
					await Effect.runPromise(root.resume);
					resumed += 1;
				}
				pausedSeq = null;
				reportMeta(state, true);
				return resumed;
			},
			get disposed() {
				return islandDisposed;
			},
			set disposed(v: boolean) {
				islandDisposed = v;
			},
		};

		islandSessions.set(sessionId, state);
		reportMeta(state, true);
		return state;
	};

	const disposeIslandState = (st: IslandSessionState) => {
		if (st.disposed) return;
		st.disposed = true;
		islandSessions.delete(st.sessionId);
		if (lifecycle._tag === "Connected") {
			void runInspectorCall("reportSessionMeta", {
				session: st.sessionId,
				app: st.app,
				connected: false,
				webMcpRegistered: false,
			});
		}
		st.controllables.clear();
		void Effect.runPromise(Scope.close(st.scope, Exit.void)).catch((err) => {
			if (!isExpectedTeardownError(err, ac.signal)) {
				reportError(`effect-ui-devtools: island "${st.sessionId}" scope close failed`, err, BACKGROUND_CONTEXT);
			}
		});
	};

	let fallbackState: IslandSessionState | undefined;
	const getFallbackState = (): IslandSessionState => {
		if (fallbackState === undefined || fallbackState.disposed) {
			fallbackState = createIslandState(pageId, "EffectUI");
		}
		return fallbackState;
	};

	const attachIsland = (_islandId: string, componentName: string): IslandDebugChannel => {
		nextIslandSeq += 1;
		const safeName = componentName.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "Island";
		const sid = `${pageId}:${String(nextIslandSeq)}:${safeName}`;
		const st = createIslandState(sid, componentName);
		return {
			messageLog: st.messageLog,
			controllables: st.controllablesBridge,
			dispose: () => disposeIslandState(st),
		};
	};

	const handleControl = async (req: InspectorControlRequest): Promise<void> => {
		const target = islandSessions.get(req.session);
		if (isDisposed() || target === undefined || target.disposed) return;
		const reply = async (ok: boolean, result?: JsonValue, error?: string) => {
			await runInspectorCall("replyControlResult", {
				id: req.id,
				ok,
				...(result !== undefined ? { result } : {}),
				...(error !== undefined ? { error } : {}),
			});
		};

		try {
			if (req.kind === "show-entry") {
				const targetSeq = req.seq;
				if (typeof targetSeq !== "number") {
					await reply(false, undefined, "show-entry requires numeric seq");
					return;
				}
				const paused = await pauseIslandAt(target, targetSeq);
				await reply(true, { pausedRoots: paused, seq: targetSeq });
				return;
			}

			if (req.kind === "resume") {
				const resumed = await resumeIsland(target);
				await reply(true, { resumedRoots: resumed });
				return;
			}

			if (req.kind === "dispatch") {
				if (!currentConfig().dispatchAllowed) {
					await reply(false, undefined, "Dispatch is disabled in Effect UI Inspector settings.");
					return;
				}
				const instanceId = req.instance;
				const messages = req.messages ?? [];
				if (typeof instanceId !== "number") {
					await reply(false, undefined, "dispatch requires numeric instance id");
					return;
				}
				let dispatched = 0;
				for (const root of target.controllables) {
					const inst = root.instance(instanceId);
					if (inst === undefined) continue;
					for (const msg of messages) {
						await Effect.runPromise(inst.dispatch(msg));
						dispatched += 1;
					}
					break;
				}
				if (dispatched === 0 && messages.length > 0) {
					await reply(false, undefined, `Instance ${String(instanceId)} is not mounted in "${req.session}".`);
					return;
				}
				await reply(true, { dispatched });
				return;
			}

			const _exhaustive: never = req.kind;
			await reply(false, undefined, `Unsupported control request kind "${String(_exhaustive)}"`);
		} catch (err) {
			await reply(false, undefined, err instanceof Error ? err.message : String(err));
		}
	};

	// Optional CSP-safe WebMCP registration when browser exposes `document.modelContext`.
	const registerWebMcp = (): boolean => {
		const mc = getWebMcpModelContext();
		if (mc === undefined) return false;

		const pickTarget = (session?: string): IslandSessionState | undefined =>
			session !== undefined ? islandSessions.get(session) : [...islandSessions.values()].at(-1);

		const webMcpTools: string[] = [];
		const reg = (spec: Parameters<NonNullable<WebMcpModelContext["registerTool"]>>[0]) => {
			try {
				mc.registerTool!(spec);
				webMcpTools.push(spec.name);
			} catch (err) {
				reportWarning(
					`effect-ui-devtools: WebMCP registerTool("${spec.name}") rejected (${err instanceof Error ? err.message : String(err)})`,
					BACKGROUND_CONTEXT,
				);
			}
		};

		reg({
			name: "effect_ui_list_sessions",
			description: "List mounted Effect UI island sessions on the current page.",
			inputSchema: { type: "object", properties: {}, additionalProperties: false },
			execute: async () =>
				[...islandSessions.values()].map((s) => ({
					session: s.sessionId,
					app: s.app,
					bufferedEntries: s.rawHistory.length,
					pausedAtSeq: s.pausedAtSeq,
				})),
		});
		reg({
			name: "effect_ui_show_entry",
			description: "Pause an Effect UI island session on the current page at timeline entry seq.",
			inputSchema: {
				type: "object",
				properties: { session: { type: "string" }, seq: { type: "number" } },
				required: ["seq"],
				additionalProperties: false,
			},
			execute: async (args) => {
				const target = pickTarget(typeof args.session === "string" ? args.session : undefined);
				if (target === undefined) throw new Error("No mounted Effect UI island session found");
				const seq = Number(args.seq);
				await pauseIslandAt(target, seq);
				return { ok: true, session: target.sessionId, seq };
			},
		});
		reg({
			name: "effect_ui_resume",
			description: "Resume live rendering on an Effect UI island session on the current page.",
			inputSchema: {
				type: "object",
				properties: { session: { type: "string" } },
				additionalProperties: false,
			},
			execute: async (args) => {
				const requested = typeof args.session === "string" ? args.session : undefined;
				const pausedId =
					requested === undefined
						? selectPausedSession(
								[...islandSessions.values()].map((s) => ({
									id: s.sessionId,
									connected: true,
									pausedAtSeq: s.pausedAtSeq,
								})),
							)?.id
						: undefined;
				const target = pickTarget(requested ?? pausedId);
				if (target === undefined) throw new Error("No mounted Effect UI island session found");
				await resumeIsland(target);
				return { ok: true, session: target.sessionId };
			},
		});
		reg({
			name: "effect_ui_dispatch",
			description: "Dispatch a message to a mounted Effect UI instance (requires dispatchAllowed).",
			inputSchema: {
				type: "object",
				properties: {
					session: { type: "string" },
					instance: { type: "number" },
					message: {},
				},
				required: ["instance", "message"],
				additionalProperties: false,
			},
			execute: async (args) => {
				if (!currentConfig().dispatchAllowed) throw new Error("Dispatch is disabled");
				const target = pickTarget(typeof args.session === "string" ? args.session : undefined);
				if (target === undefined) throw new Error("No mounted Effect UI island session found");
				const id = Number(args.instance);
				for (const root of target.controllables) {
					const inst = root.instance(id);
					if (inst !== undefined) return Effect.runPromise(inst.dispatch(args.message));
				}
				throw new Error(`Instance ${String(id)} not found in "${target.sessionId}"`);
			},
		});
		stops.push(() => {
			for (const name of webMcpTools) mc.unregisterTool?.(name);
		});
		return webMcpTools.length > 0;
	};
	webMcpRegistered = registerWebMcp();

	const forkStream = <A, E>(
		label: string,
		stream: Stream.Stream<A, E, PiHost>,
		onItem: (item: A) => Promise<void> | void,
		onTerminated?: () => void,
	) => {
		const fiber = Effect.runFork(
			stream.pipe(
				Stream.runForEach((item) =>
					Effect.promise(async () => {
						if (!isDisposed()) await onItem(item);
					}),
				),
				Effect.catchCause((cause) =>
					Effect.sync(() => {
						onTerminated?.();
						if (isDisposed() || ac.signal.aborted || Cause.hasInterruptsOnly(cause)) return;
						const errOpt = Cause.findErrorOption(cause);
						if (Option.isSome(errOpt)) {
							const err = errOpt.value;
							if (isExpectedTeardownError(err, ac.signal)) return;
							if (isChordUnavailableError(err)) {
								const warnKey = `stream:${label}`;
								if (!warned.has(warnKey)) {
									warned.add(warnKey);
									reportWarning(
										`effect-ui-devtools: ${label} stream unavailable (${err.message})`,
										BACKGROUND_CONTEXT,
									);
								}
								return;
							}
						}
						reportError(
							`effect-ui-devtools: ${label} stream failed`,
							Cause.squash(cause),
							BACKGROUND_CONTEXT,
						);
					}),
				),
				Effect.provideService(PiHost, host),
			),
		);
		activeFibers.add(fiber);
		fiber.addObserver(() => {
			activeFibers.delete(fiber);
		});
	};

	// Resolve Pi's root workspace id via `host.get`, then attach via `watchHold` + `subscribeEvent`.
	void (async () => {
		try {
			const piRef = await host.get(Workspace, { workspace: PI_WORKSPACE }, ctx);
			stops.push(() => piRef.release());
			const rootWorkspace: WorkspaceId = piRef.info.value.workspace;
			if (isDisposed()) return;

			const listRef = await host.get(
				ThingsList,
				{ workspace: rootWorkspace, kind: EffectUiInspector.name, from: "" },
				ctx,
			);
			stops.push(() => listRef.release());
			if (isDisposed() || listRef.list === undefined) return;
			const listHandle = await listRef.list.watch(ctx);
			if (isDisposed()) {
				void listHandle.stop();
				return;
			}
			const findInspectorId = (rows: ReadonlyArray<{ readonly thing: ThingId }>): ThingId | undefined =>
				rows[0]?.thing;

			const attachInspector = (thingId: ThingId) => {
				if (isDisposed() || currentParams()?.thing === thingId) return;
				const params: InspectorParams = { workspace: rootWorkspace, thing: thingId };
				lifecycle = { _tag: "Connecting", params, config: currentConfig() };

				// 1. Live `config` stream via `watchHold` (owns reconnects, revocation, and RemoteObject sharing).
				forkStream(
					"config",
					watchHold(EffectUiInspector.contract, params, { read: ["config"] }),
					(snap) => {
						if (isDisposed()) return;
						const wasConnected = lifecycle._tag === "Connected";
						lifecycle = { _tag: "Connected", params, config: snap.data.config };
						warned.delete("stream:config");
						if (!wasConnected) {
							for (const st of islandSessions.values()) reportMeta(st, true);
						}
						flushAll();
					},
					() => {
						if (lifecycle._tag === "Connected") {
							lifecycle = { _tag: "Connecting", params: lifecycle.params, config: lifecycle.config };
						}
					},
				);

				// 2. Resilient control event stream via `subscribeEvent` (auto-resubscribes on reconnect).
				forkStream(
					"controlRequested",
					subscribeEvent(EffectUiInspector.contract, params, "controlRequested"),
					(req) => handleControl(req),
				);
			};

			const initialId = findInspectorId(listHandle.value.rows);
			if (initialId !== undefined) {
				void listHandle.stop();
				attachInspector(initialId);
			} else {
				stops.push(() => void listHandle.stop());
				listHandle.start(async (call) => {
					if (isDisposed()) return;
					if (call.kind === "failed") {
						if (!isExpectedTeardownError(call.error, ac.signal) && !warned.has("attach")) {
							warned.add("attach");
							reportWarning(
								`effect-ui-devtools: ThingsList watch failed (${call.error instanceof Error ? call.error.message : String(call.error)})`,
								BACKGROUND_CONTEXT,
							);
						}
						return;
					}
					const id = findInspectorId(call.value.rows);
					if (id !== undefined) {
						void listHandle.stop();
						attachInspector(id);
					}
				});
			}
		} catch (err) {
			if (!isDisposed() && !isExpectedTeardownError(err, ac.signal) && !warned.has("attach")) {
				warned.add("attach");
				reportWarning(
					`effect-ui-devtools: could not attach to EffectUiInspector (${err instanceof Error ? err.message : String(err)})`,
					BACKGROUND_CONTEXT,
				);
			}
		}
	})();

	return {
		sink: {
			attachIsland,
			messageLog: {
				get enabled() {
					return !isDisposed() && currentConfig().recordingEnabled;
				},
				record: (entry) => getFallbackState().messageLog.record(entry),
			},
			controllables: {
				register: (root) => getFallbackState().controllablesBridge.register(root),
			},
		},
		dispose: async () => {
			if (isDisposed()) return;
			lifecycle = { _tag: "Disposed" };
			for (const st of [...islandSessions.values()]) disposeIslandState(st);
			islandSessions.clear();
			ac.abort();
			const fibers = [...activeFibers];
			activeFibers.clear();
			await Promise.all(
				fibers.map((f) =>
					Effect.runPromise(Fiber.interrupt(f)).catch((err) => {
						if (!isExpectedTeardownError(err, ac.signal)) {
							reportError("effect-ui-devtools: fiber interrupt failed", err, BACKGROUND_CONTEXT);
						}
					}),
				),
			);
			const stopList = stops.splice(0, stops.length);
			for (const stop of stopList) {
				try {
					stop();
				} catch (err) {
					reportError("effect-ui-devtools: dispose stop callback failed", err, BACKGROUND_CONTEXT);
				}
			}
		},
	};
}
